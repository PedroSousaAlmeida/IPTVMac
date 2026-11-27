import { baseUrl } from '../api/stream-url';
import type { Credentials } from '../api/types';

/** cyrb53: hash rápido de 53 bits. Não é segredo: só separa dados por conta. */
function cyrb53(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

/**
 * Identificador da conta (servidor + usuário), usado nas chaves do IndexedDB.
 * NUNCA inclui a senha: trocar a senha mantém histórico e favoritos.
 */
export function accountKey(creds: Pick<Credentials, 'server' | 'username'>): string {
  return cyrb53(`${baseUrl(creds.server).toLowerCase()}|${creds.username}`);
}
