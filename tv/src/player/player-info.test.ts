import { describe, expect, it } from 'vitest';
import type { Episode, Movie, Series } from '../api';
import { episodeInfo, movieInfo } from './player-info';

const MOVIE: Movie = { id: 1, name: 'Duna', ext: 'mkv', rating: 7.8 };
const SERIES: Series = { id: 2, name: 'Dark', year: 2017, rating: 8.7, plot: 'Da série.' };
const EP: Episode = { id: 3, season: 1, episode: 2, title: 'Mentiras', ext: 'mp4' };

describe('movieInfo', () => {
  it('nota do catálogo; ano, nota e sinopse dos detalhes quando houver', () => {
    expect(movieInfo(MOVIE)).toEqual({ rating: 7.8 });
    expect(movieInfo(MOVIE, { year: 2021, rating: 8.1, plot: 'Paul.' })).toEqual({
      year: 2021,
      rating: 8.1,
      plot: 'Paul.',
    });
    expect(movieInfo({ id: 1, name: 'X', ext: 'mp4' }, { plot: '' })).toEqual({});
  });
});

describe('episodeInfo', () => {
  it('episódio com código e nome; ano, nota e sinopse da série como reserva', () => {
    const info = episodeInfo(SERIES, EP);
    expect(info.episode).toContain('Mentiras');
    expect(info).toMatchObject({ year: 2017, rating: 8.7, plot: 'Da série.' });
    expect(episodeInfo(SERIES, { ...EP, rating: 9, plot: 'Do episódio.' })).toMatchObject({
      rating: 9,
      plot: 'Do episódio.',
    });
  });
});
