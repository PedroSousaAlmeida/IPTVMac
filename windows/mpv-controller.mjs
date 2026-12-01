// @ts-check
/**
 * mpv em janela própria (tela cheia), controlada pelo JSON IPC dela.
 *
 * A URL do stream leva a senha: nunca vai em argv nem em log. Ela só passa pelo `loadfile`
 * enviado pelo pipe. Este módulo não importa nada do Electron (testável com `node --test`).
 */
import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Propriedades observadas (id = posição + 1). */
export const OBSERVED = ['time-pos', 'duration', 'pause', 'paused-for-cache', 'track-list'];

/** `time-pos` vai ao renderer no máximo a cada 250 ms. */
export const TIME_THROTTLE_MS = 250;

const CONNECT_TIMEOUT_MS = 5000;
const CONNECT_RETRY_MS = 100;
const QUIT_KILL_MS = 2000;

/** @typedef {string | number | boolean} MpvArg */
/**
 * @typedef {{ event: string, name?: string, data?: unknown, reason?: string,
 *   file_error?: string, args?: string[] }} MpvMessage
 */

/** @param {unknown} v */
function isHttpUrl(v) {
  if (typeof v !== 'string' || v.length > 4096) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** @param {unknown} v */
function isTrackId(v) {
  return (
    (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 10000) ||
    v === 'no' ||
    v === 'auto'
  );
}

/** Título da janela/uosc mandado pelo app (tamanho do `MAX_TITLE_LENGTH` do MpvAdapter). */
export const MAX_TITLE_LENGTH = 200;

/**
 * Texto curto, sem caracteres de controle, sem cara de URL (a URL leva a senha) e sem `${`.
 * @param {unknown} v
 */
function isTitle(v) {
  if (typeof v !== 'string' || v.length === 0 || v.length > MAX_TITLE_LENGTH) return false;
  // `${...}` é expansão de propriedade da mpv (ex.: ${path}, que tem a URL): recusa.
  if (v.includes('://') || v.includes('${')) return false;
  for (const ch of v) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code === 127) return false;
  }
  return true;
}

/** @type {Record<string, (v: unknown) => boolean>} */
const SETTABLE = {
  pause: (v) => typeof v === 'boolean',
  aid: isTrackId,
  sid: isTrackId,
  start: (v) => v === 'none' || (typeof v === 'string' && /^\d{1,7}$/.test(v)),
  'force-media-title': isTitle,
};

/** Tamanho máximo (bytes UTF-8) do JSON de infos mandado ao iptv-info.lua. */
export const MAX_INFO_BYTES = 4096;

const INFO_TEXT_FIELDS = ['plot', 'episode'];
const INFO_NUMBER_FIELDS = ['year', 'rating'];

/**
 * JSON de infos do item para o `iptv-info.lua`: objeto só com year/rating (número), plot/episode
 * (texto) e live (booleano), até 4 KB, sem URL (`://`) e sem `${`.
 * @param {unknown} v
 */
