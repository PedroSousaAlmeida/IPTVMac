// @ts-check
/**
 * Atualização com aviso do app de Windows (electron-updater, NSIS, sem assinatura).
 *
 * - Fonte: provedor `generic` na release fixa `win-latest` do GitHub (ver README "Atualização"),
 *   gravada no `app-update.yml` pelo electron-builder (`build.publish`). Nada de URL vinda da página.
 * - Nunca baixa nem instala sozinho (`autoDownload`/`autoInstallOnAppQuit` desligados): procura ao
 *   abrir e a cada 6 h e avisa a página; o usuário escolhe "Atualizar agora" (baixa com progresso e
 *   abre o assistente do instalador, fechando o app) ou "Depois".
 * - Erros viram mensagens fixas (sem URL nem detalhes do servidor).
 */

/** Intervalo entre buscas com o app aberto. */
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * @typedef {'disabled' | 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'error'} UpdateStatus
 * @typedef {{
 *   status: UpdateStatus,
 *   current: string,
 *   version?: string,
 *   percent?: number,
 *   error?: 'offline' | 'check' | 'download' | 'install',
 *   manual?: boolean,
 * }} UpdateState
 */

/**
 * O pedaço do `autoUpdater` (electron-updater) que usamos. Injetável nos testes.
 * @typedef {{
 *   autoDownload: boolean,
 *   autoInstallOnAppQuit: boolean,
 *   allowDowngrade: boolean,
 *   allowPrerelease: boolean,
 *   logger: unknown,
 *   on(event: string, listener: (...args: never[]) => void): unknown,
 *   checkForUpdates(): Promise<unknown>,
 *   downloadUpdate(): Promise<unknown>,
 *   quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void,
 * }} UpdaterLike
 */

/** Rede fora / servidor não achado: mensagem de "sem internet" em vez de erro genérico. */
const OFFLINE =
  /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_CONNECTION/;

/** @param {unknown} err */
function isOffline(err) {
  const text =
    err instanceof Error
      ? `${err.message} ${/** @type {{code?: unknown}} */ (err).code ?? ""}`
      : String(err);
  return OFFLINE.test(text);
}

export class UpdateService {
  /**
   * @param {{
   *   updater: UpdaterLike | null,
   *   currentVersion: string,
   *   onState: (state: UpdateState) => void,
   * }} options `updater` null = atualização desligada (dev, fora do Windows, app não empacotado).
   */
  constructor({ updater, currentVersion, onState }) {
    this.updater = updater;
    this.onState = onState;
    /** @type {UpdateState} */
    this.state = {
      status: updater ? "idle" : "disabled",
      current: currentVersion,
    };
    /** @type {Promise<UpdateState> | null} */
    this.checking = null;
    if (!updater) return;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowDowngrade = false;
    updater.allowPrerelease = false;
    updater.logger = null;
    updater.on("download-progress", (/** @type {{percent?: number}} */ p) => {
      if (this.state.status !== "downloading") return;
      const percent = Math.max(
        0,
        Math.min(100, Math.round(Number(p?.percent) || 0)),
      );
      if (percent !== this.state.percent) this.set({ ...this.state, percent });
    });
    // Erros também chegam por evento (além da promessa): a promessa é quem decide o estado.
    updater.on("error", () => undefined);
  }

  /** @param {UpdateState} state */
  set(state) {
    this.state = state;
    this.onState(state);
  }

  /** Estado atual (para a página que acabou de carregar). */
  current() {
    return this.state;
  }

  /**
   * Procura versão nova. `manual`: pedido em Configurações (a página mostra o resultado).
   * Não procura no meio de um download/instalação.
   * @param {boolean} manual
   * @returns {Promise<UpdateState>}
   */
  check(manual) {
    const updater = this.updater;
    if (!updater) return Promise.resolve(this.state);
    const busy = ["downloading", "downloaded", "installing"];
    if (busy.includes(this.state.status)) return Promise.resolve(this.state);
    if (this.checking) {
      if (manual) this.state = { ...this.state, manual: true };
      return this.checking;
    }
    const current = this.state.current;
    this.set({ status: "checking", current, manual });
    this.checking = (async () => {
      try {
        const result =
          /** @type {{isUpdateAvailable?: boolean, updateInfo?: {version?: unknown}} | null} */ (
            await updater.checkForUpdates()
          );
        const version = result?.updateInfo?.version;
        const available =
          result?.isUpdateAvailable === true &&
          typeof version === "string" &&
          version !== current;
        this.set(
          available
            ? {
                status: "available",
                current,
                version,
                manual: this.state.manual,
              }
            : { status: "none", current, manual: this.state.manual },
        );
      } catch (err) {
        this.set({
          status: "error",
          current,
          error: isOffline(err) ? "offline" : "check",
          manual: this.state.manual,
        });
      } finally {
        this.checking = null;
      }
      return this.state;
    })();
    return this.checking;
  }

  /**
   * "Atualizar agora": baixa (progresso vai para a página) e, baixado, abre o instalador.
   * @returns {Promise<UpdateState>}
   */
  async download() {
    const updater = this.updater;
    if (!updater || this.state.status !== "available") return this.state;
    const { current, version } = this.state;
    this.set({ status: "downloading", current, version, percent: 0 });
    try {
      await updater.downloadUpdate();
    } catch (err) {
      this.set({
        status: "error",
        current,
        version,
        error: isOffline(err) ? "offline" : "download",
        manual: true,
      });
      return this.state;
    }
    this.set({ status: "downloaded", current, version, percent: 100 });
    return this.install();
  }

  /**
   * Abre o assistente do instalador (não silencioso: o usuário clica) e fecha o app.
   * @returns {UpdateState}
   */
  install() {
    const updater = this.updater;
    if (!updater || this.state.status !== "downloaded") return this.state;
    const { current, version } = this.state;
    this.set({ status: "installing", current, version });
    try {
      updater.quitAndInstall(false, true);
    } catch {
      this.set({
        status: "error",
        current,
        version,
        error: "install",
        manual: true,
      });
    }
    return this.state;
  }
}
