import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { Plugin } from 'vite';

/** Caminho do proxy de desenvolvimento. Só existe no `vite` dev server (apply: 'serve'). */
export const DEV_PROXY_PATH = '/__proxy';

// user-agent: alguns servidores Xtream recusam (403) o UA padrão do Node; repassar o do navegador
// imita a TV, que chama o servidor direto com o UA dela.
const FORWARD_REQUEST_HEADERS = ['range', 'accept', 'user-agent'] as const;
const FORWARD_RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'cache-control',
] as const;

/** Extrai e valida a URL de destino (`?url=`). Só http/https. */
export function parseProxyTarget(rawUrl: string | undefined): URL | null {
  if (!rawUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, 'http://localhost');
  } catch {
    return null;
  }
  const target = parsed.searchParams.get('url');
  if (!target) return null;
  try {
    const url = new URL(target);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.end();
    return;
  }
  const target = parseProxyTarget(req.url);
  if (!target) {
    res.statusCode = 400;
    res.end('URL inválida');
    return;
  }
  const headers: Record<string, string> = {};
  for (const name of FORWARD_REQUEST_HEADERS) {
    const value = req.headers[name];
    if (typeof value === 'string') headers[name] = value;
  }
  const abort = new AbortController();
  req.on('close', () => {
    abort.abort();
  });
  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      redirect: 'follow',
      signal: abort.signal,
    });
    res.statusCode = upstream.status;
    for (const name of FORWARD_RESPONSE_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    res.setHeader('cache-control', 'no-store');
    if (!upstream.body || req.method === 'HEAD') {
      res.end();
      return;
    }
    Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>)
      .on('error', () => res.destroy())
      .pipe(res);
  } catch {
    // Mensagem fixa: o erro do fetch cita a URL (que leva a senha). Nunca logar.
    if (!res.headersSent) {
      res.statusCode = 502;
      res.end('Falha no proxy');
    } else {
      res.destroy();
    }
  }
}

/**
 * Proxy só de desenvolvimento para contornar o CORS dos servidores Xtream no navegador do Mac.
 * Na TV (Tizen) o app chama o servidor direto (config.xml libera o acesso).
 * Não loga nada: a URL de destino contém usuário e senha.
 */
export function devProxy(): Plugin {
  return {
    name: 'iptv-dev-proxy',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(DEV_PROXY_PATH, (req, res) => {
        void handle(req, res);
      });
    },
  };
}