export function isInfoJson(v) {
  if (typeof v !== 'string' || v.length === 0 || Buffer.byteLength(v, 'utf8') > MAX_INFO_BYTES)
    return false;
  if (v.includes('://') || v.includes('${')) return false;
  /** @type {unknown} */
  let data;
  try {
    data = JSON.parse(v);
  } catch {
    return false;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return false;
  for (const [key, value] of Object.entries(data)) {
    if (INFO_NUMBER_FIELDS.includes(key)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return false;
    } else if (INFO_TEXT_FIELDS.includes(key)) {
      if (typeof value !== 'string') return false;
    } else if (key === 'live') {
      if (typeof value !== 'boolean') return false;
    } else {
      return false;
    }
  }
  return true;
}

/**
 * Lista permitida dos comandos vindos do renderer (set_property: pause, aid, sid, start,
 * force-media-title; script-message-to iptv_info info <json>). Devolve o comando (cópia) ou null.
 * @param {unknown} args
 * @returns {MpvArg[] | null}
 */
export function sanitizeCommand(args) {
  if (!Array.isArray(args) || args.length === 0 || args.length > 4) return null;
  const list = /** @type {unknown[]} */ (args);
  const [name, a, b, c] = list;
  switch (name) {
    case 'loadfile':
      if (!isHttpUrl(a) || c !== undefined) return null;
      if (b !== undefined && b !== 'replace') return null;
      return ['loadfile', /** @type {string} */ (a), 'replace'];
    case 'seek':
      if (typeof a !== 'number' || !Number.isFinite(a) || c !== undefined) return null;
      if (b !== undefined && b !== 'absolute' && b !== 'relative') return null;
      return ['seek', a, b ?? 'absolute'];
    case 'stop':
      return list.length === 1 ? ['stop'] : null;
    case 'set_property': {
      if (typeof a !== 'string' || c !== undefined || list.length !== 3) return null;
      const check = Object.prototype.hasOwnProperty.call(SETTABLE, a) ? SETTABLE[a] : undefined;
      if (!check || !check(b)) return null;
      return ['set_property', a, /** @type {MpvArg} */ (b)];
    }
    case 'script-message-to':
      if (a !== 'iptv_info' || b !== 'info' || !isInfoJson(c)) return null;
      return ['script-message-to', 'iptv_info', 'info', /** @type {string} */ (c)];
    case 'show-text':
      if (typeof a !== 'string' || a.length > 200 || c !== undefined) return null;
      if (b === undefined) return ['show-text', a];
      if (typeof b !== 'number' || !Number.isInteger(b) || b < 0 || b > 60000) return null;
      return ['show-text', a, b];
    default:
      return null;
  }
}

/**
 * Filtra uma linha do IPC da mpv para o renderer. Respostas de comandos e eventos que não
 * interessam viram null. Nunca repassa `path`/`filename` (teriam a URL).
 * @param {unknown} raw
 * @returns {MpvMessage | null}
 */
export function filterEvent(raw) {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = /** @type {Record<string, unknown>} */ (raw);
  switch (m.event) {
    case 'property-change':
      if (typeof m.name !== 'string' || !OBSERVED.includes(m.name)) return null;
      return { event: 'property-change', name: m.name, data: m.data ?? null };
    case 'file-loaded':
      return { event: 'file-loaded' };
    case 'end-file': {
      /** @type {MpvMessage} */
      const out = { event: 'end-file' };
      if (typeof m.reason === 'string') out.reason = m.reason;
      if (typeof m.file_error === 'string') out.file_error = m.file_error;
      return out;
    }
    case 'client-message':
      if (!Array.isArray(m.args)) return null;
      return {
        event: 'client-message',
        args: /** @type {unknown[]} */ (m.args).filter((x) => typeof x === 'string').slice(0, 4),
      };
    default:
      return null;
  }
}

/** Nome do pipe (Windows) ou socket (mac/linux) para cada processo. */
let pipeCounter = 0;
export function pipePath(platform = process.platform) {
  pipeCounter++;
  return platform === 'win32'
    ? `\\\\.\\pipe\\iptv-mpv-${process.pid}-${pipeCounter}`
    : join(tmpdir(), `iptv-mpv-${process.pid}-${pipeCounter}.sock`);
}

/**
 * @param {string} path
 * @param {() => boolean} alive
 * @returns {Promise<import('node:net').Socket | null>}
 */
function connectWithRetry(path, alive) {
  const deadline = Date.now() + CONNECT_TIMEOUT_MS;
  return new Promise((resolve) => {
    const attempt = () => {
      if (!alive()) {
        resolve(null);
        return;
      }
      const socket = connect(path);
      socket.once('connect', () => {
        socket.removeAllListeners('error');
        resolve(socket);
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() >= deadline) resolve(null);
        else setTimeout(attempt, CONNECT_RETRY_MS);
      });
    };
    attempt();
  });
}

/**
 * O que o controller usa do processo (o teste passa um falso).
 * @typedef {{ once(event: 'exit' | 'error', listener: () => void): unknown, kill(): boolean,
 *   exitCode: number | null, signalCode: string | null }} MpvProcess
 * @typedef {(command: string, args: string[], options: import('node:child_process').SpawnOptions)
 *   => MpvProcess} SpawnFn
 */

/**
 * @typedef {{ proc: MpvProcess, socket: import('node:net').Socket | null,
 *   pipe: string, ready: Promise<boolean>, lastTime: number }} MpvSession
 */

