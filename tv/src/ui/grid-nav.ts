/**
 * Navegação por índice, sem medir o DOM: funciona igual com 20 ou 21 mil itens
 * (só os visíveis estão montados) e é testável sem navegador.
 */

export type Direction = 'up' | 'down' | 'left' | 'right';

/** Resultado de um passo: novo índice, ou a borda por onde o foco quer sair. */
export type MoveResult = { index: number } | { edge: Direction };

/** Passo numa grade de `columns` colunas com `total` itens. */
export function moveInGrid(
  index: number,
  total: number,
  columns: number,
  direction: Direction,
): MoveResult {
  if (total <= 0 || columns <= 0) return { edge: direction };
  const current = clamp(index, 0, total - 1);
  const column = current % columns;
  switch (direction) {
    case 'left':
      return column === 0 ? { edge: 'left' } : { index: current - 1 };
    case 'right':
      return column === columns - 1 || current === total - 1
        ? { edge: 'right' }
        : { index: current + 1 };
    case 'up':
      return current < columns ? { edge: 'up' } : { index: current - columns };
    case 'down': {
      if (current + columns < total) return { index: current + columns };
      // Última linha incompleta: desce para o último item em vez de travar.
      const lastRowStart = Math.floor((total - 1) / columns) * columns;
      return current < lastRowStart ? { index: total - 1 } : { edge: 'down' };
    }
  }
}

/** Passo numa lista vertical (ou horizontal, com `axis`). */
export function moveInList(
  index: number,
  total: number,
  direction: Direction,
  axis: 'vertical' | 'horizontal' = 'vertical',
): MoveResult {
  if (total <= 0) return { edge: direction };
  const current = clamp(index, 0, total - 1);
  const back = axis === 'vertical' ? 'up' : 'left';
  const forward = axis === 'vertical' ? 'down' : 'right';
  if (direction === back) return current === 0 ? { edge: direction } : { index: current - 1 };
  if (direction === forward)
    return current === total - 1 ? { edge: direction } : { index: current + 1 };
  return { edge: direction };
}

/** Pula uma página (Canal +/-), parando nas pontas. */
export function pageInList(
  index: number,
  total: number,
  pageSize: number,
  forward: boolean,
): number {
  if (total <= 0) return 0;
  return clamp(index + (forward ? pageSize : -pageSize), 0, total - 1);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Janela de linhas montadas para uma lista virtual sem barra de rolagem.
 * O foco fica na linha `anchor` (a partir do topo) enquanto der; perto das pontas a lista para.
 * Devolve a primeira linha visível (para o deslocamento) e o intervalo a montar [start, end).
 */
export interface RowWindow {
  firstVisible: number;
  start: number;
  end: number;
}

export function computeRowWindow(
  focusRow: number,
  rowCount: number,
  visibleRows: number,
  anchor: number,
  overscan = 1,
): RowWindow {
  if (rowCount <= 0) return { firstVisible: 0, start: 0, end: 0 };
  const maxFirst = Math.max(0, rowCount - visibleRows);
  const firstVisible = clamp(focusRow - anchor, 0, maxFirst);
  const start = Math.max(0, firstVisible - overscan);
  const end = Math.min(rowCount, firstVisible + Math.ceil(visibleRows) + overscan);
  return { firstVisible, start, end };
}
