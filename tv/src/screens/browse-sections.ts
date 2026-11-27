import type { Category } from '../api';

/** Entradas fixas do topo da barra lateral, depois vêm as categorias do provedor. */
export type SectionId = 'search' | 'continue' | 'favorites' | 'recent' | 'all' | `cat:${string}`;

export interface SidebarEntry {
  id: SectionId;
  label: string;
  /** null = não mostrar contagem. */
  count: number | null;
}

export interface SidebarInput {
  /** 'live' troca os nomes ("Último canal", "Todos os canais"). */
  live: boolean;
  categories: readonly Category[];
  counts: ReadonlyMap<string, number>;
  total: number;
  continueCount: number;
  favoritesCount: number;
  recentCount: number;
  /** Texto buscado (aparece no item Buscar). */
  query: string;
}

/**
 * Monta a barra lateral. Listas pessoais vazias somem (ninguém precisa passar por
 * "Favoritos (0)" no controle remoto); categorias vazias também.
 */
export function buildSidebar(input: SidebarInput): SidebarEntry[] {
  const entries: SidebarEntry[] = [
    {
      id: 'search',
      label: input.query ? `Busca: ${input.query}` : 'Buscar',
      count: null,
    },
  ];
  if (input.continueCount > 0) {
    entries.push({
      id: 'continue',
      label: input.live ? 'Último canal' : 'Continuar assistindo',
      count: input.live ? null : input.continueCount,
    });
  }
  if (input.favoritesCount > 0) {
    entries.push({ id: 'favorites', label: 'Favoritos', count: input.favoritesCount });
  }
  if (input.recentCount > 0) {
    entries.push({
      id: 'recent',
      label: input.live ? 'Vistos recentemente' : 'Assistidos recentemente',
      count: input.recentCount,
    });
  }
  entries.push({
    id: 'all',
    label: input.live ? 'Todos os canais' : 'Todos',
    count: input.total,
  });
  for (const category of input.categories) {
    const count = input.counts.get(category.id) ?? 0;
    if (count > 0) entries.push({ id: `cat:${category.id}`, label: category.name, count });
  }
  return entries;
}

/** Id da categoria de uma seção `cat:<id>`, ou null. */
export function categoryOf(section: SectionId): string | null {
  return section.startsWith('cat:') ? section.slice(4) : null;
}

/**
 * Resolve ids (favoritos, recentes) para itens do catálogo, mantendo a ordem dos ids
 * e descartando o que saiu do servidor.
 */
export function resolveIds<T extends { id: number }>(
  ids: readonly number[],
  byId: ReadonlyMap<number, T>,
): T[] {
  const out: T[] = [];
  for (const id of ids) {
    const item = byId.get(id);
    if (item) out.push(item);
  }
  return out;
}

export function indexById<T extends { id: number }>(items: readonly T[]): Map<number, T> {
  const map = new Map<number, T>();
  for (const item of items) map.set(item.id, item);
  return map;
}

/** Procura o canal pelo número digitado; sem número exato, o primeiro que começa com ele. */
export function findChannelByNumber(
  channels: readonly { number?: number | undefined }[],
  typed: string,
): number {
  if (!typed) return -1;
  const wanted = Number(typed);
  const exact = channels.findIndex((c) => c.number === wanted);
  if (exact >= 0) return exact;
  return channels.findIndex((c) => c.number !== undefined && String(c.number).startsWith(typed));
}

/**
 * Posição da seção escolhida na barra lateral. O foco é guardado pelo id, não pela posição:
 * quando "Continuar"/"Recentes"/"Favoritos" aparecem ou somem, a seção não muda sozinha.
 * Seção que sumiu (ex.: removeu o último recente) cai para "Todos".
 */
export function sidebarIndexOf(entries: readonly SidebarEntry[], id: SectionId): number {
  const index = entries.findIndex((e) => e.id === id);
  if (index >= 0) return index;
  return Math.max(
    0,
    entries.findIndex((e) => e.id === 'all'),
  );
}
