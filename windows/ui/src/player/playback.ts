import { liveStreamUrls, streamUrl } from '@tv/api';
import type { Credentials, Episode, LiveChannel, Movie, MovieInfo, Series } from '@tv/api';
import type { SaveProgressInput } from '@tv/data';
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
}

export const NEXT_EPISODE_SECS = 10;

export interface PlaybackDeps {
  createPlayer: () => PlayerAdapter;
  creds: () => Credentials | null;
  saveProgress: (input: SaveProgressInput) => void;
  setLastChannel: (id: number) => void;
  flush: () => void;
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

  constructor(deps: PlaybackDeps) {
    super(IDLE);
    this.deps = deps;
  }

  private patch(next: Partial<PlaybackState>): void {
    this.setState({ ...this.getSnapshot(), ...next });
  }

  /** Abre o item (troca o que estiver tocando sem fechar a janela da mpv). */
  play(request: PlayRequest): void {
    const creds = this.deps.creds();
    if (!creds) return;
    this.persist();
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
    const url =
      request.kind === 'movie'
        ? streamUrl(creds, 'movie', request.movie.id, request.movie.ext)
        : episodeUrl(creds, request);
    if (!url) return;
    const startAt = request.startAt > 0 ? { startAt: request.startAt } : {};
    player.open(url, { ...options, ...startAt }).catch(() => undefined);
  }

  /** "Tentar de novo" depois de erro. */
  retry(): void {
    const { request } = this.getSnapshot();
    if (request) this.play(request);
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
    this.patch({ status: 'error', error: code, buffering: false });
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
    if (!req || req.kind === 'live') return;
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
