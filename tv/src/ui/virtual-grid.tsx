import type { ReactNode } from 'react';
import { computeRowWindow } from './grid-nav';

interface VirtualGridProps {
  itemCount: number;
  /** 1 = lista vertical. */
  columns: number;
  /** Índice do item com foco (ou selecionado, quando a zona não tem o foco). */
  focusIndex: number;
  /** Altura de cada linha, incluindo o espaço até a próxima. */
  rowHeight: number;
  /** Largura de cada célula + espaço até a próxima (ignorado com 1 coluna). */
  columnWidth?: number;
  /** Altura visível da grade, em px. */
  height: number;
  /** Linha (a partir do topo) onde o foco "estaciona" enquanto a lista anda. */
  anchorRow?: number;
  /** Espaço extra no topo da faixa (o foco com escala não é cortado). */
  paddingTop?: number;
  /** Espaço à esquerda das células (a 1ª coluna com escala não é cortada). */
  paddingLeft?: number;
  renderItem: (index: number) => ReactNode;
  /** Identidade estável de cada item (id do filme), para o React reaproveitar as células. */
  itemKey: (index: number) => string | number;
}

/**
 * Grade/lista virtual sem barra de rolagem: só as linhas visíveis (+1 de margem) estão no DOM,
 * e a faixa anda com um `transform` (GPU), seguindo o foco. Com 21 mil filmes ficam ~20 células
 * montadas. Nada de medir o DOM: tudo sai de `rowHeight`/`columnWidth`.
 */
export function VirtualGrid({
  itemCount,
  columns,
  focusIndex,
  rowHeight,
  columnWidth = 0,
  height,
  anchorRow = 1,
  paddingTop = 0,
  paddingLeft = 0,
  renderItem,
  itemKey,
}: VirtualGridProps) {
  const safeColumns = Math.max(1, columns);
  const rowCount = Math.ceil(itemCount / safeColumns);
  const visibleRows = Math.max(1, (height - paddingTop) / rowHeight);
  const focusRow = Math.floor(Math.max(0, focusIndex) / safeColumns);
  const { firstVisible, start, end } = computeRowWindow(
    focusRow,
    rowCount,
    Math.floor(visibleRows),
    anchorRow,
  );

  const rows: ReactNode[] = [];
  for (let row = start; row < end; row++) {
    const cells: ReactNode[] = [];
    for (let column = 0; column < safeColumns; column++) {
      const index = row * safeColumns + column;
      if (index >= itemCount) break;
      cells.push(
        <div
          key={itemKey(index)}
          style={
            safeColumns > 1
              ? { position: 'absolute', top: 0, left: paddingLeft + column * columnWidth }
              : { position: 'absolute', top: 0, left: 0, right: 0 }
          }
        >
          {renderItem(index)}
        </div>,
      );
    }
    rows.push(
      <div
        key={row}
        className="tv-virtual-row"
        style={{ top: paddingTop + row * rowHeight, height: rowHeight }}
      >
        {cells}
      </div>,
    );
  }

  return (
    <div className="tv-virtual" style={{ height }}>
      <div
        className="tv-virtual-track"
        style={{ transform: `translate3d(0, ${-firstVisible * rowHeight}px, 0)` }}
      >
        {rows}
      </div>
    </div>
  );
}
