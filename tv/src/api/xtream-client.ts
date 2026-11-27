import {
  decodeAuth,
  decodeCategory,
  decodeList,
  decodeLiveChannel,
  decodeMovie,
  decodeSeries,
  decodeSeriesInfo,
  decodeShortEpg,
  decodeVodInfoResponse,
} from './decoders';
import { XtreamError } from './errors';
import { baseUrl } from './stream-url';
import { getJson, type FetchFn } from './transport';
import type {
  AccountInfo,
  Category,
  Credentials,
  EpgEntry,
  LiveChannel,
  Movie,
  MovieInfo,
  Series,
  SeriesInfo,
} from './types';

export interface ClientOptions {
  fetchFn?: FetchFn;
  timeoutMs?: number;
  /** Força (des)ligar o proxy de desenvolvimento; padrão `import.meta.env.DEV`. */
  dev?: boolean;
}

/** Catálogos completos (21k filmes ≈ 7 MB) levam mais que uma chamada comum. */
const CATALOG_TIMEOUT_MS = 90_000;

/** URL da `player_api.php`. Contém a senha: nunca logar. */
export function apiUrl(creds: Credentials, action?: string, extra: Record<string, string> = {}) {
  const params = new URLSearchParams();
  params.set('username', creds.username);
  params.set('password', creds.password);
  if (action) params.set('action', action);
  for (const key of Object.keys(extra)) {
    const value = extra[key];
    if (value !== undefined) params.set(key, value);
  }
  return `${baseUrl(creds.server)}/player_api.php?${params.toString()}`;
}

/** Cliente da API Xtream Codes. Toda falha vira `XtreamError` (mensagem fixa em português). */
export class XtreamClient {
  private readonly creds: Credentials;
  private readonly options: ClientOptions;

  constructor(creds: Credentials, options: ClientOptions = {}) {
    this.creds = creds;
    this.options = options;
  }

  private get(
    action: string | undefined,
    extra?: Record<string, string>,
    signal?: AbortSignal,
    timeoutMs?: number,
  ): Promise<unknown> {
    const opts: Parameters<typeof getJson>[1] = {};
    if (this.options.fetchFn) opts.fetchFn = this.options.fetchFn;
    if (this.options.dev !== undefined) opts.dev = this.options.dev;
    const t = timeoutMs ?? this.options.timeoutMs;
    if (t !== undefined) opts.timeoutMs = t;
    if (signal) opts.signal = signal;
    return getJson(apiUrl(this.creds, action, extra), opts);
  }

  /** Valida login e status da conta. */
  async login(signal?: AbortSignal, now: number = Date.now()): Promise<AccountInfo> {
    const auth = decodeAuth(await this.get(undefined, undefined, signal));
    if (!auth) throw new XtreamError('badResponse');
    if (!auth.auth) throw new XtreamError('auth');
    const { status, expiresAt } = auth.account;
    if (status && status.toLowerCase() !== 'active') {
      throw new XtreamError(status.toLowerCase() === 'expired' ? 'expired' : 'inactive');
    }
    if (expiresAt !== undefined && expiresAt < now) throw new XtreamError('expired');
    return auth.account;
  }

  /** Status/validade sem recusar conta expirada (tela de conta). */
  async accountInfo(signal?: AbortSignal): Promise<AccountInfo> {
    const auth = decodeAuth(await this.get(undefined, undefined, signal));
    if (!auth) throw new XtreamError('badResponse');
    if (!auth.auth) throw new XtreamError('auth');
    return auth.account;
  }

  async vodCategories(signal?: AbortSignal): Promise<Category[]> {
    return decodeList(await this.get('get_vod_categories', undefined, signal), decodeCategory);
  }

  /** Lista completa: o filtro de categoria é local (uma requisição só). */
  async vodStreams(signal?: AbortSignal): Promise<Movie[]> {
    const raw = await this.get('get_vod_streams', undefined, signal, CATALOG_TIMEOUT_MS);
    return decodeList(raw, decodeMovie);
  }

  async vodInfo(id: number, signal?: AbortSignal): Promise<MovieInfo> {
    return decodeVodInfoResponse(await this.get('get_vod_info', { vod_id: String(id) }, signal));
  }

  async seriesCategories(signal?: AbortSignal): Promise<Category[]> {
    return decodeList(await this.get('get_series_categories', undefined, signal), decodeCategory);
  }

  async series(signal?: AbortSignal): Promise<Series[]> {
    const raw = await this.get('get_series', undefined, signal, CATALOG_TIMEOUT_MS);
    return decodeList(raw, decodeSeries);
  }

  async seriesInfo(id: number, signal?: AbortSignal): Promise<SeriesInfo> {
    return decodeSeriesInfo(await this.get('get_series_info', { series_id: String(id) }, signal));
  }

  async liveCategories(signal?: AbortSignal): Promise<Category[]> {
    return decodeList(await this.get('get_live_categories', undefined, signal), decodeCategory);
  }

  async liveStreams(signal?: AbortSignal): Promise<LiveChannel[]> {
    const raw = await this.get('get_live_streams', undefined, signal, CATALOG_TIMEOUT_MS);
    return decodeList(raw, decodeLiveChannel);
  }

  /** Guia curto (agora + próximos), títulos já decodificados do base64. */
  async shortEpg(streamId: number, limit = 6, signal?: AbortSignal): Promise<EpgEntry[]> {
    const n = Math.min(Math.max(Math.floor(limit), 1), 50);
    const raw = await this.get(
      'get_short_epg',
      { stream_id: String(streamId), limit: String(n) },
      signal,
    );
    return decodeShortEpg(raw);
  }
}

/** Atalho: valida a conta. Lança `XtreamError` (code 'network'|'timeout'|'auth'|'inactive'|...). */
export function login(
  creds: Credentials,
  signal?: AbortSignal,
  options?: ClientOptions,
): Promise<AccountInfo> {
  return new XtreamClient(creds, options).login(signal);
}
