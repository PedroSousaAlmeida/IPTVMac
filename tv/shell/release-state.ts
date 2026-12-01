import type { ReleaseInfo, ReleaseSource } from './contract.ts';
import { compareVersions } from './version.ts';

/**
 * Estado da casca no IndexedDB e as regras puras de escolha entre versão nova, última boa e
 * de fábrica. Nada aqui faz I/O: o `boot` lê/grava o estado e chama estas funções.
 */
export interface ShellState {
  readonly format: 1;
  /** Versões baixadas e conferidas (os arquivos ficam em chaves próprias). */
  readonly installed: readonly ReleaseInfo[];
  /** Última versão baixada que sinalizou "pronto". */
  readonly good: string | null;
  /** Versões que falharam: nunca mais rodam nem são baixadas de novo. */
  readonly bad: readonly string[];
  /** Versão em teste e quantas aberturas já tentou sem sinalizar "pronto". */
  readonly trial: { readonly id: string; readonly attempts: number } | null;
  /**
   * Versão baixada que o usuário mandou rodar ("Atualizar agora"). Baixada sem esse OK fica
   * **pendente**: não roda até ser aprovada. Campo novo da casca 2; estado da casca 1 lê como null.
   */
  readonly approved: string | null;
}

/** Aberturas sem "pronto" antes de desistir (a 1ª pode ter sido o usuário fechando rápido). */
export const MAX_TRIAL_ATTEMPTS = 2;
const MAX_BAD = 20;

export const EMPTY_STATE: ShellState = {
  format: 1,
  installed: [],
  good: null,
  bad: [],
  trial: null,
  approved: null,
};

export interface Choice {
  readonly release: ReleaseInfo;
  readonly source: ReleaseSource;
  /** Estado a gravar ANTES de rodar (tentativa contada, versões ruins marcadas). */
  readonly state: ShellState;
  /** Versões descartadas nesta escolha: apagar os arquivos. */
  readonly dropped: readonly string[];
}

function compatible(
  state: ShellState,
  r: ReleaseInfo,
  factory: ReleaseInfo,
  shellVersion: number,
): boolean {
  return !state.bad.includes(r.id) && r.minShell <= shellVersion && compareVersions(r, factory) > 0;
}

/** Pode rodar: compatível e com o OK do usuário (aprovada, já boa ou já em teste). */
function runnable(state: ShellState, factory: ReleaseInfo, shellVersion: number): ReleaseInfo[] {
  return state.installed.filter(
    (r) =>
      compatible(state, r, factory, shellVersion) &&
      (r.id === state.good || r.id === state.approved || r.id === state.trial?.id),
  );
}

function newest(list: readonly ReleaseInfo[]): ReleaseInfo | undefined {
  let best: ReleaseInfo | undefined;
  for (const r of list) if (!best || compareVersions(r, best) > 0) best = r;
  return best;
}

/**
 * Escolhe o que rodar: a mais nova entre as baixadas que o usuário aprovou (não ruins,
 * compatíveis com esta casca e mais novas que a de fábrica); senão a de fábrica, que é sempre
 * confiável. Baixada e não aprovada (pendente) fica de fora até o "Atualizar agora".
 * Versão ainda não confirmada roda "em teste"; depois de `MAX_TRIAL_ATTEMPTS` aberturas sem
 * "pronto" ela vira ruim e a escolha cai para a próxima.
 */
export function chooseRelease(
  initial: ShellState,
  factory: ReleaseInfo,
  shellVersion: number,
): Choice {
  let state = initial;
  const dropped: string[] = [];
  for (;;) {
    const best = newest(runnable(state, factory, shellVersion));
    if (!best) {
      return { release: factory, source: 'factory', state: { ...state, trial: null }, dropped };
    }
    if (best.id === state.good) {
      return { release: best, source: 'good', state: { ...state, trial: null }, dropped };
    }
    const attempts = state.trial?.id === best.id ? state.trial.attempts : 0;
    if (attempts >= MAX_TRIAL_ATTEMPTS) {
      state = markBad(state, best.id);
      dropped.push(best.id);
      continue;
    }
    return {
      release: best,
      source: 'trial',
      state: { ...state, trial: { id: best.id, attempts: attempts + 1 } },
      dropped,
    };
  }
}

/** Marca como ruim e tira da lista de instaladas (os arquivos devem ser apagados). */
export function markBad(state: ShellState, id: string): ShellState {
  const bad = state.bad.includes(id) ? state.bad : [...state.bad, id].slice(-MAX_BAD);
  return {
    ...state,
    installed: state.installed.filter((r) => r.id !== id),
    good: state.good === id ? null : state.good,
    bad,
    trial: state.trial?.id === id ? null : state.trial,
    approved: state.approved === id ? null : state.approved,
  };
}

