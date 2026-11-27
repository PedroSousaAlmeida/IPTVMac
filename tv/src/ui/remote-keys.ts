/**
 * Teclas do controle remoto Samsung (Tizen) e do teclado do navegador, traduzidas para ações.
 * A tela nunca olha keyCode: só a ação. Assim o mesmo código roda na TV e no Mac.
 */

export type RemoteAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'ok'
  | 'back'
  | 'playPause'
  | 'play'
  | 'pause'
  | 'stop'
  | 'rewind'
  | 'fastForward'
  | 'red'
  | 'green'
  | 'yellow'
  | 'blue'
  | 'channelUp'
  | 'channelDown'
  | 'digit'
  /** Letra/símbolo digitado num teclado físico (navegador): só o teclado na tela usa. */
  | 'char';

export interface RemoteKey {
  action: RemoteAction;
  /** Só para `digit`: 0 a 9. */
  digit?: number;
  /** Só para `char`: o caractere digitado. */
  char?: string;
}

/** Códigos de tecla do Tizen (TV) que não existem num teclado comum. */
export const TIZEN_KEY_CODES = {
  back: 10009,
  mediaPlayPause: 10252,
  mediaPlay: 415,
  mediaPause: 19,
  mediaStop: 413,
  mediaRewind: 412,
  mediaFastForward: 417,
  red: 403,
  green: 404,
  yellow: 405,
  blue: 406,
  channelUp: 427,
  channelDown: 428,
} as const;

/** Nomes do `tizen.tvinputdevice.registerKey` (setas, OK e Voltar já vêm registrados). */
export const TIZEN_KEYS_TO_REGISTER: readonly string[] = [
  'MediaPlayPause',
  'MediaPlay',
  'MediaPause',
  'MediaStop',
  'MediaRewind',
  'MediaFastForward',
  'ColorF0Red',
  'ColorF1Green',
  'ColorF2Yellow',
  'ColorF3Blue',
  'ChannelUp',
  'ChannelDown',
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
];

const BY_CODE: Readonly<Record<number, RemoteAction>> = {
  37: 'left',
  38: 'up',
  39: 'right',
  40: 'down',
  13: 'ok',
  8: 'back', // Backspace (navegador)
  27: 'back', // Escape (navegador)
  32: 'playPause', // espaço (navegador)
  33: 'channelUp', // Page Up (navegador)
  34: 'channelDown', // Page Down (navegador)
  [TIZEN_KEY_CODES.back]: 'back',
  [TIZEN_KEY_CODES.mediaPlayPause]: 'playPause',
  [TIZEN_KEY_CODES.mediaPlay]: 'play',
  [TIZEN_KEY_CODES.mediaPause]: 'pause',
  [TIZEN_KEY_CODES.mediaStop]: 'stop',
  [TIZEN_KEY_CODES.mediaRewind]: 'rewind',
  [TIZEN_KEY_CODES.mediaFastForward]: 'fastForward',
  [TIZEN_KEY_CODES.red]: 'red',
  [TIZEN_KEY_CODES.green]: 'green',
  [TIZEN_KEY_CODES.yellow]: 'yellow',
  [TIZEN_KEY_CODES.blue]: 'blue',
  [TIZEN_KEY_CODES.channelUp]: 'channelUp',
  [TIZEN_KEY_CODES.channelDown]: 'channelDown',
};

export interface KeyLike {
  keyCode: number;
  key?: string;
}

/** Traduz uma tecla em ação; `null` quando a tecla não interessa ao app. */
export function keyToAction(event: KeyLike): RemoteKey | null {
  const code = event.keyCode;
  // Shift+7 no teclado físico também tem keyCode 55, mas o `key` é "&": vale o caractere.
  const typed = event.key !== undefined && event.key.length === 1 && !/[0-9]/.test(event.key);
  if (code >= 48 && code <= 57 && typed) return { action: 'char', char: event.key };
  if (code >= 48 && code <= 57) return { action: 'digit', digit: code - 48 };
  if (code >= 96 && code <= 105) return { action: 'digit', digit: code - 96 }; // teclado numérico
  const action = BY_CODE[code];
  if (action) return { action };
  // Alguns navegadores mandam keyCode 0 e só `key`.
  switch (event.key) {
    case 'ArrowLeft':
      return { action: 'left' };
    case 'ArrowRight':
      return { action: 'right' };
    case 'ArrowUp':
      return { action: 'up' };
    case 'ArrowDown':
      return { action: 'down' };
    case 'Enter':
      return { action: 'ok' };
    case 'Escape':
    case 'Backspace':
      return { action: 'back' };
    default:
      return event.key !== undefined && event.key.length === 1
        ? { action: 'char', char: event.key }
        : null;
  }
}

/**
 * Registra as teclas extras do controle na TV. No navegador `window.tizen` não existe e
 * nada acontece. Falha de registro de uma tecla não derruba as outras.
 */
export function registerTizenKeys(): void {
  const input = window.tizen?.tvinputdevice;
  if (!input) return;
  for (const name of TIZEN_KEYS_TO_REGISTER) {
    try {
      input.registerKey(name);
    } catch {
      // Modelo sem essa tecla: segue com as demais.
    }
  }
}
