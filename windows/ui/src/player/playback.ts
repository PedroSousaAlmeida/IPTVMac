import { liveStreamUrls, streamUrl } from '@tv/api';
import type { Credentials, Episode, LiveChannel, Movie, MovieInfo, Series } from '@tv/api';
import {
  alternativeStreamUrl,
  episodeLookup,
  movieLookup,
  type AlternativeHit,
  type MediaLookup,
  type SaveProgressInput,
} from '@tv/data';
import { Observable } from '@tv/data/observable';
import type { OpenOptions, PlayerAdapter, PlayerErrorCode } from '@tv/player/player-adapter';
import { episodeInfo, movieInfo } from '@tv/player/player-info';
import { shouldSaveProgress, wrapIndex } from '@tv/screens/player-logic';
import { episodeCode } from '@tv/screens/series-logic';
import type { RemoteKey } from '@tv/ui/remote-keys';

/**
 * O que abrir. `startAt` em segundos (0 = do começo). Filme: `info` = `get_vod_info` se a tela de
 * detalhes já tem (ano, nota e sinopse na tela de pausa da mpv).
 */
export type PlayRequest =
  | { kind: 'movie'; movie: Movie; startAt: number; info?: MovieInfo }
  | {
      kind: 'episode';
      series: Series;
      episodes: readonly Episode[];
      index: number;
      startAt: number;
    }
  | { kind: 'live'; channels: readonly LiveChannel[]; index: number };

export type PlaybackStatus =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'ended'
  | 'error'
  /** Episódio acabou e há próximo: contagem regressiva no app. */
  | 'countdown';

export interface PlaybackState {
  request: PlayRequest | null;
  status: PlaybackStatus;
  /** Título da tela "Tocando" (e da janela da mpv). */
  title: string;
  /** Linha de baixo: episódio, ou "Canal 12" no ao vivo. */
  subtitle: string;
  posterUrl?: string;
  time: number;
  duration: number;
  buffering: boolean;
  error?: PlayerErrorCode;
  /** Segundos que faltam para o próximo episódio (status 'countdown'). */
  countdown: number;
  /** Título do próximo episódio (contagem). */
  nextTitle?: string;
  /** 'mpv' (janela própria) ou 'html5' (sem mpv: toca dentro da tela). */
  engine: PlayerAdapter['kind'] | null;
  /** Tocando de outra lista ("Tentar em outra lista"): o nome dela. */
  fromList?: string;
  /** Busca do "Tentar em outra lista". */
  altSearch: 'idle' | 'searching' | 'notFound';
  /** Erro em filme/episódio e ainda há outra lista para tentar. */
  canTryOtherList: boolean;
}

export const NEXT_EPISODE_SECS = 10;

export interface PlaybackDeps {
  createPlayer: () => PlayerAdapter;
  creds: () => Credentials | null;
  saveProgress: (input: SaveProgressInput) => void;
  setLastChannel: (id: number) => void;
  flush: () => void;
  /** "Tentar em outra lista" (padrão: sem). Ver tv/src/data/alternative-finder.ts. */
  findAlternative?: (
    lookup: MediaLookup,
    options: { exclude: readonly string[]; signal: AbortSignal },
  ) => Promise<AlternativeHit | null>;
  /** Outras listas que ainda dá para tentar (fora a em uso e as de `exclude`). */
  otherListCount?: (exclude: readonly string[]) => number;
  setInterval?: (fn: () => void, ms: number) => number;
  clearInterval?: (id: number) => void;
}

const IDLE: PlaybackState = {
  request: null,
  status: 'idle',
  title: '',
  subtitle: '',
  time: 0,
  duration: 0,
  buffering: false,
  countdown: 0,
  engine: null,
  altSearch: 'idle',
  canTryOtherList: false,
};

/** Título mostrado (nunca a URL). */
export function requestTitles(req: PlayRequest): { title: string; subtitle: string } {
  if (req.kind === 'movie') return { title: req.movie.name, subtitle: 'Filme' };
  if (req.kind === 'episode') {
    const ep = req.episodes[req.index];
    if (!ep) return { title: req.series.name, subtitle: '' };
    return {
      title: req.series.name,
      subtitle: [episodeCode(ep), ep.title].filter((s) => s.trim() !== '').join(' · '),
    };
  }
  const ch = req.channels[req.index];
  return {
    title: ch?.name ?? 'TV ao vivo',
    subtitle: ch?.number !== undefined ? `Canal ${ch.number}` : 'Ao vivo',
  };
}

