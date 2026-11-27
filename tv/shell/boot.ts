import type { ReleaseInfo, ReleaseSource, ShellBridge } from './contract.ts';
import {
  deleteReleases,
  loadState,
  readVerifiedFiles,
  saveState,
  type ReleaseFiles,
} from './release-store.ts';
import {
  chooseRelease,
  EMPTY_STATE,
  markBad,
  markReady,
  MAX_TRIAL_ATTEMPTS,
  type ShellState,
} from './release-state.ts';
import { checkForUpdate, type ShellEnv, type UpdateConfig, type UpdateResult } from './updater.ts';

/** O que a casca precisa da página (DOM na TV; falsos nos testes). */
export interface ShellHost {
  /** Injeta CSS e scripts da versão. `files` null = de fábrica (arquivos do pacote). Rejeita se algum não carregar. */
  run(release: ReleaseInfo, files: ReleaseFiles | null): Promise<void>;
  /** Avisa erro de script não tratado (só importa antes do "pronto"). */
  onUncaughtError(cb: () => void): void;
  exposeBridge(bridge: ShellBridge): void;
  reload(): void;
  /** Agenda e devolve como cancelar. */
  schedule(cb: () => void, ms: number): () => void;
}

export interface BootOptions extends UpdateConfig {
  /** Sem "pronto" nesse prazo = falha (volta para a última boa). */
  readonly readyTimeoutMs: number;
  /** Espera depois do "pronto" antes de procurar versão nova (não disputa a abertura do app). */
  readonly updateDelayMs: number;
  /** Limite para ler o estado local; IndexedDB travado não pode segurar a abertura. */
  readonly stateTimeoutMs: number;
}

export const READY_TIMEOUT_MS = 20000;
export const UPDATE_DELAY_MS = 5000;
export const STATE_TIMEOUT_MS = 3000;

export interface ShellHandle {
  readonly release: ReleaseInfo;
  readonly source: ReleaseSource;
  /** Procura versão nova agora (ignorado se já houver uma busca em andamento). */
  checkNow(): Promise<UpdateResult>;
  /** Já há versão nova baixada esperando a próxima abertura. */
  hasPendingUpdate(): boolean;
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T, host: ShellHost): Promise<T> {
  return new Promise<T>((resolve) => {
    const cancel = host.schedule(() => {
      resolve(fallback);
    }, ms);
    p.then(
      (v) => {
        cancel();
        resolve(v);
      },
      () => {
        cancel();
        resolve(fallback);
      },
    );
  });
}

/** Grava sem deixar erro de armazenamento derrubar a abertura. */
async function persist(env: ShellEnv, state: ShellState, dropped: readonly string[]) {
  try {
    await saveState(env.store, state);
    await deleteReleases(env.store, dropped);
  } catch {
    // IndexedDB indisponível: a decisão vale só nesta sessão.
  }
}

/**
 * Abertura do app pela casca:
 * 1. lê o estado local (com prazo) e escolhe a versão: em teste, última boa ou de fábrica;
 * 2. confere de novo o hash dos arquivos baixados (falhou = versão ruim, escolhe outra);
 * 3. roda e espera o "pronto". Erro de script ou prazo estourado antes disso = falha:
 *    versão em teste vira ruim; última boa volta a "em teste" (mais uma chance); recarrega;
 * 4. depois do "pronto", procura versão nova em segundo plano. Ela roda na próxima abertura.
 * A rede nunca segura a abertura.
 */
export async function bootShell(
  env: ShellEnv,
  host: ShellHost,
  opts: BootOptions,
): Promise<ShellHandle> {
  let state = await withTimeout(loadState(env.store), opts.stateTimeoutMs, EMPTY_STATE, host);

  let choice = chooseRelease(state, opts.factory, opts.shellVersion);
  const dropped = [...choice.dropped];
  let files: ReleaseFiles | null = null;
  while (choice.source !== 'factory') {
    files = await readVerifiedFiles(env.store, env.crypto, choice.release);
    if (files) break;
    dropped.push(choice.release.id);
    choice = chooseRelease(
      markBad(choice.state, choice.release.id),
      opts.factory,
      opts.shellVersion,
    );
    dropped.push(...choice.dropped);
  }
  const { release, source } = choice;
  state = choice.state;
  await persist(env, state, dropped);

  let settled = false;
  let cancelTimer: () => void = () => undefined;
  let checking: Promise<UpdateResult> | null = null;
  let pending = false;

  const checkNow = (): Promise<UpdateResult> => {
    checking ??= checkForUpdate(env, opts).then((r) => {
      if (r === 'installed') pending = true;
      checking = null;
      return r;
    });
    return checking;
  };
  const scheduleCheck = () => {
    host.schedule(() => {
      void checkNow();
    }, opts.updateDelayMs);
  };

  const onReady = () => {
    if (settled) return;
    settled = true;
    cancelTimer();
    void (async () => {
      const current = await loadState(env.store);
      const next = markReady(current, release, source);
      await persist(env, next.state, next.dropped);
      scheduleCheck();
    })();
  };

  const onFail = () => {
    if (settled) return;
    settled = true;
    cancelTimer();
    if (source === 'factory') {
      // Não há para onde voltar. Uma versão nova pode consertar: procura mesmo assim.
      scheduleCheck();
      return;
    }
    void (async () => {
      const current = await loadState(env.store);
      let next: ShellState;
      let gone: string[] = [];
      if (source === 'good') {
        // Já funcionou antes: uma falha (TV lenta, rede caindo na abertura) não condena.
        // Volta a "em teste" com uma tentativa gasta; falhando de novo, vira ruim.
        next = {
          ...current,
          good: null,
          trial: { id: release.id, attempts: MAX_TRIAL_ATTEMPTS - 1 },
        };
      } else {
        next = markBad(current, release.id);
        gone = [release.id];
      }
      await persist(env, next, gone);
      host.reload();
    })();
  };

  host.exposeBridge({
    shellVersion: opts.shellVersion,
    release: { id: release.id, source },
    ready: onReady,
  });
  host.onUncaughtError(onFail);
  cancelTimer = host.schedule(onFail, opts.readyTimeoutMs);

  try {
    await host.run(release, files);
  } catch {
    onFail();
  }

  return {
    release,
    source,
    checkNow,
    hasPendingUpdate: () => pending,
  };
}
