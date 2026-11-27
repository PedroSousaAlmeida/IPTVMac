import { isRecord } from '../api/flex';
import type { KeyValueStore } from './kv-store';
import { Observable } from './observable';

/** O que tem progresso: filme ou episódio (série é agrupada pelos episódios). */
export type ProgressKind = 'movie' | 'episode';
export type FavoriteKind = 'movie' | 'series' | 'live';
export type ShelfKind = 'movie' | 'series';

export interface Progress {
  kind: ProgressKind;
  id: number;
  /** Só episódio. */
  seriesId?: number;
  title: string;
  posterUrl?: string;
  /** segundos */
  position: number;
  /** segundos (0 = desconhecida) */
  duration: number;
  watched: boolean;
  /** ms */
  updatedAt: number;
}

export interface SaveProgressInput {
  kind: ProgressKind;
  id: number;
  seriesId?: number;
  title?: string;
  posterUrl?: string;
  position: number;
  duration: number;
}

export interface UserData {
  progress: Readonly<Record<string, Progress>>;
  favorites: Readonly<Record<FavoriteKind, readonly number[]>>;
  /** `movie:<id>` / `series:<id>` → ms em que saiu de "Assistidos recentemente". */
  hidden: Readonly<Record<string, number>>;
  lastChannel?: number;
  /** Canais assistidos, mais recente primeiro (até 20). */
  recentChannels: readonly number[];
}

export interface UserDataState extends UserData {
  /** Conta carregada (null sem conta ou carregando). */
  accountKey: string | null;
  loaded: boolean;
}

/** Visto a partir de 92% (créditos de fora). */
export const WATCHED_THRESHOLD = 0.92;
/** Só oferece retomar depois de 60 s. */
export const MIN_RESUME_SECONDS = 60;
export const RECENT_LIMIT = 200;
const MAX_PROGRESS = 3000;
const MAX_SECONDS = 360_000;
const DATA_VERSION = 1;

const MAX_RECENT_CHANNELS = 20;

const EMPTY: UserData = {
  progress: {},
  favorites: { movie: [], series: [], live: [] },
  hidden: {},
  recentChannels: [],
};

export function progressKey(kind: ProgressKind, id: number): string {
  return `${kind}:${id}`;
}

/** Vale oferecer "Continuar de mm:ss"? */
export function shouldResume(p: Pick<Progress, 'position' | 'duration' | 'watched'>): boolean {
  if (p.watched || p.position < MIN_RESUME_SECONDS) return false;
  return p.duration <= 0 || p.position < p.duration * WATCHED_THRESHOLD;
}

/** Posição para começar a tocar (0 = do começo). */
export function resumePosition(p: Progress | null | undefined): number {
  return p && shouldResume(p) ? p.position : 0;
}

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

function readProgress(value: unknown): Progress | null {
  if (!isRecord(value)) return null;
  const v = value;
  if (v.kind !== 'movie' && v.kind !== 'episode') return null;
  if (!finite(v.id) || !finite(v.position) || !finite(v.duration) || !finite(v.updatedAt))
    return null;
  const p: Progress = {
    kind: v.kind,
    id: v.id,
    title: typeof v.title === 'string' ? v.title : '',
    position: v.position,
    duration: v.duration,
    watched: v.watched === true,
    updatedAt: v.updatedAt,
  };
  if (finite(v.seriesId)) p.seriesId = v.seriesId;
  if (typeof v.posterUrl === 'string') p.posterUrl = v.posterUrl;
  return p;
}

function readIds(value: unknown): number[] {
  return Array.isArray(value) ? (value as unknown[]).filter(finite) : [];
}

