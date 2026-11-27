import {
  Emitter,
  trackLabel,
  type OpenOptions,
  type PlayerAdapter,
  type PlayerErrorCode,
  type PlayerEvent,
  type PlayerEventMap,
  type PlayerState,
  type Track,
} from './player-adapter';

/** Erros do AVPlay → código fixo. O texto do erro nunca sai daqui (pode citar a URL). */
export function mapAvplayError(type: string): PlayerErrorCode {
  const t = type.toUpperCase();
  if (/CONNECTION|NETWORK|TIMEOUT|INVALID_URI|HTTP/.test(t)) return 'network';
  if (/NOT_SUPPORTED|UNSUPPORTED|FORMAT|CODEC/.test(t)) return 'unsupported';
  if (/DECOD|DEMUX/.test(t)) return 'decode';
  return 'unknown';
}

function readExtra(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function lang(extra: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = extra[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

/**
 * Player nativo da Samsung (`webapis.avplay`): mp4, mkv, ts, HLS com decodificação por hardware.
 * O vídeo é desenhado num plano atrás da página, na área do `<object type="application/avplayer">`;
 * a página precisa ter fundo transparente nessa região.
 */
export class AvplayAdapter implements PlayerAdapter {
  readonly kind = 'avplay' as const;
  private readonly av: AVPlayManager;
  private readonly container: HTMLElement;
  private readonly object: HTMLObjectElement;
  private readonly emitter = new Emitter();
  private state: PlayerState = 'idle';
  private duration = 0;
  private time = 0;
  private opened = false;
  private live = false;
  private subtitleOn = false;
  private openToken = 0;
  private readonly onVisibility = (): void => {
    if (!this.opened) return;
    try {
      if (document.hidden) this.av.suspend();
      else this.av.restore();
    } catch {
      // Estado inválido para suspender/restaurar: ignora.
    }
  };
  private readonly onResize = (): void => {
    this.applyRect();
  };

  constructor(container: HTMLElement, av: AVPlayManager) {
    this.av = av;
    this.container = container;
    this.object = document.createElement('object');
    this.object.type = 'application/avplayer';
    this.object.style.position = 'absolute';
    this.object.style.left = '0';
    this.object.style.top = '0';
    this.object.style.width = '100%';
    this.object.style.height = '100%';
    container.appendChild(this.object);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('resize', this.onResize);
  }

  on<E extends PlayerEvent>(event: E, listener: (payload: PlayerEventMap[E]) => void): () => void {
    return this.emitter.on(event, listener);
  }

  private setState(state: PlayerState): void {
    if (state === this.state) return;
    this.state = state;
    this.emitter.emit('state', state);
  }

  private fail(code: PlayerErrorCode): void {
    this.setState('error');
    this.emitter.emit('buffering', false);
    this.emitter.emit('error', code);
  }

  private applyRect(): void {
    if (!this.opened) return;
    const r = this.container.getBoundingClientRect();
    // As coordenadas do AVPlay seguem a resolução da página (1920x1080 no config.xml/viewport).
    const scale = 1920 / (window.innerWidth || 1920);
    try {
      this.av.setDisplayRect(
        Math.round(r.left * scale),
        Math.round(r.top * scale),
        Math.round(r.width * scale),
        Math.round(r.height * scale),
      );
    } catch {
      // Sem player aberto.
    }
  }

  private safe(fn: () => void): void {
    try {
      fn();
    } catch {
      // AVPlay lança em estado inválido (ex.: pause antes de prepare). Não há o que fazer.
    }
  }

  open(url: string, options: OpenOptions = {}): Promise<void> {
    const token = ++this.openToken;
    this.closeQuietly();
    this.duration = 0;
    this.time = 0;
    this.live = options.live === true;
    this.setState('loading');
    this.emitter.emit('buffering', true);
    try {
      this.av.open(url);
      this.opened = true;
      this.av.setListener({
        onbufferingstart: () => {
          if (token === this.openToken) this.emitter.emit('buffering', true);
        },
        onbufferingcomplete: () => {
          if (token === this.openToken) this.emitter.emit('buffering', false);
        },
        oncurrentplaytime: (ms) => {
          if (token !== this.openToken) return;
          this.time = ms / 1000;
          this.emitter.emit('time', this.time);
        },
        onstreamcompleted: () => {
          if (token !== this.openToken) return;
          this.setState('ended');
          this.emitter.emit('ended', undefined);
        },
        onerror: (type) => {
          if (token === this.openToken) this.fail(mapAvplayError(type));
        },
        onsubtitlechange: (_duration, text) => {
          if (token === this.openToken && this.subtitleOn) this.emitter.emit('subtitle', text);
        },
      });
      this.av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
      this.applyRect();
      this.av.setTimeoutForBuffering(this.live ? 10 : 20);
    } catch {
      this.fail('unknown');
      return Promise.reject(new Error('player'));
    }
    return new Promise<void>((resolve, reject) => {
      this.av.prepareAsync(
        () => {
          if (token !== this.openToken) {
            resolve();
            return;
          }
          this.duration = Math.max(0, this.av.getDuration() / 1000);
          this.emitter.emit('duration', this.duration);
          this.emitter.emit('tracks', undefined);
          const start = options.startAt ?? 0;
          const begin = (): void => {
            this.safe(() => {
              this.av.play();
            });
            this.setState('playing');
            this.emitter.emit('buffering', false);
            resolve();
          };
          if (!this.live && start > 0 && (this.duration === 0 || start < this.duration)) {
            this.av.seekTo(Math.floor(start * 1000), begin, begin);
          } else {
            begin();
          }
        },
        (error) => {
          if (token === this.openToken) this.fail(mapAvplayError(error.name));
          reject(new Error('player'));
        },
      );
    });
  }

  play(): void {
    this.safe(() => {
      this.av.play();
      this.setState('playing');
    });
  }

  pause(): void {
    if (this.live) return;
    this.safe(() => {
      this.av.pause();
      this.setState('paused');
    });
  }

  seek(seconds: number): void {
    if (this.live || !Number.isFinite(seconds)) return;
    const max = this.duration > 0 ? this.duration - 1 : seconds;
    const target = Math.max(0, Math.min(seconds, max));
    this.emitter.emit('buffering', true);
    this.safe(() => {
      this.av.seekTo(
        Math.floor(target * 1000),
        () => {
          this.emitter.emit('buffering', false);
        },
        () => {
          this.emitter.emit('buffering', false);
        },
      );
    });
  }

  private closeQuietly(): void {
    if (!this.opened) return;
    this.opened = false;
    this.safe(() => {
      this.av.stop();
    });
    this.safe(() => {
      this.av.close();
    });
  }

  stop(): void {
    this.openToken++;
    this.closeQuietly();
    this.setState('idle');
  }

  destroy(): void {
    this.stop();
    this.emitter.clear();
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('resize', this.onResize);
    this.object.remove();
  }

  getCurrentTime(): number {
    return this.time;
  }

  getDuration(): number {
    return this.duration;
  }

  getState(): PlayerState {
    return this.state;
  }

  private tracks(type: AVPlayTrackType): AVPlayStreamInfo[] {
    try {
      return this.av.getTotalTrackInfo().filter((t) => t.type === type);
    } catch {
      return [];
    }
  }

  private currentIndex(type: AVPlayTrackType): number | undefined {
    try {
      return this.av.getCurrentStreamInfo().find((t) => t.type === type)?.index;
    } catch {
      return undefined;
    }
  }

  audioTracks(): Track[] {
    const current = this.currentIndex('AUDIO');
    return this.tracks('AUDIO').map((t, i) => {
      const language = lang(readExtra(t.extra_info), 'language', 'lang');
      const track: Track = {
        id: t.index,
        label: trackLabel(language, i, 'Áudio'),
        active: t.index === current,
      };
      if (language) track.language = language;
      return track;
    });
  }

  subtitleTracks(): Track[] {
    const current = this.subtitleOn ? this.currentIndex('TEXT') : undefined;
    return this.tracks('TEXT').map((t, i) => {
      const language = lang(readExtra(t.extra_info), 'track_lang', 'language');
      const track: Track = {
        id: t.index,
        label: trackLabel(language, i, 'Legenda'),
        active: t.index === current,
      };
      if (language) track.language = language;
      return track;
    });
  }

  selectAudio(id: number): void {
    this.safe(() => {
      this.av.setSelectTrack('AUDIO', id);
    });
    this.emitter.emit('tracks', undefined);
  }

  selectSubtitle(id: number | null): void {
    this.safe(() => {
      if (id === null) {
        this.subtitleOn = false;
        this.av.setSilentSubtitle(true);
        this.emitter.emit('subtitle', '');
      } else {
        this.av.setSelectTrack('TEXT', id);
        this.av.setSilentSubtitle(false);
        this.subtitleOn = true;
      }
    });
    this.emitter.emit('tracks', undefined);
  }
}
