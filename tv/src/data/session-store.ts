import { displayHost } from '../api/server-link';
import { XtreamClient, type ClientOptions } from '../api/xtream-client';
import type { AccountInfo, Credentials } from '../api/types';
import {
  activateAccount,
  loadAccountsFile,
  removeAccount,
  renameAccount,
  saveAccountsFile,
  upsertAccount,
  type AccountsFile,
  type SavedAccount,
} from './accounts-store';
import { envCredentials, normalizeCredentials } from './credentials-store';
import {
  CheckThrottle,
  PREFERRED_RECHECK_MS,
  PROBE_TIMEOUT_MS,
  failoverCandidates,
  firstAvailable,
  shouldFailOver,
  type FailoverNotice,
} from './failover';
import { Observable } from './observable';

/** Interruptor "Trocar de lista automaticamente" (padrão ligado). */
export const AUTO_FAILOVER_KEY = 'iptv.failover.auto.v1';

/** O que a tela pode mostrar de uma lista: nunca a senha nem o endereço completo. */
export interface AccountSummary {
  id: string;
  name: string;
  /** Só o host (ex. `servidor.com:8080`). */
  host: string;
  username: string;
  lastUsedAt: number;
}

export interface SessionState {
  creds: Credentials | null;
  /** Hash de servidor+usuário (sem senha). Separa cache, histórico e favoritos por conta. */
  accountKey: string | null;
  /** Preenchido depois de `login` ou `refreshAccount`. */
  account: AccountInfo | null;
  /** Listas guardadas, usada mais recentemente primeiro. */
  accounts: readonly AccountSummary[];
  /** Lista em uso (a mesma de `accountKey`), ou null. Com failover, não é a preferida. */
  activeList: AccountSummary | null;
  /** A escolhida pelo usuário (gravada). O failover nunca a muda. */
  preferredId: string | null;
  /** Failover valendo: "Lista X indisponível, usando Y". */
  failover: FailoverNotice | null;
  /** "Trocar de lista automaticamente". */
  autoFailover: boolean;
}

export interface SessionDeps {
  /** Lê as listas (padrão: localStorage, migrando a conta única antiga). */
  load?: () => AccountsFile;
  /** Grava as listas (padrão: localStorage). */
  save?: (file: AccountsFile) => void;
  /**
   * Conta do `.env.local` (padrão: import.meta.env), passada ao `load` padrão: entra como lista na
   * 1ª abertura e a senha dela nunca é gravada.
   */
  env?: () => Credentials | null;
  now?: () => number;
  clientOptions?: ClientOptions;
  /** Interruptor do failover (padrão: localStorage, ligado). */
  loadAutoFailover?: () => boolean;
  saveAutoFailover?: (on: boolean) => void;
  /** Testa uma lista (padrão: `login` com timeout de 8 s). true = conta válida. */
  probe?: (creds: Credentials, signal: AbortSignal) => Promise<boolean>;
  /** Agenda o reteste da preferida (padrão: setTimeout). Devolve o cancelamento. */
  schedule?: (fn: () => void, ms: number) => () => void;
}

