import type { Credentials } from './types';

const ENDPOINT_NAMES = new Set(['get.php', 'player_api.php', 'panel_api.php', 'xmltv.php', 'c']);
const ENDPOINT_SUFFIXES = ['.php', '.m3u', '.m3u8'];

function nonEmpty(value: string | null | undefined): string | undefined {
  const t = value?.trim();
  return t ? t : undefined;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Converte o link M3U do Xtream (`get.php?username=U&password=P&type=m3u_plus`) ou um endereço
 * solto (`servidor.com:8080/`) em servidor + credenciais. Função pura, sem rede.
 * `server` sai normalizado: sem query, sem barra final e sem o endpoint.
 */
export function parseServerLink(raw: string): Partial<Credentials> | null {
  let input = raw.trim();
  if (!input || /\s/.test(input)) return null;
  const lower = input.toLowerCase();
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) {
    if (lower.includes('://')) return null;
    input = `http://${input}`;
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  // "abc" digitado pela metade não conta como servidor.
  if (!(host === 'localhost' || host.includes('.') || host.includes(':') || host.startsWith('[')))
    return null;

  const username = nonEmpty(url.searchParams.get('username')) ?? nonEmpty(safeDecode(url.username));
  const password = nonEmpty(url.searchParams.get('password')) ?? nonEmpty(safeDecode(url.password));

  const segments = url.pathname.split('/').filter(Boolean);
  const last = segments[segments.length - 1]?.toLowerCase();
  if (last && (ENDPOINT_NAMES.has(last) || ENDPOINT_SUFFIXES.some((s) => last.endsWith(s)))) {
    segments.pop();
  }
  const path = segments.length ? `/${segments.join('/')}` : '';
  const result: Partial<Credentials> = { server: `${url.protocol}//${url.host}${path}` };
  if (username) result.username = username;
  if (password) result.password = password;
  return result;
}

/** `host[:porta]` para mostrar ao usuário sem expor credenciais. */
export function displayHost(server: string): string {
  try {
    return new URL(server).host;
  } catch {
    // Texto que não é URL pode ter qualquer coisa (inclusive a senha): não mostra.
    return '—';
  }
}
