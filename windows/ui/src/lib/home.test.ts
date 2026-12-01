import { describe, expect, it } from 'vitest';
import type { Category, Movie, Series } from '@tv/api';
import type { ShelfEntry } from '@tv/data';
import { buildFilterIndex } from './filters';
import { buildVodRows, heroPool, interleave, mergeHomeRows, rowLayout, type VodItem } from './home';

const movie = (id: number, categoryId: string, extra: Partial<Movie> = {}): Movie => ({
  id,
  name: `Filme ${id}`,
  ext: 'mp4',
  categoryId,
  added: 1000 - id,
  ...extra,
});
const show = (id: number, categoryId: string, genre: string): Series => ({
  id,
  name: `Série ${id}`,
  categoryId,
  genre,
});

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('faltou o valor');
  return value;
}
const at = <T>(list: readonly T[], i: number): T => must(list[i]);

const MOVIE_CATS: Category[] = [
  { id: '1', name: 'NETFLIX' },
  { id: '2', name: 'FILMES | AÇÃO' },
  { id: '3', name: 'LANÇAMENTOS' },
];
// 8 por categoria: Netflix (marca), Ação (gênero, já que filme não traz `genre`), Lançamentos.
const MOVIES = Array.from({ length: 24 }, (_, i) => movie(i + 1, String((i % 3) + 1)));

const entry = (item: VodItem, updatedAt: number): ShelfEntry<VodItem> => ({
  item,
  progress: {
    kind: 'movie',
    id: item.id,
    title: item.name,
    position: 30,
    duration: 120,
    watched: false,
    updatedAt,
  },
});

describe('buildVodRows', () => {
  const index = buildFilterIndex(MOVIES, MOVIE_CATS);
  it('ordem: continuar, favoritos, novidades, plataformas, gêneros', () => {
    const rows = buildVodRows({
      kind: 'movie',
      newest: MOVIES,
      index,
      continueEntries: [entry(at(MOVIES, 4), 1)],
      favorites: [at(MOVIES, 2)],
    });
    expect(rows.map((r) => r.id)).toEqual([
      'continue',
      'favorites',
      'new:movie',
      'plat:netflix',
      'genre:Ação',
    ]);
    const cont = at(rows, 0);
    expect(cont.cells[0]?.progress).toBeCloseTo(0.25);
    expect(cont.seeAll).toBeUndefined();
    expect(rows[2]?.seeAll).toEqual({ kind: 'movie', pick: 'all' });
    const netflix = at(rows, 3);
    expect(netflix.color).toBe('#e50914');
    expect(netflix.total).toBe(8);
    expect(netflix.cells.every((c) => c.item.categoryId === '1')).toBe(true);
    expect(netflix.seeAll).toEqual({ kind: 'movie', pick: 'plat:netflix' });
    expect(rows[4]?.seeAll).toEqual({ kind: 'movie', pick: 'genre:Ação' });
  });
  it('listas vazias não viram fileira; limite por fileira', () => {
    const rows = buildVodRows({
      kind: 'movie',
      newest: MOVIES,
      index,
      continueEntries: [],
      favorites: [],
      limit: 5,
    });
    expect(rows.map((r) => r.id)).toEqual(['new:movie', 'plat:netflix', 'genre:Ação']);
    expect(rows.every((r) => r.cells.length <= 5)).toBe(true);
    expect(rows[0]?.total).toBe(24);
  });
  it('catálogo vazio: nenhuma fileira', () => {
    expect(
      buildVodRows({
        kind: 'series',
        newest: [],
        index: buildFilterIndex([], []),
        continueEntries: [],
        favorites: [],
      }),
    ).toEqual([]);
  });
});

describe('Início geral', () => {
  const seriesCats: Category[] = [
    { id: '10', name: 'NETFLIX' },
    { id: '11', name: 'DORAMA' },
  ];
  const SERIES = Array.from({ length: 12 }, (_, i) =>
    show(100 + i, i % 2 === 0 ? '10' : '11', 'Drama'),
  );
  const mRows = buildVodRows({
    kind: 'movie',
    newest: MOVIES,
    index: buildFilterIndex(MOVIES, MOVIE_CATS),
    continueEntries: [entry(at(MOVIES, 0), 5)],
    favorites: [],
  });
  const sRows = buildVodRows({
    kind: 'series',
    newest: SERIES,
    index: buildFilterIndex(SERIES, seriesCats),
    continueEntries: [entry(at(SERIES, 1), 9)],
    favorites: [at(SERIES, 0)],
  });

  it('junta continuar (mais recente primeiro) e a mesma plataforma de filmes e séries', () => {
    const rows = mergeHomeRows(mRows, sRows);
    expect(rows.map((r) => r.id)).toEqual([
      'continue',
      'favorites',
      'new:movie',
      'new:series',
      'plat:netflix',
      'genre:Drama',
      'genre:Ação',
    ]);
    expect(rows[0]?.cells.map((c) => c.kind)).toEqual(['series', 'movie']);
    const netflix = must(rows.find((r) => r.id === 'plat:netflix'));
    expect(netflix.total).toBe(8 + 6);
    expect(netflix.cells.slice(0, 2).map((c) => c.kind)).toEqual(['series', 'movie']);
    // "Ver todos" vai para a seção com mais títulos da marca.
    expect(netflix.seeAll).toEqual({ kind: 'movie', pick: 'plat:netflix' });
    expect(rows[2]?.title).toBe('Filmes adicionados recentemente');
  });

  it('destaque: alterna filmes e séries das novidades, sem repetir', () => {
    const pool = heroPool(mergeHomeRows(mRows, sRows), 4);
    expect(pool.map((c) => `${c.kind}:${c.item.id}`)).toEqual([
      'movie:1',
      'series:100',
      'movie:2',
      'series:101',
    ]);
  });
});

describe('interleave e geometria', () => {
  it('intercala até o limite', () => {
    expect(interleave([1, 2, 3], [9], 10)).toEqual([1, 9, 2, 3]);
    expect(interleave([1, 2, 3], [7, 8, 9], 3)).toEqual([1, 7, 2]);
  });
  it('capas acompanham a janela', () => {
    const wide = rowLayout(1440);
    expect(wide.gutter).toBe(48);
    expect(wide.cardWidth).toBeGreaterThan(160);
    expect(wide.cardWidth).toBeLessThan(210);
    const small = rowLayout(1024);
    expect(small.gutter).toBe(32);
    expect(small.cardWidth).toBeGreaterThan(150);
    expect(small.rowHeight).toBe(38 + Math.round(small.cardWidth * 1.5) + 32 + 14);
    expect(rowLayout(300).cardWidth).toBe(110);
  });
});
