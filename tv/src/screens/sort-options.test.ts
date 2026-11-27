import { describe, expect, it } from 'vitest';
import {
  defaultSort,
  loadSort,
  saveSort,
  sectionIsSortable,
  sortLabel,
  sortOptions,
} from './sort-options';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => {
      data.clear();
    },
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => {
      data.delete(k);
    },
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

describe('sort-options', () => {
  it('opções por tipo', () => {
    expect(sortOptions('movie').map((o) => o.id)).toEqual(['recent', 'name', 'rating']);
    expect(sortOptions('live').map((o) => o.id)).toEqual(['number', 'name']);
    expect(defaultSort('series')).toBe('recent');
    expect(sortLabel('movie', 'rating')).toBe('Nota');
  });

  it('lembra a escolha por tipo e ignora valor inválido', () => {
    const store = memoryStorage();
    expect(loadSort('movie', store)).toBe('recent');
    saveSort('movie', 'name', store);
    expect(loadSort('movie', store)).toBe('name');
    expect(loadSort('series', store)).toBe('recent');
    store.setItem('iptv-tv:sort:live', 'rating'); // nota não vale para canais
    expect(loadSort('live', store)).toBe('number');
  });

  it('sem armazenamento usa o padrão', () => {
    expect(loadSort('live', undefined)).toBe('number');
  });

  it('só Todos, categorias e busca seguem a ordenação', () => {
    expect(sectionIsSortable('all')).toBe(true);
    expect(sectionIsSortable('cat:3')).toBe(true);
    expect(sectionIsSortable('search')).toBe(true);
    expect(sectionIsSortable('recent')).toBe(false);
    expect(sectionIsSortable('favorites')).toBe(false);
    expect(sectionIsSortable('continue')).toBe(false);
  });
});
