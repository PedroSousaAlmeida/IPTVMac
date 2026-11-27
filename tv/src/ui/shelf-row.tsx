import type { ReactNode } from 'react';
import { computeRowWindow } from './grid-nav';

interface ShelfRowProps {
  title: string;
  /** Texto discreto ao lado do título quando a fileira tem o foco ("4.512 títulos"). */
  detail?: string;
  itemCount: number;
  /** Coluna com foco (ou a lembrada, quando a fileira não tem o foco). */
  focusIndex: number;
  focused: boolean;
  /** Largura de cada cartão + espaço até o próximo. */
  stride: number;
  /** Largura visível da fileira, em px. */
  width: number;
  renderItem: (index: number) => ReactNode;
  itemKey: (index: number) => string | number;
}

/** Coluna onde o foco "estaciona" enquanto a fileira anda (a anterior fica à vista). */
const ANCHOR = 1;
/** Um cartão fora da tela de cada lado basta para o passo de uma capa (cada capa custa RAM). */
const OVERSCAN = 1;

/**
 * Fileira horizontal virtual: só os cartões visíveis (+1 de cada lado) estão no DOM e a faixa
 * anda com `transform` (GPU), seguindo o foco. Mesma conta da grade, sem medir o DOM.
 */
export function ShelfRow({
  title,
  detail,
  itemCount,
  focusIndex,
  focused,
  stride,
  width,
  renderItem,
  itemKey,
}: ShelfRowProps) {
  const visible = Math.max(1, Math.floor(width / stride));
  const { firstVisible, start, end } = computeRowWindow(
    Math.max(0, focusIndex),
    itemCount,
    visible,
    ANCHOR,
    OVERSCAN,
  );

  const cells: ReactNode[] = [];
  for (let i = start; i < end; i++) {
    cells.push(
      <div key={itemKey(i)} className="tv-shelf-cell" style={{ left: i * stride }}>
        {renderItem(i)}
      </div>,
    );
  }

  return (
    <div className={`tv-shelf${focused ? ' is-focused' : ''}`}>
      <div className="tv-shelf-head">
        <h2 className="tv-shelf-title tv-ellipsis">{title}</h2>
        {focused && detail && <span className="tv-shelf-detail">{detail}</span>}
      </div>
      <div
        className="tv-shelf-track"
        style={{ transform: `translate3d(${-firstVisible * stride}px, 0, 0)` }}
      >
        {cells}
      </div>
    </div>
  );
}
