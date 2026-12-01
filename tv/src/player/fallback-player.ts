import {
  Emitter,
  type OpenOptions,
  type PlayerAdapter,
  type PlayerEvent,
  type PlayerEventMap,
  type PlayerState,
  type Track,
} from './player-adapter';

const EVENTS: readonly PlayerEvent[] = [
  'time',
  'duration',
  'buffering',
  'ended',
  'error',
  'state',
  'tracks',
  'subtitle',
  'closed',
];

/**
 * Usa `primary` (mpv no desktop) e, se o `open` dele rejeitar com `isUnavailable` (máquina sem
 * mpv), troca de vez para `fallback()` (o `<video>`) e abre de novo nele. Os ouvintes da tela
 * ficam aqui e seguem o player atual.
 */
export class FallbackPlayer implements PlayerAdapter {
  private current: PlayerAdapter;
  private readonly emitter = new Emitter();
  private unbind: () => void;
  private destroyed = false;

  constructor(
    primary: PlayerAdapter,
    private readonly fallback: () => PlayerAdapter,
    private readonly isUnavailable: (error: unknown) => boolean,
  ) {
    this.current = primary;
    this.unbind = this.bind(primary);
  }

  get kind(): PlayerAdapter['kind'] {
    return this.current.kind;
  }

  private bind(player: PlayerAdapter): () => void {
    const offs = EVENTS.map((event) =>
      player.on(event, (payload) => {
        this.emitter.emit(event, payload);
      }),
    );
    return () => {
      for (const off of offs) off();
    };
  }

  on<E extends PlayerEvent>(event: E, listener: (payload: PlayerEventMap[E]) => void): () => void {
    return this.emitter.on(event, listener);
  }

  async open(url: string, options?: OpenOptions): Promise<void> {
    const player = this.current;
    try {
      await player.open(url, options);
    } catch (error) {
      if (this.destroyed || player !== this.current || !this.isUnavailable(error)) throw error;
      this.unbind();
      player.destroy();
      this.current = this.fallback();
      this.unbind = this.bind(this.current);
      await this.current.open(url, options);
    }
  }

  play(): void {
    this.current.play();
  }

  pause(): void {
    this.current.pause();
  }

  seek(seconds: number): void {
    this.current.seek(seconds);
  }

  stop(): void {
    this.current.stop();
  }

  destroy(): void {
    this.destroyed = true;
    this.unbind();
    this.emitter.clear();
    this.current.destroy();
  }

  getCurrentTime(): number {
    return this.current.getCurrentTime();
  }

  getDuration(): number {
    return this.current.getDuration();
  }

  getState(): PlayerState {
    return this.current.getState();
  }

  audioTracks(): Track[] {
    return this.current.audioTracks();
  }

  subtitleTracks(): Track[] {
    return this.current.subtitleTracks();
  }

  selectAudio(id: number): void {
    this.current.selectAudio(id);
  }

  selectSubtitle(id: number | null): void {
    this.current.selectSubtitle(id);
  }
}
