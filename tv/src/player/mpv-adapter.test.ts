import { describe, expect, it, vi } from 'vitest';
import type { RemoteKey } from '../ui/remote-keys';
import { FallbackPlayer } from './fallback-player';
import {
  MAX_INFO_BYTES,
  MAX_TITLE_LENGTH,
  MpvAdapter,
  MpvUnavailableError,
  mapMpvError,
  mediaInfoJson,
  mediaTitle,
  mpvKeyToRemote,
  readTrackList,
} from './mpv-adapter';
import { Emitter, type OpenOptions, type PlayerAdapter, type PlayerState } from './player-adapter';

/** Ponte falsa do Electron: grava os comandos e deixa o teste mandar mensagens da mpv. */
function fakeBridge(available = true) {
  const commands: MpvArg[][] = [];
  const listeners = new Set<(m: MpvMessage) => void>();
  let quits = 0;
  const bridge: IptvDesktopMpv = {
    start: () => Promise.resolve(available),
    command: (args) => {
      commands.push([...args]);
    },
    quit: () => {
      quits++;
    },
    onMessage: (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
  return {
    bridge,
    commands,
    quits: () => quits,
    listeners: () => listeners.size,
    send: (m: MpvMessage) => {
      for (const l of Array.from(listeners)) l(m);
    },
  };
}

/** Deixa o `await start()` do open rodar. */
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

function setup(available = true) {
  const fake = fakeBridge(available);
  const keys: RemoteKey[] = [];
  const player = new MpvAdapter(fake.bridge, (k) => keys.push(k));
  const states: PlayerState[] = [];
  player.on('state', (s) => states.push(s));
  return { ...fake, keys, player, states };
}

describe('mediaInfoJson', () => {
  it('só ano, nota, sinopse, episódio e ao vivo, validados', () => {
    expect(
      JSON.parse(
        mediaInfoJson(
          { year: 2024, rating: 8.66, plot: '  Uma\nsinopse ', episode: 'S01E02 · Piloto' },
          false,
        ),
      ),
    ).toEqual({
      live: false,
      year: 2024,
      rating: 8.7,
      plot: 'Uma sinopse',
      episode: 'S01E02 · Piloto',
    });
    expect(JSON.parse(mediaInfoJson({ year: 1500, rating: 0, plot: '' }, true))).toEqual({
      live: true,
    });
    expect(JSON.parse(mediaInfoJson({ year: 2020.5, rating: Number.NaN }, false))).toEqual({
      live: false,
    });
  });

  it('nunca leva URL nem expansão da mpv', () => {
    const json = mediaInfoJson(
      { plot: 'veja http://srv/movie/u/p/1.mkv', episode: 'a${path}' },
      false,
    );
    expect(json).not.toContain('://');
    expect(json).not.toContain('${');
    expect(JSON.parse(json)).toEqual({ live: false, episode: 'a$ {path}' });
  });

  it('limita a sinopse e cabe nos 4 KB mesmo no pior caso', () => {
    const plot = (
      JSON.parse(mediaInfoJson({ plot: 'palavra '.repeat(500) }, false)) as {
        plot: string;
      }
    ).plot;
    expect(Array.from(plot).length).toBeLessThanOrEqual(600);
    expect(plot.endsWith('…')).toBe(true);
    const worst = mediaInfoJson(
      { year: 2024, rating: 9.9, plot: '😀'.repeat(5000), episode: '😀'.repeat(5000) },
      false,
    );
    expect(new TextEncoder().encode(worst).length).toBeLessThanOrEqual(MAX_INFO_BYTES);
  });
});

describe('MpvAdapter', () => {
  it('open: tira a pausa, ajusta o início e manda o loadfile; resolve no file-loaded', async () => {
    const t = setup();
    let resolved = false;
    const opening = t.player
      .open('http://srv/movie/u/p/1.mkv', {
        startAt: 125.7,
        title: 'Duna (2021)',
        info: { year: 2021, rating: 7.84, plot: 'Paul Atreides.' },
      })
      .then(() => {
        resolved = true;
      });
    await tick();
    expect(t.commands).toEqual([
      ['set_property', 'pause', false],
      ['set_property', 'start', '125'],
      ['set_property', 'force-media-title', 'Duna (2021)'],
      ['loadfile', 'http://srv/movie/u/p/1.mkv', 'replace'],
      [
        'script-message-to',
        'iptv_info',
        'info',
        '{"live":false,"year":2021,"rating":7.8,"plot":"Paul Atreides."}',
      ],
    ]);
    expect(resolved).toBe(false);
    t.send({ event: 'file-loaded' });
    await opening;
    expect(resolved).toBe(true);
    expect(t.player.getState()).toBe('playing');
    expect(t.states).toEqual(['loading', 'playing']);
  });

  it('sem início ou ao vivo: start none', async () => {
    const t = setup();
    void t.player.open('http://srv/live/u/p/9.ts', { live: true, startAt: 50 });
    await tick();
    expect(t.commands[1]).toEqual(['set_property', 'start', 'none']);
    // Sem título: "IPTV", nunca o nome do arquivo nem a URL.
    expect(t.commands[2]).toEqual(['set_property', 'force-media-title', 'IPTV']);
    // Sem infos: manda mesmo assim (limpa as do item anterior), marcando ao vivo.
    expect(t.commands[4]).toEqual(['script-message-to', 'iptv_info', 'info', '{"live":true}']);
  });

  it('sem mpv: rejeita com MpvUnavailableError e volta a idle', async () => {
    const t = setup(false);
    await expect(t.player.open('http://srv/1.mp4')).rejects.toBeInstanceOf(MpvUnavailableError);
    expect(t.player.getState()).toBe('idle');
    expect(t.commands).toEqual([]);
  });

  it('propriedades: tempo, duração, pausa, buffering e faixas', async () => {
    const t = setup();
    const times: number[] = [];
    const buffering: boolean[] = [];
    let tracks = 0;
    t.player.on('time', (s) => times.push(s));
    t.player.on('buffering', (b) => buffering.push(b));
    t.player.on('tracks', () => tracks++);
    void t.player.open('http://srv/1.mkv');
    await tick();
    t.send({ event: 'file-loaded' });
    t.send({ event: 'property-change', name: 'duration', data: 3600 });
    t.send({ event: 'property-change', name: 'time-pos', data: 12.5 });
    t.send({ event: 'property-change', name: 'time-pos', data: null });
    t.send({ event: 'property-change', name: 'paused-for-cache', data: true });
    t.send({ event: 'property-change', name: 'pause', data: true });
    expect(t.player.getState()).toBe('paused');
    t.send({ event: 'property-change', name: 'pause', data: false });
    expect(t.player.getState()).toBe('playing');
    t.send({
      event: 'property-change',
      name: 'track-list',
      data: [
        { id: 1, type: 'video', selected: true },
        { id: 1, type: 'audio', lang: 'por', selected: true },
        { id: 2, type: 'audio', selected: false },
        { id: 1, type: 'sub', lang: 'eng', selected: false },
        { type: 'audio' },
        'lixo',
      ],
    });
    expect(times).toEqual([12.5]);
    expect(t.player.getDuration()).toBe(3600);
    expect(t.player.getCurrentTime()).toBe(12.5);
    expect(buffering).toContain(true);
    expect(tracks).toBe(2);
    expect(t.player.audioTracks()).toEqual([
      { id: 1, language: 'por', label: 'Português', active: true },
      { id: 2, label: 'Áudio 2', active: false },
    ]);
    expect(t.player.subtitleTracks()).toEqual([
      { id: 1, language: 'eng', label: 'Inglês', active: false },
    ]);
  });

  it('end-file eof: fecha a janela e emite ended', async () => {
    const t = setup();
    let ended = 0;
    t.player.on('ended', () => ended++);
    void t.player.open('http://srv/1.mkv');
    await tick();
    t.send({ event: 'file-loaded' });
    t.send({ event: 'end-file', reason: 'eof' });
    expect(ended).toBe(1);
    expect(t.player.getState()).toBe('ended');
    expect(t.quits()).toBe(1);
  });

  it('end-file error: rejeita o open e mapeia o código', async () => {
    const t = setup();
    const errors: string[] = [];
    t.player.on('error', (c) => errors.push(c));
    const opening = t.player.open('http://srv/1.xyz');
    await tick();
    t.send({ event: 'end-file', reason: 'error', file_error: 'unrecognized file format' });
    await expect(opening).rejects.toThrow('player');
    expect(errors).toEqual(['unsupported']);
    expect(t.player.getState()).toBe('error');
    expect(t.quits()).toBe(1);
  });

  it('end-file stop/redirect e mensagens depois do stop são ignorados', async () => {
    const t = setup();
    const events: string[] = [];
    t.player.on('ended', () => events.push('ended'));
    t.player.on('error', () => events.push('error'));
    void t.player.open('http://srv/1.mkv');
    await tick();
    t.send({ event: 'file-loaded' });
    t.send({ event: 'end-file', reason: 'stop' });
    t.send({ event: 'end-file', reason: 'redirect' });
    t.player.stop();
    expect(t.commands.at(-1)).toEqual(['stop']);
    t.send({ event: 'end-file', reason: 'error', file_error: 'x' });
    t.send({ event: 'property-change', name: 'time-pos', data: 99 });
    expect(events).toEqual([]);
    expect(t.player.getState()).toBe('idle');
    expect(t.player.getCurrentTime()).toBe(0);
  });

  it('closed: emite closed e resolve o open em espera', async () => {
    const t = setup();
    let closed = 0;
    t.player.on('closed', () => closed++);
    const opening = t.player.open('http://srv/1.mkv');
    await tick();
    t.send({ event: 'closed' });
    await opening;
    expect(closed).toBe(1);
    expect(t.player.getState()).toBe('idle');
  });

  it('ao vivo: pause e seek ignorados; filme: seek limitado à duração', async () => {
    const t = setup();
    void t.player.open('http://srv/live.ts', { live: true });
    await tick();
    t.send({ event: 'file-loaded' });
    const before = t.commands.length;
    t.player.pause();
    t.player.seek(30);
    expect(t.commands.length).toBe(before);

    void t.player.open('http://srv/1.mkv');
    await tick();
    t.send({ event: 'file-loaded' });
    t.send({ event: 'property-change', name: 'duration', data: 100 });
    t.player.seek(500);
    expect(t.commands.at(-1)).toEqual(['seek', 99, 'absolute']);
    t.player.seek(-5);
    expect(t.commands.at(-1)).toEqual(['seek', 0, 'absolute']);
    t.player.pause();
    expect(t.commands.at(-1)).toEqual(['set_property', 'pause', true]);
  });

  it('faixas: aid/sid; legenda desligada vira "no" e o texto da UI fica vazio', () => {
    const t = setup();
    const subs: string[] = [];
    t.player.on('subtitle', (s) => subs.push(s));
    t.player.selectAudio(2);
    t.player.selectSubtitle(3);
    t.player.selectSubtitle(null);
    expect(t.commands).toEqual([
      ['set_property', 'aid', 2],
      ['set_property', 'sid', 3],
      ['set_property', 'sid', 'no'],
    ]);
    expect(subs).toEqual(['', '']);
  });

  it('teclas da janela da mpv viram ações', () => {
    const t = setup();
    t.send({ event: 'client-message', args: ['iptv-key', 'channelUp'] });
    t.send({ event: 'client-message', args: ['iptv-key', 'digit:7'] });
    t.send({ event: 'client-message', args: ['iptv-key', 'rm -rf'] });
    t.send({ event: 'client-message', args: ['outra-coisa', 'up'] });
    expect(t.keys).toEqual([{ action: 'channelUp' }, { action: 'digit', digit: 7 }]);
  });

  it('destroy: quit, tira o ouvinte e para de emitir', () => {
    const t = setup();
    const listener = vi.fn();
    t.player.on('closed', listener);
    t.player.destroy();
    t.player.destroy();
    expect(t.quits()).toBe(1);
    expect(t.listeners()).toBe(0);
    t.send({ event: 'closed' });
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('funções da mpv', () => {
  it('mapMpvError', () => {
    expect(mapMpvError('unrecognized file format')).toBe('unsupported');
    expect(mapMpvError('loading failed')).toBe('network');
    expect(mapMpvError(undefined)).toBe('network');
  });

  it('mediaTitle: limpa, limita e nunca usa URL', () => {
    expect(mediaTitle('  Duna\n(2021)\t ')).toBe('Duna (2021)');
    expect(mediaTitle(undefined)).toBe('IPTV');
    expect(mediaTitle('   ')).toBe('IPTV');
    expect(mediaTitle('http://srv/movie/u/p/1.mkv')).toBe('IPTV');
    expect(mediaTitle('Filme ${path}')).toBe('Filme $ {path}');
    const long = mediaTitle('x'.repeat(500));
    expect(long).toHaveLength(MAX_TITLE_LENGTH);
    expect(long.endsWith('…')).toBe(true);
  });

  it('mpvKeyToRemote', () => {
    expect(mpvKeyToRemote('ok')).toEqual({ action: 'ok' });
    expect(mpvKeyToRemote('digit:0')).toEqual({ action: 'digit', digit: 0 });
    expect(mpvKeyToRemote('digit:10')).toBeNull();
    expect(mpvKeyToRemote('back')).toBeNull();
    expect(mpvKeyToRemote(undefined)).toBeNull();
  });

  it('readTrackList tolera lixo', () => {
    expect(readTrackList(null)).toEqual([]);
    expect(readTrackList([{ id: 1, type: 'audio', lang: ' ' }])).toEqual([
      { id: 1, type: 'audio', selected: false },
    ]);
  });
});

/** Player mínimo para o FallbackPlayer. */
class StubPlayer implements PlayerAdapter {
  readonly emitter = new Emitter();
  opened: string[] = [];
  destroyed = false;
  constructor(
    readonly kind: PlayerAdapter['kind'],
    private readonly result: () => Promise<void>,
  ) {}
  on: PlayerAdapter['on'] = (event, listener) => this.emitter.on(event, listener);
  open(url: string, _options?: OpenOptions): Promise<void> {
    this.opened.push(url);
    return this.result();
  }
  play(): void {}
  pause(): void {}
  seek(): void {}
  stop(): void {}
  destroy(): void {
    this.destroyed = true;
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

describe('FallbackPlayer', () => {
  it('mpv indisponível: troca para o fallback, reabre e segue os eventos dele', async () => {
    const primary = new StubPlayer('mpv', () => Promise.reject(new MpvUnavailableError()));
    const backup = new StubPlayer('html5', () => Promise.resolve());
    const player = new FallbackPlayer(
      primary,
      () => backup,
      (e) => e instanceof MpvUnavailableError,
    );
    const times: number[] = [];
    player.on('time', (s) => times.push(s));
    expect(player.kind).toBe('mpv');
    await player.open('http://srv/1.mp4');
    expect(player.kind).toBe('html5');
    expect(primary.destroyed).toBe(true);
    expect(backup.opened).toEqual(['http://srv/1.mp4']);
    primary.emitter.emit('time', 1);
    backup.emitter.emit('time', 2);
    expect(times).toEqual([2]);
  });

  it('outro erro: repassa e não troca', async () => {
    const primary = new StubPlayer('mpv', () => Promise.reject(new Error('player')));
    const fallback = vi.fn(() => new StubPlayer('html5', () => Promise.resolve()));
    const player = new FallbackPlayer(primary, fallback, (e) => e instanceof MpvUnavailableError);
    await expect(player.open('http://srv/1.mp4')).rejects.toThrow('player');
    expect(fallback).not.toHaveBeenCalled();
    expect(player.kind).toBe('mpv');
  });
});
