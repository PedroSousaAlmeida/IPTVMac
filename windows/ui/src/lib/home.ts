import type { Movie, Series } from '@tv/api';
import type { Progress, ShelfEntry } from '@tv/data';
import { fraction } from '@tv/ui/format';
import type { Pick } from './categories';
import type { FilterIndex } from './filters';

/**
 * Início estilo streaming (destaque + fileiras), em funções puras: quais fileiras, com quais capas
 * e a geometria (largura da capa, altura da fileira). Tudo por índice, um passe por catálogo:
 * com 21 mil filmes só as fileiras na tela viram DOM.
 */

export type VodKind = 'movie' | 'series';
export type VodItem = Movie | Series;

export interface RowCell {
  kind: VodKind;
  item: VodItem;
  /** 0–1: barra de "Continuar assistindo". */
  progress?: number;
  /** Continuar assistindo: o progresso (episódio, "faltam X"). */
  entry?: ShelfEntry<VodItem>;
}

/** Para onde o "Ver todos" de uma fileira leva. */
export interface SeeAll {
  kind: VodKind;
  pick: Pick;
}

export interface HomeRow {
  id: string;
  title: string;
  /** Cor de marca (fileira de plataforma). */
  color?: string;
  /** Total da lista inteira (a fileira mostra até `ROW_LIMIT`). */
  total: number;
  cells: readonly RowCell[];
  seeAll?: SeeAll;
}

/** Capas por fileira; o resto fica no "Ver todos" (grade virtual). */
export const ROW_LIMIT = 30;
/** Fileiras de gênero no Início (os mais frequentes). */
export const GENRE_ROWS = 8;
/** Gênero com menos títulos que isso não vira fileira. */
export const GENRE_MIN = 6;

export interface VodRowsInput {
  kind: VodKind;
  /** Catálogo já na ordem "mais recentes primeiro" (`filterCatalog(..., { sort: 'recent' })`). */
  newest: readonly VodItem[];
  index: FilterIndex;
  continueEntries: readonly ShelfEntry<VodItem>[];
  /** Favoritos já resolvidos (mais recente primeiro). */
  favorites: readonly VodItem[];
  limit?: number;
}

function progressOf(p: Progress): number {
  return fraction(p.position, p.duration);
}

function continueCells(kind: VodKind, entries: readonly ShelfEntry<VodItem>[]): RowCell[] {
  return entries.map((entry) => ({
    kind,
    item: entry.item,
    progress: progressOf(entry.progress),
    entry,
  }));
}

/** Fileiras de plataforma e de gênero, montadas num passe só sobre `newest`. */
function groupHeads(
  newest: readonly VodItem[],
  index: FilterIndex,
  limit: number,
): { platforms: Map<string, VodItem[]>; genres: Map<string, VodItem[]>; genreNames: string[] } {
  const platformOfCategory = new Map<string, string>();
  for (const chip of index.platforms) {
    if (!chip.color) continue;
    for (const id of chip.categoryIds) platformOfCategory.set(id, chip.id);
  }
  const genreNames = index.genres
    .filter((g) => g.count >= GENRE_MIN)
    .slice(0, GENRE_ROWS)
    .map((g) => g.name);
  const wanted = new Set(genreNames);
  const platforms = new Map<string, VodItem[]>();
  const genres = new Map<string, VodItem[]>();
  for (const item of newest) {
    const platform = item.categoryId ? platformOfCategory.get(item.categoryId) : undefined;
    if (platform) {
      let list = platforms.get(platform);
      if (!list) platforms.set(platform, (list = []));
      if (list.length < limit) list.push(item);
    }
    const own = index.genresOf.get(item.id);
    if (!own) continue;
    for (const g of own) {
      if (!wanted.has(g)) continue;
      let list = genres.get(g);
      if (!list) genres.set(g, (list = []));
      if (list.length < limit) list.push(item);
    }
  }
  return { platforms, genres, genreNames };
}

/**
 * Fileiras do Início de Filmes ou de Séries: Continuar assistindo, Favoritos, Adicionados
 * recentemente, uma por plataforma (Netflix, Prime Video...) e uma por gênero principal.
 * Lista vazia não vira fileira.
 */
export function buildVodRows(input: VodRowsInput): HomeRow[] {
  const { kind, newest, index } = input;
  const limit = input.limit ?? ROW_LIMIT;
  const cell = (item: VodItem): RowCell => ({ kind, item });
  const rows: HomeRow[] = [];
  if (input.continueEntries.length > 0) {
    rows.push({
      id: 'continue',
      title: 'Continuar assistindo',
      total: input.continueEntries.length,
      cells: continueCells(kind, input.continueEntries.slice(0, limit)),
    });
  }
  if (input.favorites.length > 0) {
    rows.push({
      id: 'favorites',
      title: 'Favoritos',
      total: input.favorites.length,
      cells: input.favorites.slice(0, limit).map(cell),
      seeAll: { kind, pick: 'favorites' },
    });
  }
  if (newest.length > 0) {
    rows.push({
      id: `new:${kind}`,
      title: kind === 'movie' ? 'Adicionados recentemente' : 'Atualizadas recentemente',
      total: newest.length,
      cells: newest.slice(0, limit).map(cell),
      seeAll: { kind, pick: 'all' },
    });
  }
  const heads = groupHeads(newest, index, limit);
  for (const chip of index.platforms) {
    const head = heads.platforms.get(chip.id);
    if (!chip.color || !head || head.length === 0) continue;
    rows.push({
      id: `plat:${chip.id}`,
      title: chip.label,
      color: chip.color,
      total: chip.count,
      cells: head.map(cell),
      seeAll: { kind, pick: `plat:${chip.id}` },
    });
  }
  for (const name of heads.genreNames) {
    const head = heads.genres.get(name);
    if (!head || head.length === 0) continue;
    rows.push({
      id: `genre:${name}`,
      title: name,
      total: index.genres.find((g) => g.name === name)?.count ?? head.length,
      cells: head.map(cell),
      seeAll: { kind, pick: `genre:${name}` },
    });
  }
  return rows;
}