/** Título completo para a mpv (janela e barra da uosc). */
export function mpvTitle(req: PlayRequest): string {
  const { title, subtitle } = requestTitles(req);
  return req.kind === 'episode' && subtitle ? `${title} · ${subtitle}` : title;
}

/** Opções do `open` para a mpv: título e infos da tela de pausa (nunca a URL). */
export function openOptions(req: PlayRequest): OpenOptions {
  const title = mpvTitle(req);
  if (req.kind === 'movie') return { title, info: movieInfo(req.movie, req.info) };
  if (req.kind === 'episode') {
    const ep = req.episodes[req.index];
    return ep ? { title, info: episodeInfo(req.series, ep) } : { title };
  }
  return { title };
}

/**
 * Reprodução no app de notebook. A mpv toca na janela dela; o app mostra "Tocando: <título>".
 * Guarda o progresso (a cada 5 s, ao parar, ao fechar a mpv e no fim), faz a contagem do próximo
 * episódio, tenta o .m3u8 quando o .ts do ao vivo falha e troca de canal pelas teclas da mpv.
 */
export class PlaybackController extends Observable<PlaybackState> {
  private readonly deps: PlaybackDeps;
  private player: PlayerAdapter | null = null;
  private offs: (() => void)[] = [];
  private lastSaved = 0;
  private triedM3u8 = false;
  private timer: number | null = null;
  /** Tocando da outra lista (não grava histórico: os ids são de lá) e de onde retomar. */
  private alternative: { hit: AlternativeHit; startAt: number } | null = null;
  /** Listas já tentadas neste item. */
  private tried: string[] = [];
  private search: AbortController | null = null;

  constructor(deps: PlaybackDeps) {
    super(IDLE);
    this.deps = deps;
  }

  private patch(next: Partial<PlaybackState>): void {
    this.setState({ ...this.getSnapshot(), ...next });
  }

  /** Abre o item (troca o que estiver tocando sem fechar a janela da mpv). */
  play(request: PlayRequest): void {
    if (!this.deps.creds()) return;
    // Grava o anterior antes (da outra lista não grava) e volta para a lista em uso.
    this.persist();
    this.resetAlternative();
    this.start(request);
  }

  /** Abre `request` (pela outra lista, se `alternative`). Quem chama já gravou o progresso. */
  private start(request: PlayRequest): void {
    const creds = this.deps.creds();
    if (!creds) return;
    this.stopCountdown();
    const player = this.ensurePlayer();
    const { title, subtitle } = requestTitles(request);
    this.lastSaved = 0;
    this.triedM3u8 = false;
    const posterUrl = posterOf(request);
    this.setState({
      ...IDLE,
      request,
      status: 'loading',
      title,
      subtitle,
      ...(posterUrl ? { posterUrl } : {}),
      buffering: true,
      engine: player.kind,
      ...(this.alternative ? { fromList: this.alternative.hit.list.name } : {}),
    });
    const options = openOptions(request);
    if (request.kind === 'live') {
      const ch = request.channels[request.index];
      if (!ch) return;
      this.deps.setLastChannel(ch.id);
      player.open(liveStreamUrls(creds, ch.id).ts, { ...options, live: true }).catch(() => {
        // O evento 'error' cuida (inclusive da segunda tentativa pelo .m3u8).
      });
      return;
    }
    const alt = this.alternative;
    const url = alt
      ? alternativeStreamUrl(alt.hit)
      : request.kind === 'movie'
        ? streamUrl(creds, 'movie', request.movie.id, request.movie.ext)
        : episodeUrl(creds, request);
    if (!url) return;
    const from = alt ? alt.startAt : request.startAt;
    const startAt = from > 0 ? { startAt: from } : {};
    player.open(url, { ...options, ...startAt }).catch(() => undefined);
  }

  /** "Tentar de novo" depois de erro (na mesma lista de onde estava tocando). */
  retry(): void {
    const { request } = this.getSnapshot();
    if (!request) return;
    this.persist();
    this.start(request);
  }

