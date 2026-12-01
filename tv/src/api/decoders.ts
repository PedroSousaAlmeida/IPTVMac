import { decodeEpgText } from './epg-text';
import {
  firstImage,
  firstOf,
  flexBool,
  flexInt,
  flexNumber,
  flexString,
  httpUrl,
  idString,
  imageUrl,
  isRecord,
  rating10,
  safeExt,
  secondsFromDuration,
  text,
  trailerUrl,
  unixToMs,
  validSeconds,
  yearIn,
  type JsonRecord,
} from './flex';
import type {
  AccountInfo,
  Category,
  EpgEntry,
  Episode,
  LiveChannel,
  Movie,
  MovieInfo,
  Season,
  Series,
  SeriesInfo,
} from './types';

/** Array tolerante: item que não decodifica é descartado, não derruba a lista. Não-array → []. */
export function decodeList<T>(value: unknown, decode: (item: JsonRecord) => T | undefined): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const item of value as unknown[]) {
    if (!isRecord(item)) continue;
    const decoded = decode(item);
    if (decoded !== undefined) out.push(decoded);
  }
  return out;
}

function name(value: unknown, fallback: string): string {
  const s = flexString(value)?.trim();
  return s ? s : fallback;
}

/** Remove chaves `undefined` (o objeto fica menor no IndexedDB e igualável nos testes). */
function compact<T extends object>(obj: T): T {
  const out: Partial<T> = {};
  for (const key of Object.keys(obj) as (keyof T)[]) {
    if (obj[key] !== undefined) out[key] = obj[key];
  }
  return out as T;
}

export function decodeCategory(o: JsonRecord): Category | undefined {
  const id = idString(o.category_id);
  if (id === undefined) return undefined;
  return { id, name: name(o.category_name, 'Sem nome') };
}

/** `get_vod_streams`. Só `stream_id` é obrigatório. */
export function decodeMovie(o: JsonRecord): Movie | undefined {
  const id = flexInt(o.stream_id);
  if (id === undefined) return undefined;
  return compact({
    id,
    name: name(o.name, 'Sem título'),
    posterUrl: imageUrl(o.stream_icon),
    rating: rating10(o.rating) ?? doubled(o.rating_5based),
    added: unixToMs(o.added),
    categoryId: idString(o.category_id),
    ext: safeExt(o.container_extension) ?? 'mp4',
    // Alguns painéis mandam o gênero na lista de filmes (o app de Windows filtra por ele).
    genre: text(o.genre),
  });
}

function doubled(value: unknown): number | undefined {
  const n = flexNumber(value);
  return n !== undefined && n > 0 ? Math.min(n * 2, 10) : undefined;
}

/** `get_series`. Só `series_id` é obrigatório. */
export function decodeSeries(o: JsonRecord): Series | undefined {
  const id = flexInt(o.series_id);
  if (id === undefined) return undefined;
  return compact({
    id,
    name: name(o.name, 'Sem título'),
    posterUrl: imageUrl(o.cover),
    rating: rating10(o.rating) ?? doubled(o.rating_5based),
    added: unixToMs(o.last_modified),
    categoryId: idString(o.category_id),
    plot: text(o.plot),
    genre: text(o.genre),
    year: firstOf(o, ['releaseDate', 'release_date', 'year'], yearIn),
    backdropUrl: firstImage(o.backdrop_path),
  });
}

/** `get_live_streams`. Só `stream_id` é obrigatório. */
export function decodeLiveChannel(o: JsonRecord): LiveChannel | undefined {
  const id = flexInt(o.stream_id);
  if (id === undefined) return undefined;
  const num = flexInt(o.num);
  return compact({
    id,
    number: num !== undefined && num >= 1 && num <= 999_999 ? num : undefined,
    name: name(o.name, 'Canal sem nome'),
    logoUrl: httpUrl(o.stream_icon),
    categoryId: idString(o.category_id),
    epgId: idString(o.epg_channel_id),
    hasArchive: flexBool(o.tv_archive) ?? false,
  });
}

/** Objeto de detalhes (`info` do `get_vod_info`/`get_series_info`). Tudo opcional. */
export function decodeMovieInfo(value: unknown): MovieInfo {
  if (!isRecord(value)) return {};
  const o = value;
  const releaseKeys = ['releasedate', 'release_date', 'releaseDate', 'year'] as const;
  const durationSecs =
    validSeconds(flexNumber(o.duration_secs)) ??
    secondsFromDuration(o.duration) ??
    validSeconds(mul60(firstRunTime(o.episode_run_time)));
  return compact({
    plot: text(o.plot) ?? text(o.description),
    cast: text(o.cast) ?? text(o.actors),
    director: text(o.director),
    genre: text(o.genre),
    releaseDate: firstOf(o, releaseKeys, text),
    year: firstOf(o, releaseKeys, yearIn),
    durationSecs,
    rating: rating10(o.rating),
    backdropUrl: firstImage(o.backdrop_path),
    coverUrl: firstOf(o, ['cover_big', 'movie_image', 'cover'], (v) => imageUrl(v)),
    trailerUrl: trailerUrl(o.youtube_trailer),
  });
}

