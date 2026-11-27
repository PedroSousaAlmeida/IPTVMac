import { VirtualGrid } from './virtual-grid';

export interface SideListItem {
  id: string;
  label: string;
  count: number | null;
}

interface SideListProps {
  items: readonly SideListItem[];
  /** Item com foco (ou o selecionado, quando a lista não tem o foco). */
  index: number;
  focused: boolean;
  /** Item cujo conteúdo está na tela (fica marcado mesmo sem foco). */
  selectedId: string | null;
  height: number;
  onPick?: (index: number) => void;
}

const ROW_HEIGHT = 80;

/** Lista lateral (categorias, seções). Virtual: provedor com centenas de categorias não pesa. */
export function SideList({ items, index, focused, selectedId, height, onPick }: SideListProps) {
  return (
    <VirtualGrid
      itemCount={items.length}
      columns={1}
      focusIndex={index}
      rowHeight={ROW_HEIGHT}
      height={height}
      anchorRow={4}
      itemKey={(i) => items[i]?.id ?? i}
      renderItem={(i) => {
        const item = items[i];
        if (!item) return null;
        const classes = ['tv-side-item'];
        if (item.id === selectedId) classes.push('is-selected');
        if (focused && i === index) classes.push('is-focused');
        return (
          <div
            className={classes.join(' ')}
            onClick={() => {
              onPick?.(i);
            }}
          >
            <span className="tv-ellipsis">{item.label}</span>
            {item.count !== null && <span className="tv-side-count">{item.count}</span>}
          </div>
        );
      }}
    />
  );
}
