import type { ReleaseInfo } from './contract.ts';
import type { ShellHost } from './boot.ts';
import type { ReleaseFiles } from './release-store.ts';

/** Pasta da versão de fábrica dentro do .wgt. */
export const FACTORY_DIR = 'app/';

/**
 * GET sem cookies nem referrer, com prazo e teto de tamanho. Erros saem sem a URL (a URL do
 * manifest não tem segredo, mas o padrão do projeto é não repassar URL em erro).
 */
export async function fetchBytes(
  url: string,
  timeoutMs: number,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => {
    controller?.abort();
  }, timeoutMs);
  try {
    const init: RequestInit = {
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    };
    if (controller) init.signal = controller.signal;
    const res = await fetch(url, init);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const declared = Number(res.headers.get('content-length') ?? '0');
    if (declared > maxBytes) throw new Error('resposta grande demais');
    const buf = await res.arrayBuffer();
    if (buf.byteLength > maxBytes) throw new Error('resposta grande demais');
    return new Uint8Array(buf);
  } finally {
    clearTimeout(timer);
  }
}

function waitLoad(el: HTMLScriptElement | HTMLLinkElement): Promise<void> {
  return new Promise((resolve, reject) => {
    el.onload = () => {
      resolve();
    };
    el.onerror = () => {
      reject(new Error('falha ao carregar arquivo do app'));
    };
  });
}

function blobUrl(text: string, type: string): string {
  return URL.createObjectURL(new Blob([text], { type }));
}

/** Liga a casca à página: injeta o app (blob: para versão baixada, arquivo do pacote para a de fábrica). */
export function createDomHost(): ShellHost {
  return {
    async run(release: ReleaseInfo, files: ReleaseFiles | null) {
      const urls: string[] = [];
      const source = (path: string, type: string): string => {
        if (!files) return FACTORY_DIR + path;
        const text = files[path];
        if (text === undefined) throw new Error('arquivo ausente');
        const url = blobUrl(text, type);
        urls.push(url);
        return url;
      };
      try {
        for (const path of release.styles) {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = source(path, 'text/css');
          const loaded = waitLoad(link);
          document.head.appendChild(link);
          await loaded;
        }
        for (const path of release.scripts) {
          const script = document.createElement('script');
          script.async = false;
          script.src = source(path, 'text/javascript');
          const loaded = waitLoad(script);
          document.body.appendChild(script);
          await loaded;
        }
      } finally {
        // `onload` do script vem depois da execução: o blob já não é necessário.
        for (const url of urls) URL.revokeObjectURL(url);
      }
    },
    onUncaughtError(cb) {
      // Sem captura: erro de carregamento de imagem/vídeo não sobe até a janela, só erro de script.
      window.addEventListener('error', (e) => {
        if (e instanceof ErrorEvent) cb();
      });
    },
    exposeBridge(bridge) {
      window.iptvShell = bridge;
    },
    reload() {
      window.location.reload();
    },
    schedule(cb, ms) {
      const id = setTimeout(cb, ms);
      return () => {
        clearTimeout(id);
      };
    },
  };
}