function firstRunTime(value: unknown): number | undefined {
  return Array.isArray(value) ? flexNumber(value[0]) : flexNumber(value);
}

function mul60(n: number | undefined): number | undefined {
  return n === undefined ? undefined : n * 60;
}

/** `get_vod_info`: `{info: {...}}`; `info: []`, `null` ou `[]` no topo viram `{}`. */
export function decodeVodInfoResponse(value: unknown): MovieInfo {
  return isRecord(value) ? decodeMovieInfo(value.info) : {};
}

const EPISODE_TAG = /[Ss]\d{1,3}\s*[EeXx]\s*\d{1,4}/;

/** Tira o prefixo "Série - S01E03 - " que muitos provedores repetem. */
export function cleanEpisodeTitle(raw: string | undefined, number: number): string {
  const fallback = `Episódio ${number}`;
  const t = raw?.trim();
  if (!t) return fallback;
  const m = EPISODE_TAG.exec(t);
  if (!m) return t;
  const after = t.slice(m.index + m[0].length).replace(/^[\s\-–—:|.]+/, '');
  return after ? after.trim() : fallback;
}

function decodeEpisode(o: JsonRecord, fallbackSeason: number | undefined): Episode | undefined {
  const id = flexInt(o.id);
  if (id === undefined) return undefined;
  const season = flexInt(o.season) ?? fallbackSeason ?? 1;
  if (season < 0 || season > 999) return undefined;
  const rawNum = flexInt(o.episode_num);
  const episode = rawNum !== undefined && rawNum >= 0 && rawNum <= 99_999 ? rawNum : 0;
  const info = isRecord(o.info) ? o.info : {};
  return compact({
    id,
    season,
    episode,
    title: cleanEpisodeTitle(text(o.title), episode),
    ext: safeExt(o.container_extension) ?? 'mp4',
    durationSecs:
      validSeconds(flexNumber(info.duration_secs)) ?? secondsFromDuration(info.duration),
    plot: text(info.plot) ?? text(info.description),
    thumbUrl: firstOf(info, ['movie_image', 'cover_big', 'cover'], (v) => imageUrl(v, 'w300')),
    rating: rating10(info.rating),
  });
}

/** Lista de uma temporada: array (o normal) ou objeto `{"0": {...}}` (array PHP com chaves). */
function episodeItems(value: unknown): unknown[] {
  if (Array.isArray(value)) return value as unknown[];
  if (isRecord(value)) {
    return Object.keys(value)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((k) => value[k]);
  }
  return [];
}

function collect(items: unknown[], fallbackSeason: number | undefined, out: Episode[]): void {
  for (const item of items) {
    if (!isRecord(item)) continue;
    const ep = decodeEpisode(item, fallbackSeason);
    if (ep) out.push(ep);
  }
}

function seasonName(raw: string | undefined, number: number): string {
  const fallback = number === 0 ? 'Especiais' : `Temporada ${number}`;
  if (!raw) return fallback;
  const key = raw.toLowerCase();
  if (key.startsWith('season') || key.startsWith('temporada') || /^\d+$/.test(key)) return fallback;
  return raw;
}

