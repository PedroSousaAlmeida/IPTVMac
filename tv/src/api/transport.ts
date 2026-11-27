import { XtreamError } from './errors';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** Caminho do proxy do Vite (dev/dev-proxy.ts). Só existe no `npm run dev`. */
export const DEV_PROXY_PATH = '/__proxy';

/**
 * No navegador de desenvolvimento, toda chamada passa pelo proxy local (CORS dos servidores
 * Xtream). No build (TV) chama o servidor direto: o config.xml libera o acesso.
 */
export function viaDevProxy(url: string, dev: boolean = import.meta.env.DEV): string {
  return dev ? `${DEV_PROXY_PATH}?url=${encodeURIComponent(url)}` : url;
}

export interface GetJsonOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchFn?: FetchFn;
  dev?: boolean;
}

export const DEFAULT_TIMEOUT_MS = 20_000;

const defaultFetch: FetchFn = (input, init) => fetch(input, init);

/**
 * GET + JSON com timeout e cancelamento. Erros viram `XtreamError` com mensagem fixa;
 * a URL (que leva a senha) nunca entra em mensagem nem log.
 * Chromium 69 não tem `AbortSignal.any`/`AbortSignal.timeout`: o encadeamento é manual.
 */
export async function getJson(url: string, options: GetJsonOptions = {}): Promise<unknown> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal, fetchFn = defaultFetch } = options;
  if (signal?.aborted) throw new XtreamError('aborted');
  const controller = new AbortController();
  // Objeto (não `let`): o TS não enxerga a mudança feita dentro do setTimeout.
  const state = { timedOut: false };
  const timer = setTimeout(() => {
    state.timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = (): void => {
    controller.abort();
  };
  signal?.addEventListener('abort', onAbort);
  try {
    let response: Response;
    try {
      response = await fetchFn(viaDevProxy(url, options.dev), {
        method: 'GET',
        signal: controller.signal,
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      });
    } catch {
      throw new XtreamError(state.timedOut ? 'timeout' : signal?.aborted ? 'aborted' : 'network');
    }
    if (response.status === 401 || response.status === 403) throw new XtreamError('auth');
    if (!response.ok) throw new XtreamError('badServer');
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new XtreamError(
        state.timedOut ? 'timeout' : signal?.aborted ? 'aborted' : 'badResponse',
      );
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
