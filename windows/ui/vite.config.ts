import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { transformTizenHtml } from '../../tv/dev/tizen-html.ts';

const root = import.meta.dirname;

/**
 * Interface de notebook do app de Windows. Reusa a camada sem UI do app da TV (`@tv/api`,
 * `@tv/data`, `@tv/player`) sem copiar. A saída vai para `windows/app`, que o Electron abre por
 * `file://`: um bundle só, carregado como script clássico (módulo em file:// esbarra em CORS),
 * igual ao build da TV, só que sem o `webapis.js` da Samsung.
 */
export default defineConfig({
  base: './',
  plugins: [
    react(),
    {
      name: 'iptv-file-html',
      apply: 'build',
      transformIndexHtml: {
        order: 'post',
        handler: (html) => transformTizenHtml(html, { webapis: false }),
      },
    },
  ],
  resolve: {
    alias: { '@tv': resolve(root, '../../tv/src') },
    // O código do tv/ importa react/idb-keyval: resolve sempre as cópias daqui (um React só).
    dedupe: ['react', 'react-dom', 'idb-keyval'],
  },
  server: { host: 'localhost', port: 5174, strictPort: false },
  preview: { host: 'localhost', port: 4174 },
  build: {
    outDir: resolve(root, '../app'),
    emptyOutDir: true,
    target: 'chrome130',
    modulePreload: false,
    sourcemap: false,
    assetsInlineLimit: 0,
    rolldownOptions: { output: { format: 'iife' } },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
