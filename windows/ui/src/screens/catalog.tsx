import { memo, type CSSProperties, type ReactNode } from 'react';
import type { Movie, Series } from '@tv/api';
import { shouldResume, type Progress } from '@tv/data';
import { fraction } from '@tv/ui/format';
import { EmptyState } from '../components/common';
import { Icon } from '../components/icon';
import { PosterArt, ProgressStrip, RatingBadge } from '../components/poster';
import { VirtualGrid } from '../components/virtual';
import type { GridOptions } from '../lib/grid';
import { rowLayout } from '../lib/home';

export type VodItem = Movie | Series;

export const GRID: GridOptions = {
  minCellWidth: 150,
  maxCellWidth: 210,
  gap: 20,
  padding: 48,
  captionHeight: 42,
  rowGap: 22,
};

/** Margem igual à das fileiras e da barra de cima (`--gutter`: 48 px, 32 px em janela menor). */
export function gridOptions(width: number): GridOptions {
  return { ...GRID, padding: rowLayout(width).gutter };
}

/** Célula da grade. Memo: rolar não redesenha as capas que já estavam na tela. */
const PosterCell = memo(function PosterCell({
  item,
  index,
  style,
  selected,
  favorite,
  progress,
  symbol,
  onOpen,
  onPlay,
  onSelect,
}: {
  item: VodItem;
  index: number;
  style: CSSProperties;
  selected: boolean;
  favorite: boolean;
  progress: Progress | undefined;
  symbol: 'film' | 'tv';
  onOpen: (item: VodItem) => void;
  onPlay: ((item: VodItem) => void) | undefined;
  onSelect: (index: number) => void;
}) {
  const resumable = progress !== undefined && shouldResume(progress);
  return (
    <button
      type="button"
      className={selected ? 'poster-cell selected' : 'poster-cell'}
      style={style}
      tabIndex={-1}
      title={item.name}
      onMouseDown={() => {
        onSelect(index);
      }}
      onClick={() => {
        onOpen(item);
      }}
      onDoubleClick={() => onPlay?.(item)}
    >
      <div className="poster">
        <PosterArt url={item.posterUrl} title={item.name} symbol={symbol} />
        <RatingBadge rating={item.rating} />
        {(progress?.watched === true || favorite) && (
          <div className="badges-left">
            {progress?.watched === true && (
              <span className="badge-round" title="Visto">
                <Icon name="check" size={12} strokeWidth={2.6} />
              </span>
            )}
            {favorite && (
              <span className="badge-round" title="Favorito">
                <Icon name="heart" size={11} filled />
              </span>
            )}
          </div>
        )}
        {resumable && <ProgressStrip fraction={fraction(progress.position, progress.duration)} />}
      </div>
      <span className="poster-title">{item.name}</span>
    </button>
  );
});

export interface CatalogGridProps {
  kind: 'movie' | 'series';
  items: readonly VodItem[];
  title: string;
  count: string;
  status: 'loading' | 'ready' | 'error';
  error: string | undefined;
  /** Cor de marca (plataforma) ao lado do título. */
  color?: string | undefined;
  /** Ordenar etc., à direita do título. */
  actions?: ReactNode;
  favorites: ReadonlySet<number>;
  progressOf: (item: VodItem) => Progress | undefined;
  resetKey: string;
  selectedIndex: number;
  onSelect: (index: number) => void;
  onOpen: (item: VodItem) => void;
  onPlay: ((item: VodItem) => void) | undefined;
  onRetry: () => void;
  emptyMessage: { title: string; message: string };
  hidden: boolean;
  extraHeader?: ReactNode;
  /** Fileiras de filtro (Plataforma/Gênero), logo acima das capas. */
  filterBar?: ReactNode;
}

export function CatalogGrid(p: CatalogGridProps) {
  const symbol = p.kind === 'movie' ? 'film' : 'tv';
  const loading = p.status === 'loading' && p.items.length === 0;
  const header = (
    <>
      <div className="topbar-space" />
      {p.extraHeader}
      {!loading && (
        <div className="grid-header">
          {p.color && <span className="title-dot" style={{ background: p.color }} />}
          <h1>{p.title}</h1>
          <span className="meta">{p.count}</span>
          <span className="spacer" />
          {p.actions}
        </div>
      )}
      {!loading && p.filterBar}
    </>
  );

  let overlay: ReactNode = null;
  if (loading) {
    overlay = <SkeletonGrid />;
  } else if (p.status === 'error' && p.items.length === 0) {
    overlay = (
      <EmptyState icon="alert" title="Não foi possível carregar" message={p.error}>
        <button type="button" className="btn primary" onClick={p.onRetry}>
          Tentar de novo
        </button>
      </EmptyState>
    );
  } else if (p.items.length === 0) {
    overlay = (
      <div style={{ position: 'relative', height: 320 }}>
        <EmptyState icon="search" title={p.emptyMessage.title} message={p.emptyMessage.message} />
      </div>
    );
  }

  return (
    <div
      className="layer"
      style={p.hidden ? { visibility: 'hidden', pointerEvents: 'none' } : undefined}
      aria-hidden={p.hidden}
    >
      <VirtualGrid
        items={p.items}
        options={gridOptions}
        header={header}
        resetKey={p.resetKey}
        selectedIndex={p.selectedIndex}
        onSelect={p.onSelect}
        onActivate={(item) => {
          p.onOpen(item);
        }}
        getKey={(item) => item.id}
        overlay={overlay}
        renderCell={(item, index, style, selected) => (
          <PosterCell
            item={item}
            index={index}
            style={style}
            selected={selected}
            favorite={p.favorites.has(item.id)}
            progress={p.progressOf(item)}
            symbol={symbol}
            onOpen={p.onOpen}
            onPlay={p.onPlay}
            onSelect={p.onSelect}
          />
        )}
      />
    </div>
  );
}

function SkeletonGrid() {
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        padding: 'calc(var(--topbar-h) + 30px) var(--gutter) 0',
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
        gap: '22px 20px',
        alignContent: 'start',
        overflow: 'hidden',
      }}
    >
      <div className="skeleton" style={{ gridColumn: '1 / -1', width: 280, height: 34 }} />
      {Array.from({ length: 18 }, (_, i) => (
        <div key={i}>
          <div className="skeleton" style={{ aspectRatio: '2 / 3' }} />
          <div className="skeleton" style={{ height: 10, marginTop: 10, width: '70%' }} />
        </div>
      ))}
    </div>
  );
}