  /**
   * "Tentar em outra lista": procura o mesmo título nas outras listas (menos as já tentadas) e
   * toca de lá, sem trocar a lista em uso e sem gravar histórico.
   */
  tryOtherList(): void {
    const state = this.getSnapshot();
    const request = state.request;
    const find = this.deps.findAlternative;
    if (!request || request.kind === 'live' || !find || state.altSearch === 'searching') return;
    let lookup: MediaLookup;
    if (request.kind === 'movie') lookup = movieLookup(request.movie);
    else {
      const ep = request.episodes[request.index];
      if (!ep) return;
      lookup = episodeLookup(request.series, ep);
    }
    // Retoma de onde estava (ou de onde o item ia começar).
    const startAt = Math.max(state.time, this.alternative?.startAt ?? 0, request.startAt);
    this.search?.abort();
    const controller = new AbortController();
    this.search = controller;
    this.patch({ altSearch: 'searching' });
    void find(lookup, { exclude: [...this.tried], signal: controller.signal }).then((hit) => {
      if (controller.signal.aborted || this.getSnapshot().request !== request) return;
      this.search = null;
      if (!hit) {
        this.patch({ altSearch: 'notFound', canTryOtherList: false });
        return;
      }
      this.persist();
      this.tried.push(hit.list.id);
      this.alternative = { hit, startAt };
      this.start(request);
    });
  }

  /** "Cancelar" na busca em outra lista: volta ao erro. */
  cancelOtherList(): void {
    if (!this.search) return;
    this.search.abort();
    this.search = null;
    this.patch({ altSearch: 'idle' });
  }

  /** "Parar": guarda o progresso e fecha a mpv. */
  stop(): void {
    this.persist();
    this.close();
  }

  togglePause(): void {
    const { status } = this.getSnapshot();
    if (status === 'playing') this.player?.pause();
    else if (status === 'paused') this.player?.play();
  }

  seekBy(delta: number): void {
    const { time, duration, request } = this.getSnapshot();
    if (!this.player || request?.kind === 'live') return;
    const target = Math.max(0, duration > 0 ? Math.min(time + delta, duration - 1) : time + delta);
    this.player.seek(target);
  }

  /** Ao vivo: canal anterior/seguinte (botões da tela ou ↑/↓ na janela da mpv). */
  zap(delta: number): void {
    const { request } = this.getSnapshot();
    if (request?.kind !== 'live' || request.channels.length === 0) return;
    this.play({ ...request, index: wrapIndex(request.index, request.channels.length, delta) });
  }

  /** Episódio seguinte agora (botão da contagem). */
  playNext(): void {
    const next = this.nextRequest();
    if (next) this.play(next);
  }

  /** "Cancelar" na contagem: fica na tela de fim, sem abrir o próximo. */
  cancelCountdown(): void {
    if (this.getSnapshot().status !== 'countdown') return;
    this.stopCountdown();
    this.patch({ status: 'ended', countdown: 0 });
  }

  /** Fecha a tela "Tocando" (depois do fim ou do erro). */
  dismiss(): void {
    this.close();
  }

  /** Tecla apertada na janela da mpv (`iptv-key`). */
  handleKey(key: RemoteKey): void {
    if (this.getSnapshot().request?.kind !== 'live') return;
    if (key.action === 'up' || key.action === 'channelUp') this.zap(-1);
    else if (key.action === 'down' || key.action === 'channelDown') this.zap(1);
  }

  private nextRequest(): PlayRequest | null {
    const { request } = this.getSnapshot();
    if (request?.kind !== 'episode' || request.index + 1 >= request.episodes.length) return null;
    return { ...request, index: request.index + 1, startAt: 0 };
  }

  private ensurePlayer(): PlayerAdapter {
    if (this.player) return this.player;
    const player = this.deps.createPlayer();
    this.player = player;
    this.offs = [
      player.on('time', (t) => {
        this.patch({ time: t });
        if (shouldSaveProgress(this.lastSaved, t)) this.persist();
      }),
      player.on('duration', (d) => {
        this.patch({ duration: d });
      }),
      player.on('buffering', (b) => {
        this.patch({ buffering: b });
      }),
      player.on('state', (s) => {
        if (s === 'playing' || s === 'paused') {
          this.patch({
            status: s,
            engine: player.kind,
            ...(s === 'playing' ? { buffering: false } : {}),
          });
        }
      }),
      player.on('ended', () => {
        this.onEnded();
      }),
      player.on('error', (code) => {
        this.onError(code);
      }),
      player.on('closed', () => {
        // Usuário fechou a janela da mpv (Esc): volta para onde estava, progresso guardado.
        this.persist();
        this.close();
      }),
    ];
    return player;
  }

