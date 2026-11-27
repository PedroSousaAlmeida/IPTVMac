import type { LiveChannel, Movie, Series } from '../api/types';

/** Minúsculo, sem acentos. "AÇÃO Épica" → "acao epica". */
export function normalizeSearch(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export type CatalogItem = Movie | Series | LiveChannel;
export type CatalogSort = 'recent' | 'name' | 'rating' | 'number';

export interface FilterOptions {
  categoryId?: string | null;
  query?: string;
  /** Padrão: 'number' para canais, 'recent' para o resto. */
  sort?: CatalogSort;
}

// Caches por array de itens (o catálogo troca o array inteiro ao atualizar): chave de busca
// calculada uma vez por item e cada ordenação calculada uma vez por catálogo.
const keyCache = new WeakMap<object, string>();
const sortCache = new WeakMap<readonly CatalogItem[], Map<CatalogSort, readonly CatalogItem[]>>();

export function searchKey(item: CatalogItem): string {
  let key = keyCache.get(item);
  if (key === undefined) {
    key = normalizeSearch(item.name);
    keyCache.set(item, key);
  }
  return key;
}

function added(item: CatalogItem): number {
  return 'added' in item ? (item.added ?? 0) : 0;
}

function rating(item: CatalogItem): number {
  return 'rating' in item ? (item.rating ?? 0) : 0;
}

function channelNumber(item: CatalogItem): number {
  return 'number' in item ? (item.number ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
}

function byName(a: CatalogItem, b: CatalogItem): number {
  const ka = searchKey(a);
  const kb = searchKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : a.id - b.id;
}

const COMPARATORS: Record<CatalogSort, (a: CatalogItem, b: CatalogItem) => number> = {
  recent: (a, b) => added(b) - added(a) || byName(a, b),
  name: byName,
  rating: (a, b) => rating(b) - rating(a) || byName(a, b),
  number: (a, b) => channelNumber(a) - channelNumber(b) || byName(a, b),
};

export function sortedCatalog<T extends CatalogItem>(
  items: readonly T[],
  sort: CatalogSort,
): readonly T[] {
  let bySort = sortCache.get(items);
  if (!bySort) {
    bySort = new Map();
    sortCache.set(items, bySort);
  }
  let sorted = bySort.get(sort);
  if (!sorted) {
    sorted = items.slice().sort(COMPARATORS[sort]);
    bySort.set(sort, sorted);
  }
  return sorted as readonly T[];
}

/**
 * Filtro por categoria + busca (todas as palavras, sem acento) + ordenação.
 * 21k itens: as chaves e as ordenações ficam em cache; cada tecla custa só um passe linear.
 * O debounce (~250ms) fica na tela.
 */
export function filterCatalog<T extends CatalogItem>(
  items: readonly T[],
  options: FilterOptions = {},
): readonly T[] {
  const first = items[0];
  const defaultSort: CatalogSort = first && 'hasArchive' in first ? 'number' : 'recent';
  const sorted = sortedCatalog(items, options.sort ?? defaultSort);
  const category = options.categoryId ?? null;
  const tokens = options.query ? normalizeSearch(options.query).split(' ').filter(Boolean) : [];
  if (category === null && tokens.length === 0) return sorted;
  const out: T[] = [];
  for (const item of sorted) {
    if (category !== null && item.categoryId !== category) continue;
    if (tokens.length) {
      const key = searchKey(item);
      let ok = true;
      for (const t of tokens) {
        if (key.indexOf(t) === -1) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
    }
    out.push(item);
  }
  return out;
}

/** Contagem por categoria (para a lista de categorias). */
export function countByCategory(items: readonly CatalogItem[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.categoryId) counts.set(item.categoryId, (counts.get(item.categoryId) ?? 0) + 1);
  }
  return counts;
}
