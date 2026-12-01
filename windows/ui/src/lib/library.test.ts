import { describe, expect, it } from 'vitest';
import type { Category, Movie } from '@tv/api';
import { browseItems, categoryIcon, countText, scopeCategoryId, scopeTitle } from './library';

const movie = (id: number, name: string, extra: Partial<Movie> = {}): Movie => ({
  id,
  name,
  ext: 'mp4',
  ...extra,
});

const ITEMS: Movie[] = [
  movie(1, 'Duna', { added: 300, rating: 8, categoryId: '10' }),
  movie(2, 'Ação Épica', { added: 100, rating: 6, categoryId: '20' }),
  movie(3, 'Batman', { added: 200, rating: 9, categoryId: '10' }),
  movie(4, 'Duna: Parte 2', { added: 400, categoryId: '20' }),
];

const base = {
  items: ITEMS,
  favorites: [3, 1],
  recent: [4, 9, 2],
  query: '',
  sort: 'recent' as const,
};

describe('browseItems', () => {
  it('todos: ordem pedida', () => {
    expect(browseItems({ ...base, scope: 'all' }).map((m) => m.id)).toEqual([4, 1, 3, 2]);
    expect(browseItems({ ...base, scope: 'all', sort: 'name' }).map((m) => m.id)).toEqual([
      2, 3, 1, 4,
    ]);
    expect(browseItems({ ...base, scope: 'all', sort: 'rating' }).map((m) => m.id)).toEqual([
      3, 1, 2, 4,
    ]);
  });
  it('categoria + busca sem acento', () => {
    expect(browseItems({ ...base, scope: 'cat:20' }).map((m) => m.id)).toEqual([4, 2]);
    expect(browseItems({ ...base, scope: 'cat:20', query: 'acao' }).map((m) => m.id)).toEqual([2]);
    expect(browseItems({ ...base, scope: 'all', query: 'duna parte' }).map((m) => m.id)).toEqual([
      4,
    ]);
  });
  it('favoritos e recentes: na ordem deles, sem ids que sumiram do catálogo', () => {
    expect(browseItems({ ...base, scope: 'favorites' }).map((m) => m.id)).toEqual([3, 1]);
    expect(browseItems({ ...base, scope: 'recent' }).map((m) => m.id)).toEqual([4, 2]);
    expect(browseItems({ ...base, scope: 'recent', query: 'épica' }).map((m) => m.id)).toEqual([2]);
  });
});

describe('textos', () => {
  const cats: Category[] = [{ id: '10', name: 'Lançamentos' }];
  it('título do escopo', () => {
    expect(scopeTitle('movie', 'all', cats)).toBe('Todos os filmes');
    expect(scopeTitle('series', 'all', cats)).toBe('Todas as séries');
    expect(scopeTitle('live', 'recent', cats)).toBe('Vistos recentemente');
    expect(scopeTitle('movie', 'cat:10', cats)).toBe('Lançamentos');
    expect(scopeTitle('movie', 'cat:99', cats)).toBe('Categoria');
    expect(scopeCategoryId('cat:10')).toBe('10');
    expect(scopeCategoryId('all')).toBeNull();
  });
  it('contagem', () => {
    expect(countText('movie', 21345, '')).toBe('21.345 filmes');
    expect(countText('live', 1, '')).toBe('1 canal');
    expect(countText('series', 3, 'x')).toBe('3 resultados');
    expect(countText('series', 1, 'x')).toBe('1 resultado');
  });
  it('ícone da categoria', () => {
    expect(categoryIcon('FILMES | AÇÃO')).toBe('flame');
    expect(categoryIcon('Terror 2024')).toBe('moon');
    expect(categoryIcon('Esportes HD')).toBe('trophy');
    expect(categoryIcon('Qualquer')).toBe('film');
  });
});
