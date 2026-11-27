import {
  Emitter,
  type OpenOptions,
  type PlayerAdapter,
  type PlayerErrorCode,
  type PlayerEvent,
  type PlayerEventMap,
  type PlayerState,
  type Track,
} from './player-adapter';

export function mapMediaError(code: number | undefined): PlayerErrorCode {
  switch (code) {
    case 2:
      return 'network';
    case 3:
      return 'decode';
    case 4:
      return 'unsupported';
    default:
      return 'unknown';
  }
}

/**
 * Substituto para o navegador de desenvolvimento: `<video>` (mp4 e o que o Chrome do Mac tocar;
 * mkv/ts/HLS em geral não). Sem faixas de áudio/legenda (o Chrome não expõe audioTracks).
 */
export class Html5Adapter implements PlayerAdapter {
  readonly kind = 'html5' as const;
  private readonly video: HTMLVideoElement;
  private readonly emitter = new Emitter();
  private state: PlayerState = 'idle';
  private live = false;
  private openToken = 0;
  private readonly cleanups: (() => void)[] = [];

  constructor(container: HTMLElement) {
    const v = document.createElement('video');
    v.preload = 'auto';
    v.playsInline = true;
    v.style.position = 'absolute';
    v.style.left = '0';
    v.style.top = '0';
    v.style.width = '100%';
    v.style.height = '100%';
    v.style.background = '#000';
    container.appendChild(v);
    this.video = v;

    const listen = (name: string, fn: () => void): void => {
      v.addEventListener(name, fn);
      this.cleanups.push(() => {
        v.removeEventListener(name, fn);
      });
    };
    listen('timeupdate', () => {
      this.emitter.emit('time', v.currentTime);
    });
    listen('durationchange', () => {
      if (Number.isFinite(v.duration)) this.emitter.emit('duration', v.duration);
    });
    listen('waiting', () => {
      this.emitter.emit('buffering', true);
    });
    listen('playing', () => {
      this.emitter.emit('buffering', false);
      this.setState('playing');
    });
    listen('pause', () => {
      if (this.state === 'playing') this.setState('paused');
    });
    listen('ended', () => {
      this.setState('ended');
      this.emitter.emit('ended', undefined);
    });
    listen('error', () => {
      // Sem src (stop) também dispara erro: só vale durante uma reprodução.
      if (this.state === 'idle') return;
      this.setState('error');
      this.emitter.emit('buffering', false);
      this.emitter.emit('error', mapMediaError(v.error?.code));
    });
  }

  on<E extends PlayerEvent>(event: E, listener: (payload: PlayerEventMap[E]) => void): () => void {
    return this.emitter.on(event, listener);
  }

  private setState(state: PlayerState): void {
    if (state === this.state) return;
    this.state = state;
    this.emitter.emit('state', state);
  }

  open(url: string, options: OpenOptions = {}): Promise<void> {
    const token = ++this.openToken;
    const v = this.video;
    this.live = options.live === true;
    this.setState('loading');
    this.emitter.emit('buffering', true);
    v.src = url;
    const start = options.startAt ?? 0;
    return new Promise<void>((resolve, reject) => {
      const onMeta = (): void => {
        v.removeEventListener('loadedmetadata', onMeta);
        v.removeEventListener('error', onError);
        if (token !== this.openToken) {
          resolve();
          return;
        }
        if (!this.live && start > 0 && (!Number.isFinite(v.duration) || start < v.duration)) {
          v.currentTime = start;
        }
        this.emitter.emit('tracks', undefined);
        v.play().then(
          () => {
            resolve();
          },
          () => {
            // Autoplay bloqueado no navegador: fica pausado, a UI mostra o botão.
            this.setState('paused');
            this.emitter.emit('buffering', false);
            resolve();
          },
        );
      };
      const onError = (): void => {
        v.removeEventListener('loadedmetadata', onMeta);
        v.removeEventListener('error', onError);
        reject(new Error('player'));
      };
      v.addEventListener('loadedmetadata', onMeta);
      v.addEventListener('error', onError);
    });
  }

  play(): void {
    this.video.play().catch(() => undefined);
  }

  pause(): void {
    if (!this.live) this.video.pause();
  }

  seek(seconds: number): void {
    if (this.live || !Number.isFinite(seconds)) return;
    const d = this.video.duration;
    this.video.currentTime = Math.max(0, Number.isFinite(d) ? Math.min(seconds, d - 1) : seconds);
  }

  stop(): void {
    this.openToken++;
    this.setState('idle');
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
  }

  destroy(): void {
    this.stop();
    this.emitter.clear();
    for (const c of this.cleanups.splice(0)) c();
    this.video.remove();
  }

  getCurrentTime(): number {
    return this.video.currentTime;
  }

  getDuration(): number {
    const d = this.video.duration;
    return Number.isFinite(d) ? d : 0;
  }

  getState(): PlayerState {
    return this.state;
  }

  audioTracks(): Track[] {
    return [];
  }

  subtitleTracks(): Track[] {
    return [];
  }

  selectAudio(_id: number): void {
    // Não suportado no <video> do Chrome.
  }

  selectSubtitle(_id: number | null): void {
    // Não suportado no <video> do Chrome.
  }
}
