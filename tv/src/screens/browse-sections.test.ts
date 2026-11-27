import { describe, expect, it } from 'vitest';
import {
  buildSidebar,
  categoryOf,
  findChannelByNumber,
  indexById,
  resolveIds,
  sidebarIndexOf,
} from './browse-sections';

const base = {
  live: false,
  categories: [
    { id: '1', name: 'Ação' },
    { id: '2', name: 'Vazia' },
    { id: '3', name: 'Drama' },
  ],
  counts: new Map([
    ['1', 10],
    ['3', 4],
  ]),
  total: 14,
  continueCount: 0,
  favoritesCount: 0,
  recentCount: 0,
  query: '',
};

describe('buildSidebar', () => {
  it('esconde listas pessoais vazias e categorias sem itens', () => {
    expect(buildSidebar(base).map((e) => e.id)).toEqual(['search', 'all', 'cat:1', 'cat:3']);
  });

  it('mostra continuar, favoritos e recentes com contagem', () => {
    const entries = buildSidebar({ ...base, continueCount: 2, favoritesCount: 3, recentCount: 5 });
    expect(entries.slice(0, 5)).toEqual([
      { id: 'search', label: 'Buscar', count: null },
      { id: 'continue', label: 'Continuar assistindo', count: 2 },
      { id: 'favorites', label: 'Favoritos', count: 3 },
      { id: 'recent', label: 'Assistidos recentemente', count: 5 },
      { id: 'all', label: 'Todos', count: 14 },
    ]);
  });

  it('usa os nomes da TV ao vivo e mostra a busca atual', () => {
    const entries = buildSidebar({ ...base, live: true, continueCount: 1, query: 'globo' });
    expect(entries[0]?.label).toBe('Busca: globo');
    expect(entries[1]).toEqual({ id: 'continue', label: 'Último canal', count: null });
    expect(entries[2]?.label).toBe('Todos os canais');
  });
});

describe('helpers', () => {
  it('categoryOf', () => {
    expect(categoryOf('cat:42')).toBe('42');
    expect(categoryOf('all')).toBeNull();
  });

  it('resolveIds mantém a ordem e descarta o que sumiu', () => {
    const byId = indexById([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(resolveIds([3, 9, 1], byId)).toEqual([{ id: 3 }, { id: 1 }]);
  });

  it('findChannelByNumber', () => {
    const channels = [{ number: 1 }, { number: 12 }, { number: 120 }, {}];
    expect(findChannelByNumber(channels, '12')).toBe(1);
    expect(findChannelByNumber(channels, '1')).toBe(0);
    expect(findChannelByNumber(channels, '9')).toBe(-1);
    expect(findChannelByNumber(channels, '')).toBe(-1);
  });
});

describe('sidebarIndexOf', () => {
  it('segue o id quando entram listas pessoais acima', () => {
    const before = buildSidebar(base);
    const after = buildSidebar({ ...base, continueCount: 1, recentCount: 2 });
    expect(before[sidebarIndexOf(before, 'cat:3')]?.id).toBe('cat:3');
    expect(after[sidebarIndexOf(after, 'cat:3')]?.id).toBe('cat:3');
  });

  it('seção que sumiu cai para Todos', () => {
    const entries = buildSidebar(base);
    expect(entries[sidebarIndexOf(entries, 'recent')]?.id).toBe('all');
  });
});

describe('indexById', () => {
  it('um índice por catálogo: o mesmo array não é percorrido de novo', () => {
    const items = [{ id: 1 }, { id: 2 }];
    expect(indexById(items)).toBe(indexById(items));
    expect(indexById([...items])).not.toBe(indexById(items));
  });
});
