import { useState } from 'react';
import type { Movie, Series } from '../api';
import type { SectionId } from './browse-sections';
import { MediaGrid } from './media-grid';
import { MediaHome } from './media-home';

type MediaKind = 'movie' | 'series';
type ItemOf<K extends MediaKind> = K extends 'movie' ? Movie : Series;

interface MediaBrowserProps<K extends MediaKind> {
  kind: K;
  /** Dono do controle agora (aba visível, sem detalhes/player por cima, foco fora das abas). */
  active: boolean;
  /** Aba visível. */
  visible: boolean;
  onOpen: (item: ItemOf<K>) => void;
  onPlayMovie: (movie: Movie, startAt: number) => void;
  /** Seta para cima no topo ou Voltar no destaque: foco vai para as abas. */
  onFocusTabs: () => void;
}

interface GridState {
  section: SectionId;
  typing: boolean;
}

/**
 * Filmes ou Séries: Início (destaque + fileiras) e, por cima, a grade virtual do "Ver todos" ou
 * da busca. O Início fica montado (escondido) enquanto a grade está aberta: Voltar devolve o
 * foco na mesma fileira e capa.
 */
export function MediaBrowser<K extends MediaKind>({
  kind,
  active,
  visible,
  onOpen,
  onPlayMovie,
  onFocusTabs,
}: MediaBrowserProps<K>) {
  const [grid, setGrid] = useState<GridState | null>(null);

  const openGrid = (section: SectionId, typing: boolean) => {
    setGrid({ section, typing });
  };

  return (
    <>
      <div style={{ display: grid ? 'none' : 'block' }}>
        <MediaHome
          kind={kind}
          active={active && grid === null}
          visible={visible && grid === null}
          onOpen={onOpen}
          onPlayMovie={onPlayMovie}
          onFocusTabs={onFocusTabs}
          onSeeAll={(section) => {
            openGrid(section, false);
          }}
          onSearch={() => {
            openGrid('search', true);
          }}
        />
      </div>
      {grid && (
        <MediaGrid
          kind={kind}
          active={active}
          onOpen={onOpen}
          onFocusTabs={onFocusTabs}
          initialSection={grid.section}
          startTyping={grid.typing}
          onBack={() => {
            setGrid(null);
          }}
        />
      )}
    </>
  );
}
