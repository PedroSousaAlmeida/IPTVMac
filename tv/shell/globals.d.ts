import type { ReleaseInfo, ShellBridge } from './contract.ts';

declare global {
  /** Versão de fábrica embutida no .wgt (definida no build da casca, `vite.shell.config.ts`). */
  const __SHELL_FACTORY__: ReleaseInfo;
  /** URL do manifest (definida no build da casca). */
  const __SHELL_MANIFEST_URL__: string;

  interface Window {
    /** Ponte da casca para o app. Ausente no `npm run dev` (o app roda sem casca). */
    iptvShell?: ShellBridge;
  }
}

export {};
