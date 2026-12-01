import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Credentials, Episode, LiveChannel, Movie, Series } from '@tv/api';
import type { SaveProgressInput } from '@tv/data';
import {
  Emitter,
  type OpenOptions,
  type PlayerAdapter,
  type PlayerState,
} from '@tv/player/player-adapter';
import {
  NEXT_EPISODE_SECS,
  PlaybackController,
  mpvTitle,
  openOptions,
  type PlayRequest,
} from './playback';

/** Player falso: grava as aberturas e deixa o teste disparar os eventos. */
class FakePlayer implements PlayerAdapter {
  readonly kind = 'mpv' as const;
  readonly emitter = new Emitter();
  opened: { url: string; options: OpenOptions | undefined }[] = [];
  destroyed = 0;
  paused = 0;
  played = 0;
  seeks: number[] = [];
  on: PlayerAdapter['on'] = (e, l) => this.emitter.on(e, l);
  open(url: string, options?: OpenOptions): Promise<void> {
    this.opened.push({ url, options });
    return Promise.resolve();
  }
  play(): void {
    this.played++;
  }
  pause(): void {
    this.paused++;
  }
  seek(s: number): void {
    this.seeks.push(s);
  }
  stop(): void {}
  destroy(): void {
    this.destroyed++;
  }
  getCurrentTime(): number {
    return 0;
  }
  getDuration(): number {
    return 0;
  }
  getState(): PlayerState {
    return 'idle';
  }
  audioTracks() {
    return [];
  }
  subtitleTracks() {
    return [];
  }
  selectAudio(): void {}
  selectSubtitle(): void {}
}

const CREDS: Credentials = { server: 'http://srv:80', username: 'u', password: 'p' };
const MOVIE: Movie = { id: 7, name: 'Duna', ext: 'mkv', posterUrl: 'http://img/duna.jpg' };
const SERIES: Series = { id: 50, name: 'Dark' };
const EPISODES: Episode[] = [
  { id: 501, season: 1, episode: 1, title: 'Segredos', ext: 'mp4' },
  { id: 502, season: 1, episode: 2, title: 'Mentiras', ext: 'mp4' },
];
const CHANNELS: LiveChannel[] = [
  { id: 1, number: 1, name: 'Canal Um', hasArchive: false },
  { id: 2, number: 2, name: 'Canal Dois', hasArchive: false },
  { id: 3, number: 3, name: 'Canal Três', hasArchive: false },
];

function setup() {
  const players: FakePlayer[] = [];
  const saved: SaveProgressInput[] = [];
  const lastChannels: number[] = [];
  let flushes = 0;
  const controller = new PlaybackController({
    createPlayer: () => {
      const p = new FakePlayer();
      players.push(p);
      return p;
    },
    creds: () => CREDS,
    saveProgress: (i) => saved.push(i),
    setLastChannel: (id) => lastChannels.push(id),
    flush: () => {
      flushes++;
    },
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (id) => {
      window.clearInterval(id);
    },
  });
  const player = () => {
    const p = players.at(-1);
    if (!p) throw new Error('sem player');
    return p;
  };
  return { controller, players, player, saved, lastChannels, flushes: () => flushes };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
});

describe('openOptions', () => {
  it('filme leva as infos do get_vod_info; ao vivo só o título', () => {
    expect(
      openOptions({
        kind: 'movie',
        movie: { ...MOVIE, rating: 7 },
        startAt: 0,
        info: { year: 2021, rating: 8.1, plot: 'Paul.' },
      }),
    ).toEqual({ title: 'Duna', info: { year: 2021, rating: 8.1, plot: 'Paul.' } });
    expect(openOptions({ kind: 'movie', movie: { ...MOVIE, rating: 7 }, startAt: 0 })).toEqual({
      title: 'Duna',
      info: { rating: 7 },
    });
    expect(openOptions({ kind: 'live', channels: CHANNELS, index: 0 })).toEqual({
      title: 'Canal Um',
    });
  });
});

