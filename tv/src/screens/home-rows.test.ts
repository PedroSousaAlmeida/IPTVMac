import { describe, expect, it } from 'vitest';
import {
  SHELF_LIMIT,
  buildShelves,
  columnFor,
  hasSeeAll,
  headsByCategory,
  sectionOfShelf,
} from './home-rows';

const base = {
  kind: 'movie' as const,
  categories: [
    { id: '1', name: 'Ação' },
    { id: '2', name: 'Vazia' },
    { id: '3', name: 'Drama' },
  ],
  counts: new Map([
    ['1', 40],
    ['3', 2],
  ]),
  total: 42,
  continueCount: 0,
  favoritesCount: 0,
  recentCount: 0,
};

describe('buildShelves', () => {
  it('pula listas pessoais e categorias vazias', () => {
    expect(buildShelves(base).map((s) => s.id)).toEqual(['new', 'cat:1', 'cat:3']);
  });

  it('listas pessoais vêm antes, na ordem continuar, favoritos, recentes', () => {
    const shelves = buildShelves({ ...base, continueCount: 2, favoritesCount: 1, recentCount: 5 });
    expect(shelves.slice(0, 4).map((s) => s.id)).toEqual([
      'continue',
      'favorites',
      'recent',
      'new',
    ]);
    expect(shelves[0]?.total).toBe(2);
  });

  it('nome da fileira de novidades depende do tipo', () => {
    expect(buildShelves(base)[0]?.title).toBe('Adicionados recentemente');
    expect(buildShelves({ ...base, kind: 'series' })[0]?.title).toBe('Atualizadas recentemente');
  });

  it('catálogo vazio não tem fileiras', () => {
    expect(buildShelves({ ...base, total: 0, counts: new Map() })).toEqual([]);
  });
});

describe('headsByCategory', () => {
  it('mantém a ordem recebida e corta no limite', () => {
    const items = [
      { id: 1, categoryId: 'a' },
      { id: 2, categoryId: 'b' },
      { id: 3, categoryId: 'a' },
      { id: 4 },
      { id: 5, categoryId: 'a' },
    ];
    const heads = headsByCategory(items, 2);
    expect(heads.get('a')?.map((i) => i.id)).toEqual([1, 3]);
    expect(heads.get('b')?.map((i) => i.id)).toEqual([2]);
    expect(heads.size).toBe(2);
  });

  it('limite padrão é SHELF_LIMIT', () => {
    const items = Array.from({ length: SHELF_LIMIT + 5 }, (_, i) => ({ id: i, categoryId: 'x' }));
    expect(headsByCategory(items).get('x')).toHaveLength(SHELF_LIMIT);
  });
});

describe('ver todos e coluna lembrada', () => {
  it('"Ver todos" só quando a lista não coube', () => {
    expect(hasSeeAll({ id: 'cat:1', title: 'Ação', total: 40 }, 30)).toBe(true);
    expect(hasSeeAll({ id: 'cat:3', title: 'Drama', total: 2 }, 2)).toBe(false);
  });

  it('novidades abre "Todos"; o resto abre a própria seção', () => {
    expect(sectionOfShelf('new')).toBe('all');
    expect(sectionOfShelf('favorites')).toBe('favorites');
    expect(sectionOfShelf('cat:9')).toBe('cat:9');
  });

  it('coluna lembrada é limitada ao tamanho atual da fileira', () => {
    const remembered = new Map([['favorites' as const, 7]]);
    expect(columnFor(remembered, 'favorites', 20)).toBe(7);
    expect(columnFor(remembered, 'favorites', 3)).toBe(2);
    expect(columnFor(remembered, 'recent', 3)).toBe(0);
    expect(columnFor(remembered, 'favorites', 0)).toBe(0);
  });
});
