// @ts-check
/**
 * Ponte mínima para a página (sandbox: só `contextBridge` e `ipcRenderer`). Tipos do lado da
 * página: tv/src/types/desktop.d.ts. O processo principal valida cada comando de novo.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('iptvDesktop', {
  platform: process.platform,
  mpv: {
    /** @returns {Promise<boolean>} */
    start: () =>
      ipcRenderer.invoke('mpv:start').then(
        (ok) => ok === true,
        () => false,
      ),
    /** @param {readonly (string | number | boolean)[]} args */
    command: (args) => {
      if (Array.isArray(args)) ipcRenderer.send('mpv:command', [...args]);
    },
    quit: () => {
      ipcRenderer.send('mpv:quit');
    },
    /** @param {(message: unknown) => void} listener */
    onMessage: (listener) => {
      /** @param {unknown} _event @param {unknown} message */
      const handler = (_event, message) => {
        listener(message);
      };
      ipcRenderer.on('mpv:message', handler);
      return () => {
        ipcRenderer.removeListener('mpv:message', handler);
      };
    },
  },
});
