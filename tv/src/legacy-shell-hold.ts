import { createStore } from 'idb-keyval';
import type { PendingUpdate, ReleaseInfo } from '../shell/contract';
import { parseState, type ShellState } from '../shell/release-state';
import { compareVersions, type VersionRef } from '../shell/version';

/**
 * Atualização com aviso nas TVs com **casca 1** (instaladas antes da casca 2, que não ganham
 * casca nova sem reinstalar o .wgt). A casca 1 roda sozinha a versão baixada mais nova; o app,
 * que chega pelo Pages e roda na mesma origem, "segura" essa versão no IndexedDB da casca até o OK
 * do usuário.
 *
 * Como segura: põe o id da versão em `bad` do estado da casca 1 e anota em `app:held` (chave
 * própria do app no mesmo banco, que a casca 1 não lê nem apaga). Para a casca 1, versão em `bad`:
 * - não é escolhida na abertura (roda a última boa ou a de fábrica, como antes do download);
 * - não é baixada de novo (sem download repetido a cada abertura);
 * - continua em `installed` com os arquivos conferidos (`files:<id>`): só sai se chegar uma mais
 *   nova (aí a nova é segurada no lugar). A última boa nunca é tocada.
 * "Atualizar agora" tira o id de `bad` e de `app:held` e recarrega: a casca 1 roda a versão em
 * teste, com o rollback de sempre. Só ids anotados em `app:held` saem de `bad`: versão que a casca
 * marcou como ruim de verdade continua ruim.
 *
 * Falhas: qualquer erro aqui solta tudo o que o app segurou (melhor atualizar sem perguntar do que
 * nunca mais atualizar) e o app segue normal.
 */

export const STATE_KEY = 'state';
export const HELD_KEY = 'app:held';

/** Acesso ao banco `iptv-shell`: lê o estado e a lista segurada e grava, tudo numa transação. */
export interface LegacyShellDb {
  transact<T>(fn: (state: unknown, held: unknown) => TxResult<T>): Promise<T>;
}

export interface TxResult<T> {
  /** Estado novo da casca (undefined: não grava). */
  readonly state?: unknown;
  /** Lista segurada nova (undefined: não grava). */
  readonly held?: readonly string[];
  readonly result: T;
}

