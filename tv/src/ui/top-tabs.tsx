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
  onSelect?: (tab: HomeTab) => void;
}

/** Abas de topo Filmes | Séries | TV ao vivo | Conta, com relógio à direita. */
export function TopTabs({ selected, focusIndex, onSelect }: TopTabsProps) {
  return (
    <div className="tv-row" style={{ height: 132, padding: '0 var(--gutter)' }}>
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
    </div>
  );
}
