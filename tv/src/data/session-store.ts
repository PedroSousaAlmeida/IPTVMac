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
import { Observable } from './observable';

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
  /** Lista ativa (a mesma de `accountKey`), ou null. */
  activeList: AccountSummary | null;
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
    super(SessionStore.stateFor(file, null, null));
    this.deps = deps;
    this.now = now;
    this.file = file;
  }

  private static stateFor(
    file: AccountsFile,
    account: AccountInfo | null,
    previous: SessionState | null,
  ): SessionState {
    const active = file.accounts.find((a) => a.id === file.activeId) ?? null;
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
      account,
      accounts,
      activeList: accounts.find((a) => a.id === active?.id) ?? null,
    };
  }

  private persist(): void {
    (this.deps.save ?? ((f: AccountsFile) => void saveAccountsFile(f)))(this.file);
  }

  /** Grava e publica. `account`: situação/validade a mostrar (null quando a lista ativa mudou). */
  private commit(file: AccountsFile, account: AccountInfo | null): void {
    this.file = file;
    this.persist();
    this.setState(SessionStore.stateFor(file, account, this.getSnapshot()));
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
    const same = this.file.activeId === id;
    this.commit(
      activateAccount(this.file, id, this.now()),
      same ? this.getSnapshot().account : null,
    );
  };

  readonly renameAccount = (id: string, name: string): void => {
    this.commit(renameAccount(this.file, id, name), this.getSnapshot().account);
  };

  /**
   * Tira a lista da TV. Se era a ativa, abre a usada mais recentemente (ou nenhuma).
   * Os dados dela no IndexedDB são apagados por `AppData.removeAccount`.
   */
  readonly removeAccount = (id: string): void => {
    const wasActive = this.file.activeId === id;
    this.commit(removeAccount(this.file, id), wasActive ? null : this.getSnapshot().account);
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
}
