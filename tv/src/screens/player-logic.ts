import type { PlayerErrorCode } from '../player';

/** Mensagens fixas: nunca o texto do player/rede (pode citar a URL com a senha). */
const ERROR_MESSAGES: Record<PlayerErrorCode, string> = {
  network: 'Não foi possível conectar ao vídeo. Verifique a internet e tente de novo.',
  unsupported: 'A TV não consegue tocar este formato de vídeo.',
  decode: 'O vídeo veio com defeito e não pôde ser reproduzido.',
  unknown: 'Não foi possível reproduzir este vídeo.',
};

/** "Tentar em outra lista" sem resultado. */
export const NOT_FOUND_ELSEWHERE = 'Não encontramos este título nas outras listas.';

export function playerErrorMessage(code: PlayerErrorCode): string {
  return ERROR_MESSAGES[code];
}

/** Próximo índice dando a volta (zapping: depois do último canal vem o primeiro). */
export function wrapIndex(index: number, count: number, delta: number): number {
  if (count <= 0) return 0;
  return (((index + delta) % count) + count) % count;
}

/**
 * Alvo de um salto (←/→ ±10 s). Vários toques seguidos somam a partir do alvo anterior
 * (o player ainda não chegou lá). Nunca passa do fim: para 5 s antes, senão o vídeo acaba.
 */
export function seekTarget(base: number, delta: number, duration: number): number {
  const target = base + delta;
  const max = duration > 0 ? Math.max(0, duration - 5) : Number.POSITIVE_INFINITY;
  return Math.min(Math.max(0, target), max);
}

/** Salvar progresso no máximo a cada N segundos de vídeo (o store ainda agrupa a escrita). */
export const PROGRESS_SAVE_EVERY_SECS = 5;

export function shouldSaveProgress(lastSaved: number, now: number): boolean {
  return Math.abs(now - lastSaved) >= PROGRESS_SAVE_EVERY_SECS;
}
