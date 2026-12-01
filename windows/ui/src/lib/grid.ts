/**
 * Contas da grade virtualizada (capas) e da lista virtualizada (canais). Puras, para testar:
 * a tela só mede largura/rolagem e desenha as linhas que estas funções mandam.
 */

export interface GridOptions {
  /** Largura mínima de uma capa (px). */
  minCellWidth: number;
  /** Largura máxima de uma capa (px): sobra vira mais colunas. */
  maxCellWidth: number;
  /** Espaço entre colunas (px). */
  gap: number;
  /** Margem lateral (px). */
  padding: number;
  /** Altura fixa abaixo da capa (título), somada à altura 2:3. */
  captionHeight: number;
  /** Espaço vertical entre linhas (px). */
  rowGap: number;
}

export interface GridLayout {
  columns: number;
  cellWidth: number;
  /** Altura de uma linha, já com o espaço até a próxima. */
  rowHeight: number;
}

/** Colunas que cabem (como o `GridItem(.adaptive)` do Mac) e o tamanho de cada capa. */
export function gridLayout(width: number, o: GridOptions): GridLayout {
  const usable = Math.max(0, width - o.padding * 2);
  let columns = Math.max(1, Math.floor((usable + o.gap) / (o.minCellWidth + o.gap)));
  // Com capa larga demais, mais uma coluna.
  while ((usable - o.gap * (columns - 1)) / columns > o.maxCellWidth) columns++;
  const cellWidth = Math.max(1, (usable - o.gap * (columns - 1)) / columns);
  return {
    columns,
    cellWidth,
    rowHeight: Math.round(cellWidth * 1.5 + o.captionHeight + o.rowGap),
  };
}

export interface WindowInput {
  /** Rolagem do contêiner (px). */
  scrollTop: number;
  /** Altura visível (px). */
  viewportHeight: number;
  /** Onde a primeira linha começa dentro do conteúdo (cabeçalho acima dela). */
  offsetTop: number;
  rowHeight: number;
  rowCount: number;
  /** Linhas extras acima/abaixo (rolagem sem buraco). */
  overscan: number;
}

/** Linhas a desenhar: [first, last) — vazio quando não há linhas. */
export function visibleRows(i: WindowInput): { first: number; last: number } {
  if (i.rowCount <= 0 || i.rowHeight <= 0) return { first: 0, last: 0 };
  const top = i.scrollTop - i.offsetTop;
  const first = Math.max(0, Math.floor(top / i.rowHeight) - i.overscan);
  const last = Math.min(i.rowCount, Math.ceil((top + i.viewportHeight) / i.rowHeight) + i.overscan);
  return { first: Math.min(first, i.rowCount), last: Math.max(last, Math.min(first, i.rowCount)) };
}

export type ArrowKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End';

/** Nova seleção na grade com as setas (extra: o principal é o mouse). -1 = nada selecionado. */
export function moveGridIndex(
  index: number,
  key: ArrowKey,
  columns: number,
  count: number,
): number {
  if (count <= 0) return -1;
  if (index < 0) return 0;
  const cols = Math.max(1, columns);
  let next = index;
  switch (key) {
    case 'ArrowLeft':
      next = index - 1;
      break;
    case 'ArrowRight':
      next = index + 1;
      break;
    case 'ArrowUp':
      next = index - cols;
      break;
    case 'ArrowDown':
      // Última linha incompleta: desce para o último item em vez de ficar parado.
      next =
        index + cols < count
          ? index + cols
          : Math.floor(index / cols) < Math.floor((count - 1) / cols)
            ? count - 1
            : index;
      break;
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = count - 1;
      break;
  }
  return Math.min(Math.max(next, 0), count - 1);
}

/** Rolagem necessária para a linha `row` ficar inteira na tela (ou null se já está). */
export function scrollToRow(
  row: number,
  i: Pick<WindowInput, 'scrollTop' | 'viewportHeight' | 'offsetTop' | 'rowHeight'>,
): number | null {
  const top = i.offsetTop + row * i.rowHeight;
  const bottom = top + i.rowHeight;
  if (top < i.scrollTop) return top;
  if (bottom > i.scrollTop + i.viewportHeight) return bottom - i.viewportHeight;
  return null;
}