/**
 * A versão rodando sinalizou "pronto". Se for baixada, vira a última boa e as baixadas mais
 * velhas saem (ficam só ela e alguma mais nova já baixada, à espera da próxima abertura).
 */
export function markReady(
  state: ShellState,
  release: ReleaseInfo,
  source: ReleaseSource,
): { state: ShellState; dropped: string[] } {
  if (source === 'factory') {
    return { state: { ...state, trial: null }, dropped: [] };
  }
  const keep = state.installed.filter(
    (r) => r.id === release.id || compareVersions(r, release) > 0,
  );
  const dropped = state.installed.filter((r) => !keep.includes(r)).map((r) => r.id);
  return {
    state: {
      ...state,
      installed: keep,
      good: release.id,
      trial: state.trial?.id === release.id ? null : state.trial,
    },
    dropped,
  };
}

/** Vale baixar esta versão? Só se for nova, compatível, não ruim e mais nova que tudo o que há. */
export function shouldInstall(
  state: ShellState,
  candidate: ReleaseInfo,
  factory: ReleaseInfo,
  shellVersion: number,
): boolean {
  if (candidate.minShell > shellVersion) return false;
  if (state.bad.includes(candidate.id)) return false;
  if (compareVersions(candidate, factory) <= 0) return false;
  return state.installed.every((r) => compareVersions(candidate, r) > 0);
}

/**
 * Registra uma versão recém-baixada (arquivos já gravados e conferidos). Fica a nova, a última
 * boa (para o rollback) e nada mais; as outras são devolvidas para apagar.
 */
export function registerInstall(
  state: ShellState,
  release: ReleaseInfo,
): { state: ShellState; dropped: string[] } {
  const keep = state.installed.filter((r) => r.id === state.good && r.id !== release.id);
  const dropped = state.installed
    .filter((r) => !keep.includes(r) && r.id !== release.id)
    .map((r) => r.id);
  return {
    state: {
      ...state,
      installed: [...keep, release],
      trial: state.trial && dropped.includes(state.trial.id) ? null : state.trial,
      approved: state.approved !== null && dropped.includes(state.approved) ? null : state.approved,
    },
    dropped,
  };
}

/**
 * Versão baixada esperando o OK: a mais nova compatível que não é a boa, não está aprovada nem
 * em teste e é mais nova que a que está rodando.
 */
export function pendingRelease(
  state: ShellState,
  running: ReleaseInfo,
  factory: ReleaseInfo,
  shellVersion: number,
): ReleaseInfo | null {
  const waiting = state.installed.filter(
    (r) =>
      compatible(state, r, factory, shellVersion) &&
      compareVersions(r, running) > 0 &&
      r.id !== state.good &&
      r.id !== state.approved &&
      r.id !== state.trial?.id,
  );
  return newest(waiting) ?? null;
}

/** "Atualizar agora": a pendente passa a poder rodar (na próxima carga, em teste). */
export function approve(state: ShellState, id: string): ShellState {
  if (!state.installed.some((r) => r.id === id) || state.bad.includes(id)) return state;
  return { ...state, approved: id };
}

/** Lê o estado gravado com tolerância: qualquer coisa estranha vira estado vazio. */
export function parseState(v: unknown): ShellState {
  if (typeof v !== 'object' || v === null) return EMPTY_STATE;
  const o = v as Partial<Record<keyof ShellState, unknown>>;
  if (o.format !== 1 || !Array.isArray(o.installed) || !Array.isArray(o.bad)) return EMPTY_STATE;
  const installed = (o.installed as unknown[]).filter(isReleaseInfo);
  const bad = (o.bad as unknown[]).filter((x): x is string => typeof x === 'string');
  const good = typeof o.good === 'string' ? o.good : null;
  const t = o.trial as { id?: unknown; attempts?: unknown } | null | undefined;
  const trial =
    t && typeof t.id === 'string' && typeof t.attempts === 'number'
      ? { id: t.id, attempts: t.attempts }
      : null;
  // Casca 1 não gravava `approved`: o que já estava em teste segue; o resto passa a perguntar.
  const approved = typeof o.approved === 'string' ? o.approved : null;
  return { format: 1, installed, good, bad, trial, approved };
}

function isReleaseInfo(v: unknown): v is ReleaseInfo {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Partial<Record<keyof ReleaseInfo, unknown>>;
  return (
    typeof r.id === 'string' &&
    typeof r.version === 'string' &&
    typeof r.build === 'number' &&
    typeof r.minShell === 'number' &&
    Array.isArray(r.scripts) &&
    Array.isArray(r.styles) &&
    Array.isArray(r.files)
  );
}
