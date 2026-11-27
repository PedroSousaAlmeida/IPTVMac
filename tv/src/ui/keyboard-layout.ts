/**
 * Teclado na tela (controle remoto). Grade de 10 colunas; teclas especiais ocupam várias.
 * Pensado para digitar endereço de servidor, usuário e senha: tem `:`, `/`, `.`, `http://`.
 */

export type KeyboardKey =
  | { kind: 'char'; value: string }
  | { kind: 'text'; value: string; label: string }
  | { kind: 'shift' }
  | { kind: 'space' }
  | { kind: 'backspace' }
  | { kind: 'clear' }
  | { kind: 'done' };

export interface PlacedKey {
  key: KeyboardKey;
  /** Coluna inicial (0–9) e quantas colunas ocupa. */
  column: number;
  span: number;
}

export const KEYBOARD_COLUMNS = 10;
export const MAX_INPUT_LENGTH = 512;

function chars(text: string): PlacedKey[] {
  return text.split('').map((value, column) => ({ key: { kind: 'char', value }, column, span: 1 }));
}

export const KEYBOARD_ROWS: readonly (readonly PlacedKey[])[] = [
  chars('1234567890'),
  chars('qwertyuiop'),
  chars('asdfghjkl@'),
  chars('zxcvbnm.-_'),
  chars(':/?=&%#+~!'),
  [
    { key: { kind: 'shift' }, column: 0, span: 2 },
    { key: { kind: 'space' }, column: 2, span: 2 },
    { key: { kind: 'text', value: 'http://', label: 'http://' }, column: 4, span: 2 },
    { key: { kind: 'backspace' }, column: 6, span: 2 },
    { key: { kind: 'done' }, column: 8, span: 2 },
  ],
];

export interface KeyPosition {
  row: number;
  index: number;
}

export type KeyboardDirection = 'up' | 'down' | 'left' | 'right';

/** Próxima tecla a partir da posição atual; `null` se a seta sai do teclado. */
export function moveOnKeyboard(
  position: KeyPosition,
  direction: KeyboardDirection,
  rows: readonly (readonly PlacedKey[])[] = KEYBOARD_ROWS,
): KeyPosition | null {
  const row = rows[position.row];
  const current = row?.[position.index];
  if (!row || !current) return null;
  if (direction === 'left') {
    return position.index > 0 ? { row: position.row, index: position.index - 1 } : null;
  }
  if (direction === 'right') {
    return position.index < row.length - 1
      ? { row: position.row, index: position.index + 1 }
      : null;
  }
  const targetRow = position.row + (direction === 'up' ? -1 : 1);
  const target = rows[targetRow];
  if (!target) return null;
  // Mesma coluna (início da tecla atual): tecla larga leva para a coluna de baixo/cima dela.
  const index = target.findIndex(
    (k) => current.column >= k.column && current.column < k.column + k.span,
  );
  return { row: targetRow, index: index >= 0 ? index : target.length - 1 };
}

export interface KeyboardState {
  text: string;
  shifted: boolean;
}

/** Aplica uma tecla ao texto. `done` não muda nada (quem chama fecha o teclado). */
export function applyKey(state: KeyboardState, key: KeyboardKey): KeyboardState {
  switch (key.kind) {
    case 'char': {
      const value = state.shifted ? key.value.toUpperCase() : key.value;
      return { ...state, text: append(state.text, value) };
    }
    case 'text':
      return { ...state, text: append(state.text, key.value) };
    case 'space':
      return { ...state, text: append(state.text, ' ') };
    case 'backspace':
      return { ...state, text: state.text.slice(0, -1) };
    case 'clear':
      return { ...state, text: '' };
    case 'shift':
      return { ...state, shifted: !state.shifted };
    case 'done':
      return state;
  }
}

function append(text: string, value: string): string {
  return (text + value).slice(0, MAX_INPUT_LENGTH);
}

export function keyLabel(key: KeyboardKey, shifted: boolean): string {
  switch (key.kind) {
    case 'char':
      return shifted ? key.value.toUpperCase() : key.value;
    case 'text':
      return key.label;
    case 'shift':
      return shifted ? 'abc' : 'ABC';
    case 'space':
      return 'Espaço';
    case 'backspace':
      return 'Apagar';
    case 'clear':
      return 'Limpar';
    case 'done':
      return 'OK';
  }
}
