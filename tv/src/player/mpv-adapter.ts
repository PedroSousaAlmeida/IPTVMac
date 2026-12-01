import type { RemoteKey } from '../ui/remote-keys';
import {
  Emitter,
  trackLabel,
  type OpenOptions,
  type PlayerAdapter,
  type PlayerErrorCode,
  type PlayerEvent,
  type PlayerEventMap,
  type PlayerInfo,
  type PlayerState,
  type Track,
} from './player-adapter';

/** A máquina não tem mpv (`start()` devolveu false). Quem cria o player cai no `<video>`. */
export class MpvUnavailableError extends Error {
  constructor() {
    super('mpv indisponível');
    this.name = 'MpvUnavailableError';
  }
}

/** Erro do `end-file` da mpv → código fixo. O texto da mpv nunca sai daqui. */
export function mapMpvError(fileError: string | undefined): PlayerErrorCode {
  return fileError?.toLowerCase().includes('unrecognized file format') ? 'unsupported' : 'network';
}

/**
 * Teclas da janela da mpv (`input.conf`: `script-message iptv-key <ação>`) → ação do controle.
 * Só as que o `input.conf` manda; o resto vira null.
 */
export function mpvKeyToRemote(arg: string | undefined): RemoteKey | null {
  switch (arg) {
    case 'up':
    case 'down':
    case 'ok':
    case 'channelUp':
    case 'channelDown':
      return { action: arg };
    default: {
      const m = /^digit:([0-9])$/.exec(arg ?? '');
      return m?.[1] ? { action: 'digit', digit: Number(m[1]) } : null;
    }
  }
}

/** Tamanho máximo do título mandado à mpv (o processo principal recusa acima disso). */
export const MAX_TITLE_LENGTH = 200;
const DEFAULT_TITLE = 'IPTV';

/**
 * Título da janela e da barra da uosc (`force-media-title`). Sem título, "IPTV": nunca o nome do
 * arquivo nem a URL (que leva a senha). Algo com cara de URL também vira "IPTV".
 */
