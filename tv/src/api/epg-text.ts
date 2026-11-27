const BASE64_CHARS = /^[A-Za-z0-9+/=_-]+$/;
// Controle (fora \t \n \r), C1, caractere de substituição e uso privado: base64 de bytes aleatórios
// quase sempre cai aqui.
// eslint-disable-next-line no-control-regex
const UNREADABLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F�-]/;

/**
 * Texto do guia: o Xtream manda título/descrição em base64, mas há servidor que manda texto puro.
 * Decodifica só se parecer base64 e o resultado for UTF-8 legível; senão devolve o texto como veio.
 */
export function decodeEpgText(raw: string): string {
  const s = raw.trim();
  // Base64 MIME quebra linhas: as quebras não fazem parte do conteúdo.
  const compact = s.replace(/[\r\n]/g, '');
  if (compact.length < 4 || !BASE64_CHARS.test(compact)) return s;
  // Código curto em texto puro ("S1E1", "HD24") também passa como base64 sem padding.
  if (!compact.includes('=') && compact.length <= 12 && !/[a-z]/.test(compact)) return s;
  let padded = compact.replace(/-/g, '+').replace(/_/g, '/');
  const remainder = padded.length % 4;
  if (remainder === 1) return s;
  if (remainder > 0) padded += '='.repeat(4 - remainder);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    return s;
  }
  if (binary.length === 0) return s;
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return s;
  }
  return UNREADABLE.test(decoded) ? s : decoded.trim();
}