/** Intercala duas listas (a, b, a, b...) até `limit`. */
export function interleave<T>(a: readonly T[], b: readonly T[], limit: number): T[] {
  const out: T[] = [];
  for (let i = 0; out.length < limit && (i < a.length || i < b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x !== undefined) out.push(x);
    if (y !== undefined && out.length < limit) out.push(y);
  }
  return out;
}

const PREFIXED = ['plat:', 'genre:'];

/**
 * Início geral (Filmes + Séries): continuar e favoritos misturados, as duas fileiras de
 * novidades e as plataformas/gêneros juntando filmes e séries da mesma marca/gênero. O "Ver
 * todos" de uma fileira mista abre a seção com mais títulos dela.
 */
export function mergeHomeRows(
  movies: readonly HomeRow[],
  series: readonly HomeRow[],
  limit: number = ROW_LIMIT,
): HomeRow[] {
  const byId = (rows: readonly HomeRow[], id: string) => rows.find((r) => r.id === id);
  const rows: HomeRow[] = [];

  const mc = byId(movies, 'continue');
  const sc = byId(series, 'continue');
  if (mc || sc) {
    const cells = [...(mc?.cells ?? []), ...(sc?.cells ?? [])].sort(
      (x, y) => (y.entry?.progress.updatedAt ?? 0) - (x.entry?.progress.updatedAt ?? 0),
    );
    rows.push({
      id: 'continue',
      title: 'Continuar assistindo',
      total: (mc?.total ?? 0) + (sc?.total ?? 0),
      cells: cells.slice(0, limit),
    });
  }
  const mf = byId(movies, 'favorites');
  const sf = byId(series, 'favorites');
  if (mf || sf) {
    const bigger = (mf?.total ?? 0) >= (sf?.total ?? 0) ? mf : sf;
    rows.push({
      id: 'favorites',
      title: 'Minha lista',
      total: (mf?.total ?? 0) + (sf?.total ?? 0),
      cells: interleave(mf?.cells ?? [], sf?.cells ?? [], limit),
      ...(bigger?.seeAll ? { seeAll: bigger.seeAll } : {}),
    });
  }
  const mn = byId(movies, 'new:movie');
  if (mn) rows.push({ ...mn, title: 'Filmes adicionados recentemente' });
  const sn = byId(series, 'new:series');
  if (sn) rows.push({ ...sn, title: 'Séries atualizadas recentemente' });

  // Plataformas e gêneros: ordem de aparição (séries primeiro: é onde as marcas costumam estar).
  for (const prefix of PREFIXED) {
    const ids: string[] = [];
    for (const r of [...series, ...movies]) {
      if (r.id.startsWith(prefix) && !ids.includes(r.id)) ids.push(r.id);
    }
    for (const id of ids) {
      const m = byId(movies, id);
      const s = byId(series, id);
      const base = s ?? m;
      if (!base) continue;
      const bigger = (m?.total ?? 0) > (s?.total ?? 0) ? m : s;
      rows.push({
        ...base,
        total: (m?.total ?? 0) + (s?.total ?? 0),
        cells: interleave(s?.cells ?? [], m?.cells ?? [], limit),
        ...(bigger?.seeAll ? { seeAll: bigger.seeAll } : {}),
      });
    }
  }
  return rows;
}

/** Títulos que se revezam no destaque: os primeiros das novidades, sem repetir. */
export function heroPool(rows: readonly HomeRow[], size = 6): RowCell[] {
  const pool: RowCell[] = [];
  const seen = new Set<string>();
  const sources = rows.filter((r) => r.id.startsWith('new:'));
  const lists = sources.map((r) => r.cells);
  for (let i = 0; pool.length < size && lists.some((l) => i < l.length); i++) {
    for (const list of lists) {
      const c = list[i];
      if (!c || pool.length >= size) continue;
      const key = `${c.kind}:${c.item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pool.push(c);
    }
  }
  return pool;
}

// ---------- Geometria ----------

export interface RowLayout {
  /** Margem lateral (px). */
  gutter: number;
  gap: number;
  cardWidth: number;
  /** Altura da faixa de capas (com folga para o zoom do hover). */
  trackHeight: number;
  /** Altura total de uma fileira (título + faixa + espaço). */
  rowHeight: number;
}

const ROW_TITLE = 38;
const ROW_SPACE = 14;
/** Folga acima/abaixo da capa: o zoom do hover não é cortado pela faixa que rola. */
export const ROW_PAD = 16;

/**
 * Largura (da área que rola) a partir da qual a margem é 48 px. A área que rola tem a barra de
 * rolagem (12 px) a menos que a janela: casa com o `@media (max-width: 1271px)` do theme.css.
 */
export const WIDE_MIN = 1260;

/** Capas de ~180 px; a quantidade acompanha a largura da janela (sem medir as capas). */
export function rowLayout(width: number): RowLayout {
  const gutter = width >= WIDE_MIN ? 48 : 32;
  const gap = 10;
  const usable = Math.max(0, width - gutter * 2);
  const columns = Math.max(3, Math.round((usable + gap) / (184 + gap)));
  const cardWidth = Math.max(110, Math.floor((usable - gap * (columns - 1)) / columns));
  const trackHeight = Math.round(cardWidth * 1.5) + ROW_PAD * 2;
  return { gutter, gap, cardWidth, trackHeight, rowHeight: ROW_TITLE + trackHeight + ROW_SPACE };
}
