import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { devProxy } from './dev/dev-proxy.ts';
import { tizenHtml } from './dev/tizen-html.ts';

export default defineConfig({
  base: './',
  plugins: [react(), devProxy(), tizenHtml()],
  server: { host: 'localhost', port: 5173, strictPort: false },
  preview: { host: 'localhost' },
  build: {
    // Build do app. A casca (vite.shell.config.ts) vem depois e embute este como versão de fábrica.
    outDir: 'dist/app',
    target: 'chrome69',
    cssTarget: 'chrome69',
    modulePreload: false,
    sourcemap: false,
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: { format: 'iife' },
    },
  },
  test: {
    environment: 'node',
    passWithNoTests: true,
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'dev/**/*.test.ts', 'shell/**/*.test.ts'],
  },
});
