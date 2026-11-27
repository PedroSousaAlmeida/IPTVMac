import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { buildNumberFromEnv, collectRelease } from './dev/app-release.ts';
import { tizenHtml } from './dev/tizen-html.ts';
import { APP_MIN_SHELL } from './shell/contract.ts';
import { isHttpsUrl } from './shell/updater.ts';
import { DEFAULT_MANIFEST_URL } from './shell/update-config.ts';

/**
 * Build da casca (`dist/shell`): index.html + carregador. Roda DEPOIS do build do app
 * (`dist/app`), que vira a versão de fábrica embutida no .wgt.
 */
const root = import.meta.dirname;
const distApp = resolve(root, 'dist/app');

function factoryRelease() {
  if (!existsSync(resolve(distApp, 'index.html'))) {
    throw new Error('dist/app/index.html não existe: rode o build do app antes (npm run build).');
  }
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
    version: string;
  };
  return collectRelease(distApp, pkg.version, buildNumberFromEnv(), APP_MIN_SHELL).release;
}

const manifestUrl = process.env.TV_UPDATE_MANIFEST_URL?.trim() || DEFAULT_MANIFEST_URL;
if (!isHttpsUrl(manifestUrl)) throw new Error('TV_UPDATE_MANIFEST_URL precisa ser https.');

export default defineConfig({
  root: resolve(root, 'shell'),
  base: './',
  publicDir: resolve(root, 'public'),
  plugins: [tizenHtml()],
  define: {
    __SHELL_FACTORY__: JSON.stringify(factoryRelease()),
    __SHELL_MANIFEST_URL__: JSON.stringify(manifestUrl),
  },
  build: {
    outDir: resolve(root, 'dist/shell'),
    emptyOutDir: true,
    target: 'chrome69',
    modulePreload: false,
    sourcemap: false,
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: { format: 'iife', entryFileNames: 'loader.js' },
    },
  },
});
