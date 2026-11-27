import type { Plugin } from 'vite';

/** Biblioteca `webapis` (AVPlay) da Samsung: o caminho `$WEBAPIS` só existe na TV. */
export const WEBAPIS_SCRIPT = '<script src="$WEBAPIS/webapis/webapis.js"></script>';

/**
 * O app da TV roda de `file://` dentro do .wgt. Script `type="module"` com `crossorigin`
 * exige CORS e falha nesse esquema, então o build gera um único bundle IIFE e o HTML o carrega
 * como script clássico com `defer`. Também injeta o `webapis.js` (sem ele `window.webapis` não existe).
 */
export function tizenHtml(): Plugin {
  return {
    name: 'iptv-tizen-html',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return html
          .replace('</title>', `</title>\n    ${WEBAPIS_SCRIPT}`)
          .replace(/<script type="module" crossorigin/g, '<script defer')
          .replace(/<link rel="stylesheet" crossorigin/g, '<link rel="stylesheet"')
          .replace(/<link rel="modulepreload"[^>]*>/g, '');
      },
    },
  };
}