/** Lê o que veio do IndexedDB sem confiar no formato. */
export function readUserData(value: unknown): UserData {
  if (!isRecord(value)) return EMPTY;
  const v = value;
  if (v.v !== DATA_VERSION) return EMPTY;
  const progress: Record<string, Progress> = {};
  if (isRecord(v.progress)) {
    const raw = v.progress;
    for (const key of Object.keys(raw)) {
      const p = readProgress(raw[key]);
      if (p) progress[progressKey(p.kind, p.id)] = p;
    }
  }
  const fav = isRecord(v.favorites) ? v.favorites : {};
  const hidden: Record<string, number> = {};
  if (isRecord(v.hidden)) {
    const raw = v.hidden;
    for (const key of Object.keys(raw)) {
      const t = raw[key];
      if (finite(t)) hidden[key] = t;
    }
  }
  const data: UserData = {
    progress,
    favorites: { movie: readIds(fav.movie), series: readIds(fav.series), live: readIds(fav.live) },
    hidden,
    recentChannels: readIds(v.recentChannels).slice(0, MAX_RECENT_CHANNELS),
  };
  if (finite(v.lastChannel)) data.lastChannel = v.lastChannel;
  return data;
}

function byRecent(a: Progress, b: Progress): number {
  return b.updatedAt - a.updatedAt;
}

/** Um item por série (o episódio mais recente), mais recente primeiro. */
function groupBySeries(list: Progress[]): Progress[] {
  const seen = new Set<number>();
  const out: Progress[] = [];
  for (const p of list.sort(byRecent)) {
    const sid = p.seriesId ?? -p.id;
    if (seen.has(sid)) continue;
    seen.add(sid);
    out.push(p);
  }
  return out;
}

/** Continuar assistindo: filmes/episódios começados e não terminados. Série: um item por série. */
export function selectContinueWatching(
  data: Pick<UserData, 'progress'>,
  kind: ShelfKind,
): Progress[] {
  const wanted: ProgressKind = kind === 'movie' ? 'movie' : 'episode';
  const list = Object.keys(data.progress)
    .map((k) => data.progress[k])
    .filter((p): p is Progress => !!p && p.kind === wanted && shouldResume(p));
  return kind === 'movie' ? list.sort(byRecent) : groupBySeries(list);
}

/** Assistidos recentemente (inclui os vistos), menos os escondidos depois do último play. */
export function selectRecent(
  data: Pick<UserData, 'progress' | 'hidden'>,
  kind: ShelfKind,
  limit = RECENT_LIMIT,
): Progress[] {
  const wanted: ProgressKind = kind === 'movie' ? 'movie' : 'episode';
  const list = Object.keys(data.progress)
    .map((k) => data.progress[k])
    .filter((p): p is Progress => !!p && p.kind === wanted && (p.watched || p.position > 0));
  const grouped = kind === 'movie' ? list.sort(byRecent) : groupBySeries(list);
  return grouped
    .filter((p) => {
      const hiddenAt = data.hidden[`${kind}:${kind === 'movie' ? p.id : (p.seriesId ?? p.id)}`];
      return hiddenAt === undefined || p.updatedAt > hiddenAt;
    })
    .slice(0, limit);
}

/**
 * Último episódio tocado ou marcado como visto de uma série, direto do progresso: ignora
 * "Remover dos recentes" e o limite de RECENT_LIMIT (esconder da lista não muda o próximo episódio).
 */
export function selectLastEpisode(data: UserData, seriesId: number): Progress | null {
  let best: Progress | null = null;
  for (const key of Object.keys(data.progress)) {
    const p = data.progress[key];
    if (!p || p.kind !== 'episode' || p.seriesId !== seriesId) continue;
    if (!p.watched && p.position <= 0) continue;
    if (!best || p.updatedAt > best.updatedAt) best = p;
  }
  return best;
}

/**
 * Histórico, favoritos e último canal da conta atual, no IndexedDB (uma chave por conta).
 * Snapshot imutável para `useSyncExternalStore`; gravação agrupada (debounce) para não escrever a
 * cada atualização de posição do player.
 */
export class UserDataStore extends Observable<UserDataState> {
  private readonly kv: KeyValueStore;
  private readonly now: () => number;
  private readonly saveDelayMs: number;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private loadToken = 0;
  /** Mudanças feitas enquanto a conta ainda carrega do IndexedDB: aplicadas ao terminar. */
  private pending: ((s: UserDataState) => UserDataState)[] = [];
  /** Última operação na fila de cada chave (`user:<conta>`). */
  private readonly writes = new Map<string, Promise<void>>();

