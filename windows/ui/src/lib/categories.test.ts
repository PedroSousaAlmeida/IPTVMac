import { describe, expect, it } from 'vitest';
import type { Category, Series } from '@tv/api';
import { countByCategory } from '@tv/data';
import { filterGroups, pickColor, pickGroups, pickItems, pickTitle } from './categories';
import { buildFilterIndex } from './filters';

const CATS: Category[] = [
  { id: '1', name: 'NETFLIX' },
  { id: '2', name: 'NETFLIX 4K' },
  { id: '3', name: 'DORAMA' },
  { id: '4', name: 'AMAZON PRIME VIDEO' },
  { id: '5', name: 'VAZIA' },
];
const show = (id: number, categoryId: string, genre: string, added = id): Series => ({
  id,
  name: `Série ${id}`,
  categoryId,
  genre,
  added,
});
const SERIES: Series[] = [
  show(1, '1', 'Drama'),
  show(2, '2', 'Comedy'),
  show(3, '3', 'Drama'),
  show(4, '4', 'Drama'),
  show(5, '4', 'Action & Adventure'),
];
const index = buildFilterIndex(SERIES, CATS);
const counts = countByCategory(SERIES);

describe('lista suspensa de Categoria', () => {
  const groups = pickGroups({
    kind: 'series',
    categories: CATS,
    counts,
    total: SERIES.length,
    favorites: 2,
    recent: 0,
    index,
  });

  it('Todos/Favoritos/Recentes, plataformas (com cor, maior primeiro) e as demais', () => {
    expect(groups.map((g) => g.title)).toEqual(['', 'Plataformas', 'Categorias']);
    expect(groups[0]?.options.map((o) => o.label)).toEqual([
      'Todas as séries',
      'Favoritos',
      'Assistidos recentemente',
    ]);
    // Netflix junta "NETFLIX" e "NETFLIX 4K"; mesma contagem que a Prime → ordem estável.
    expect(groups[1]?.options).toEqual([
      { pick: 'plat:netflix', label: 'Netflix', count: 2, color: '#e50914' },
      { pick: 'plat:prime', label: 'Prime Video', count: 2, color: '#1a98ff' },
    ]);
    // Categoria vazia some; nome legível.
    expect(groups[2]?.options).toEqual([{ pick: 'cat:3', label: 'Dorama', count: 1 }]);
    expect(groups.reduce((n, g) => n + g.options.length, 0)).toBe(6);
  });

  it('busca dentro da lista (sem acento) e grupos vazios somem', () => {
    const found = filterGroups(groups, 'prime');
    expect(found.map((g) => g.title)).toEqual(['Plataformas']);
    expect(filterGroups(groups, 'séries')[0]?.options[0]?.label).toBe('Todas as séries');
    expect(filterGroups(groups, '')).toHaveLength(3);
  });

  it('ao vivo: sem plataformas, só categorias', () => {
    const live = pickGroups({
      kind: 'live',
      categories: [{ id: '9', name: 'ESPORTES' }],
      counts: new Map([['9', 3]]),
      total: 3,
      favorites: 0,
      recent: 1,
    });
    expect(live.map((g) => g.title)).toEqual(['', 'Categorias']);
    expect(live[0]?.options[2]?.label).toBe('Vistos recentemente');
  });
});

describe('itens e título da escolha', () => {
  const base = {
    items: SERIES,
    favorites: [4, 1],
    recent: [],
    query: '',
    sort: 'recent' as const,
    index,
  };
  it('plataforma, categoria, gênero e favoritos', () => {
    expect(pickItems({ ...base, pick: 'plat:netflix' }).map((s) => s.id)).toEqual([2, 1]);
    expect(pickItems({ ...base, pick: 'cat:4' }).map((s) => s.id)).toEqual([5, 4]);
    expect(pickItems({ ...base, pick: 'genre:Drama' }).map((s) => s.id)).toEqual([4, 3, 1]);
    expect(pickItems({ ...base, pick: 'favorites' }).map((s) => s.id)).toEqual([4, 1]);
    expect(pickItems({ ...base, pick: 'all', query: 'serie 3' }).map((s) => s.id)).toEqual([3]);
  });
  it('títulos e cor', () => {
    expect(pickTitle('series', 'plat:prime', CATS, index)).toBe('Prime Video');
    expect(pickTitle('series', 'cat:3', CATS, index)).toBe('Dorama');
    expect(pickTitle('series', 'genre:Ação', CATS, index)).toBe('Ação');
    expect(pickTitle('movie', 'all', CATS)).toBe('Todos os filmes');
    expect(pickColor('plat:netflix', index)).toBe('#e50914');
    expect(pickColor('cat:3', index)).toBeUndefined();
    expect(pickColor(null, index)).toBeUndefined();
  });
});
