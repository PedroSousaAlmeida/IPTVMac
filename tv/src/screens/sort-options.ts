import type { CatalogSort } from '../data';

export type BrowseKind = 'movie' | 'series' | 'live';

export interface SortOption {
  id: CatalogSort;
  label: string;
}

const OPTIONS: Record<BrowseKind, readonly SortOption[]> = {
  movie: [
    { id: 'recent', label: 'Adicionados recentemente' },
    { id: 'name', label: 'Nome (A–Z)' },
    { id: 'rating', label: 'Nota' },
  ],
  series: [
    { id: 'recent', label: 'Atualizadas recentemente' },
    { id: 'name', label: 'Nome (A–Z)' },
    { id: 'rating', label: 'Nota' },
  ],
  live: [
    { id: 'number', label: 'Número do canal' },
    { id: 'name', label: 'Nome (A–Z)' },
  ],
};

export function sortOptions(kind: BrowseKind): readonly SortOption[] {
  return OPTIONS[kind];
}

export function defaultSort(kind: BrowseKind): CatalogSort {
  return kind === 'live' ? 'number' : 'recent';
}

export function sortLabel(kind: BrowseKind, sort: CatalogSort): string {
  return OPTIONS[kind].find((o) => o.id === sort)?.label ?? '';
}

const STORAGE_PREFIX = 'iptv-tv:sort:';

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** Ordenação escolhida da última vez (preferência de tela, nada sensível). */
export function loadSort(kind: BrowseKind, store: Storage | undefined = storage()): CatalogSort {
  try {
    const saved = store?.getItem(STORAGE_PREFIX + kind);
    const valid = OPTIONS[kind].find((o) => o.id === saved);
    return valid ? valid.id : defaultSort(kind);
  } catch {
    return defaultSort(kind);
  }
}

export function saveSort(
  kind: BrowseKind,
  sort: CatalogSort,
  store: Storage | undefined = storage(),
): void {
  try {
    store?.setItem(STORAGE_PREFIX + kind, sort);
  } catch {
    // Armazenamento cheio/bloqueado: só não lembra a escolha.
  }
}

/**
 * Seções que seguem a ordenação: "Todos", categorias e busca.
 * Continuar, Recentes e Favoritos têm ordem própria (mais recente primeiro).
 */
export function sectionIsSortable(section: string): boolean {
  return section === 'all' || section === 'search' || section.startsWith('cat:');
}
