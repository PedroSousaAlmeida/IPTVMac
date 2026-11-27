import type { Category } from '../api';
import type { SectionId } from './browse-sections';

/**
 * Fileiras do Início de Filmes/Séries: listas pessoais, novidades e uma por categoria.
 * Tudo calculado por índice, sem DOM: com 21 mil itens só a montagem das fileiras visíveis custa.
 */

export type ShelfId = 'continue' | 'favorites' | 'recent' | 'new' | `cat:${string}`;

export interface Shelf {
  id: ShelfId;
  title: string;
  /** Total da lista inteira (a fileira mostra até `SHELF_LIMIT`). */
  total: number;
}

/** Capas por fileira; o resto fica no "Ver todos" (a grade virtual). */
export const SHELF_LIMIT = 30;

export interface ShelvesInput {
  kind: 'movie' | 'series';
  categories: readonly Category[];
  counts: ReadonlyMap<string, number>;
  total: number;
  continueCount: number;
  favoritesCount: number;
  recentCount: number;
}

/** Ordem das fileiras. Listas vazias não aparecem (ninguém precisa passar por uma fileira vazia). */
export function buildShelves(input: ShelvesInput): Shelf[] {
  const shelves: Shelf[] = [];
  if (input.continueCount > 0) {
    shelves.push({ id: 'continue', title: 'Continuar assistindo', total: input.continueCount });
  }
  if (input.favoritesCount > 0) {
    shelves.push({ id: 'favorites', title: 'Favoritos', total: input.favoritesCount });
  }
  if (input.recentCount > 0) {
    shelves.push({ id: 'recent', title: 'Assistidos recentemente', total: input.recentCount });
  }
  if (input.total > 0) {
    shelves.push({
      id: 'new',
      title: input.kind === 'movie' ? 'Adicionados recentemente' : 'Atualizadas recentemente',
      total: input.total,
    });
  }
  for (const category of input.categories) {
    const count = input.counts.get(category.id) ?? 0;
    if (count > 0) shelves.push({ id: `cat:${category.id}`, title: category.name, total: count });
  }
  return shelves;
}

/** Seção da grade que o "Ver todos" de uma fileira abre. */
export function sectionOfShelf(id: ShelfId): SectionId {
  return id === 'new' ? 'all' : id;
}

/**
 * Primeiros `limit` itens de cada categoria, num passe só sobre a lista já ordenada
 * (a ordem vem de `filterCatalog`, que guarda a ordenação em cache).
 */
export function headsByCategory<T extends { categoryId?: string | undefined }>(
  sorted: readonly T[],
  limit: number = SHELF_LIMIT,
): Map<string, T[]> {
  const heads = new Map<string, T[]>();
  for (const item of sorted) {
    const id = item.categoryId;
    if (!id) continue;
    let list = heads.get(id);
    if (!list) {
      list = [];
      heads.set(id, list);
    }
    if (list.length < limit) list.push(item);
  }
  return heads;
}

/** A fileira tem cartão "Ver todos" no fim? (só quando a lista inteira não coube). */
export function hasSeeAll(shelf: Shelf, shown: number): boolean {
  return shelf.total > shown;
}

/**
 * Coluna com foco ao entrar numa fileira: a última usada nela (estilo Netflix, cada fileira
 * lembra onde parou), limitada ao tamanho atual.
 */
export function columnFor(
  remembered: ReadonlyMap<ShelfId, number>,
  id: ShelfId,
  count: number,
): number {
  const column = remembered.get(id) ?? 0;
  return Math.min(Math.max(0, column), Math.max(0, count - 1));
}
