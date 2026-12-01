/**
 * Ponte do app de desktop (Electron, pasta `windows/`). Só existe lá: na TV e no navegador
 * `window.iptvDesktop` é undefined. O preload expõe isto com `contextBridge`.
 */

export {};

declare global {
  /** Mensagem da mpv repassada pelo processo principal (JSON IPC da mpv, já filtrado). */
  interface MpvMessage {
    event: string;
    /** `property-change`: nome e valor. */
    name?: string;
    data?: unknown;
    /** `end-file`: eof, stop, quit, error, redirect. */
    reason?: string;
    file_error?: string;
    /** `client-message`: argumentos do `script-message`. */
    args?: string[];
  }

  type MpvArg = string | number | boolean;

  interface IptvDesktopMpv {
    /** Abre a mpv (se ainda não estiver aberta). `false` quando não há mpv nesta máquina. */
    start(): Promise<boolean>;
    /** Comando da mpv (o processo principal só aceita os da lista permitida). */
    command(args: readonly MpvArg[]): void;
    /** Fecha a mpv. */
    quit(): void;
    onMessage(listener: (message: MpvMessage) => void): () => void;
  }

  interface IptvDesktop {
    readonly platform: string;
    readonly mpv: IptvDesktopMpv;
  }

  interface Window {
    iptvDesktop?: IptvDesktop;
  }
}
