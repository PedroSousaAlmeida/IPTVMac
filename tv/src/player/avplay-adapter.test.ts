import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AvplayAdapter, mapAvplayError } from './avplay-adapter';
import { mapMediaError } from './html5-adapter';
import { Emitter, trackLabel } from './player-adapter';

/** AVPlay falso: grava as chamadas e deixa o teste disparar os callbacks. */
function fakeAvplay() {
  const calls: string[] = [];
  let listener: AVPlayPlaybackCallback = {};
  let prepared: { ok: () => void; fail: (e: AVPlayError) => void } | undefined;
  const av: AVPlayManager = {
    open: () => calls.push('open'),
    close: () => calls.push('close'),
    prepare: () => calls.push('prepare'),
    prepareAsync: (ok, fail) => {
      calls.push('prepareAsync');
      prepared = { ok: ok ?? (() => undefined), fail: fail ?? (() => undefined) };
    },
    play: () => calls.push('play'),
    pause: () => calls.push('pause'),
    stop: () => calls.push('stop'),
    seekTo: (ms, ok) => {
      calls.push(`seekTo:${ms}`);
      ok?.();
    },
    jumpForward: () => undefined,
    jumpBackward: () => undefined,
    getState: () => 'PLAYING',
    getDuration: () => 7_200_000,
    getCurrentTime: () => 0,
    setDisplayRect: (x, y, w, h) => calls.push(`rect:${x},${y},${w},${h}`),
    setDisplayMethod: () => undefined,
    setListener: (l) => {
      listener = l;
    },
    getTotalTrackInfo: () => [
      { index: 1, type: 'AUDIO', extra_info: '{"language":"por"}' },
      { index: 2, type: 'AUDIO', extra_info: 'lixo' },
      { index: 3, type: 'TEXT', extra_info: '{"track_lang":"eng"}' },
      { index: 0, type: 'VIDEO', extra_info: '{}' },
    ],
    getCurrentStreamInfo: () => [{ index: 1, type: 'AUDIO', extra_info: '' }],
    setSelectTrack: (type, i) => calls.push(`track:${type}:${i}`),
    setSilentSubtitle: (s) => calls.push(`silent:${s}`),
    setTimeoutForBuffering: () => undefined,
    setStreamingProperty: () => undefined,
    suspend: () => calls.push('suspend'),
    restore: () => calls.push('restore'),
  };
  return {
    av,
    calls,
    listener: () => listener,
    prepare: () => prepared,
  };
}

function fakeElement() {
  return {
    style: {} as Record<string, string>,
    type: '',
    remove: vi.fn(),
    appendChild: vi.fn(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 540 }),
  };
}

beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: () => fakeElement(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    hidden: false,
  });
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    innerWidth: 960,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup() {
  const fake = fakeAvplay();
  const container = fakeElement() as unknown as HTMLElement;
  const player = new AvplayAdapter(container, fake.av);
  const events = {
    time: [] as number[],
    duration: [] as number[],
    error: [] as string[],
    ended: [] as undefined[],
  };
  player.on('time', (t) => events.time.push(t));
  player.on('duration', (d) => events.duration.push(d));
  player.on('error', (c) => events.error.push(c));
  player.on('ended', (u) => events.ended.push(u));
  return { fake, player, events };
}

describe('AvplayAdapter', () => {
  it('abre, retoma na posição e toca; tempos em segundos', async () => {
    const { fake, player, events } = setup();
    const opening = player.open('http://x/movie/u/p/1.mkv', { startAt: 125 });
    fake.prepare()?.ok();
    await opening;
    expect(fake.calls).toEqual([
      'open',
      'rect:0,0,1920,1080',
      'prepareAsync',
      'seekTo:125000',
      'play',
    ]);
    expect(events.duration).toEqual([7200]);
    fake.listener().oncurrentplaytime?.(61_500);
    expect(events.time).toEqual([61.5]);
    expect(player.getState()).toBe('playing');
    fake.listener().onstreamcompleted?.();
    expect(events.ended).toHaveLength(1);
  });

  it('erro vira código fixo e eventos de carga antiga são ignorados', async () => {
    const { fake, player, events } = setup();
    void player.open('a');
    const old = fake.listener();
    const second = player.open('b');
    fake.prepare()?.ok();
    await second;
    old.onerror?.('PLAYER_ERROR_CONNECTION_FAILED http://segredo');
    expect(events.error).toEqual([]);
    fake.listener().onerror?.('PLAYER_ERROR_CONNECTION_FAILED');
    expect(events.error).toEqual(['network']);
  });

  it('ao vivo não faz seek nem pausa', async () => {
    const { fake, player } = setup();
    const p = player.open('live', { live: true, startAt: 100 });
    fake.prepare()?.ok();
    await p;
    player.pause();
    player.seek(50);
    expect(fake.calls.filter((c) => c.startsWith('seekTo') || c === 'pause')).toEqual([]);
  });

  it('faixas de áudio e legenda', async () => {
    const { fake, player } = setup();
    const p = player.open('x');
    fake.prepare()?.ok();
    await p;
    expect(player.audioTracks()).toEqual([
      { id: 1, language: 'por', label: 'Português', active: true },
      { id: 2, label: 'Áudio 2', active: false },
    ]);
    expect(player.subtitleTracks()).toEqual([
      { id: 3, language: 'eng', label: 'Inglês', active: false },
    ]);
    player.selectSubtitle(3);
    player.selectSubtitle(null);
    expect(fake.calls).toContain('track:TEXT:3');
    expect(fake.calls).toContain('silent:true');
  });

  it('destroy fecha o player', async () => {
    const { fake, player } = setup();
    const p = player.open('x');
    fake.prepare()?.ok();
    await p;
    player.destroy();
    expect(fake.calls.slice(-2)).toEqual(['stop', 'close']);
  });
});

