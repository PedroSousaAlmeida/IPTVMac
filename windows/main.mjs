// @ts-check
/**
 * Processo principal do app de Windows: abre o build da interface de notebook (`ui/` → `app/index.html`) por
 * `file://` numa janela travada (sem Node, sem navegação, sem popups) e controla a mpv.
 */
import { app, BrowserWindow, ipcMain, Menu, session, shell } from "electron";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MpvController } from "./mpv-controller.mjs";
import { CHECK_INTERVAL_MS, UpdateService } from "./updater.mjs";

// Pasta de dados fixa em %APPDATA%\IPTV (nome antigo): trocar o nome do app não apaga listas nem histórico.
app.setPath("userData", join(app.getPath("appData"), "IPTV"));

const here = dirname(fileURLToPath(import.meta.url));
const indexHtml = join(here, "app", "index.html");

/** mpv: empacotada em `resources/mpv/mpv.exe`; em dev `MPV_PATH`, o PATH ou o Homebrew. */
function findMpv() {
  if (app.isPackaged) {
    const exe = join(
      process.resourcesPath,
      "mpv",
      process.platform === "win32" ? "mpv.exe" : "mpv",
    );
    return existsSync(exe) ? exe : null;
  }
  const fromEnv = process.env.MPV_PATH?.trim();
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : null;
  const exe = process.platform === "win32" ? "mpv.exe" : "mpv";
  const dirs = (process.env.PATH ?? "").split(
    process.platform === "win32" ? ";" : ":",
  );
  for (const dir of [...dirs, "/opt/homebrew/bin", "/usr/local/bin"]) {
    if (dir && existsSync(join(dir, exe))) return join(dir, exe);
  }
  return null;
}

function mpvConfigDir() {
  return app.isPackaged
    ? join(process.resourcesPath, "mpv-config")
    : join(here, "mpv-config");
}

/**
 * User-Agent do Chrome, sem "Electron/x" nem o nome do app (alguns servidores IPTV bloqueiam).
 * @param {string} ua
 */
function chromeUserAgent(ua) {
  return ua
    .replace(/\s(Electron|iptv-desktop|IPTV)\/\S+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** @type {BrowserWindow | null} */
let mainWindow = null;

const mpv = new MpvController({
  mpvPath: findMpv(),
  configDir: mpvConfigDir(),
  onMessage: (message) => {
    if (mainWindow && !mainWindow.isDestroyed())
      mainWindow.webContents.send("mpv:message", message);
  },
  onClosed: () => {
    // A janela da mpv fechou: o foco volta para o app.
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
  },
});

/**
 * Só a página do app (frame principal da janela, em file://) fala com o processo principal.
 * A navegação é bloqueada, então a janela nunca sai do index.html. Não compara o caminho
 * exato: a codificação da URL do Chromium e a do Node podem diferir no Windows (acentos, %).
 * @param {Electron.IpcMainEvent | Electron.IpcMainInvokeEvent} event
 */
function fromApp(event) {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender !== mainWindow.webContents
  )
    return false;
  const frame = event.senderFrame;
  return (
    frame !== null && frame.parent === null && frame.url.startsWith("file:")
  );
}

/**
 * Atualização: só empacotado e no Windows (em dev/macOS não há instalador para trocar).
 * `electron-updater` é carregado só nesse caso.
 */
async function createUpdater() {
  if (!app.isPackaged || process.platform !== "win32") return null;
  try {
    const mod = await import("electron-updater");
    return /** @type {import('./updater.mjs').UpdaterLike} */ (
      /** @type {unknown} */ (mod.default.autoUpdater)
    );
  } catch {
    return null;
  }
}

/** @type {UpdateService | null} */
let updates = null;

/** @param {import('./updater.mjs').UpdateState} state */
function sendUpdateState(state) {
  if (mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send("update:state", state);
}

// Só três pedidos da página, sem argumentos: procurar, baixar+instalar e instalar o já baixado.
// A URL de onde baixar vem do app-update.yml empacotado, nunca da página.
ipcMain.handle("update:check", (event) =>
  fromApp(event) && updates ? updates.check(true) : null,
);
ipcMain.handle("update:download", (event) =>
  fromApp(event) && updates ? updates.download() : null,
);
ipcMain.handle("update:install", (event) =>
  fromApp(event) && updates ? updates.install() : null,
);

ipcMain.handle("mpv:start", (event) => (fromApp(event) ? mpv.start() : false));
ipcMain.on("mpv:command", (event, args) => {
  if (fromApp(event)) mpv.command(args);
});
ipcMain.on("mpv:quit", (event) => {
  if (fromApp(event)) mpv.quit();
});

function setupSession() {
  const ses = session.defaultSession;
  const ua = chromeUserAgent(ses.getUserAgent());
  ses.setUserAgent(ua);
  app.userAgentFallback = ua;

  // CORS: a página é file:// (origem "null") e os servidores Xtream não mandam CORS.
  // Todas as chamadas são GET sem credenciais, então "*" basta.
  ses.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...details.responseHeaders };
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === "access-control-allow-origin")
        delete headers[key];
    }
    headers["Access-Control-Allow-Origin"] = ["*"];
    callback({ responseHeaders: headers });
  });

  // Nada de câmera, microfone, notificações etc.
  ses.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });
  ses.setPermissionCheckHandler(() => false);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 560,
    resizable: true,
    backgroundColor: "#000000",
    title: "M.E.U",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(here, "preload.cjs"),
      // Versão para a página (o preload em sandbox não tem `app.getVersion()`).
      additionalArguments: [`--meu-version=${app.getVersion()}`],
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  mainWindow = win;

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    // Link externo (se um dia houver): abre no navegador, nunca dentro do app.
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (event) => {
    event.preventDefault();
  });
  wc.on("will-redirect", (event) => {
    event.preventDefault();
  });
  wc.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
  wc.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "F11") {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });

  win.once("ready-to-show", () => {
    win.show();
  });
  // A página (re)carregou: manda o estado da atualização que ela pode ter perdido.
  wc.on("did-finish-load", () => {
    if (updates) sendUpdateState(updates.current());
  });
  win.on("closed", () => {
    mpv.quit();
    mainWindow = null;
  });
  void win.loadFile(indexHtml);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    setupSession();
    createWindow();
    void createUpdater().then((updater) => {
      updates = new UpdateService({
        updater,
        currentVersion: app.getVersion(),
        onState: sendUpdateState,
      });
      sendUpdateState(updates.current());
      // Procura ao abrir e a cada 6 h com o app aberto. Nunca baixa sem o OK do usuário.
      void updates.check(false);
      setInterval(() => {
        void updates?.check(false);
      }, CHECK_INTERVAL_MS).unref();
    });
  });

  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-navigate", (event) => {
      event.preventDefault();
    });
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
  });

  app.on("window-all-closed", () => {
    mpv.quit();
    app.quit();
  });
  app.on("before-quit", () => {
    mpv.quit();
  });
}