function localStore(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function loadAutoDefault(): boolean {
  return localStore()?.getItem(AUTO_FAILOVER_KEY) !== '0';
}

function saveAutoDefault(on: boolean): void {
  try {
    localStore()?.setItem(AUTO_FAILOVER_KEY, on ? '1' : '0');
  } catch {
    // Sem espaço: vale só nesta sessão.
  }
}

function summary(a: SavedAccount): AccountSummary {
  return {
    id: a.id,
    name: a.name,
    host: displayHost(a.server),
    username: a.username,
    lastUsedAt: a.lastUsedAt,
  };
}

/**
 * Sessão: as listas guardadas e qual está ativa. Trocar de lista troca `creds`/`accountKey`, e o
 * `createAppData` troca catálogo, guia, detalhes e histórico juntos (cancelando as cargas da anterior).
 */
export class SessionStore extends Observable<SessionState> {
  private readonly deps: SessionDeps;
  private readonly now: () => number;
  private file: AccountsFile;
  private clientCache: { creds: Credentials; client: XtreamClient } | null = null;
  /** Lista em uso pelo failover (só em memória); null = a preferida. */
  private usingId: string | null = null;
  private readonly throttle: CheckThrottle;
  /** Consulta/failover em andamento (um por vez). */
  private checking: AbortController | null = null;
  /** Failover decidido com vídeo tocando: aplica quando o player fechar. */
  private pendingSwitch: { from: string; to: string } | null = null;
  private playing = false;
  private cancelRecheck: (() => void) | null = null;

  constructor(deps: SessionDeps = {}) {
    const now = deps.now ?? Date.now;
    // A conta do build (uso pessoal) entra como lista só na 1ª abertura e sem senha gravada.
    const build = (deps.env ?? (() => envCredentials()))();
    let file = (deps.load ?? (() => loadAccountsFile(undefined, now(), build)))();
    if (!file.activeId) {
      // Sem ativa gravada (ex.: removeram a ativa noutra versão): abre na mais recente.
      const first = file.accounts[0];
      if (first) file = { ...file, activeId: first.id };
    }
    const autoFailover = (deps.loadAutoFailover ?? loadAutoDefault)();
    super(SessionStore.stateFor(file, null, { account: null, failover: null, autoFailover }, null));
    this.deps = deps;
    this.now = now;
    this.file = file;
    this.throttle = new CheckThrottle(now);
  }

  private static stateFor(
    file: AccountsFile,
    usingId: string | null,
    extra: Pick<SessionState, 'account' | 'failover' | 'autoFailover'>,
    previous: SessionState | null,
  ): SessionState {
    const activeId = usingId ?? file.activeId;
    const active = file.accounts.find((a) => a.id === activeId) ?? null;
    const accounts = file.accounts.map(summary);
    let creds: Credentials | null = null;
    if (active) {
      const prev = previous?.creds;
      // Mesmo objeto se nada mudou: o cliente e as cargas da lista não são refeitos (ex.: renomear).
      creds =
        prev &&
        previous.accountKey === active.id &&
        prev.server === active.server &&
        prev.username === active.username &&
        prev.password === active.password
          ? prev
          : { server: active.server, username: active.username, password: active.password };
    }
    return {
      creds,
      accountKey: active?.id ?? null,
      account: extra.account,
      accounts,
      activeList: accounts.find((a) => a.id === active?.id) ?? null,
      preferredId: file.activeId,
      failover: extra.failover,
      autoFailover: extra.autoFailover,
    };
  }

  private persist(): void {
    (this.deps.save ?? ((f: AccountsFile) => void saveAccountsFile(f)))(this.file);
  }

  /** Grava e publica. `account`: situação/validade a mostrar (null quando a lista ativa mudou). */
  private commit(file: AccountsFile, account: AccountInfo | null, endFailover = true): void {
    this.file = file;
    this.persist();
    if (endFailover || !file.accounts.some((a) => a.id === this.usingId)) {
      this.endFailover();
      this.publish({ account, failover: null });
    } else {
      this.publish({ account });
    }
  }

  /** Publica o estado (lista em uso, aviso, interruptor) sobre o de agora. */
  private publish(changes: Partial<Pick<SessionState, 'account' | 'failover' | 'autoFailover'>>) {
    const prev = this.getSnapshot();
    const extra = {
      account: 'account' in changes ? (changes.account ?? null) : prev.account,
      failover: 'failover' in changes ? (changes.failover ?? null) : prev.failover,
      autoFailover: changes.autoFailover ?? prev.autoFailover,
    };
    this.setState(SessionStore.stateFor(this.file, this.usingId, extra, prev));
  }

  /** Escolha do usuário (trocar, remover, entrar): o failover acaba e a preferida manda. */
  private endFailover(): void {
    this.checking?.abort();
    this.checking = null;
    this.pendingSwitch = null;
    this.cancelRecheck?.();
    this.cancelRecheck = null;
    this.usingId = null;
    this.throttle.reset();
  }

  /** Cliente da lista ativa (null sem lista). */
  client(): XtreamClient | null {
    const { creds } = this.getSnapshot();
    if (!creds) return null;
    if (this.clientCache?.creds !== creds) {
      this.clientCache = { creds, client: new XtreamClient(creds, this.deps.clientOptions) };
    }
    return this.clientCache.client;
  }

  /**
   * Valida no servidor e, se der certo, guarda como lista (nova ou atualizada, se servidor+usuário
   * já existem) e a deixa ativa. Lança `XtreamError`.
   */
  readonly login = async (
    input: Credentials,
    signal?: AbortSignal,
    name?: string,
  ): Promise<AccountInfo> => {
    const creds = normalizeCredentials(input);
    const account = await new XtreamClient(creds, this.deps.clientOptions).login(signal);
    // Grava sobre o estado de agora: outra mudança pode ter acontecido durante a validação.
    this.commit(upsertAccount(this.file, creds, name, this.now()).file, account);
    return account;
  };

  /** Troca para outra lista guardada (sem rede: abre com o cache dela). */
  readonly switchAccount = (id: string): void => {
    if (!this.file.accounts.some((a) => a.id === id)) return;
    const same = this.getSnapshot().accountKey === id;
    this.commit(
      activateAccount(this.file, id, this.now()),
      same ? this.getSnapshot().account : null,
    );
  };

  readonly renameAccount = (id: string, name: string): void => {
    this.commit(renameAccount(this.file, id, name), this.getSnapshot().account, false);
  };

  /**
   * Tira a lista da TV. Se era a ativa, abre a usada mais recentemente (ou nenhuma).
   * Os dados dela no IndexedDB são apagados por `AppData.removeAccount`.
   */
  readonly removeAccount = (id: string): void => {
    const { accountKey, preferredId } = this.getSnapshot();
    const wasActive = accountKey === id;
    // Tirar uma terceira lista não mexe no failover; tirar a em uso ou a preferida o encerra.
    this.commit(
      removeAccount(this.file, id),
      wasActive ? null : this.getSnapshot().account,
      wasActive || preferredId === id,
    );
  };

  /** Status/validade da lista ativa (não tira a lista se expirou). */
  readonly refreshAccount = async (signal?: AbortSignal): Promise<AccountInfo | null> => {
    const client = this.client();
    const { creds } = this.getSnapshot();
    if (!client || !creds) return null;
    const account = await client.accountInfo(signal);
    if (this.getSnapshot().creds === creds) {
      this.setState({ ...this.getSnapshot(), account });
    }
    return account;
  };

  // ---- Failover (regras em ./failover.ts, iguais às do Mac) ----

  /** Consulta leve: `player_api.php` sem action, 8 s. Rejeita só se cancelada. */
  private probe(id: string, signal: AbortSignal): Promise<boolean> {
    const list = this.file.accounts.find((a) => a.id === id);
    if (!list) return Promise.resolve(false);
    const creds = { server: list.server, username: list.username, password: list.password };
    if (this.deps.probe) return this.deps.probe(creds, signal);
    const options: ClientOptions = { ...this.deps.clientOptions, timeoutMs: PROBE_TIMEOUT_MS };
    const client = new XtreamClient(creds, options);
    return (async () => {
      try {
        await client.login(signal, this.now());
        return true;
      } catch (error) {
        if (shouldFailOver(error)) return false;
        throw error;
      }
    })();
  }

  /**
   * Um catálogo falhou ao atualizar: confere a lista em uso (no máximo 1x a cada 20 s) e, se ela
   * caiu, passa para a primeira das outras, na ordem, com conta válida.
   */
  readonly reportFailure = (): void => {
    if (!this.getSnapshot().autoFailover || this.checking) return;
    if (!this.throttle.tryAcquire()) return;
    void this.check();
  };

  /** Teste da abertura: a lista abre na hora (cache) e é conferida em background. */
  readonly checkNow = (): Promise<void> => {
    if (!this.getSnapshot().autoFailover || this.checking) return Promise.resolve();
    this.throttle.tryAcquire();
    return this.check();
  };

  private async check(): Promise<void> {
    const from = this.getSnapshot().accountKey;
    if (!from || this.file.accounts.length < 2) return;
    const controller = new AbortController();
    const cancelled = () => controller.signal.aborted;
    this.checking = controller;
    try {
      const ok = await this.probe(from, controller.signal).catch(() => null);
      // Respondeu, ou cancelada (o usuário trocou de lista, desligou o interruptor).
      if (ok !== false || cancelled()) return;
      const candidates = failoverCandidates(this.file.accounts, from).map((a) => a.id);
      const to = await firstAvailable(candidates, (id, signal) => this.probe(id, signal), {
        signal: controller.signal,
      });
      // Sem internet nenhuma responde: fica na atual, com o cache.
      if (!to || cancelled() || this.getSnapshot().accountKey !== from) return;
      if (this.playing) {
        this.pendingSwitch = { from, to };
        return;
      }
      this.failOver(from, to);
    } finally {
      if (this.checking === controller) this.checking = null;
    }
  }

  /** Passa a usar `to` (só em memória: a preferida gravada não muda). */
  private failOver(from: string, to: string): void {
    const preferredId = this.file.activeId;
    if (!preferredId) return;
    this.usingId = to === preferredId ? null : to;
    if (!this.usingId) {
      this.cancelRecheck?.();
      this.cancelRecheck = null;
      this.publish({ account: null, failover: null });
      return;
    }
    const notice: FailoverNotice = {
      unavailableId: from,
      usingId: to,
      preferredId,
      preferredIsBack: false,
      hidden: false,
    };
    this.publish({ account: null, failover: notice });
    this.scheduleRecheck();
  }

  /** A preferida é testada de novo a cada 10 min; se voltar, o aviso muda (nunca volta sozinho). */
  private scheduleRecheck(): void {
    this.cancelRecheck?.();
    const schedule =
      this.deps.schedule ??
      ((fn: () => void, ms: number) => {
        const t = setTimeout(fn, ms);
        return () => {
          clearTimeout(t);
        };
      });
    this.cancelRecheck = schedule(() => {
      void this.recheckPreferred();
    }, PREFERRED_RECHECK_MS);
  }

  private async recheckPreferred(): Promise<void> {
    const before = this.getSnapshot().failover;
    if (!before) return;
    const controller = new AbortController();
    this.cancelRecheck = () => {
      controller.abort();
    };
    const back = await this.probe(before.preferredId, controller.signal).catch(() => null);
    if (back === null || controller.signal.aborted) return;
    const now = this.getSnapshot().failover;
    if (!now || now.preferredId !== before.preferredId || now.usingId !== before.usingId) return;
    if (back !== now.preferredIsBack) {
      // Voltou: o aviso reaparece mesmo se tinha sido fechado.
      this.publish({
        failover: { ...now, preferredIsBack: back, hidden: back ? false : now.hidden },
      });
    }
    this.scheduleRecheck();
  }

  /** "Voltar para X": sai do failover e abre a preferida (com o cache dela). */
  readonly returnToPreferred = (): void => {
    if (!this.usingId && !this.pendingSwitch) return;
    this.endFailover();
    this.publish({ account: null, failover: null });
  };

  /** Fecha o aviso (a lista em uso continua; reaparece se a preferida voltar). */
  readonly dismissFailover = (): void => {
    const notice = this.getSnapshot().failover;
    if (!notice || notice.hidden) return;
    this.publish({ failover: { ...notice, hidden: true } });
  };

  /** "Trocar de lista automaticamente". Desligar não volta para a preferida (há o botão). */
  readonly setAutoFailover = (on: boolean): void => {
    (this.deps.saveAutoFailover ?? saveAutoDefault)(on);
    if (!on) {
      this.checking?.abort();
      this.checking = null;
      this.pendingSwitch = null;
    }
    this.publish({ autoFailover: on });
  };

  /** Player aberto/fechado: com vídeo tocando o failover espera o player fechar. */
  readonly setPlaying = (playing: boolean): void => {
    this.playing = playing;
    const pending = this.pendingSwitch;
    if (playing || !pending) return;
    this.pendingSwitch = null;
    const exists = this.file.accounts.some((a) => a.id === pending.to);
    if (exists && this.getSnapshot().accountKey === pending.from) {
      this.failOver(pending.from, pending.to);
    }
  };
}
