import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { Series } from '@tv/api';
import { resumePosition, useProgress, type ShelfEntry } from '@tv/data';
import { useHero } from '@tv/screens/use-hero';
import { Backdrop } from '@tv/ui/backdrop';
import { formatCount, formatDuration, formatRating, formatRuntime, fraction } from '@tv/ui/format';
import { visibleRows } from '../lib/grid';
import {
  ROW_PAD,
  rowLayout,
  type HomeRow,
  type RowCell,
  type RowLayout,
  type SeeAll,
  type VodItem,
} from '../lib/home';
import { Icon } from './icon';
import { PosterArt, ProgressStrip } from './poster';
import { useScrollMetrics } from './virtual';

/** O destaque troca sozinho (como na TV), parando com o mouse em cima ou fora da tela. */
export const HERO_ROTATE_MS = 9000;

export interface CellActions {
  isFavorite: (cell: RowCell) => boolean;
  /** Progresso para "Continuar" (filme começado / série com episódio em andamento). */
  resumeEntry: (cell: RowCell) => ShelfEntry<VodItem> | undefined;
  /** Clique na capa: detalhes (ou retoma, em "Continuar assistindo"). */
  onOpen: (cell: RowCell) => void;
  /** ▶: toca o filme (série: abre os episódios / continua). */
  onPlay: (cell: RowCell) => void;
  onToggleFavorite: (cell: RowCell) => void;
  onRemoveContinue: (cell: RowCell) => void;
}

function cellKey(cell: RowCell): string {
  return `${cell.kind}:${cell.item.id}`;
}

/** "T1 E3 · faltam 20 min" de uma capa de "Continuar assistindo". */
function continueLabel(cell: RowCell): string {
  const p = cell.entry?.progress;
  if (!p) return '';
  const left = p.duration > 0 ? Math.max(0, p.duration - p.position) : 0;
  const episode = cell.kind === 'series' ? p.title.split(' · ').slice(1).join(' · ') : '';
  const time =
    left > 0 ? `faltam ${formatDuration(left)}` : `parou em ${formatDuration(resumePosition(p))}`;
  return episode ? `${episode} · ${time}` : time;
}

// ---------- Destaque ----------

function HeroPlay({ cell, actions }: { cell: RowCell; actions: CellActions }) {
  const movieProgress = useProgress('movie', cell.kind === 'movie' ? cell.item.id : -1);
  const resumeAt = cell.kind === 'movie' ? resumePosition(movieProgress) : 0;
  const label =
    cell.kind === 'movie'
      ? resumeAt > 0
        ? `Continuar de ${formatDuration(resumeAt)}`
        : 'Assistir'
      : actions.resumeEntry(cell)
        ? 'Continuar'
        : 'Assistir';
  return (
    <button
      type="button"
      className="btn primary big hero-play"
      onClick={() => {
        actions.onPlay(cell);
      }}
    >
      <Icon name="play" size={16} />
      {label}
    </button>
  );
}