  private onEnded(): void {
    const state = this.getSnapshot();
    const { request } = state;
    if (request?.kind === 'movie' || request?.kind === 'episode') {
      // Terminou: grava no fim (vira "visto").
      const end = state.duration > 0 ? state.duration : state.time;
      this.patch({ time: end });
      this.persist(true);
    }
    const next = this.nextRequest();
    if (!next) {
      if (request?.kind === 'movie' || request?.kind === 'episode') this.close();
      else this.patch({ status: 'ended', buffering: false });
      return;
    }
    const titles = requestTitles(next);
    this.patch({
      status: 'countdown',
      countdown: NEXT_EPISODE_SECS,
      nextTitle: titles.subtitle || titles.title,
      buffering: false,
    });
    const setI = this.deps.setInterval ?? ((fn, ms) => window.setInterval(fn, ms));
    this.timer = setI(() => {
      const left = this.getSnapshot().countdown - 1;
      if (left <= 0) {
        this.stopCountdown();
        this.playNext();
      } else {
        this.patch({ countdown: left });
      }
    }, 1000);
  }

  private onError(code: PlayerErrorCode): void {
    const { request } = this.getSnapshot();
    const creds = this.deps.creds();
    if (request?.kind === 'live' && !this.triedM3u8 && creds && this.player) {
      // .ts falhou: tenta o .m3u8 uma vez (alguns servidores só entregam HLS).
      const ch = request.channels[request.index];
      if (ch) {
        this.triedM3u8 = true;
        this.patch({ status: 'loading', buffering: true });
        this.player
          .open(liveStreamUrls(creds, ch.id).m3u8, { live: true, title: mpvTitle(request) })
          .catch(() => undefined);
        return;
      }
    }
    this.patch({
      status: 'error',
      error: code,
      buffering: false,
      canTryOtherList: this.canTryOtherList(),
    });
  }

  private canTryOtherList(): boolean {
    const { request } = this.getSnapshot();
    if (!request || request.kind === 'live' || !this.deps.findAlternative) return false;
    return (this.deps.otherListCount?.(this.tried) ?? 0) > 0;
  }

  private resetAlternative(): void {
    this.search?.abort();
    this.search = null;
    this.alternative = null;
    this.tried = [];
  }

  private stopCountdown(): void {
    if (this.timer === null) return;
    const clear =
      this.deps.clearInterval ??
      ((id: number) => {
        window.clearInterval(id);
      });
    clear(this.timer);
    this.timer = null;
  }

  private close(): void {
    this.resetAlternative();
    this.stopCountdown();
    for (const off of this.offs.splice(0)) off();
    const player = this.player;
    this.player = null;
    player?.destroy();
    this.setState(IDLE);
    this.deps.flush();
  }

  /** Grava o progresso do filme/episódio atual (ao vivo não tem). */
  private persist(force = false): void {
    const s = this.getSnapshot();
    const req = s.request;
    // Da outra lista: os ids são de lá e gravariam progresso errado no histórico desta.
    if (!req || req.kind === 'live' || this.alternative) return;
    if (s.time <= 0 && !force) return;
    if (req.kind === 'movie') {
      this.deps.saveProgress({
        kind: 'movie',
        id: req.movie.id,
        title: req.movie.name,
        ...(req.movie.posterUrl ? { posterUrl: req.movie.posterUrl } : {}),
        position: s.time,
        duration: s.duration,
      });
    } else {
      const ep = req.episodes[req.index];
      if (!ep) return;
      this.deps.saveProgress({
        kind: 'episode',
        id: ep.id,
        seriesId: req.series.id,
        title: `${req.series.name} · ${episodeCode(ep)}`,
        ...(req.series.posterUrl ? { posterUrl: req.series.posterUrl } : {}),
        position: s.time,
        duration: s.duration,
      });
    }
    this.lastSaved = s.time;
  }
}

function episodeUrl(
  creds: Credentials,
  req: Extract<PlayRequest, { kind: 'episode' }>,
): string | null {
  const ep = req.episodes[req.index];
  return ep ? streamUrl(creds, 'series', ep.id, ep.ext) : null;
}

function posterOf(req: PlayRequest): string | undefined {
  if (req.kind === 'movie') return req.movie.posterUrl;
  if (req.kind === 'episode') return req.series.posterUrl;
  return req.channels[req.index]?.logoUrl;
}
