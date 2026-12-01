import type { Plugin } from 'vite';

/** Biblioteca `webapis` (AVPlay) da Samsung: o caminho `$WEBAPIS` só existe na TV. */
export const WEBAPIS_SCRIPT = '<script src="$WEBAPIS/webapis/webapis.js"></script>';

export interface TizenHtmlOptions {
  /** Injeta o `webapis.js` da Samsung (padrão). `false` no app de Windows (`windows/ui`), onde ele não existe. */
  webapis?: boolean;
}

/** Ajusta o HTML gerado pelo Vite para rodar de `file://` (ver `tizenHtml`). */
export function transformTizenHtml(html: string, options: TizenHtmlOptions = {}): string {
  const withApis =
    options.webapis === false ? html : html.replace('</title>', `</title>\n    ${WEBAPIS_SCRIPT}`);
  return withApis
    .replace(/<script type="module" crossorigin/g, '<script defer')
    .replace(/<link rel="stylesheet" crossorigin/g, '<link rel="stylesheet"')
    .replace(/<link rel="modulepreload"[^>]*>/g, '');
}

/**
 * O app da TV roda de `file://` dentro do .wgt. Script `type="module"` com `crossorigin`
 * exige CORS e falha nesse esquema, então o build gera um único bundle IIFE e o HTML o carrega
 * como script clássico com `defer`. Também injeta o `webapis.js` (sem ele `window.webapis` não
 * existe). O app de Windows (`windows/ui`) reusa `transformTizenHtml` sem o `webapis.js`.
 */
export function tizenHtml(options: TizenHtmlOptions = {}): Plugin {
  return {
    name: 'iptv-tizen-html',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return transformTizenHtml(html, options);
      },
    },
  };
}
