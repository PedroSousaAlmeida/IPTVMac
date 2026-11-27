export type PlayerErrorCode = 'network' | 'unsupported' | 'decode' | 'unknown';

export type PlayerState = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';

export interface Track {
  /** Índice do player (AVPlay) ou posição na lista (<video>). */
  id: number;
  /** Código do idioma como veio (ex. "por", "pt", "eng"); pode faltar. */
  language?: string;
  /** Texto para a UI ("Português", "Faixa 2"...). */
  label: string;
  active: boolean;
}

/** Payload de cada evento. Tempos em segundos. Erro só com código fixo (sem texto da rede). */
export interface PlayerEventMap {
  time: number;
  duration: number;
  buffering: boolean;
  ended: undefined;
  error: PlayerErrorCode;
  state: PlayerState;
  /** Faixas de áudio/legenda disponíveis mudaram (depois de abrir). */
  tracks: undefined;
  /** Legenda atual ('' = apagar). AVPlay não desenha legenda: a UI desenha este texto. */
  subtitle: string;
}

export type PlayerEvent = keyof PlayerEventMap;

export interface OpenOptions {
  /** Começar em (segundos). */
  startAt?: number;
  /** Ao vivo: sem seek; buffer menor. */
  live?: boolean;
}

/**
 * Player da TV. Implementações: AVPlay (Tizen, player nativo com hardware) e <video> (navegador
 * de desenvolvimento, só mp4). A URL contém a senha: nenhuma implementação loga ou expõe a URL.
 */
export interface PlayerAdapter {
  readonly kind: 'avplay' | 'html5';
  /** Abre e começa a tocar. Rejeita só se a abertura falhar de imediato (o evento 'error' também sai). */
  open(url: string, options?: OpenOptions): Promise<void>;
  play(): void;
  pause(): void;
  /** Posição absoluta em segundos. */
  seek(seconds: number): void;
  stop(): void;
  /** Libera o player e remove o elemento do container. Depois disso não use mais. */
  destroy(): void;
  getCurrentTime(): number;
  getDuration(): number;
  getState(): PlayerState;
  audioTracks(): Track[];
  subtitleTracks(): Track[];
  selectAudio(id: number): void;
  /** null = sem legenda. */
  selectSubtitle(id: number | null): void;
  on<E extends PlayerEvent>(event: E, listener: (payload: PlayerEventMap[E]) => void): () => void;
}

type AnyListener = (payload: unknown) => void;

/** Emissor tipado: a assinatura genérica de `on`/`emit` garante o par evento → payload. */
export class Emitter {
  private readonly listeners = new Map<PlayerEvent, Set<AnyListener>>();

  on<E extends PlayerEvent>(event: E, listener: (payload: PlayerEventMap[E]) => void): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const s = set;
    const l = listener as AnyListener;
    s.add(l);
    return () => {
      s.delete(l);
    };
  }

  emit<E extends PlayerEvent>(event: E, payload: PlayerEventMap[E]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const l of Array.from(set)) {
      try {
        l(payload);
      } catch {
        // Um ouvinte com erro não derruba os outros nem o player.
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}

const LANGUAGE_NAMES: Record<string, string> = {
  por: 'Português',
  pt: 'Português',
  'pt-br': 'Português (Brasil)',
  pob: 'Português (Brasil)',
  eng: 'Inglês',
  en: 'Inglês',
  spa: 'Espanhol',
  es: 'Espanhol',
  fre: 'Francês',
  fra: 'Francês',
  fr: 'Francês',
  ita: 'Italiano',
  it: 'Italiano',
  ger: 'Alemão',
  deu: 'Alemão',
  de: 'Alemão',
  jpn: 'Japonês',
  ja: 'Japonês',
};

export function trackLabel(language: string | undefined, index: number, fallback: string): string {
  const key = language?.trim().toLowerCase();
  if (key && key !== 'und') return LANGUAGE_NAMES[key] ?? key.toUpperCase();
  return `${fallback} ${index + 1}`;
}
