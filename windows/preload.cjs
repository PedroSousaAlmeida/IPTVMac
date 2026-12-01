// @ts-check
/**
 * Ponte mínima para a página (sandbox: só `contextBridge` e `ipcRenderer`). Tipos do lado da
 * página: tv/src/types/desktop.d.ts. O processo principal valida cada comando de novo.
 */
const { contextBridge, ipcRenderer } = require("electron");

/** Versão do app (o processo principal passa em `additionalArguments`). */
const versionArg = process.argv.find((a) => a.startsWith("--meu-version="));
const appVersion = versionArg ? versionArg.slice("--meu-version=".length) : "";

/** @type {unknown} Último estado da atualização (chega antes de a página assinar). */
let lastUpdateState = null;
/** @type {Set<(state: unknown) => void>} */
const updateListeners = new Set();
ipcRenderer.on("update:state", (_event, state) => {
  lastUpdateState = state;
  for (const l of updateListeners) l(state);
});

/** @param {string} channel */
const invokeUpdate = (channel) =>
  ipcRenderer.invoke(channel).then(
    (state) => state,
    () => null,
  );

contextBridge.exposeInMainWorld("iptvDesktop", {
  platform: process.platform,
  version: appVersion,
  updates: {
    check: () => invokeUpdate("update:check"),
    download: () => invokeUpdate("update:download"),
    install: () => invokeUpdate("update:install"),
    /** @param {(state: unknown) => void} listener */
    onState: (listener) => {
      updateListeners.add(listener);
      if (lastUpdateState !== null) listener(lastUpdateState);
      return () => {
        updateListeners.delete(listener);
      };
    },
  },
  mpv: {
    /** @returns {Promise<boolean>} */
    start: () =>
      ipcRenderer.invoke("mpv:start").then(
        (ok) => ok === true,
        () => false,
      ),
    /** @param {readonly (string | number | boolean)[]} args */
    command: (args) => {
      if (Array.isArray(args)) ipcRenderer.send("mpv:command", [...args]);
    },
    quit: () => {
      ipcRenderer.send("mpv:quit");
    },
    /** @param {(message: unknown) => void} listener */
    onMessage: (listener) => {
      /** @param {unknown} _event @param {unknown} message */
      const handler = (_event, message) => {
        listener(message);
      };
      ipcRenderer.on("mpv:message", handler);
      return () => {
        ipcRenderer.removeListener("mpv:message", handler);
      };
    },
  },
});
