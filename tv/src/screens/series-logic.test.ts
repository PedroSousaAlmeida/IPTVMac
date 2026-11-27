import { describe, expect, it } from 'vitest';
import type { Episode } from '../api';
import type { Progress } from '../data';
import { episodeCode, pickNextEpisode } from './series-logic';

const episodes: Episode[] = [1, 2, 3].map((n) => ({
  id: 100 + n,
  season: 1,
  episode: n,
  title: `Episódio ${n}`,
  ext: 'mp4',
}));

function progress(id: number, position: number, watched = false): Progress {
  return {
    kind: 'episode',
    id,
    seriesId: 9,
    title: 'x',
    position,
    duration: 3000,
    watched,
    updatedAt: 1,
  };
}

describe('pickNextEpisode', () => {
  it('continua o episódio pela metade', () => {
    expect(pickNextEpisode(episodes, progress(102, 600), null)).toEqual({
      index: 1,
      resumeAt: 600,
    });
  });

  it('vai para o seguinte ao último visto', () => {
    expect(pickNextEpisode(episodes, null, progress(101, 2900, true))).toEqual({
      index: 1,
      resumeAt: 0,
    });
  });

  it('no último episódio visto, fica nele', () => {
    expect(pickNextEpisode(episodes, null, progress(103, 2900, true))).toEqual({
      index: 2,
      resumeAt: 0,
    });
  });

  it('sem histórico, o primeiro; sem episódios, nada', () => {
    expect(pickNextEpisode(episodes, null, null)).toEqual({ index: 0, resumeAt: 0 });
    expect(pickNextEpisode([], null, null)).toBeNull();
  });

  it('progresso de episódio que sumiu do servidor cai para o primeiro', () => {
    expect(pickNextEpisode(episodes, progress(999, 600), null)).toEqual({ index: 0, resumeAt: 0 });
  });
});

describe('episodeCode', () => {
  it('formata', () => {
    expect(episodeCode({ season: 2, episode: 5 })).toBe('T2 E5');
  });
});
