import type { Category, MediaKind } from '@tv/api';
import { normalizeSearch, type CatalogSort } from '@tv/data';
import type { CatalogItem } from '@tv/data/search';
import { prettyCategory, type FilterIndex } from './filters';
import { browseItems, scopeTitle, type Scope } from './library';

/**
 * O que a lista suspensa de Categoria escolhe. `null` (fora daqui) = Início da seção (destaque +
 * fileiras). Texto simples: serve de chave de estado, de `<option>` e de comparação.
 * - `all` / `favorites` / `recent`: as listas de sempre;
 * - `plat:<id>`: uma plataforma (junta as categorias da marca: "NETFLIX" + "NETFLIX 4K");
 * - `cat:<id>`: uma categoria do servidor;
 * - `genre:<nome>`: um gênero (o "Ver todos" de uma fileira de gênero).
 */
export type Pick =
  'all' | 'favorites' | 'recent' | `plat:${string}` | `cat:${string}` | `genre:${string}`;

export interface PickOption {
  pick: Pick;
  label: string;
  count?: number;
  /** Cor de marca (plataformas). */
  color?: string;
}

export interface PickGroup {
  /** Vazio = sem título (Todos, Favoritos...). */
  title: string;
  options: readonly PickOption[];
}

const ALL_LABEL: Record<MediaKind, string> = {
  movie: 'Todos os filmes',
  series: 'Todas as séries',
  live: 'Todos os canais',
};

export interface OptionsInput {
  kind: MediaKind;
  categories: readonly Category[];
  counts: ReadonlyMap<string, number>;
  total: number;
  favorites: number;
  recent: number;
  /** Índice de plataformas (Filmes/Séries). Sem ele (ao vivo) só há categorias. */
  index?: FilterIndex;
}

/**
 * Grupos da lista suspensa: Todos/Favoritos/Recentes, depois as plataformas (com a cor de marca,
 * da maior para a menor) e por fim as demais categorias do servidor, na ordem dele.
 * Categoria vazia não aparece.
 */
export function pickGroups(input: OptionsInput): PickGroup[] {
  const { kind } = input;
  const groups: PickGroup[] = [
    {
      title: '',
      options: [
        { pick: 'all', label: ALL_LABEL[kind], count: input.total },
        { pick: 'favorites', label: 'Favoritos', count: input.favorites },
        {
          pick: 'recent',
          label: kind === 'live' ? 'Vistos recentemente' : 'Assistidos recentemente',
          count: input.recent,
        },
      ],
    },
  ];
  const covered = new Set<string>();
  const platforms: PickOption[] = [];
  for (const chip of input.index?.platforms ?? []) {
    if (!chip.color) continue; // só marcas; o resto entra como categoria
    platforms.push({
      pick: `plat:${chip.id}`,
      label: chip.label,
      count: chip.count,
      color: chip.color,
    });
    for (const id of chip.categoryIds) covered.add(id);
  }
  if (platforms.length > 0) groups.push({ title: 'Plataformas', options: platforms });
  const others: PickOption[] = [];
  for (const c of input.categories) {
    const count = input.counts.get(c.id) ?? 0;
    if (count === 0 || covered.has(c.id)) continue;
    others.push({ pick: `cat:${c.id}`, label: prettyCategory(c.name), count });
  }
  if (others.length > 0) groups.push({ title: 'Categorias', options: others });
  return groups;
}

export interface LabeledGroup<O extends { label: string }> {
  title: string;
  options: readonly O[];
}

/** Filtro da caixa de busca da lista suspensa (sem acento, todas as palavras). */
export function filterGroups<O extends { label: string }>(
  groups: readonly LabeledGroup<O>[],
  text: string,
): LabeledGroup<O>[] {
  const tokens = normalizeSearch(text).split(' ').filter(Boolean);
  if (tokens.length === 0) return [...groups];
  const out: LabeledGroup<O>[] = [];
  for (const g of groups) {
    const options = g.options.filter((o) => {
      const key = normalizeSearch(o.label);
      return tokens.every((t) => key.includes(t));
    });
    if (options.length > 0) out.push({ title: g.title, options });
  }
  return out;
}

export interface PickItemsInput<T extends CatalogItem> {
  items: readonly T[];
  pick: Pick;
  favorites: readonly number[];
  recent: readonly number[];
  query: string;
  sort: CatalogSort;
  index?: FilterIndex;
}

/** Itens de uma escolha, já com busca e ordem (passe linear; ordens em cache no tv/). */
export function pickItems<T extends CatalogItem>(input: PickItemsInput<T>): readonly T[] {
  const { pick, index } = input;
  const scope: Scope =
    pick === 'favorites' || pick === 'recent' || pick.startsWith('cat:') ? (pick as Scope) : 'all';
  const base = browseItems({ ...input, scope });
  if (!index) return base;
  if (pick.startsWith('plat:')) {
    const id = pick.slice(5);
    const ids = new Set(index.platforms.find((p) => p.id === id)?.categoryIds ?? []);
    return base.filter((item) => item.categoryId !== undefined && ids.has(item.categoryId));
  }
  if (pick.startsWith('genre:')) {
    const genre = pick.slice(6);
    return base.filter((item) => index.genresOf.get(item.id)?.includes(genre) ?? false);
  }
  return base;
}

/** Título da escolha (cabeçalho da grade e rótulo do botão da lista suspensa). */
export function pickTitle(
  kind: MediaKind,
  pick: Pick,
  categories: readonly Category[],
  index?: FilterIndex,
): string {
  if (pick.startsWith('plat:')) {
    const id = pick.slice(5);
    return index?.platforms.find((p) => p.id === id)?.label ?? 'Plataforma';
  }
  if (pick.startsWith('genre:')) return pick.slice(6);
  return scopeTitle(kind, pick as Scope, categories);
}

/** Cor de marca da escolha (ponto no botão da lista suspensa). */
export function pickColor(pick: Pick | null, index?: FilterIndex): string | undefined {
  if (pick === null || !pick.startsWith('plat:')) return undefined;
  const id = pick.slice(5);
  return index?.platforms.find((p) => p.id === id)?.color;
}
