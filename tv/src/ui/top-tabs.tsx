import { useEffect, useState } from 'react';
import { formatClock } from './format';

export type HomeTab = 'movie' | 'series' | 'live' | 'account';

export const HOME_TABS: readonly { id: HomeTab; label: string }[] = [
  { id: 'movie', label: 'Filmes' },
  { id: 'series', label: 'Séries' },
  { id: 'live', label: 'TV ao vivo' },
  { id: 'account', label: 'Conta' },
];

interface TopTabsProps {
  selected: HomeTab;
  /** Índice da aba com foco, ou null se o foco está em outro lugar. */
  focusIndex: number | null;
  /** Nome da lista (conta) ativa, mostrado à direita. */
  listName?: string | null;
  onSelect?: (tab: HomeTab) => void;
}

const CLOCK_TICK_MS = 30_000;

function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, CLOCK_TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return now;
}

/**
 * Abas de topo Filmes | Séries | TV ao vivo | Conta, flutuando sobre o conteúdo (um gradiente
 * fixo garante a leitura sobre o destaque). À direita: lista ativa e relógio.
 */
export function TopTabs({ selected, focusIndex, listName, onSelect }: TopTabsProps) {
  const now = useMinuteClock();
  const tabsFocused = focusIndex !== null;
  return (
    <div className="tv-topbar">
      <div className="tv-tabs">
        {HOME_TABS.map((tab, index) => {
          const classes = ['tv-tab'];
          if (tab.id === selected) classes.push('is-selected');
          if (focusIndex === index) classes.push('is-focused');
          return (
            <div
              key={tab.id}
              className={classes.join(' ')}
              onClick={() => {
                onSelect?.(tab.id);
              }}
            >
              {tab.label}
            </div>
          );
        })}
      </div>
      <div className="tv-topbar-end">
        {tabsFocused && (
          <span className="tv-hint">
            <span className="tv-hint-dot is-red" />
            Trocar lista
          </span>
        )}
        {listName && <span className="tv-topbar-list tv-ellipsis">{listName}</span>}
        <span className="tv-topbar-clock">{formatClock(now)}</span>
      </div>
    </div>
  );
}