/** `get_series_info`: episódios em dicionário `{"1": [...]}`, array de arrays ou array plano. */
export function decodeSeriesInfo(value: unknown): SeriesInfo {
  if (!isRecord(value)) return { info: {}, seasons: [], episodes: [] };
  const info = decodeMovieInfo(value.info);

  const meta = new Map<number, { name?: string; coverUrl?: string }>();
  if (Array.isArray(value.seasons)) {
    for (const s of value.seasons as unknown[]) {
      if (!isRecord(s)) continue;
      const n = flexInt(s.season_number);
      if (n === undefined || meta.has(n)) continue;
      meta.set(
        n,
        compact({
          name: text(s.name),
          coverUrl: firstOf(s, ['cover_big', 'cover'], (v) => imageUrl(v)),
        }),
      );
    }
  }

  const raw = value.episodes;
  const all: Episode[] = [];
  if (isRecord(raw)) {
    for (const key of Object.keys(raw)) {
      collect(episodeItems(raw[key]), flexInt(key), all);
    }
  } else if (Array.isArray(raw)) {
    const list = raw as unknown[];
    if (list.some((x) => Array.isArray(x))) {
      list.forEach((x, i) => {
        collect(episodeItems(x), i + 1, all);
      });
    } else {
      collect(list, undefined, all);
    }
  }

  const seen = new Set<number>();
  const episodes = all
    .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
    .sort((a, b) => {
      if (a.season !== b.season) {
        if (a.season === 0) return 1;
        if (b.season === 0) return -1;
        return a.season - b.season;
      }
      return a.episode !== b.episode ? a.episode - b.episode : a.id - b.id;
    });

  const seasons: Season[] = [];
  for (const ep of episodes) {
    const last = seasons[seasons.length - 1];
    if (last?.number === ep.season) continue;
    const m = meta.get(ep.season);
    seasons.push(
      compact({ number: ep.season, name: seasonName(m?.name, ep.season), coverUrl: m?.coverUrl }),
    );
  }
  return { info, seasons, episodes };
}

const TEXT_DATE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/;

/** Data do guia: prefere timestamp unix; cai para "yyyy-MM-dd HH:mm:ss" (tratado como UTC). */
function epgDate(timestamp: unknown, textValue: unknown): number | undefined {
  const ms = unixToMs(timestamp);
  if (ms !== undefined) return ms;
  const s = text(textValue);
  const m = s ? TEXT_DATE.exec(s) : null;
  if (!m) return undefined;
  const [, y, mo, d, h, mi, se] = m.map(Number);
  if (y === undefined || mo === undefined || d === undefined) return undefined;
  const t = Date.UTC(y, mo - 1, d, h ?? 0, mi ?? 0, se ?? 0);
  return Number.isFinite(t) ? t : undefined;
}

function decodeEpgListing(o: JsonRecord): EpgEntry | undefined {
  const start = epgDate(o.start_timestamp, o.start);
  const end = epgDate(o.stop_timestamp, o.end);
  if (start === undefined || end === undefined || end <= start || end - start >= 7 * 86_400_000) {
    return undefined;
  }
  const title = text(o.title);
  const description = text(o.description);
  return compact({
    title: (title && decodeEpgText(title)) || 'Sem título',
    description: (description && decodeEpgText(description)) || undefined,
    start,
    end,
  });
}

/** `get_short_epg`: `{epg_listings: [...]}`; lista vazia para `[]`, `null` ou dicionário estranho. */
export function decodeShortEpg(value: unknown): EpgEntry[] {
  if (!isRecord(value)) return [];
  const raw = value.epg_listings;
  const items: unknown[] = Array.isArray(raw)
    ? (raw as unknown[])
    : isRecord(raw)
      ? Object.keys(raw).map((k) => raw[k])
      : [];
  const seen = new Set<number>();
  return decodeList(items, decodeEpgListing)
    .sort((a, b) => a.start - b.start)
    .filter((e) => (seen.has(e.start) ? false : (seen.add(e.start), true)));
}

/** O que passa agora e o próximo (o primeiro que começa depois de `now`; grades se sobrepõem). */
export function nowNext(
  entries: readonly EpgEntry[],
  now: number,
): { now?: EpgEntry; next?: EpgEntry } {
  let current: EpgEntry | undefined;
  let next: EpgEntry | undefined;
  for (const e of entries) {
    if (e.start <= now && now < e.end && (!current || e.start > current.start)) current = e;
  }
  for (const e of entries) {
    if (e.start > now && e !== current && (!next || e.start < next.start)) next = e;
  }
  return compact({ now: current, next });
}

export interface AuthResponse {
  auth: boolean;
  account: AccountInfo;
}

function count(value: unknown): number | undefined {
  const n = flexInt(value);
  return n !== undefined && n >= 0 && n <= 100_000 ? n : undefined;
}

/** Resposta do login (`player_api.php` sem action). `user_info: []` em login inválido. */
export function decodeAuth(value: unknown): AuthResponse | undefined {
  if (!isRecord(value)) return undefined;
  const info = value.user_info;
  if (!isRecord(info)) return Array.isArray(info) ? { auth: false, account: {} } : undefined;
  return {
    auth: flexBool(info.auth) ?? false,
    account: compact({
      status: text(info.status),
      expiresAt: unixToMs(info.exp_date),
      isTrial: flexBool(info.is_trial),
      activeConnections: count(info.active_cons),
      maxConnections: count(info.max_connections),
    }),
  };
}
