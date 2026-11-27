import { safeExt } from './flex';
import type { Credentials, MediaKind } from './types';

const DEFAULT_EXT: Record<MediaKind, string> = { movie: 'mp4', series: 'mp4', live: 'ts' };

/** Endereço base sem barra final. */
export function baseUrl(server: string): string {
  return server.trim().replace(/\/+$/, '');
}

/**
 * URL de reprodução: `{server}/{movie|series|live}/{user}/{pass}/{id}.{ext}`.
 * Cada segmento com `encodeURIComponent` (senha com `/` ou `#` não quebra o path); extensão só
 * alfanumérica. Contém a senha: NUNCA logar, mostrar na UI nem usar como chave de cache.
 */
export function streamUrl(creds: Credentials, kind: MediaKind, id: number, ext?: string): string {
  if (!Number.isSafeInteger(id) || id < 0) throw new RangeError('id de stream inválido');
  const extension = safeExt(ext) ?? DEFAULT_EXT[kind];
  return [
    baseUrl(creds.server),
    kind,
    encodeURIComponent(creds.username),
    encodeURIComponent(creds.password),
    encodeURIComponent(`${id}.${extension}`),
  ].join('/');
}

/** Canal ao vivo: `.ts` é o padrão do Xtream; `.m3u8` (HLS) é a alternativa se o `.ts` falhar. */
export function liveStreamUrls(creds: Credentials, id: number): { ts: string; m3u8: string } {
  return { ts: streamUrl(creds, 'live', id, 'ts'), m3u8: streamUrl(creds, 'live', id, 'm3u8') };
}