export function mediaTitle(title: string | undefined): string {
  // Caracteres de controle viram espaço (sem regex de controle, que o lint barra).
  const printable = Array.from(title ?? '', (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : ch;
  }).join('');
  // `${` seria expansão de propriedade da mpv (o processo principal recusa): quebra o par.
  const clean = printable.replace(/\s+/g, ' ').replace(/\$\{/g, '$ {').trim();
  if (!clean || clean.includes('://')) return DEFAULT_TITLE;
  return clean.length > MAX_TITLE_LENGTH ? `${clean.slice(0, MAX_TITLE_LENGTH - 1)}…` : clean;
}

/** Limites do JSON de infos (o processo principal recusa acima de 4 KB). */
export const MAX_INFO_BYTES = 4096;
const MAX_PLOT_LENGTH = 600;
const MAX_EPISODE_LENGTH = 160;

/** Texto limpo para o `iptv-info.lua`: sem controle, sem `${`, sem URL (vira ausente), limitado. */
function infoText(value: string | undefined, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const printable = Array.from(value, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : ch;
  }).join('');
  const clean = printable.replace(/\s+/g, ' ').replace(/\$\{/g, '$ {').trim();
  if (!clean || clean.includes('://')) return undefined;
  const chars = Array.from(clean);
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : clean;
}

/**
 * JSON das infos do item para `script-message-to iptv_info info <json>`: só ano, nota, sinopse,
 * episódio e se é ao vivo, validados e limitados (cabe sempre nos 4 KB do processo principal).
 */
export function mediaInfoJson(info: PlayerInfo | undefined, live: boolean): string {
  const out: { year?: number; rating?: number; plot?: string; episode?: string; live: boolean } = {
    live,
  };
  const year = info?.year;
  if (typeof year === 'number' && Number.isInteger(year) && year >= 1880 && year <= 2100)
    out.year = year;
  const rating = info?.rating;
  if (typeof rating === 'number' && Number.isFinite(rating) && rating > 0 && rating <= 10)
    out.rating = Math.round(rating * 10) / 10;
  const episode = infoText(info?.episode, MAX_EPISODE_LENGTH);
  if (episode) out.episode = episode;
  // 600 + 160 caracteres de até 4 bytes cabem com folga nos 4 KB (teste do pior caso).
  const plot = infoText(info?.plot, MAX_PLOT_LENGTH);
  if (plot) out.plot = plot;
  return JSON.stringify(out);
}

interface MpvTrack {
  id: number;
  type: string;
  lang?: string;
  selected: boolean;
}

/** `track-list` da mpv, tolerante: entrada sem id/tipo é descartada. */
export function readTrackList(data: unknown): MpvTrack[] {
  if (!Array.isArray(data)) return [];
  const out: MpvTrack[] = [];
  for (const raw of data as unknown[]) {
    if (typeof raw !== 'object' || raw === null) continue;
    const t = raw as Record<string, unknown>;
    if (typeof t.id !== 'number' || typeof t.type !== 'string') continue;
    const track: MpvTrack = { id: t.id, type: t.type, selected: t.selected === true };
    if (typeof t.lang === 'string' && t.lang.trim()) track.lang = t.lang.trim();
    out.push(track);
  }
  return out;
}

/**
 * Player do app de desktop (Electron, pasta `windows/`): a mpv toca numa janela própria em tela
 * cheia e é controlada pelo JSON IPC dela, via `window.iptvDesktop.mpv`. A URL (com a senha) só
 * vai no `loadfile`; nada aqui loga ou guarda a URL.
 *
 * As mensagens da mpv não dizem a qual arquivo pertencem; o estado 'idle' (depois de `stop`)
 * descarta as que chegarem atrasadas.
 */
export class MpvAdapter implements PlayerAdapter {
  readonly kind = 'mpv' as const;
  private readonly bridge: IptvDesktopMpv;
  private readonly onKey: (key: RemoteKey) => void;
  private readonly emitter = new Emitter();
  private readonly offMessage: () => void;
  private state: PlayerState = 'idle';
  private time = 0;
  private duration = 0;
  private live = false;
  private trackList: MpvTrack[] = [];
  private openToken = 0;
  private pending: { token: number; resolve: () => void; reject: (e: Error) => void } | undefined;
  private destroyed = false;

  constructor(bridge: IptvDesktopMpv, onKey: (key: RemoteKey) => void) {
    this.bridge = bridge;
    this.onKey = onKey;
    this.offMessage = bridge.onMessage((m) => {
      this.handle(m);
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

  /** Fecha a promessa do `open` em espera (a de uma carga trocada resolve quieta, sem erro). */
  private settle(error?: Error): void {
    const p = this.pending;
    this.pending = undefined;
    if (!p) return;
    if (error && p.token === this.openToken) p.reject(error);
    else p.resolve();
  }

  private handle(m: MpvMessage): void {
    if (this.destroyed) return;
    if (m.event === 'client-message') {
      if (m.args?.[0] !== 'iptv-key') return;
      const key = mpvKeyToRemote(m.args[1]);
      if (key) this.onKey(key);
      return;
    }
    if (m.event === 'closed') {
      // A janela da mpv fechou (Esc, botão de fechar): a tela do player sai.
      this.openToken++;
      this.settle();
      this.setState('idle');
      this.emitter.emit('buffering', false);
      this.emitter.emit('closed', undefined);
      return;
    }
    if (this.state === 'idle') return; // resto de um arquivo já parado
    switch (m.event) {
      case 'property-change':
        this.property(m.name, m.data);
        return;
      case 'file-loaded':
        this.setState('playing');
        this.emitter.emit('buffering', false);
        this.emitter.emit('tracks', undefined);
        this.settle();
        return;
      case 'end-file':
        this.endFile(m.reason, m.file_error);
        return;
      default:
        return;
    }
  }

  private property(name: string | undefined, data: unknown): void {
    switch (name) {
      case 'time-pos':
        if (typeof data === 'number' && Number.isFinite(data)) {
          this.time = data;
          this.emitter.emit('time', data);
        }
        return;
      case 'duration':
        if (typeof data === 'number' && Number.isFinite(data)) {
          this.duration = data;
          this.emitter.emit('duration', data);
        }
        return;
      case 'pause':
        if (this.state === 'playing' && data === true) this.setState('paused');
        else if (this.state === 'paused' && data === false) this.setState('playing');
        return;
      case 'paused-for-cache':
        if (typeof data === 'boolean') this.emitter.emit('buffering', data);
        return;
      case 'track-list':
        this.trackList = readTrackList(data);
        this.emitter.emit('tracks', undefined);
        return;
      default:
        return;
    }
  }

  /**
   * Fim ou erro: fecha a janela da mpv antes de avisar a tela, senão ela (preta, em tela cheia)
   * esconderia o painel de erro / a contagem do próximo episódio. O próximo `open` abre outra.
   * O `quit` vem antes dos eventos porque a tela pode reabrir na hora (ao vivo: .ts → .m3u8).
   */
  private endFile(reason: string | undefined, fileError: string | undefined): void {
    if (reason === 'eof') {
      this.bridge.quit();
      this.setState('ended');
      this.emitter.emit('buffering', false);
      this.emitter.emit('ended', undefined);
      return;
    }
    if (reason === 'error') {
      this.bridge.quit();
      this.setState('error');
      this.settle(new Error('player'));
      this.emitter.emit('buffering', false);
      this.emitter.emit('error', mapMpvError(fileError));
    }
    // stop/redirect/quit: troca de arquivo ou parada pedida por nós.
  }

  async open(url: string, options: OpenOptions = {}): Promise<void> {
    const token = ++this.openToken;
    this.settle();
    this.live = options.live === true;
    this.time = 0;
    this.duration = 0;
    this.trackList = [];
    this.setState('loading');
    this.emitter.emit('buffering', true);
    let started: boolean;
    try {
      started = await this.bridge.start();
    } catch {
      started = false;
    }
    if (token !== this.openToken || this.destroyed) return;
    if (!started) {
      this.setState('idle');
      this.emitter.emit('buffering', false);
      throw new MpvUnavailableError();
    }
    const start = options.startAt ?? 0;
    const done = new Promise<void>((resolve, reject) => {
      this.pending = { token, resolve, reject };
    });
    this.bridge.command(['set_property', 'pause', false]);
    this.bridge.command([
      'set_property',
      'start',
      !this.live && start > 0 ? String(Math.floor(start)) : 'none',
    ]);
    this.bridge.command(['set_property', 'force-media-title', mediaTitle(options.title)]);
    this.bridge.command(['loadfile', url, 'replace']);
    // Infos da tela de pausa (iptv-info.lua). Sempre manda: sobrescreve as do item anterior.
    this.bridge.command([
      'script-message-to',
      'iptv_info',
      'info',
      mediaInfoJson(options.info, this.live),
    ]);
    return done;
  }

  play(): void {
    if (this.state === 'paused') this.bridge.command(['set_property', 'pause', false]);
  }

  pause(): void {
    if (!this.live && this.state === 'playing')
      this.bridge.command(['set_property', 'pause', true]);
  }

  seek(seconds: number): void {
    if (this.live || this.state === 'idle' || !Number.isFinite(seconds)) return;
    const max = this.duration > 0 ? this.duration - 1 : seconds;
    this.bridge.command(['seek', Math.max(0, Math.min(seconds, max)), 'absolute']);
  }

  stop(): void {
    this.openToken++;
    this.settle();
    if (this.state !== 'idle') this.bridge.command(['stop']);
    this.setState('idle');
  }

  destroy(): void {
    if (this.destroyed) return;
    this.openToken++;
    this.settle();
    this.destroyed = true;
    this.state = 'idle';
    this.emitter.clear();
    this.offMessage();
    this.bridge.quit();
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

  private tracks(type: string, fallback: string): Track[] {
    return this.trackList
      .filter((t) => t.type === type)
      .map((t, i) => {
        const track: Track = {
          id: t.id,
          label: trackLabel(t.lang, i, fallback),
          active: t.selected,
        };
        if (t.lang) track.language = t.lang;
        return track;
      });
  }

  audioTracks(): Track[] {
    return this.tracks('audio', 'Áudio');
  }

  subtitleTracks(): Track[] {
    return this.tracks('sub', 'Legenda');
  }

  selectAudio(id: number): void {
    this.bridge.command(['set_property', 'aid', id]);
  }

  selectSubtitle(id: number | null): void {
    // A mpv desenha a legenda na janela dela: o texto da UI fica sempre vazio.
    this.bridge.command(['set_property', 'sid', id === null ? 'no' : id]);
    this.emitter.emit('subtitle', '');
  }
}