describe('PlaybackController', () => {
  it('filme: abre com título e início, guarda progresso a cada 5 s e ao parar', () => {
    const t = setup();
    t.controller.play({ kind: 'movie', movie: MOVIE, startAt: 120 });
    const s = t.controller.getSnapshot();
    expect(s.status).toBe('loading');
    expect(s.title).toBe('Duna');
    expect(t.player().opened[0]).toEqual({
      url: 'http://srv:80/movie/u/p/7.mkv',
      options: { title: 'Duna', startAt: 120, info: {} },
    });
    t.player().emitter.emit('state', 'playing');
    t.player().emitter.emit('duration', 6000);
    t.player().emitter.emit('time', 121);
    t.player().emitter.emit('time', 123); // menos de 5 s depois: não grava
    t.player().emitter.emit('time', 127);
    expect(t.saved.map((x) => x.position)).toEqual([121, 127]);
    expect(t.controller.getSnapshot().status).toBe('playing');

    t.controller.stop();
    expect(t.saved.at(-1)).toMatchObject({ kind: 'movie', id: 7, position: 127, duration: 6000 });
    expect(t.player().destroyed).toBe(1);
    expect(t.controller.getSnapshot().status).toBe('idle');
    expect(t.flushes()).toBe(1);
  });

  it('fechar a janela da mpv volta (idle) com o progresso salvo', () => {
    const t = setup();
    t.controller.play({ kind: 'movie', movie: MOVIE, startAt: 0 });
    t.player().emitter.emit('time', 40);
    t.player().emitter.emit('closed', undefined);
    expect(t.saved.at(-1)).toMatchObject({ id: 7, position: 40 });
    expect(t.controller.getSnapshot().request).toBeNull();
  });

  it('filme terminou: grava no fim e fecha', () => {
    const t = setup();
    t.controller.play({ kind: 'movie', movie: MOVIE, startAt: 0 });
    t.player().emitter.emit('duration', 100);
    t.player().emitter.emit('time', 98);
    t.player().emitter.emit('ended', undefined);
    expect(t.saved.at(-1)).toMatchObject({ position: 100, duration: 100 });
    expect(t.controller.getSnapshot().status).toBe('idle');
  });

  it('episódio com próximo: contagem e abre o seguinte sozinho', () => {
    const t = setup();
    const req: PlayRequest = {
      kind: 'episode',
      series: SERIES,
      episodes: EPISODES,
      index: 0,
      startAt: 0,
    };
    t.controller.play(req);
    expect(t.player().opened[0]?.options?.title).toBe('Dark · T1 E1 · Segredos');
    expect(t.player().opened[0]?.options?.info).toEqual({ episode: 'T1 E1 · Segredos' });
    expect(mpvTitle(req)).toBe('Dark · T1 E1 · Segredos');
    t.player().emitter.emit('duration', 50);
    t.player().emitter.emit('ended', undefined);
    let s = t.controller.getSnapshot();
    expect(s.status).toBe('countdown');
    expect(s.countdown).toBe(NEXT_EPISODE_SECS);
    expect(s.nextTitle).toBe('T1 E2 · Mentiras');
    expect(t.saved.at(-1)).toMatchObject({ kind: 'episode', id: 501, seriesId: 50, position: 50 });
    vi.advanceTimersByTime(3000);
    expect(t.controller.getSnapshot().countdown).toBe(NEXT_EPISODE_SECS - 3);
    vi.advanceTimersByTime(NEXT_EPISODE_SECS * 1000);
    s = t.controller.getSnapshot();
    expect(s.status).toBe('loading');
    expect(s.subtitle).toBe('T1 E2 · Mentiras');
    expect(t.player().opened.at(-1)?.url).toBe('http://srv:80/series/u/p/502.mp4');
  });

  it('contagem cancelada fica em "fim"; último episódio fecha', () => {
    const t = setup();
    t.controller.play({
      kind: 'episode',
      series: SERIES,
      episodes: EPISODES,
      index: 0,
      startAt: 0,
    });
    t.player().emitter.emit('ended', undefined);
    t.controller.cancelCountdown();
    expect(t.controller.getSnapshot().status).toBe('ended');
    vi.advanceTimersByTime(60_000);
    expect(t.player().opened).toHaveLength(1);

    t.controller.play({
      kind: 'episode',
      series: SERIES,
      episodes: EPISODES,
      index: 1,
      startAt: 0,
    });
    t.player().emitter.emit('ended', undefined);
    expect(t.controller.getSnapshot().status).toBe('idle');
  });

  it('ao vivo: .ts, depois .m3u8 uma vez, depois erro; troca de canal pelas teclas da mpv', () => {
    const t = setup();
    t.controller.play({ kind: 'live', channels: CHANNELS, index: 0 });
    expect(t.player().opened[0]).toEqual({
      url: 'http://srv:80/live/u/p/1.ts',
      options: { title: 'Canal Um', live: true },
    });
    expect(t.lastChannels).toEqual([1]);
    t.player().emitter.emit('error', 'network');
    expect(t.player().opened[1]?.url).toBe('http://srv:80/live/u/p/1.m3u8');
    t.player().emitter.emit('error', 'network');
    expect(t.controller.getSnapshot()).toMatchObject({ status: 'error', error: 'network' });

    t.controller.handleKey({ action: 'down' });
    expect(t.controller.getSnapshot().title).toBe('Canal Dois');
    t.controller.handleKey({ action: 'channelUp' });
    t.controller.handleKey({ action: 'up' });
    expect(t.controller.getSnapshot().title).toBe('Canal Três');
    expect(t.lastChannels).toEqual([1, 2, 1, 3]);
    expect(t.saved).toEqual([]); // ao vivo não grava progresso
    expect(t.players).toHaveLength(1); // a mesma mpv
  });

  it('pausa, avanço e retry', () => {
    const t = setup();
    t.controller.play({ kind: 'movie', movie: MOVIE, startAt: 0 });
    t.player().emitter.emit('state', 'playing');
    t.controller.togglePause();
    expect(t.player().paused).toBe(1);
    t.player().emitter.emit('state', 'paused');
    t.controller.togglePause();
    expect(t.player().played).toBe(1);
    t.player().emitter.emit('duration', 100);
    t.player().emitter.emit('time', 90);
    t.controller.seekBy(30);
    expect(t.player().seeks).toEqual([99]);
    t.player().emitter.emit('error', 'unsupported');
    t.controller.retry();
    expect(t.player().opened).toHaveLength(2);
  });
});
