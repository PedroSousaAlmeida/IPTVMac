import { describe, expect, it } from 'vitest';
import type { Movie } from '../api/types';
import { matchScore, titleCandidates, titleKey, titlesMatch } from './title-matcher';

const same = (a: string, b: string) => titlesMatch(titleKey(a), titleKey(b));

// Mesmos casos do TitleMatcherTests do Mac.
describe('titleKey / titlesMatch', () => {
  it('ignora acento, ano, selos de qualidade/idioma, prefixo de país e pontuação', () => {
    expect(same('Ação Épica (2019)', 'acao epica')).toBe(true);
    expect(same('BR | Duna [4K] (2021)', 'Duna - 2021')).toBe(true);
    expect(same('Duna 2021', 'Duna (2021)')).toBe(true);
    expect(same('O Poderoso Chefão FHD Dublado', 'O PODEROSO CHEFÃO')).toBe(true);
    expect(same('PT: Matrix', 'Matrix 1080p')).toBe(true);
    expect(same('Homem-Aranha: Sem Volta Para Casa', 'Homem Aranha Sem Volta para Casa')).toBe(
      true,
    );
    expect(same('[VOD] BR | Duna', 'duna')).toBe(true);
    expect(same('Ｄｕｎａ', 'Duna')).toBe(true);
  });

  it('anos ou títulos diferentes não casam', () => {
    expect(same('Duna (1984)', 'Duna (2021)')).toBe(false);
    expect(same('Blade Runner 2049', 'Blade Runner (1982)')).toBe(false);
    expect(same('Matrix', 'Matrix Reloaded')).toBe(false);
    expect(same('', 'Sem título')).toBe(false);
  });

  it('título que é um ano sobrevive', () => {
    expect(titleKey('1917').title).toBe('1917');
    expect(titleKey('1917 (2019)')).toEqual({ title: '1917', year: 2019 });
    expect(same('1917 (2019)', '1917')).toBe(true);
  });

  it('pontua: mesmo ano > sem ano dos dois lados > ano de um lado só > ano solto no título', () => {
    const duna = titleKey('Duna (2021)');
    expect(matchScore(titleKey('Duna [2021]'), duna)).toBe(4);
    expect(matchScore(titleKey('Duna'), titleKey('Duna HD'))).toBe(3);
    expect(matchScore(titleKey('Duna'), duna)).toBe(2);
    expect(matchScore(titleKey('Duna 2021'), duna)).toBe(1);
  });
});

describe('titleCandidates', () => {
  const movie = (id: number, name: string): Movie => ({ id, name, ext: 'mp4' });

  it('devolve a melhor correspondência primeiro; empate fica na ordem do catálogo', () => {
    const items = [
      movie(1, 'Duna'),
      movie(2, 'Duna (1984)'),
      movie(3, 'Duna 2021'),
      movie(4, 'BR | Duna (2021) 4K'),
      movie(5, 'Duna: Parte Dois (2024)'),
      movie(6, 'Duna [2021] Dublado'),
    ];
    expect(titleCandidates('Duna (2021)', items).map((m) => m.id)).toEqual([4, 6, 1, 3]);
  });

  it('título vazio ou só selos: nada', () => {
    expect(titleCandidates('4K HD', [movie(1, '4K')])).toEqual([]);
  });
});
