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

  type DesktopUpdateStatus =
    | 'disabled'
    | 'idle'
    | 'checking'
    | 'none'
    | 'available'
    | 'downloading'
    | 'downloaded'
    | 'installing'
    | 'error';

  /** Estado da atualização do app de Windows (`windows/updater.mjs`). */
  interface DesktopUpdateState {
    status: DesktopUpdateStatus;
    /** Versão instalada. */
    current: string;
    /** Versão nova (available/downloading/...). */
    version?: string;
    /** Progresso do download, 0–100. */
    percent?: number;
    error?: 'offline' | 'check' | 'download' | 'install';
    /** A busca foi pedida em Configurações (mostra o resultado). */
    manual?: boolean;
  }

  /** Só três pedidos, sem argumentos: a origem do download é fixa no app instalado. */
  interface IptvDesktopUpdates {
    /** Procura agora (resultado também chega por `onState`). Null se o pedido falhar. */
    check(): Promise<DesktopUpdateState | null>;
    /** Baixa a versão disponível e abre o assistente do instalador (fecha o app). */
    download(): Promise<DesktopUpdateState | null>;
    /** Abre o instalador já baixado. */
    install(): Promise<DesktopUpdateState | null>;
    /** Assina o estado; recebe na hora o último conhecido. Devolve como parar. */
    onState(listener: (state: DesktopUpdateState) => void): () => void;
  }

  interface IptvDesktop {
    readonly platform: string;
    /** Versão do app instalado (vazio se o processo principal não passou). Antes da 0.2.0: ausente. */
    readonly version?: string;
    readonly mpv: IptvDesktopMpv;
    /** Ausente em versões antigas do preload. */
    readonly updates?: IptvDesktopUpdates;
  }

  interface Window {
    iptvDesktop?: IptvDesktop;
  }
}