  constructor(kv: KeyValueStore, options: { now?: () => number; saveDelayMs?: number } = {}) {
    super({ ...EMPTY, accountKey: null, loaded: false });
    this.kv = kv;
    this.now = options.now ?? Date.now;
    this.saveDelayMs = options.saveDelayMs ?? 1000;
  }

  private storageKey(account: string): string {
    return `user:${account}`;
  }

  /**
   * Troca de conta. Tudo antes do primeiro `await` é síncrono: o estado da anterior some na hora
   * (a tela da lista nova nunca lê nem grava dados da antiga) e o pendente dela entra na fila de
   * gravação com o snapshot dela. A leitura da nova espera a fila da mesma chave.
   */
  async setAccount(account: string | null): Promise<void> {
    const previous = this.getSnapshot();
    if (account === previous.accountKey) return;
    const token = ++this.loadToken;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      void this.persist(previous);
    }
    this.pending = [];
    this.setState({ ...EMPTY, accountKey: account, loaded: account === null });
    if (!account) return;
    const key = this.storageKey(account);
    await this.writes.get(key);
    const data = await this.kv
      .get(key)
      .then(readUserData)
      .catch(() => EMPTY);
    if (token !== this.loadToken) return;
    let next: UserDataState = { ...data, accountKey: account, loaded: true };
    const pending = this.pending;
    this.pending = [];
    for (const change of pending) next = change(next);
    this.setState(next);
    if (pending.length > 0) this.scheduleSave();
  }

  /** Gravações e exclusões da mesma chave, uma de cada vez e na ordem em que foram pedidas. */
  private enqueue(key: string, op: () => Promise<void>): Promise<void> {
    const run = (this.writes.get(key) ?? Promise.resolve()).then(op).catch(() => undefined);
    this.writes.set(key, run);
    void run.then(() => {
      if (this.writes.get(key) === run) this.writes.delete(key);
    });
    return run;
  }

  private update(change: (s: UserDataState) => UserDataState): void {
    const s = this.getSnapshot();
    if (!s.accountKey) return;
    if (!s.loaded) {
      this.pending.push(change);
      return;
    }
    this.setState(change(s));
    this.scheduleSave();
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.persist();
    }, this.saveDelayMs);
  }

  /**
   * Apaga do IndexedDB o histórico/favoritos de uma conta. Se for a carregada agora, descarta
   * também o que ainda não foi gravado (senão a gravação agrupada recriaria a chave).
   */
  async deleteAccount(account: string): Promise<void> {
    if (this.getSnapshot().accountKey === account) {
      if (this.saveTimer) clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.pending = [];
    }
    // Na fila: uma gravação desta conta já em voo (troca de lista) não recria a chave depois.
    const key = this.storageKey(account);
    await this.enqueue(key, () => this.kv.del(key));
  }

  /** Grava já (ao sair do player, ao esconder o app). */
  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      await this.persist();
      return;
    }
    const { accountKey } = this.getSnapshot();
    if (accountKey) await this.writes.get(this.storageKey(accountKey));
  }

  /** Enfileira a gravação do snapshot (capturado agora, síncrono). */
  private persist(s: UserDataState = this.getSnapshot()): Promise<void> {
    if (!s.accountKey || !s.loaded) return Promise.resolve();
    const payload = {
      v: DATA_VERSION,
      progress: s.progress,
      favorites: s.favorites,
      hidden: s.hidden,
      lastChannel: s.lastChannel,
      recentChannels: s.recentChannels,
    };
    const key = this.storageKey(s.accountKey);
    return this.enqueue(key, () => this.kv.set(key, payload));
  }

  readonly getProgress = (kind: ProgressKind, id: number): Progress | null =>
    this.getSnapshot().progress[progressKey(kind, id)] ?? null;

  /** Chamado pelo player (a cada ~10 s, ao pausar e ao sair). Visto a partir de 92%. */
  readonly saveProgress = (input: SaveProgressInput): void => {
    const { position, duration } = input;
    if (!finite(position) || !finite(duration) || position < 0 || duration < 0) return;
    if (position > MAX_SECONDS || duration > MAX_SECONDS) return;
    this.update((s) => {
      const key = progressKey(input.kind, input.id);
      const previous = s.progress[key];
      const reachedEnd = duration > 0 && position >= duration * WATCHED_THRESHOLD;
      const p: Progress = {
        kind: input.kind,
        id: input.id,
        title: input.title ?? previous?.title ?? '',
        position,
        duration: duration || previous?.duration || 0,
        // Rever o começo nunca desmarca o "visto".
        watched: reachedEnd || (previous?.watched ?? false),
        updatedAt: this.now(),
      };
      const seriesId = input.seriesId ?? previous?.seriesId;
      if (seriesId !== undefined) p.seriesId = seriesId;
      const poster = input.posterUrl ?? previous?.posterUrl;
      if (poster) p.posterUrl = poster;
      return { ...s, progress: prune({ ...s.progress, [key]: p }) };
    });
  };

  readonly setWatched = (
    input: Omit<SaveProgressInput, 'position' | 'duration'>,
    watched: boolean,
  ): void => {
    this.update((s) => {
      const key = progressKey(input.kind, input.id);
      const previous = s.progress[key];
      if (!watched) {
        if (!previous) return s;
        const progress: Record<string, Progress> = {};
        for (const k of Object.keys(s.progress)) {
          const value = s.progress[k];
          if (k !== key && value) progress[k] = value;
        }
        return { ...s, progress };
      }
      const p: Progress = {
        kind: input.kind,
        id: input.id,
        title: input.title ?? previous?.title ?? '',
        position: 0,
        duration: previous?.duration ?? 0,
        watched: true,
        updatedAt: this.now(),
      };
      const seriesId = input.seriesId ?? previous?.seriesId;
      if (seriesId !== undefined) p.seriesId = seriesId;
      const poster = input.posterUrl ?? previous?.posterUrl;
      if (poster) p.posterUrl = poster;
      return { ...s, progress: prune({ ...s.progress, [key]: p }) };
    });
  };

  /** Esconde de "Assistidos recentemente" sem apagar progresso nem "visto". */
  readonly removeFromRecent = (kind: ShelfKind, id: number): void => {
    this.update((s) => ({ ...s, hidden: { ...s.hidden, [`${kind}:${id}`]: this.now() } }));
  };

  readonly isFavorite = (kind: FavoriteKind, id: number): boolean =>
    this.getSnapshot().favorites[kind].includes(id);

  readonly toggleFavorite = (kind: FavoriteKind, id: number): void => {
    this.update((s) => {
      const list = s.favorites[kind];
      const next = list.includes(id) ? list.filter((x) => x !== id) : [id, ...list];
      return { ...s, favorites: { ...s.favorites, [kind]: next } };
    });
  };

  /** Último canal (abre nele) e lista de canais recentes. */
  readonly setLastChannel = (id: number | null): void => {
    this.update((s) => {
      const next: UserDataState = { ...s };
      if (id === null) {
        delete next.lastChannel;
        return next;
      }
      next.lastChannel = id;
      next.recentChannels = [id, ...s.recentChannels.filter((x) => x !== id)].slice(
        0,
        MAX_RECENT_CHANNELS,
      );
      return next;
    });
  };

  readonly continueWatching = (kind: ShelfKind): Progress[] =>
    selectContinueWatching(this.getSnapshot(), kind);

  readonly recent = (kind: ShelfKind, limit?: number): Progress[] =>
    selectRecent(this.getSnapshot(), kind, limit);
}

/** Mantém no máximo MAX_PROGRESS entradas (saem as mais antigas). */
function prune(progress: Record<string, Progress>): Record<string, Progress> {
  const keys = Object.keys(progress);
  if (keys.length <= MAX_PROGRESS) return progress;
  const keep = keys
    .map((k) => progress[k])
    .filter((p): p is Progress => !!p)
    .sort(byRecent)
    .slice(0, MAX_PROGRESS);
  const out: Record<string, Progress> = {};
  for (const p of keep) out[progressKey(p.kind, p.id)] = p;
  return out;
}