function parseHeld(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function newest(list: readonly ReleaseInfo[]): ReleaseInfo | undefined {
  let best: ReleaseInfo | undefined;
  for (const r of list) if (!best || compareVersions(r, best) > 0) best = r;
  return best;
}

/** Troca só o `bad` do objeto gravado, preservando o resto como está. */
function withBad(raw: unknown, bad: readonly string[]): unknown {
  return { ...(raw as Record<string, unknown>), bad: [...bad] };
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

export interface HoldPlan {
  readonly bad: readonly string[];
  readonly held: readonly string[];
  /** Versão segurada a oferecer (a mais nova). */
  readonly offer: ReleaseInfo | null;
}

/**
 * Regra pura: segura toda versão baixada mais nova que a que está rodando (que não seja a boa,
 * nem a em teste, nem ruim de verdade) e solta o que não faz mais sentido segurar (a casca
 * apagou porque chegou uma mais nova, ou a versão já está rodando: foi aprovada).
 */
export function planHold(
  state: ShellState,
  heldBefore: readonly string[],
  running: VersionRef,
): HoldPlan {
  const genuineBad = state.bad.filter((id) => !heldBefore.includes(id));
  const toHold = state.installed.filter(
    (r) =>
      compareVersions(r, running) > 0 &&
      r.id !== state.good &&
      r.id !== state.trial?.id &&
      !genuineBad.includes(r.id),
  );
  const held = toHold.map((r) => r.id);
  const bad = [...genuineBad, ...held];
  return { bad, held, offer: newest(toHold) ?? null };
}

/** Lê "0.2.0+57" do id da versão rodando. */
export function parseReleaseId(id: string): VersionRef | null {
  const [version, build, extra] = id.split('+');
  const n = Number(build);
  if (!version || build === undefined || extra !== undefined || !Number.isInteger(n)) return null;
  return { version, build: n };
}

export class LegacyHold {
  private readonly running: VersionRef;
  /** Aprovada: a página vai recarregar; não segura mais nada até lá. */
  private stopped = false;

  constructor(
    private readonly db: LegacyShellDb,
    runningId: string,
  ) {
    const parsed = parseReleaseId(runningId);
    if (!parsed) throw new Error('versão em uso ilegível');
    this.running = parsed;
  }

  /** Confere o banco: segura o que chegou e devolve a versão a oferecer. */
  async sync(): Promise<PendingUpdate | null> {
    if (this.stopped) return null;
    try {
      const offer = await this.db.transact((rawState, rawHeld) => {
        const heldBefore = parseHeld(rawHeld);
        // Sem estado (nada baixado) ou ilegível: parse vazio, nada a segurar.
        const state = parseState(rawState);
        const plan = planHold(state, heldBefore, this.running);
        const changedBad = !sameList(plan.bad, state.bad);
        return {
          state: changedBad ? withBad(rawState, plan.bad) : undefined,
          held: sameList(plan.held, heldBefore) ? undefined : plan.held,
          result: plan.offer ? { version: plan.offer.version, build: plan.offer.build } : null,
        };
      });
      return offer;
    } catch {
      await this.releaseAll();
      return null;
    }
  }

  /** "Atualizar agora": devolve a versão à casca 1 (sai de `bad` e de `app:held`). */
  async approve(target: PendingUpdate): Promise<boolean> {
    this.stopped = true;
    try {
      const ok = await this.db.transact((rawState, rawHeld) => {
        const held = parseHeld(rawHeld);
        const state = parseState(rawState);
        const release = state.installed.find(
          (r) => r.version === target.version && r.build === target.build,
        );
        if (!release || !held.includes(release.id)) return { result: false };
        return {
          state: withBad(
            rawState,
            state.bad.filter((id) => id !== release.id),
          ),
          held: held.filter((id) => id !== release.id),
          result: true,
        };
      });
      if (!ok) this.stopped = false;
      return ok;
    } catch {
      await this.releaseAll();
      return false;
    }
  }

  /** Solta tudo o que o app segurou: a casca 1 volta ao comportamento antigo. Nunca lança. */
  async releaseAll(): Promise<void> {
    try {
      await this.db.transact((rawState, rawHeld) => {
        const held = parseHeld(rawHeld);
        if (held.length === 0) return { result: undefined };
        const state = parseState(rawState);
        return {
          state:
            rawState === undefined || rawState === null
              ? undefined
              : withBad(
                  rawState,
                  state.bad.filter((id) => !held.includes(id)),
                ),
          held: [],
          result: undefined,
        };
      });
    } catch {
      // Sem banco: nada a fazer (e nada segurado que dê para soltar).
    }
  }
}

/** Banco da casca na TV (o mesmo `iptv-shell`/`kv` de `shell/loader.ts`). */
export function createLegacyShellDb(): LegacyShellDb {
  if (typeof indexedDB === 'undefined') throw new Error('sem IndexedDB');
  const store = createStore('iptv-shell', 'kv');
  return {
    transact<T>(fn: (state: unknown, held: unknown) => TxResult<T>): Promise<T> {
      return store('readwrite', (os) => {
        return new Promise<T>((resolve, reject) => {
          const tx = os.transaction;
          const stateReq = os.get(STATE_KEY);
          const heldReq = os.get(HELD_KEY);
          let result: T;
          // Pedidos no mesmo store terminam na ordem: no sucesso do 2º, o 1º já terminou.
          heldReq.onsuccess = () => {
            try {
              const out = fn(stateReq.result as unknown, heldReq.result as unknown);
              result = out.result;
              if (out.state !== undefined) os.put(out.state, STATE_KEY);
              if (out.held !== undefined) os.put([...out.held], HELD_KEY);
            } catch (e) {
              tx.abort();
              reject(e instanceof Error ? e : new Error('falha ao segurar versão'));
            }
          };
          tx.oncomplete = () => {
            resolve(result);
          };
          tx.onerror = () => {
            reject(tx.error ?? new Error('falha no IndexedDB da casca'));
          };
          tx.onabort = () => {
            reject(tx.error ?? new Error('transação abortada'));
          };
        });
      });
    },
  };
}

/** Banco em memória com a mesma semântica (testes). */
export function createMemoryLegacyDb(initial: { state?: unknown; held?: unknown } = {}) {
  const data = new Map<string, unknown>();
  const clone = (v: unknown): unknown =>
    v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as unknown);
  if (initial.state !== undefined) data.set(STATE_KEY, clone(initial.state));
  if (initial.held !== undefined) data.set(HELD_KEY, clone(initial.held));
  const db = {
    data,
    fail: false,
    transact<T>(fn: (state: unknown, held: unknown) => TxResult<T>): Promise<T> {
      if (db.fail) return Promise.reject(new Error('IndexedDB indisponível'));
      try {
        const out = fn(clone(data.get(STATE_KEY)), clone(data.get(HELD_KEY)));
        if (out.state !== undefined) data.set(STATE_KEY, clone(out.state));
        if (out.held !== undefined) data.set(HELD_KEY, clone(out.held));
        return Promise.resolve(out.result);
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error('falha'));
      }
    },
  };
  return db;
}
