import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  gridLayout,
  moveGridIndex,
  scrollToRow,
  visibleRows,
  type ArrowKey,
  type GridOptions,
} from '../lib/grid';

const OVERSCAN = 2;
const ARROWS: ReadonlySet<string> = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
]);

function isArrow(key: string): key is ArrowKey {
  return ARROWS.has(key);
}

/** Tamanho do contêiner que rola, da rolagem e do cabeçalho acima das linhas. */
export function useScrollMetrics(
  scroller: RefObject<HTMLDivElement | null>,
  header: RefObject<HTMLDivElement | null>,
) {
  const [m, setM] = useState({ width: 0, height: 0, scrollTop: 0, headerHeight: 0 });
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const measure = () => {
      setM((prev) => {
        const next = {
          width: el.clientWidth,
          height: el.clientHeight,
          scrollTop: el.scrollTop,
          headerHeight: header.current?.offsetHeight ?? 0,
        };
        return prev.width === next.width &&
          prev.height === next.height &&
          prev.scrollTop === next.scrollTop &&
          prev.headerHeight === next.headerHeight
          ? prev
          : next;
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (header.current) ro.observe(header.current);
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scroller, header]);
  return m;
}

export interface VirtualGridProps<T> {
  items: readonly T[];
  /** Fixas ou pela largura (margem que acompanha a janela, como a das fileiras). */
  options: GridOptions | ((width: number) => GridOptions);
  header?: ReactNode;
  /** Muda → volta ao topo (outra categoria, outra ordem). */
  resetKey: string;
  selectedIndex: number;
  onSelect: (index: number) => void;
  onActivate: (item: T, index: number) => void;
  renderCell: (item: T, index: number, style: CSSProperties, selected: boolean) => ReactNode;
  getKey: (item: T) => string | number;
  /** Mensagem por cima quando não há itens (busca vazia etc.). */
  overlay?: ReactNode;
}

/**
 * Grade de capas virtualizada (o `LazyVGrid` do Mac): só as linhas visíveis existem no DOM,
 * então 21 mil filmes rolam como 50. Setas/Enter funcionam com o foco na grade.
 */
export function VirtualGrid<T>(props: VirtualGridProps<T>) {
  const { items, selectedIndex } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const m = useScrollMetrics(scroller, header);
  const options = typeof props.options === 'function' ? props.options(m.width) : props.options;
  const layout = gridLayout(m.width, options);
  const rowCount = Math.ceil(items.length / layout.columns);
  const { first, last } = visibleRows({
    scrollTop: m.scrollTop,
    viewportHeight: m.height,
    offsetTop: m.headerHeight,
    rowHeight: layout.rowHeight,
    rowCount,
    overscan: OVERSCAN,
  });

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [props.resetKey]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter') {
      const item = items[selectedIndex];
      if (item !== undefined) {
        e.preventDefault();
        props.onActivate(item, selectedIndex);
      }
      return;
    }
    if (!isArrow(e.key)) return;
    e.preventDefault();
    const next = moveGridIndex(selectedIndex, e.key, layout.columns, items.length);
    if (next < 0) return;
    props.onSelect(next);
    const el = scroller.current;
    if (!el) return;
    const top = scrollToRow(Math.floor(next / layout.columns), {
      scrollTop: el.scrollTop,
      viewportHeight: el.clientHeight,
      offsetTop: m.headerHeight,
      rowHeight: layout.rowHeight,
    });
    if (top !== null) el.scrollTop = top;
  };

  const cells: ReactNode[] = [];
  for (let row = first; row < last; row++) {
    for (let col = 0; col < layout.columns; col++) {
      const index = row * layout.columns + col;
      const item = items[index];
      if (item === undefined) break;
      const style: CSSProperties = {
        left: options.padding + col * (layout.cellWidth + options.gap),
        top: row * layout.rowHeight,
        width: layout.cellWidth,
      };
      cells.push(
        <div key={props.getKey(item)} style={{ display: 'contents' }}>
          {props.renderCell(item, index, style, index === selectedIndex)}
        </div>,
      );
    }
  }

  return (
    <div
      ref={scroller}
      className="scroller"
      tabIndex={0}
      onKeyDown={onKeyDown}
      role="grid"
      aria-rowcount={rowCount}
    >
      <div ref={header}>{props.header}</div>
      <div style={{ position: 'relative', height: rowCount * layout.rowHeight + options.padding }}>
        {cells}
      </div>
      {props.overlay}
    </div>
  );
}

export interface VirtualListProps<T> {
  items: readonly T[];
  rowHeight: number;
  header?: ReactNode;
  resetKey: string;
  selectedIndex: number;
  onSelect: (index: number) => void;
  onActivate: (item: T, index: number) => void;
  renderRow: (item: T, index: number, style: CSSProperties, selected: boolean) => ReactNode;
  getKey: (item: T) => string | number;
  overlay?: ReactNode;
}

/** Lista virtualizada (canais): mesma ideia da grade, uma coluna. ↑/↓ e Enter. */
export function VirtualList<T>(props: VirtualListProps<T>) {
  const { items, rowHeight, selectedIndex } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const m = useScrollMetrics(scroller, header);
  const { first, last } = visibleRows({
    scrollTop: m.scrollTop,
    viewportHeight: m.height,
    offsetTop: m.headerHeight,
    rowHeight,
    rowCount: items.length,
    overscan: 4,
  });

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [props.resetKey]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter') {
      const item = items[selectedIndex];
      if (item !== undefined) {
        e.preventDefault();
        props.onActivate(item, selectedIndex);
      }
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const next = moveGridIndex(selectedIndex, e.key, 1, items.length);
    if (next < 0) return;
    props.onSelect(next);
    const el = scroller.current;
    if (!el) return;
    const top = scrollToRow(next, {
      scrollTop: el.scrollTop,
      viewportHeight: el.clientHeight,
      offsetTop: m.headerHeight,
      rowHeight,
    });
    if (top !== null) el.scrollTop = top;
  };

  const rows: ReactNode[] = [];
  for (let i = first; i < last; i++) {
    const item = items[i];
    if (item === undefined) break;
    rows.push(
      <div key={props.getKey(item)} style={{ display: 'contents' }}>
        {props.renderRow(
          item,
          i,
          { top: i * rowHeight, height: rowHeight - 2 },
          i === selectedIndex,
        )}
      </div>,
    );
  }

  return (
    <div ref={scroller} className="scroller" tabIndex={0} onKeyDown={onKeyDown} role="listbox">
      <div ref={header}>{props.header}</div>
      <div style={{ position: 'relative', height: items.length * rowHeight + 24 }}>{rows}</div>
      {props.overlay}
    </div>
  );
}
