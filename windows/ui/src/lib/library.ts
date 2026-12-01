import type { Category, MediaKind } from '@tv/api';
import { filterCatalog, normalizeSearch, type CatalogSort } from '@tv/data';
import { searchKey, type CatalogItem } from '@tv/data/search';
import { formatCount } from '@tv/ui/format';
import { prettyCategory } from './filters';

/** Escopo da lista (como o `CatalogScope` do Mac): Todos, Favoritos, Recentes ou uma categoria. */
export type Scope = 'all' | 'favorites' | 'recent' | `cat:${string}`;

export function categoryScope(id: string): Scope {
  return `cat:${id}`;
}

export function scopeCategoryId(scope: Scope): string | null {
  return scope.startsWith('cat:') ? scope.slice(4) : null;
}

export interface BrowseInput<T extends CatalogItem> {
  items: readonly T[];
  scope: Scope;
  /** Ids favoritos, mais recente primeiro. */
  favorites: readonly number[];
  /** Ids assistidos recentemente, mais recente primeiro. */
  recent: readonly number[];
  query: string;
  sort: CatalogSort;
}

/**
 * Itens da grade/lista. Todos e categorias: `filterCatalog` do tv/ (ordem e chaves de busca em
 * cache; um passe linear por busca). Favoritos e recentes: na ordem deles (mais recente primeiro),
 * só filtrados pela busca.
 */
export function browseItems<T extends CatalogItem>(input: BrowseInput<T>): readonly T[] {
  const { items, scope, query, sort } = input;
  if (scope === 'favorites' || scope === 'recent') {
    const ids = scope === 'favorites' ? input.favorites : input.recent;
    const byId = new Map<number, T>();
    for (const item of items) byId.set(item.id, item);
    const tokens = normalizeSearch(query).split(' ').filter(Boolean);
    const out: T[] = [];
    for (const id of ids) {
      const item = byId.get(id);
      if (!item) continue;
      const key = searchKey(item);
      if (tokens.every((t) => key.includes(t))) out.push(item);
    }
    return out;
  }
  const categoryId = scopeCategoryId(scope);
  return filterCatalog(items, { categoryId, query, sort });
}

const ALL_TITLE: Record<MediaKind, string> = {
  movie: 'Todos os filmes',
  series: 'Todas as séries',
  live: 'Todos os canais',
};

export function scopeTitle(kind: MediaKind, scope: Scope, categories: readonly Category[]): string {
  if (scope === 'all') return ALL_TITLE[kind];
  if (scope === 'favorites') return 'Favoritos';
  if (scope === 'recent')
    return kind === 'live' ? 'Vistos recentemente' : 'Assistidos recentemente';
  const id = scopeCategoryId(scope);
  const name = categories.find((c) => c.id === id)?.name;
  return name ? prettyCategory(name) : 'Categoria';
}

const NOUN: Record<MediaKind, [string, string]> = {
  movie: ['filme', 'filmes'],
  series: ['série', 'séries'],
  live: ['canal', 'canais'],
};

export function countText(kind: MediaKind, count: number, query: string): string {
  if (query.trim()) return count === 1 ? '1 resultado' : `${formatCount(count)} resultados`;
  const [one, many] = NOUN[kind];
  return count === 1 ? `1 ${one}` : `${formatCount(count)} ${many}`;
}

export const SEARCH_PROMPT: Record<MediaKind, string> = {
  movie: 'Buscar filmes',
  series: 'Buscar séries',
  live: 'Buscar canais',
};

/** Ícone da categoria pelo nome (mesma heurística do `CategoryIcon` do Mac). */
export type CategoryIconName =
  | 'film'
  | 'ticket'
  | 'flame'
  | 'moon'
  | 'search'
  | 'mask'
  | 'heart'
  | 'balloon'
  | 'globe'
  | 'sparkles'
  | 'shield'
  | 'music'
  | 'bolt'
  | 'captions'
  | 'flag'
  | 'book'
  | 'trophy'
  | 'tv'
  | 'news';

const ICONS: readonly (readonly [readonly string[], CategoryIconName])[] = [
  [['4k', 'uhd'], 'tv'],
  [['lancamento', 'estreia', 'cinema', 'novidade'], 'ticket'],
  [['acao', 'aventura', 'action'], 'flame'],
  [['terror', 'horror'], 'moon'],
  [['suspense', 'thriller', 'policial', 'crime', 'misterio'], 'search'],
  [['comedia', 'comedy', 'drama'], 'mask'],
  [['romance', 'romant'], 'heart'],
  [['anima', 'infantil', 'kids', 'desenho', 'crianca', 'familia'], 'balloon'],
  [['document'], 'globe'],
  [['ficcao', 'sci-fi', 'scifi', 'fantasia', 'anime'], 'sparkles'],
  [['guerra', 'war'], 'shield'],
  [['music', 'show'], 'music'],
  [['heroi', 'marvel', 'dc '], 'bolt'],
  [['legendad'], 'captions'],
  [['nacional', 'brasil'], 'flag'],
  [['religi', 'gospel', 'biblic'], 'book'],
  [['esporte', 'sport', 'futebol', 'premiere'], 'trophy'],
  [['noticia', 'news', 'jornal'], 'news'],
];

export function categoryIcon(name: string): CategoryIconName {
  const key = normalizeSearch(name);
  for (const [keys, icon] of ICONS) if (keys.some((k) => key.includes(k))) return icon;
  return 'film';
}
