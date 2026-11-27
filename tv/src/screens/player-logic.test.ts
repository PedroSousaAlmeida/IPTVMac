import { describe, expect, it } from 'vitest';
import { playerErrorMessage, seekTarget, shouldSaveProgress, wrapIndex } from './player-logic';

describe('wrapIndex', () => {
  it('dá a volta nas duas direções', () => {
    expect(wrapIndex(0, 5, -1)).toBe(4);
    expect(wrapIndex(4, 5, 1)).toBe(0);
    expect(wrapIndex(2, 5, 1)).toBe(3);
    expect(wrapIndex(0, 0, 1)).toBe(0);
  });
});

describe('seekTarget', () => {
  it('soma e limita entre 0 e o fim', () => {
    expect(seekTarget(30, 10, 100)).toBe(40);
    expect(seekTarget(5, -10, 100)).toBe(0);
    expect(seekTarget(90, 10, 100)).toBe(95);
  });

  it('sem duração conhecida, só limita o começo', () => {
    expect(seekTarget(1000, 10, 0)).toBe(1010);
  });
});

describe('outros', () => {
  it('mensagens fixas', () => {
    expect(playerErrorMessage('unsupported')).toBe(
      'A TV não consegue tocar este formato de vídeo.',
    );
  });

  it('shouldSaveProgress a cada 5 s', () => {
    expect(shouldSaveProgress(10, 12)).toBe(false);
    expect(shouldSaveProgress(10, 15)).toBe(true);
    expect(shouldSaveProgress(100, 20)).toBe(true); // voltou: salva
  });
});
