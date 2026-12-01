import { memo } from 'react';
import { formatCount } from '@tv/ui/format';
import { TOP_GENRES, type ActiveFilters, type FilterIndex } from '../lib/filters';
import { MenuButton } from './common';

function Chip({
  label,
  count,
  color,
  on,
  onClick,
}: {
  label: string;
  count?: number;
  color?: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={on ? 'chip on' : 'chip'} aria-pressed={on} onClick={onClick}>
      {color && <span className="dot" style={{ background: color }} />}
      {label}
      {count !== undefined && <span className="n">{formatCount(count)}</span>}
    </button>
  );
}

/**
 * Duas fileiras no topo da grade: Plataforma (Netflix, Prime Video... e as demais categorias) e
 * Gênero (os 12 mais frequentes + "Mais gêneros"). Combináveis; "Todos" limpa a fileira.
 */
export const FilterBar = memo(function FilterBar({
  index,
  filters,
  onChange,
  showPlatforms,
}: {
  index: FilterIndex;
  filters: ActiveFilters;
  onChange: (next: ActiveFilters) => void;
  showPlatforms: boolean;
}) {
  const top = index.genres.slice(0, TOP_GENRES);
  const rest = index.genres.slice(TOP_GENRES);
  const selectedInRest = filters.genre !== null && rest.some((g) => g.name === filters.genre);
  return (
    <div className="filter-bar">
      {showPlatforms && index.platforms.length > 0 && (
        <div className="chips" role="group" aria-label="Plataforma">
          <span className="chips-label">Plataforma</span>
          <Chip
            label="Todas"
            on={filters.platform === null}
            onClick={() => {
              onChange({ ...filters, platform: null });
            }}
          />
          {index.platforms.map((p) => (
            <Chip
              key={p.id}
              label={p.label}
              count={p.count}
              {...(p.color ? { color: p.color } : {})}
              on={filters.platform === p.id}
              onClick={() => {
                onChange({ ...filters, platform: filters.platform === p.id ? null : p.id });
              }}
            />
          ))}
        </div>
      )}
      {index.genres.length > 0 && (
        <div className="chips" role="group" aria-label="Gênero">
          <span className="chips-label">Gênero</span>
          <Chip
            label="Todos"
            on={filters.genre === null}
            onClick={() => {
              onChange({ ...filters, genre: null });
            }}
          />
          {top.map((g) => (
            <Chip
              key={g.name}
              label={g.name}
              count={g.count}
              on={filters.genre === g.name}
              onClick={() => {
                onChange({ ...filters, genre: filters.genre === g.name ? null : g.name });
              }}
            />
          ))}
          {selectedInRest && filters.genre !== null && (
            <Chip
              label={filters.genre}
              on
              onClick={() => {
                onChange({ ...filters, genre: null });
              }}
            />
          )}
          {rest.length > 0 && (
            <MenuButton
              icon="chevronDown"
              title="Mais gêneros"
              label="Mais gêneros"
              items={rest.map((g) => ({
                label: `${g.name} (${formatCount(g.count)})`,
                checked: filters.genre === g.name,
                onSelect: () => {
                  onChange({ ...filters, genre: g.name });
                },
              }))}
            />
          )}
        </div>
      )}
    </div>
  );
});
