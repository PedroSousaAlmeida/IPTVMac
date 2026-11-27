import { describe, expect, it } from 'vitest';
import { applyKey, KEYBOARD_ROWS, MAX_INPUT_LENGTH, moveOnKeyboard } from './keyboard-layout';

describe('moveOnKeyboard', () => {
  it('anda na linha e para nas pontas', () => {
    expect(moveOnKeyboard({ row: 1, index: 0 }, 'right')).toEqual({ row: 1, index: 1 });
    expect(moveOnKeyboard({ row: 1, index: 0 }, 'left')).toBeNull();
    expect(moveOnKeyboard({ row: 1, index: 9 }, 'right')).toBeNull();
  });

  it('sobe e desce pela coluna, inclusive nas teclas largas', () => {
    expect(moveOnKeyboard({ row: 1, index: 3 }, 'down')).toEqual({ row: 2, index: 3 });
    // coluna 5 (linha de símbolos) → tecla http:// (colunas 4–5)
    expect(moveOnKeyboard({ row: 4, index: 5 }, 'down')).toEqual({ row: 5, index: 2 });
    // Apagar (coluna 6) → sobe para a coluna 6
    expect(moveOnKeyboard({ row: 5, index: 3 }, 'up')).toEqual({ row: 4, index: 6 });
    expect(moveOnKeyboard({ row: 0, index: 2 }, 'up')).toBeNull();
    expect(moveOnKeyboard({ row: KEYBOARD_ROWS.length - 1, index: 0 }, 'down')).toBeNull();
  });
});

describe('applyKey', () => {
  const start = { text: '', shifted: false };

  it('digita, com e sem maiúscula', () => {
    let state = applyKey(start, { kind: 'char', value: 'a' });
    state = applyKey(state, { kind: 'shift' });
    state = applyKey(state, { kind: 'char', value: 'b' });
    expect(state).toEqual({ text: 'aB', shifted: true });
  });

  it('insere http://, espaço, apaga e limpa', () => {
    let state = applyKey(start, { kind: 'text', value: 'http://', label: 'http://' });
    state = applyKey(state, { kind: 'space' });
    expect(state.text).toBe('http:// ');
    state = applyKey(state, { kind: 'backspace' });
    expect(state.text).toBe('http://');
    expect(applyKey(state, { kind: 'clear' }).text).toBe('');
  });

  it('limita o tamanho do texto', () => {
    const long = { text: 'x'.repeat(MAX_INPUT_LENGTH), shifted: false };
    expect(applyKey(long, { kind: 'char', value: 'y' }).text.length).toBe(MAX_INPUT_LENGTH);
  });
});
