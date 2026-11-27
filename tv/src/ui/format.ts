/** Formatos de tempo para a tela (sempre a partir de números já validados pela camada de dados). */

/** 0:42, 12:05, 1:23:45. Valor inválido vira 0:00. */
export function formatDuration(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const ss = pad(seconds);
  return hours > 0 ? `${hours}:${pad(minutes)}:${ss}` : `${minutes}:${ss}`;
}

/** "1h 52min", "48min" (detalhes do filme). */
export function formatRuntime(totalSeconds: number): string {
  const minutes = Math.round(totalSeconds / 60);
  if (!Number.isFinite(minutes) || minutes <= 0) return '';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}min`;
  return rest === 0 ? `${hours}h` : `${hours}h ${pad(rest)}min`;
}

/** Hora local "20:30" a partir de ms. */
export function formatClock(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  const date = new Date(ms);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Fração 0–1 segura (barra de progresso). */
export function fraction(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  return Math.min(Math.max(part / whole, 0), 1);
}

/** Nota com uma casa: 7.5 → "7,5". */
export function formatRating(rating: number): string {
  return rating.toFixed(1).replace('.', ',');
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Contagem com separador de milhar: 21345 → "21.345" (sem Intl, igual em qualquer TV). */
export function formatCount(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
