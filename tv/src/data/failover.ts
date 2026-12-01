import { XtreamError } from '../api/errors';

/**
 * Failover de listas: regras puras (sem rede, sem relógio global), iguais às do app do Mac
 * (`Failover` em `Sources/IPTVMac/Services/SavedLists.swift`). Ver docs/DECISOES.md.
 */

/** Consulta leve (`player_api.php` sem action): timeout curto, várias listas em fila. */
export const PROBE_TIMEOUT_MS = 8_000;
/** Falhas de catálogo seguidas disparam no máximo uma consulta a cada 20 s. */
export const MIN_CHECK_INTERVAL_MS = 20_000;
/** Durante o failover, a preferida é testada de novo a cada 10 min (nunca volta sozinha). */
export const PREFERRED_RECHECK_MS = 10 * 60_000;
/** Listas testadas ao mesmo tempo. */
export const MAX_CONCURRENT_PROBES = 3;

/**
 * Erros que indicam que a lista caiu (vale trocar): rede, timeout, 5xx, resposta estranha, login
 * recusado, conta expirada/inativa. Cancelamento não conta. Sem internet nenhuma lista responde e
 * `firstAvailable` devolve null: o app fica na atual, com o cache.
 */
export function shouldFailOver(error: unknown): boolean {
  if (!(error instanceof XtreamError)) return true;
  return error.code !== 'aborted';
}

/** Ordem para testar quando `failingId` caiu: todas as outras, na ordem das listas. */
export function failoverCandidates<T extends { id: string }>(
  lists: readonly T[],
  failingId: string | null,
): T[] {
  return lists.filter((l) => l.id !== failingId);
}

/** Resultado da consulta de uma lista: `true` = conta válida. Nunca lança. */
export type Probe<T> = (list: T, signal: AbortSignal) => Promise<boolean>;

/**
 * Testa as listas em paralelo (no máximo `maxConcurrent` por vez) e devolve a primeira **na ordem
 * dada** (não a mais rápida) com conta válida. Para assim que o resultado está decidido: as que
 * faltam são canceladas. null: nenhuma respondeu (ou `signal` cancelou).
 */
export function firstAvailable<T>(
  candidates: readonly T[],
  probe: Probe<T>,
  options: { maxConcurrent?: number; signal?: AbortSignal } = {},
): Promise<T | null> {
  const max = Math.max(1, options.maxConcurrent ?? MAX_CONCURRENT_PROBES);
  const outer = options.signal;
  return new Promise<T | null>((resolve) => {
    if (candidates.length === 0 || outer?.aborted) {
      resolve(null);
      return;
    }
    const results: (boolean | undefined)[] = [];
    const controllers: AbortController[] = [];
    let next = 0;
    let decidedUpTo = 0;
    let done = false;

    const finish = (value: T | null) => {
      if (done) return;
      done = true;
      outer?.removeEventListener('abort', onAbort);
      for (const c of controllers) c.abort();
      resolve(value);
    };
    const onAbort = () => {
      finish(null);
    };
    outer?.addEventListener('abort', onAbort);

    const launch = () => {
      if (done || next >= candidates.length) return;
      const i = next++;
      const candidate = candidates[i] as T;
      const controller = new AbortController();
      controllers.push(controller);
      probe(candidate, controller.signal)
        .catch(() => false)
        .then(
          (ok) => {
            if (done) return;
            results[i] = ok;
            // Anda pela ordem: a primeira ok, com todas as anteriores já falhadas, ganha.
            while (decidedUpTo < candidates.length && results[decidedUpTo] !== undefined) {
              if (results[decidedUpTo]) {
                finish(candidates[decidedUpTo] as T);
                return;
              }
              decidedUpTo++;
            }
            if (decidedUpTo >= candidates.length) {
              finish(null);
              return;
            }
            launch();
          },
          () => undefined,
        );
    };
    for (let k = 0; k < max; k++) launch();
  });
}

/** Limita as consultas disparadas por falha de catálogo (relógio injetado). */
export class CheckThrottle {
  private last = -Infinity;
  private readonly now: () => number;
  private readonly interval: number;

  constructor(now: () => number, interval: number = MIN_CHECK_INTERVAL_MS) {
    this.now = now;
    this.interval = interval;
  }

  /** true (e marca a hora) se já passou o intervalo desde a última consulta liberada. */
  tryAcquire(): boolean {
    const t = this.now();
    if (t - this.last < this.interval) return false;
    this.last = t;
    return true;
  }

  reset(): void {
    this.last = -Infinity;
  }
}

/** Aviso "Lista X indisponível, usando Y" (ids; os nomes vêm das listas na hora de mostrar). */
export interface FailoverNotice {
  /** A que caiu. */
  unavailableId: string;
  /** A que está em uso agora. */
  usingId: string;
  /** A escolhida pelo usuário ("Voltar para X"). */
  preferredId: string;
  /** A preferida respondeu de novo num teste periódico (o app não volta sozinho). */
  preferredIsBack: boolean;
  /** Fechado pelo usuário; reaparece se a preferida voltar. */
  hidden: boolean;
}

/** Texto do aviso, pronto para a tela (TV e Windows usam o mesmo). */
export function noticeText(
  notice: FailoverNotice,
  nameOf: (id: string) => string | undefined,
): { message: string; action: string } {
  const unavailable = nameOf(notice.unavailableId) ?? 'atual';
  const using = nameOf(notice.usingId) ?? 'outra';
  const preferred = nameOf(notice.preferredId) ?? 'a preferida';
  return {
    message: notice.preferredIsBack
      ? `A lista ${preferred} voltou. Usando ${using}.`
      : `Lista ${unavailable} indisponível, usando ${using}.`,
    action: `Voltar para ${preferred}`,
  };
}

/**
 * Nenhuma lista respondeu: com internet, as listas caíram ("Nenhuma das suas listas respondeu",
 * com "Tentar de novo" e "Minhas listas"); sem internet, só "Sem internet" (o app segue com o cache).
 */
export type OutageKind = 'noneResponded' | 'offline';

export function outageKind(online: boolean): OutageKind {
  return online ? 'noneResponded' : 'offline';
}

/** Textos da tela/aviso (TV e Windows usam os mesmos). */
export function outageText(kind: OutageKind): { title: string; text: string } {
  return kind === 'offline'
    ? {
        title: 'Sem internet',
        text: 'Verifique o Wi-Fi ou o cabo de rede. Enquanto isso, o app mostra o catálogo salvo.',
      }
    : {
        title: 'Nenhuma das suas listas respondeu',
        text: 'Os servidores podem estar fora do ar. Tente de novo em instantes ou confira suas listas.',
      };
}

/** "Tentar de novo": todas as listas, a preferida primeiro e depois as outras na ordem. */
export function preferredFirst<T extends { id: string }>(
  lists: readonly T[],
  preferredId: string | null,
): T[] {
  const preferred = lists.filter((l) => l.id === preferredId);
  return [...preferred, ...lists.filter((l) => l.id !== preferredId)];
}
