import { describe, expect, it } from 'vitest';
import type { LiveChannel, Movie } from '../api/types';
import { countByCategory, filterCatalog, normalizeSearch } from './search';

const movies: Movie[] = [
  { id: 1, name: 'Ação Épica', ext: 'mp4', added: 100, rating: 6, categoryId: 'a' },
  { id: 2, name: 'Zebra', ext: 'mp4', added: 300, rating: 9, categoryId: 'b' },
  { id: 3, name: 'acao final', ext: 'mp4', added: 200, categoryId: 'a' },
];

describe('search', () => {
  it('normaliza sem acento e minúsculo', () => {
    expect(normalizeSearch('  AÇÃO   Épica ')).toBe('acao epica');
  });

  it('ordena (padrão recentes) e mantém cache por array', () => {
    expect(filterCatalog(movies).map((m) => m.id)).toEqual([2, 3, 1]);
    expect(filterCatalog(movies, { sort: 'name' }).map((m) => m.id)).toEqual([1, 3, 2]);
    expect(filterCatalog(movies, { sort: 'rating' }).map((m) => m.id)).toEqual([2, 1, 3]);
    expect(filterCatalog(movies)).toBe(filterCatalog(movies));
  });

  it('filtra por categoria e por todas as palavras, sem acento', () => {
    expect(filterCatalog(movies, { query: 'ACAO' }).map((m) => m.id)).toEqual([3, 1]);
    expect(filterCatalog(movies, { query: 'épi aç' }).map((m) => m.id)).toEqual([1]);
    expect(filterCatalog(movies, { categoryId: 'b' }).map((m) => m.id)).toEqual([2]);
    expect(filterCatalog(movies, { categoryId: 'a', query: 'final' }).map((m) => m.id)).toEqual([
      3,
    ]);
  });

  it('canais ordenam pelo número por padrão', () => {
    const channels: LiveChannel[] = [
      { id: 1, name: 'B', number: 5, hasArchive: false },
      { id: 2, name: 'A', hasArchive: false },
      { id: 3, name: 'C', number: 2, hasArchive: false },
    ];
    expect(filterCatalog(channels).map((c) => c.id)).toEqual([3, 1, 2]);
  });

  it('conta por categoria', () => {
    expect(countByCategory(movies)).toEqual(
      new Map([
        ['a', 2],
        ['b', 1],
      ]),
    );
  });

  it('21 mil itens: filtro rápido', () => {
    const big: Movie[] = Array.from({ length: 21_000 }, (_, i) => ({
      id: i,
      name: `Filme número ${i} Ação`,
      ext: 'mp4',
      added: i,
    }));
    filterCatalog(big);
    const t = performance.now();
    const r = filterCatalog(big, { query: 'acao 2099' });
    expect(performance.now() - t).toBeLessThan(100);
    expect(r.map((m) => m.id)).toContain(2099);
  });
});
