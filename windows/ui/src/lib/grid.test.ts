import { describe, expect, it } from 'vitest';
import { gridLayout, moveGridIndex, scrollToRow, visibleRows, type GridOptions } from './grid';

const OPTS: GridOptions = {
  minCellWidth: 150,
  maxCellWidth: 220,
  gap: 20,
  padding: 24,
  captionHeight: 40,
  rowGap: 22,
};

describe('gridLayout', () => {
  it('colunas que cabem na largura, capa 2:3', () => {
    const l = gridLayout(1000, OPTS); // útil 952 → 5 colunas de 174,4
    expect(l.columns).toBe(5);
    expect(l.cellWidth).toBeCloseTo(174.4, 1);
    expect(l.rowHeight).toBe(Math.round(174.4 * 1.5 + 40 + 22));
  });
  it('janela estreita: pelo menos 1 coluna', () => {
    expect(gridLayout(100, OPTS).columns).toBe(1);
    expect(gridLayout(0, OPTS).columns).toBe(1);
  });
  it('capa larga demais vira mais uma coluna', () => {
    const l = gridLayout(2600, OPTS);
    expect(l.cellWidth).toBeLessThanOrEqual(220);
  });
});

describe('visibleRows', () => {
  const base = { viewportHeight: 600, offsetTop: 300, rowHeight: 300, rowCount: 1000, overscan: 1 };
  it('só as linhas na tela (+ folga)', () => {
    expect(visibleRows({ ...base, scrollTop: 0 })).toEqual({ first: 0, last: 2 });
    expect(visibleRows({ ...base, scrollTop: 3000 })).toEqual({ first: 8, last: 12 });
  });
  it('fim da lista e lista vazia', () => {
    expect(visibleRows({ ...base, scrollTop: 10_000_000 }).last).toBe(1000);
    expect(visibleRows({ ...base, rowCount: 0, scrollTop: 0 })).toEqual({ first: 0, last: 0 });
  });
  it('21 mil filmes: desenha poucas linhas', () => {
    const r = visibleRows({ ...base, rowCount: 4200, scrollTop: 600_000 });
    expect(r.last - r.first).toBeLessThan(6);
  });
});

describe('moveGridIndex', () => {
  it('setas andam na grade', () => {
    expect(moveGridIndex(-1, 'ArrowRight', 5, 12)).toBe(0);
    expect(moveGridIndex(0, 'ArrowRight', 5, 12)).toBe(1);
    expect(moveGridIndex(0, 'ArrowLeft', 5, 12)).toBe(0);
    expect(moveGridIndex(1, 'ArrowDown', 5, 12)).toBe(6);
    expect(moveGridIndex(6, 'ArrowUp', 5, 12)).toBe(1);
    expect(moveGridIndex(2, 'ArrowUp', 5, 12)).toBe(0);
    expect(moveGridIndex(4, 'End', 5, 12)).toBe(11);
    expect(moveGridIndex(9, 'Home', 5, 12)).toBe(0);
  });
  it('última linha incompleta: baixo vai para o último', () => {
    expect(moveGridIndex(8, 'ArrowDown', 5, 12)).toBe(11);
    expect(moveGridIndex(11, 'ArrowDown', 5, 12)).toBe(11);
  });
  it('lista vazia', () => {
    expect(moveGridIndex(3, 'ArrowDown', 5, 0)).toBe(-1);
  });
});

describe('scrollToRow', () => {
  const i = { scrollTop: 1000, viewportHeight: 600, offsetTop: 100, rowHeight: 300 };
  it('rola só o necessário', () => {
    expect(scrollToRow(3, i)).toBeNull(); // 1000..1300 já visível
    expect(scrollToRow(2, i)).toBe(700);
    expect(scrollToRow(5, i)).toBe(1900 - 600);
  });
});
