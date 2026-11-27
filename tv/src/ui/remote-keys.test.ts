import { describe, expect, it } from 'vitest';
import { keyToAction, TIZEN_KEY_CODES } from './remote-keys';

describe('keyToAction', () => {
  it('traduz setas, OK e Voltar do controle', () => {
    expect(keyToAction({ keyCode: 37 })).toEqual({ action: 'left' });
    expect(keyToAction({ keyCode: 40 })).toEqual({ action: 'down' });
    expect(keyToAction({ keyCode: 13 })).toEqual({ action: 'ok' });
    expect(keyToAction({ keyCode: TIZEN_KEY_CODES.back })).toEqual({ action: 'back' });
  });

  it('traduz teclas de mídia, coloridas e canal', () => {
    expect(keyToAction({ keyCode: 10252 })).toEqual({ action: 'playPause' });
    expect(keyToAction({ keyCode: 415 })).toEqual({ action: 'play' });
    expect(keyToAction({ keyCode: 19 })).toEqual({ action: 'pause' });
    expect(keyToAction({ keyCode: 412 })).toEqual({ action: 'rewind' });
    expect(keyToAction({ keyCode: 417 })).toEqual({ action: 'fastForward' });
    expect(keyToAction({ keyCode: 403 })).toEqual({ action: 'red' });
    expect(keyToAction({ keyCode: 406 })).toEqual({ action: 'blue' });
    expect(keyToAction({ keyCode: 427 })).toEqual({ action: 'channelUp' });
    expect(keyToAction({ keyCode: 428 })).toEqual({ action: 'channelDown' });
  });

  it('traduz números do controle e do teclado numérico', () => {
    expect(keyToAction({ keyCode: 48 })).toEqual({ action: 'digit', digit: 0 });
    expect(keyToAction({ keyCode: 57 })).toEqual({ action: 'digit', digit: 9 });
    expect(keyToAction({ keyCode: 101 })).toEqual({ action: 'digit', digit: 5 });
  });

  it('no navegador: Esc/Backspace voltam, espaço pausa, letras viram char', () => {
    expect(keyToAction({ keyCode: 27, key: 'Escape' })).toEqual({ action: 'back' });
    expect(keyToAction({ keyCode: 8, key: 'Backspace' })).toEqual({ action: 'back' });
    expect(keyToAction({ keyCode: 32, key: ' ' })).toEqual({ action: 'playPause' });
    expect(keyToAction({ keyCode: 65, key: 'a' })).toEqual({ action: 'char', char: 'a' });
    expect(keyToAction({ keyCode: 0, key: 'ArrowUp' })).toEqual({ action: 'up' });
    expect(keyToAction({ keyCode: 55, key: '&' })).toEqual({ action: 'char', char: '&' });
    expect(keyToAction({ keyCode: 55, key: '7' })).toEqual({ action: 'digit', digit: 7 });
  });

  it('ignora teclas sem uso', () => {
    expect(keyToAction({ keyCode: 16, key: 'Shift' })).toBeNull();
  });
});