describe('AvplayAdapter: falhas', () => {
  it('falha depois do open fecha o AVPlay e rejeita', async () => {
    const { fake, player, events } = setup();
    fake.av.setDisplayMethod = () => {
      throw new Error('estado inválido');
    };
    await expect(player.open('x')).rejects.toThrow('player');
    expect(fake.calls).toEqual(['open', 'stop', 'close']);
    expect(events.error).toEqual(['unknown']);
    expect(player.getState()).toBe('error');
  });

  it('prepareAsync que lança na hora vira erro (sem spinner infinito)', async () => {
    const { fake, player, events } = setup();
    fake.av.prepareAsync = () => {
      throw new Error('WebAPIException');
    };
    await expect(player.open('x')).rejects.toThrow('player');
    expect(fake.calls.slice(-2)).toEqual(['stop', 'close']);
    expect(events.error).toEqual(['unknown']);
  });

  it('erro do prepare e onerror fecham o player', async () => {
    const { fake, player, events } = setup();
    const opening = player.open('x');
    fake.prepare()?.fail({ name: 'PLAYER_ERROR_CONNECTION_FAILED', message: '' });
    await expect(opening).rejects.toThrow('player');
    expect(fake.calls.slice(-2)).toEqual(['stop', 'close']);
    expect(events.error).toEqual(['network']);

    const again = player.open('y');
    fake.prepare()?.ok();
    await again;
    fake.listener().onerror?.('PLAYER_ERROR_NOT_SUPPORTED_FILE');
    expect(fake.calls.slice(-2)).toEqual(['stop', 'close']);
    expect(events.error).toEqual(['network', 'unsupported']);
  });

  it('getDuration que lança no prepare vira erro', async () => {
    const { fake, player, events } = setup();
    fake.av.getDuration = () => {
      throw new Error('x');
    };
    const opening = player.open('x');
    fake.prepare()?.ok();
    await expect(opening).rejects.toThrow('player');
    expect(events.error).toEqual(['unknown']);
    expect(fake.calls).not.toContain('play');
  });

  it('stop durante o seek inicial não toca o stream antigo', async () => {
    const { fake, player } = setup();
    let seekDone: (() => void) | undefined;
    fake.av.seekTo = (_ms, ok) => {
      seekDone = ok;
    };
    const opening = player.open('x', { startAt: 100 });
    fake.prepare()?.ok();
    player.stop();
    seekDone?.();
    await opening;
    expect(fake.calls).not.toContain('play');
    expect(player.getState()).toBe('idle');
  });

  it('seek que lança não deixa "carregando" para sempre', async () => {
    const { fake, player } = setup();
    const buffering: boolean[] = [];
    player.on('buffering', (b) => buffering.push(b));
    const opening = player.open('x');
    fake.prepare()?.ok();
    await opening;
    buffering.length = 0;
    fake.av.seekTo = () => {
      throw new Error('x');
    };
    player.seek(30);
    expect(buffering).toEqual([true, false]);
  });
});

describe('utilitários do player', () => {
  it('mapeia erros', () => {
    expect(mapAvplayError('PLAYER_ERROR_NOT_SUPPORTED_FILE')).toBe('unsupported');
    expect(mapAvplayError('PLAYER_ERROR_INVALID_URI')).toBe('network');
    expect(mapAvplayError('xyz')).toBe('unknown');
    expect(mapMediaError(2)).toBe('network');
    expect(mapMediaError(4)).toBe('unsupported');
    expect(mapMediaError(undefined)).toBe('unknown');
  });

  it('rótulo de faixa', () => {
    expect(trackLabel('POR', 0, 'Áudio')).toBe('Português');
    expect(trackLabel('und', 1, 'Áudio')).toBe('Áudio 2');
    expect(trackLabel('kor', 0, 'Áudio')).toBe('KOR');
  });

  it('emitter isola ouvinte com erro e permite cancelar', () => {
    const e = new Emitter();
    const got: number[] = [];
    e.on('time', () => {
      throw new Error('x');
    });
    const off = e.on('time', (t) => got.push(t));
    e.emit('time', 1);
    off();
    e.emit('time', 2);
    expect(got).toEqual([1]);
    const states: string[] = [];
    e.on('state', (st) => states.push(st));
    e.clear();
    e.emit('state', 'playing');
    expect(states).toEqual([]);
  });
});
