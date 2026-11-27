import { describe, expect, it } from 'vitest';
import { computeRowWindow, moveInGrid, moveInList, pageInList } from './grid-nav';

describe('moveInGrid', () => {
  // 10 itens, 4 colunas:  0 1 2 3 / 4 5 6 7 / 8 9
  it('anda dentro da grade', () => {
    expect(moveInGrid(5, 10, 4, 'left')).toEqual({ index: 4 });
    expect(moveInGrid(5, 10, 4, 'right')).toEqual({ index: 6 });
    expect(moveInGrid(5, 10, 4, 'up')).toEqual({ index: 1 });
    expect(moveInGrid(5, 10, 4, 'down')).toEqual({ index: 9 });
  });

  it('sinaliza as bordas para o foco sair da grade', () => {
    expect(moveInGrid(4, 10, 4, 'left')).toEqual({ edge: 'left' });
    expect(moveInGrid(3, 10, 4, 'right')).toEqual({ edge: 'right' });
    expect(moveInGrid(2, 10, 4, 'up')).toEqual({ edge: 'up' });
    expect(moveInGrid(9, 10, 4, 'right')).toEqual({ edge: 'right' });
    expect(moveInGrid(8, 10, 4, 'down')).toEqual({ edge: 'down' });
  });

  it('desce para o último item quando a última linha é incompleta', () => {
    expect(moveInGrid(7, 10, 4, 'down')).toEqual({ index: 9 });
    expect(moveInGrid(6, 10, 4, 'down')).toEqual({ index: 9 });
  });

  it('aguenta lista vazia e índice fora da faixa', () => {
    expect(moveInGrid(0, 0, 4, 'down')).toEqual({ edge: 'down' });
    expect(moveInGrid(50, 10, 4, 'left')).toEqual({ index: 8 });
  });

  it('é instantâneo com 21 mil itens', () => {
    expect(moveInGrid(21_000, 21_167, 6, 'down')).toEqual({ index: 21_006 });
  });
});

describe('moveInList', () => {
  it('anda e para nas pontas', () => {
    expect(moveInList(0, 3, 'up')).toEqual({ edge: 'up' });
    expect(moveInList(0, 3, 'down')).toEqual({ index: 1 });
    expect(moveInList(2, 3, 'down')).toEqual({ edge: 'down' });
    expect(moveInList(1, 3, 'left')).toEqual({ edge: 'left' });
  });

  it('funciona na horizontal', () => {
    expect(moveInList(1, 3, 'left', 'horizontal')).toEqual({ index: 0 });
    expect(moveInList(1, 3, 'up', 'horizontal')).toEqual({ edge: 'up' });
  });
});

describe('pageInList', () => {
  it('pula páginas e para nas pontas', () => {
    expect(pageInList(5, 100, 10, true)).toBe(15);
    expect(pageInList(5, 100, 10, false)).toBe(0);
    expect(pageInList(95, 100, 10, true)).toBe(99);
  });
});

describe('computeRowWindow', () => {
  it('mantém o foco na linha âncora e monta só as visíveis + margem', () => {
    expect(computeRowWindow(10, 100, 3, 1)).toEqual({ firstVisible: 9, start: 8, end: 13 });
  });

  it('para no começo e no fim', () => {
    expect(computeRowWindow(0, 100, 3, 1)).toEqual({ firstVisible: 0, start: 0, end: 4 });
    expect(computeRowWindow(99, 100, 3, 1)).toEqual({ firstVisible: 97, start: 96, end: 100 });
  });

  it('lista menor que a tela', () => {
    expect(computeRowWindow(1, 2, 3, 1)).toEqual({ firstVisible: 0, start: 0, end: 2 });
    expect(computeRowWindow(0, 0, 3, 1)).toEqual({ firstVisible: 0, start: 0, end: 0 });
  });
});