export class MpvController {
  /**
   * @param {{ mpvPath: string | null, configDir: string, onMessage: (m: MpvMessage) => void,
   *   onClosed?: () => void, spawnFn?: SpawnFn }} options
   */
  constructor(options) {
    this.mpvPath = options.mpvPath;
    this.configDir = options.configDir;
    this.onMessage = options.onMessage;
    this.onClosed = options.onClosed;
    this.spawnFn = options.spawnFn ?? spawn;
    /** @type {MpvSession | null} */
    this.current = null;
  }

  /** Abre a mpv (ou reaproveita a aberta). `false` se não há mpv ou ela não respondeu. */
  start() {
    if (!this.mpvPath) return Promise.resolve(false);
    if (this.current) return this.current.ready;
    const pipe = pipePath();
    const proc = this.spawnFn(
      this.mpvPath,
      [
        '--idle=yes',
        '--force-window=yes',
        `--input-ipc-server=${pipe}`,
        `--config-dir=${this.configDir}`,
        '--no-terminal',
      ],
      { stdio: 'ignore', windowsHide: false },
    );
    /** @type {MpvSession} */
    const session = { proc, socket: null, pipe, ready: Promise.resolve(false), lastTime: 0 };
    this.current = session;
    let exited = false;
    proc.once('error', () => {
      exited = true;
      this.ended(session);
    });
    proc.once('exit', () => {
      exited = true;
      this.ended(session);
    });
    session.ready = connectWithRetry(pipe, () => !exited && this.current === session).then(
      (socket) => {
        if (!socket) {
          if (this.current === session) this.quit();
          return false;
        }
        session.socket = socket;
        this.listen(session, socket);
        OBSERVED.forEach((name, i) => {
          this.write(session, ['observe_property', i + 1, name]);
        });
        return true;
      },
    );
    return session.ready;
  }

  /**
   * @param {MpvSession} session
   * @param {import('node:net').Socket} socket
   */
  listen(session, socket) {
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        this.line(session, line);
      }
      if (buffer.length > 1_000_000) buffer = ''; // linha absurda: descarta
    });
    socket.on('error', () => undefined);
  }

  /**
   * @param {MpvSession} session
   * @param {string} line
   */
  line(session, line) {
    if (this.current !== session || !line.trim()) return;
    /** @type {unknown} */
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    const message = filterEvent(parsed);
    if (!message) return;
    if (message.event === 'property-change' && message.name === 'time-pos') {
      const now = Date.now();
      if (now - session.lastTime < TIME_THROTTLE_MS) return;
      session.lastTime = now;
    }
    this.onMessage(message);
  }

  /**
   * O processo saiu. Só avisa `closed` se ainda for o atual: `quit()` zera o atual antes, assim
   * uma remontagem (StrictMode) que fecha o velho e abre outro não fecha o player novo.
   * @param {MpvSession} session
   */
  ended(session) {
    session.socket?.destroy();
    if (process.platform !== 'win32' && existsSync(session.pipe)) {
      rmSync(session.pipe, { force: true });
    }
    if (this.current !== session) return;
    this.current = null;
    this.onMessage({ event: 'closed' });
    this.onClosed?.();
  }

  /**
   * @param {MpvSession} session
   * @param {unknown[]} command
   */
  write(session, command) {
    const socket = session.socket;
    if (!socket || socket.destroyed) return;
    socket.write(`${JSON.stringify({ command })}\n`);
  }

  /**
   * Comando do renderer (já validado pela lista permitida). Recusado = ignorado em silêncio.
   * @param {unknown} args
   * @returns {boolean}
   */
  command(args) {
    const safe = sanitizeCommand(args);
    if (!safe || !this.current) return false;
    this.write(this.current, safe);
    return true;
  }

  /** Fecha a mpv atual (pede `quit`; se não sair em 2 s, mata). */
  quit() {
    const session = this.current;
    if (!session) return;
    this.current = null;
    this.write(session, ['quit']);
    const timer = setTimeout(() => {
      if (session.proc.exitCode === null && session.proc.signalCode === null) session.proc.kill();
    }, QUIT_KILL_MS);
    timer.unref();
    if (!session.socket) session.proc.kill();
  }
}
