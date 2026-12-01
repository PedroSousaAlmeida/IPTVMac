import { describe, expect, it } from 'vitest';
import type { Category, Movie, Series } from '@tv/api';
import {
  applyFilters,
  buildFilterIndex,
  categoryGenres,
  normalizeGenre,
  platformOf,
  prettyCategory,
  splitGenres,
} from './filters';

const SERIES_CATEGORIES = [
  'NETFLIX',
  'AMAZON PRIME VIDEO',
  'DISNEY+',
  'APPLETV+',
  'GLOBOPLAY',
  'HBO MAX',
  'PARAMOUNT+',
  'STAR+',
  'DISCOVERY+',
  'BRASIL PARALELO',
  'SERIES TV',
  'DORAMA',
  'NOVELAS',
  'DESENHOS',
  'CRUNCHYROLL',
  'SHORTS',
  'SHOWS',
];

describe('platformOf', () => {
  it('reconhece as plataformas da lista real com nome bonito', () => {
    const labels = SERIES_CATEGORIES.map((n) => platformOf(n)?.label ?? null);
    expect(labels).toEqual([
      'Netflix',
      'Prime Video',
      'Disney+',
      'Apple TV+',
      'Globoplay',
      'Max',
      'Paramount+',
      'Star+',
      'Discovery+',
      'Brasil Paralelo',
      null,
      null,
      null,
      null,
      'Crunchyroll',
      null,
      null,
    ]);
  });
  it('não confunde nomes parecidos', () => {
    expect(platformOf('Star Wars')).toBeNull();
    expect(platformOf('Maximum')).toBeNull();
    expect(platformOf('Netflix 4K')?.id).toBe('netflix');
  });
});

describe('prettyCategory', () => {
  it('caixa alta vira nome legível', () => {
    expect(prettyCategory('SERIES TV')).toBe('Séries TV');
    expect(prettyCategory('DORAMA')).toBe('Dorama');
    expect(prettyCategory('NOVELAS')).toBe('Novelas');
    expect(prettyCategory('Já Escrito')).toBe('Já Escrito');
  });
});

describe('gêneros', () => {
  it('normaliza PT/EN e erros comuns', () => {
    expect(normalizeGenre('Action')?.name).toBe('Ação');
    expect(normalizeGenre('Comedia')?.name).toBe('Comédia');
    expect(normalizeGenre('Reatlity')?.name).toBe('Reality');
    expect(normalizeGenre('Horror')?.name).toBe('Terror');
    expect(normalizeGenre('Histórico')?.name).toBe('História');
    expect(normalizeGenre('N/A')).toBeNull();
    expect(normalizeGenre('Wuxia')).toEqual({ name: 'Wuxia', known: false });
  });
  it('separa compostos do TMDB', () => {
    expect(splitGenres('Sci-Fi & Fantasy')).toEqual(['Ficção científica', 'Fantasia']);
    expect(splitGenres('Action & Adventure')).toEqual(['Ação', 'Aventura']);
    expect(splitGenres('War & Politics')).toEqual(['Guerra', 'Política']);
    expect(splitGenres('Drama, Comédia / Drama')).toEqual(['Drama', 'Comédia']);
    expect(splitGenres('Kids, Soap, Talk, News')).toEqual([
      'Infantil',
      'Novela',
      'Talk show',
      'Notícias',
    ]);
    expect(splitGenres(undefined)).toEqual([]);
  });
  it('categoria de filme que é gênero', () => {
    expect(categoryGenres('AÇÃO')).toEqual(['Ação']);
    expect(categoryGenres('FILMES | TERROR 4K')).toEqual(['Terror']);
    expect(categoryGenres('Ação e Aventura')).toEqual(['Ação', 'Aventura']);
    expect(categoryGenres('LANÇAMENTOS 2024')).toEqual([]);
    expect(categoryGenres('Marvel')).toEqual([]);
  });
});

describe('índice e filtro', () => {
  const cats: Category[] = [
    { id: '1', name: 'NETFLIX' },
    { id: '2', name: 'NETFLIX 4K' },
    { id: '3', name: 'DISNEY+' },
    { id: '4', name: 'DORAMA' },
    { id: '5', name: 'VAZIA' },
  ];
  const s = (id: number, categoryId: string, genre?: string): Series => ({
    id,
    name: `S${id}`,
    categoryId,
    ...(genre ? { genre } : {}),
  });
  const items: Series[] = [
    s(1, '1', 'Drama, Crime'),
    s(2, '2', 'Sci-Fi & Fantasy'),
    s(3, '3', 'Animation, Family'),
    s(4, '4', 'Drama, Romance'),
    s(5, '1', 'Drama'),
    s(6, '3'),
  ];
  const index = buildFilterIndex(items, cats);

  it('plataformas juntam categorias e vêm antes das demais; vazias somem', () => {
    expect(index.platforms.map((p) => [p.label, p.count])).toEqual([
      ['Netflix', 3],
      ['Disney+', 2],
      ['Dorama', 1],
    ]);
    expect(index.platforms[0]?.categoryIds).toEqual(['1', '2']);
  });
  it('gêneros por frequência', () => {
    expect(index.genres[0]).toEqual({ name: 'Drama', count: 3 });
    expect(index.genresOf.get(2)).toEqual(['Ficção científica', 'Fantasia']);
    expect(index.genresOf.has(6)).toBe(false);
  });
  it('calculado uma vez por catálogo', () => {
    expect(buildFilterIndex(items, cats)).toBe(index);
    expect(buildFilterIndex([...items], cats)).not.toBe(index);
  });
  it('plataforma E gênero', () => {
    const ids = (f: Parameters<typeof applyFilters>[1]) =>
      applyFilters(items, f, index).map((x) => x.id);
    expect(ids({ platform: 'netflix', genre: null })).toEqual([1, 2, 5]);
    expect(ids({ platform: 'netflix', genre: 'Drama' })).toEqual([1, 5]);
    expect(ids({ platform: null, genre: 'Drama' })).toEqual([1, 4, 5]);
    expect(ids({ platform: 'cat:4', genre: null })).toEqual([4]);
    expect(applyFilters(items, { platform: null, genre: null }, index)).toBe(items);
  });
  it('filmes sem `genre`: gênero vem da categoria', () => {
    const movieCats: Category[] = [
      { id: '10', name: 'FILMES | AÇÃO' },
      { id: '11', name: 'TERROR' },
      { id: '12', name: 'LANÇAMENTOS' },
    ];
    const movies: Movie[] = [
      { id: 1, name: 'A', ext: 'mp4', categoryId: '10' },
      { id: 2, name: 'B', ext: 'mp4', categoryId: '11' },
      { id: 3, name: 'C', ext: 'mp4', categoryId: '12' },
      { id: 4, name: 'D', ext: 'mp4', categoryId: '12', genre: 'Horror' },
    ];
    const mi = buildFilterIndex(movies, movieCats);
    expect(mi.platforms.map((p) => p.label)).toEqual(['Lançamentos']);
    expect(mi.genres.map((g) => [g.name, g.count])).toEqual([
      ['Terror', 2],
      ['Ação', 1],
    ]);
    expect(applyFilters(movies, { platform: null, genre: 'Terror' }, mi).map((m) => m.id)).toEqual([
      2, 4,
    ]);
  });
});