function Hero({
  pool,
  paused,
  actions,
}: {
  pool: readonly RowCell[];
  paused: boolean;
  actions: CellActions;
}) {
  const [index, setIndex] = useState(0);
  const [hover, setHover] = useState(false);
  const safe = pool.length > 0 ? index % pool.length : 0;
  const cell = pool[safe];
  useEffect(() => {
    if (paused || hover || pool.length < 2) return undefined;
    const timer = window.setInterval(() => {
      setIndex((i) => (i + 1) % pool.length);
    }, HERO_ROTATE_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [paused, hover, pool.length]);
  const hero = useHero(cell?.kind ?? 'movie', paused ? undefined : cell?.item);
  if (!cell) return null;

  const info = hero.info;
  const series: Series | undefined = cell.kind === 'series' ? cell.item : undefined;
  const rating = info?.rating ?? cell.item.rating;
  const year = info?.year ?? series?.year;
  const genre = info?.genre ?? series?.genre;
  const runtime = info?.durationSecs ? formatRuntime(info.durationSecs) : '';
  const plot = info?.plot ?? series?.plot;
  const favorite = actions.isFavorite(cell);

  return (
    <section
      className="home-hero"
      aria-label="Destaque"
      onMouseEnter={() => {
        setHover(true);
      }}
      onMouseLeave={() => {
        setHover(false);
      }}
    >
      <Backdrop src={hero.backdropUrl} shade="hero" />
      <div className="home-hero-info" key={cellKey(cell)}>
        <span className="eyebrow">
          {cell.kind === 'movie' ? 'Filme em destaque' : 'Série em destaque'}
        </span>
        <h1 className="display hero-title">{cell.item.name}</h1>
        <div className="meta-line">
          {rating !== undefined && rating > 0 && (
            <span className="rating">
              <Icon name="star" size={12} />
              {formatRating(rating)}
            </span>
          )}
          {year !== undefined && <span>{year}</span>}
          {runtime && <span>{runtime}</span>}
          {genre && <span className="ellipsis">{genre}</span>}
        </div>
        <p className="hero-plot">{plot ?? ''}</p>
        <div
          className="actions"
          onKeyDown={(e) => {
            // ↓ nos botões do destaque desce para a primeira fileira.
            if (e.key === 'ArrowDown' && e.target instanceof HTMLElement) {
              e.preventDefault();
              focusRow(e.target, 0, 0);
            }
          }}
        >
          <HeroPlay cell={cell} actions={actions} />
          <button
            type="button"
            className="btn big glass"
            onClick={() => {
              actions.onOpen({ kind: cell.kind, item: cell.item });
            }}
          >
            <Icon name="info" size={17} />
            Detalhes
          </button>
          <button
            type="button"
            className={favorite ? 'btn big glass icon on' : 'btn big glass icon'}
            title={favorite ? 'Tirar da minha lista' : 'Pôr na minha lista'}
            aria-pressed={favorite}
            onClick={() => {
              actions.onToggleFavorite(cell);
            }}
          >
            <Icon name="heart" size={17} filled={favorite} />
          </button>
        </div>
      </div>
      {pool.length > 1 && (
        <div className="hero-dots" role="tablist" aria-label="Títulos em destaque">
          {pool.map((c, i) => (
            <button
              key={cellKey(c)}
              type="button"
              role="tab"
              aria-selected={i === safe}
              aria-label={c.item.name}
              title={c.item.name}
              className={i === safe ? 'on' : undefined}
              onClick={() => {
                setIndex(i);
              }}
            />
          ))}
        </div>
      )}
    </section>
  );
}

// ---------- Fileiras ----------

const RowCard = memo(function RowCard({
  cell,
  col,
  width,
  favorite,
  actions,
}: {
  cell: RowCell;
  col: number;
  width: number;
  favorite: boolean;
  actions: CellActions;
}) {
  // Filme fora de "Continuar": lê o próprio progresso (só as capas montadas assinam).
  const own = useProgress('movie', cell.kind === 'movie' && !cell.entry ? cell.item.id : -1);
  const progress =
    cell.progress ?? (own && !own.watched ? fraction(own.position, own.duration) : undefined);
  const watched = own?.watched === true;
  const rating = cell.item.rating;
  const sub = cell.entry
    ? continueLabel(cell)
    : [
        cell.kind === 'series' ? 'Série' : 'Filme',
        'year' in cell.item && cell.item.year !== undefined ? String(cell.item.year) : '',
      ]
        .filter(Boolean)
        .join(' · ');
  return (
    <div className="row-card" style={{ width }}>
      <button
        type="button"
        className="row-card-btn"
        data-col={col}
        aria-label={cell.item.name}
        onClick={() => {
          actions.onOpen(cell);
        }}
        onDoubleClick={() => {
          actions.onPlay(cell);
        }}
      >
        <div className="poster">
          <PosterArt
            url={cell.item.posterUrl}
            title={cell.item.name}
            symbol={cell.kind === 'movie' ? 'film' : 'tv'}
          />
          {(watched || favorite) && (
            <div className="badges-left">
              {watched && (
                <span className="badge-round" title="Visto">
                  <Icon name="check" size={12} strokeWidth={2.6} />
                </span>
              )}
              {favorite && (
                <span className="badge-round" title="Na minha lista">
                  <Icon name="heart" size={11} filled />
                </span>
              )}
            </div>
          )}
          {progress !== undefined && progress > 0 && <ProgressStrip fraction={progress} />}
          <div className="card-info">
            <div className="t">{cell.item.name}</div>
            <div className="s">
              {rating !== undefined && rating > 0 && (
                <span className="rating">
                  <Icon name="star" size={10} />
                  {formatRating(rating)}
                </span>
              )}
              {sub && <span className="ellipsis">{sub}</span>}
            </div>
          </div>
        </div>
      </button>
      <button
        type="button"
        className="card-play"
        tabIndex={-1}
        title={cell.kind === 'movie' ? 'Assistir' : 'Ver episódios'}
        onClick={() => {
          actions.onPlay(cell);
        }}
      >
        <Icon name="play" size={13} />
      </button>
      {cell.entry && (
        <button
          type="button"
          className="card-remove"
          tabIndex={-1}
          title="Tirar de Continuar assistindo"
          onClick={() => {
            actions.onRemoveContinue(cell);
          }}
        >
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  );
});

function SeeAllCard({
  total,
  width,
  col,
  onClick,
}: {
  total: number;
  width: number;
  col: number;
  onClick: () => void;
}) {
  return (
    <div className="row-card" style={{ width }}>
      <button type="button" className="row-card-btn" data-col={col} onClick={onClick}>
        <div className="poster see-all-card">
          <Icon name="forward" size={26} />
          <span className="t">Ver todos</span>
          <span className="s">
            {formatCount(total)} {total === 1 ? 'título' : 'títulos'}
          </span>
        </div>
      </button>
    </div>
  );
}

/** Foco do teclado entre fileiras: mesma coluna (ou a última) na fileira de cima/baixo. */
function focusRow(from: HTMLElement, row: number, col: number): boolean {
  const scroller = from.closest('.home-scroller');
  const target = scroller?.querySelector<HTMLElement>(`[data-row="${row}"]`);
  if (!target) return false;
  const cards = target.querySelectorAll<HTMLElement>('[data-col]');
  const card = cards[Math.min(col, cards.length - 1)];
  if (!card) return false;
  card.focus({ preventScroll: true });
  card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}

const Shelf = memo(function Shelf({
  row,
  index,
  top,
  layout,
  actions,
  onSeeAll,
}: {
  row: HomeRow;
  index: number;
  top: number;
  layout: RowLayout;
  actions: CellActions;
  onSeeAll: (target: SeeAll) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const update = useCallback(() => {
    const el = track.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);
  useLayoutEffect(() => {
    update();
    const el = track.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [update, row.cells.length]);

  const page = (dir: 1 | -1) => {
    const el = track.current;
    if (!el) return;
    el.scrollBy({ left: dir * (el.clientWidth - layout.gutter * 2), behavior: 'smooth' });
  };
  const seeAll = row.seeAll && row.total > row.cells.length ? row.seeAll : undefined;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!(e.target instanceof HTMLElement)) return;
    const card = e.target.closest<HTMLElement>('[data-col]');
    if (!card) return;
    const col = Number(card.dataset.col);
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const next = track.current?.querySelector<HTMLElement>(
        `[data-col="${col + (e.key === 'ArrowRight' ? 1 : -1)}"]`,
      );
      if (next) {
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const target = index + (e.key === 'ArrowDown' ? 1 : -1);
      if (!focusRow(card, target, col) && target < 0) {
        card.closest('.home-scroller')?.querySelector<HTMLElement>('.hero-play')?.focus();
        card.closest('.home-scroller')?.scrollTo({ top: 0 });
      }
    }
  };

  return (
    <section
      className="shelf-row"
      data-row={index}
      style={{ top, height: layout.rowHeight }}
      aria-label={row.title}
    >
      <div className="shelf-head" style={{ paddingInline: layout.gutter }}>
        <h2>
          {row.color && <span className="dot" style={{ background: row.color }} />}
          {row.title}
        </h2>
        {row.seeAll && (
          <button
            type="button"
            className="see-all-link"
            tabIndex={-1}
            onClick={() => {
              if (row.seeAll) onSeeAll(row.seeAll);
            }}
          >
            Ver todos
            <Icon name="forward" size={13} />
          </button>
        )}
      </div>
      <div className="shelf-viewport" style={{ height: layout.trackHeight }}>
        <div
          ref={track}
          className="shelf-track"
          onScroll={update}
          onKeyDown={onKeyDown}
          style={{
            padding: `${ROW_PAD}px ${layout.gutter}px`,
            gap: layout.gap,
            scrollPaddingInline: layout.gutter,
          }}
        >
          {row.cells.map((cell, col) => (
            <RowCard
              key={cellKey(cell)}
              cell={cell}
              col={col}
              width={layout.cardWidth}
              favorite={actions.isFavorite(cell)}
              actions={actions}
            />
          ))}
          {seeAll && (
            <SeeAllCard
              total={row.total}
              width={layout.cardWidth}
              col={row.cells.length}
              onClick={() => {
                onSeeAll(seeAll);
              }}
            />
          )}
        </div>
        {edges.left && (
          <button
            type="button"
            className="shelf-arrow left"
            style={{ width: layout.gutter }}
            aria-label="Anteriores"
            tabIndex={-1}
            onClick={() => {
              page(-1);
            }}
          >
            <Icon name="back" size={30} strokeWidth={2.2} />
          </button>
        )}
        {edges.right && (
          <button
            type="button"
            className="shelf-arrow right"
            style={{ width: layout.gutter }}
            aria-label="Próximos"
            tabIndex={-1}
            onClick={() => {
              page(1);
            }}
          >
            <Icon name="forward" size={30} strokeWidth={2.2} />
          </button>
        )}
      </div>
    </section>
  );
});

export interface HomeViewProps {
  rows: readonly HomeRow[];
  pool: readonly RowCell[];
  /** Escondida (detalhes/grade por cima): continua montada, com a mesma rolagem. */
  hidden: boolean;
  actions: CellActions;
  onSeeAll: (target: SeeAll) => void;
  /** Carregando / erro / vazio, por cima. */
  overlay?: ReactNode;
  banner?: ReactNode;
}

/**
 * Início estilo streaming: destaque grande (troca sozinho) + fileiras horizontais. Virtual nos
 * dois sentidos: só as fileiras na tela (+1) existem, cada uma com no máximo `ROW_LIMIT` capas
 * (imagens `lazy`); a faixa rola nativa (roda/trackpad horizontal, Shift+roda) e tem setas ‹ ›.
 */
export function HomeView(p: HomeViewProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const m = useScrollMetrics(scroller, header);
  const layout = rowLayout(m.width > 0 ? m.width : 1280);
  const { first, last } = visibleRows({
    scrollTop: m.scrollTop,
    viewportHeight: m.height,
    offsetTop: m.headerHeight,
    rowHeight: layout.rowHeight,
    rowCount: p.rows.length,
    overscan: 1,
  });
  const heroPaused = p.hidden || (m.headerHeight > 0 && m.scrollTop > m.headerHeight * 0.7);

  return (
    <div
      className="layer"
      style={p.hidden ? { visibility: 'hidden', pointerEvents: 'none' } : undefined}
      aria-hidden={p.hidden}
    >
      <div ref={scroller} className="scroller home-scroller">
        <div ref={header}>
          {p.pool.length > 0 ? (
            <Hero pool={p.pool} paused={heroPaused} actions={p.actions} />
          ) : (
            <div className="topbar-space" />
          )}
          {p.banner}
        </div>
        <div
          className="shelves"
          style={{ position: 'relative', height: p.rows.length * layout.rowHeight + 40 }}
        >
          {p.rows.slice(first, last).map((row, k) => {
            const index = first + k;
            return (
              <Shelf
                key={row.id}
                row={row}
                index={index}
                top={index * layout.rowHeight}
                layout={layout}
                actions={p.actions}
                onSeeAll={p.onSeeAll}
              />
            );
          })}
        </div>
        {p.overlay}
      </div>
    </div>
  );
}
