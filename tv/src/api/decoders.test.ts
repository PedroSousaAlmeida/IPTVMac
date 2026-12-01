import { describe, expect, it } from 'vitest';
import {
  cleanEpisodeTitle,
  decodeAuth,
  decodeCategory,
  decodeList,
  decodeLiveChannel,
  decodeMovie,
  decodeSeries,
  decodeSeriesInfo,
  decodeShortEpg,
  decodeVodInfoResponse,
  nowNext,
} from './decoders';
import {
  authOkFixture,
  categoriesFixture,
  liveStreamsFixture,
  seriesFixture,
  seriesInfoDictFixture,
  seriesInfoFlatFixture,
  seriesInfoNestedFixture,
  shortEpgFixture,
  vodInfoFixture,
  vodStreamsFixture,
} from './fixtures/xtream-fixtures';

describe('decoders', () => {
  it('filmes: tolera tipos e descarta só os itens sem id', () => {
    const movies = decodeList(vodStreamsFixture, decodeMovie);
    expect(movies.map((m) => m.id)).toEqual([101, 102, 103]);
    expect(movies[0]).toEqual({
      id: 101,
      name: 'Ação Épica',
      posterUrl: 'http://img.example.test/101.jpg',
      rating: 7.239,
      added: 1_700_000_000_000,
      categoryId: '5',
      ext: 'mkv',
    });
    expect(movies[1]).toMatchObject({ name: 'Sem título', rating: 9, ext: 'mp4' });
    expect(movies[1]?.posterUrl).toContain('image.tmdb.org');
    expect(movies[2]).toEqual({ id: 103, name: 'Hack', ext: 'mp4' });
  });

  it('filmes: gênero opcional quando o servidor manda', () => {
    expect(decodeMovie({ stream_id: 1, name: 'X', genre: ' Action & Adventure ' })?.genre).toBe(
      'Action & Adventure',
    );
    expect(decodeMovie({ stream_id: 1, name: 'X', genre: '' })).not.toHaveProperty('genre');
  });

  it('lista que não é array vira vazia', () => {
    expect(decodeList({ erro: 1 }, decodeMovie)).toEqual([]);
    expect(decodeList(null, decodeMovie)).toEqual([]);
  });

  it('categorias', () => {
    expect(decodeList(categoriesFixture, decodeCategory)).toEqual([
      { id: '5', name: 'Ação' },
      { id: '6', name: 'Sem nome' },
    ]);
  });

  it('séries', () => {
    expect(decodeList(seriesFixture, decodeSeries)[0]).toEqual({
      id: 9,
      name: 'Série X',
      posterUrl: 'https://img.example.test/s9.jpg',
      rating: 8,
      added: 1_700_000_500_000,
      categoryId: '3',
      genre: 'Drama',
      year: 2019,
      backdropUrl: 'https://img.example.test/b9.jpg',
    });
  });

  it('canais ao vivo', () => {
    const [a, b] = decodeList(liveStreamsFixture, decodeLiveChannel);
    expect(a).toEqual({
      id: 501,
      number: 12,
      name: 'Canal Um HD',
      logoUrl: 'http://logo.example.test/1.png',
      epgId: 'canal1.br',
      categoryId: '2',
      hasArchive: true,
    });
    expect(b).toEqual({ id: 502, name: 'Canal sem nome', hasArchive: false });
  });

  it('info de filme com nomes alternativos', () => {
    expect(decodeVodInfoResponse(vodInfoFixture)).toEqual({
      plot: 'Um filme.',
      cast: 'Fulano, Beltrano',
      genre: 'Ação',
      releaseDate: '24/05/2019',
      year: 2019,
      durationSecs: 6459,
      rating: 7.5,
      backdropUrl: 'https://image.tmdb.org/t/p/w1280/fundo.jpg',
      coverUrl: 'http://img.example.test/capa.jpg',
      trailerUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });
    expect(decodeVodInfoResponse({ info: [] })).toEqual({});
    expect(decodeVodInfoResponse([])).toEqual({});
    expect(decodeVodInfoResponse(null)).toEqual({});
  });

  it('série com episódios em dicionário', () => {
    const s = decodeSeriesInfo(seriesInfoDictFixture);
    expect(s.info).toEqual({ plot: 'Sinopse', durationSecs: 2700 });
    expect(s.seasons).toEqual([
      { number: 1, name: 'Temporada 1', coverUrl: 'http://img.example.test/t1.jpg' },
      { number: 2, name: 'O Recomeço' },
      { number: 0, name: 'Especiais' },
    ]);
    expect(s.episodes.map((e) => [e.season, e.episode, e.id, e.title])).toEqual([
      [1, 1, 11, 'Episódio 1'],
      [1, 2, 12, 'Segundo'],
      [2, 1, 23, 'Volta'],
      [0, 1, 1, 'Bastidores'],
    ]);
    expect(s.episodes[0]).toMatchObject({ durationSecs: 2700, plot: 'P1', ext: 'mp4' });
    expect(s.episodes[2]?.ext).toBe('mkv');
  });

  it('série com episódios em array de arrays e array plano', () => {
    const nested = decodeSeriesInfo(seriesInfoNestedFixture);
    expect(nested.episodes.map((e) => [e.season, e.id])).toEqual([
      [1, 1],
      [2, 2],
    ]);
    const flat = decodeSeriesInfo(seriesInfoFlatFixture);
    expect(flat.episodes.map((e) => e.id)).toEqual([4, 5]);
    expect(decodeSeriesInfo([])).toEqual({ info: {}, seasons: [], episodes: [] });
  });

  it('limpa o título do episódio', () => {
    expect(cleanEpisodeTitle('Série - S01E03 - Título', 3)).toBe('Título');
    expect(cleanEpisodeTitle('S01E03', 3)).toBe('Episódio 3');
    expect(cleanEpisodeTitle(undefined, 4)).toBe('Episódio 4');
    expect(cleanEpisodeTitle('Piloto', 1)).toBe('Piloto');
  });

  it('short EPG: base64, datas em texto (UTC), ordem e descarte de inválidos', () => {
    const list = decodeShortEpg(shortEpgFixture);
    expect(list).toEqual([
      {
        title: 'Jornal Nacional',
        description: 'Texto é acentuado',
        start: Date.UTC(2026, 10, 27, 20),
        end: Date.UTC(2026, 10, 27, 21),
      },
      {
        title: 'Novela das Nove',
        start: Date.UTC(2026, 10, 27, 21),
        end: Date.UTC(2026, 10, 27, 22),
      },
    ]);
    expect(decodeShortEpg([])).toEqual([]);
    expect(decodeShortEpg({ epg_listings: null })).toEqual([]);
  });

  it('nowNext', () => {
    const list = decodeShortEpg(shortEpgFixture);
    const r = nowNext(list, Date.UTC(2026, 10, 27, 20, 30));
    expect(r.now?.title).toBe('Jornal Nacional');
    expect(r.next?.title).toBe('Novela das Nove');
    expect(nowNext(list, Date.UTC(2026, 10, 28))).toEqual({});
  });

  it('login', () => {
    expect(decodeAuth(authOkFixture)).toEqual({
      auth: true,
      account: {
        status: 'Active',
        expiresAt: 1_900_000_000_000,
        isTrial: false,
        activeConnections: 1,
        maxConnections: 2,
      },
    });
    expect(decodeAuth({ user_info: [] })).toEqual({ auth: false, account: {} });
    expect(decodeAuth('<html>')).toBeUndefined();
  });
});
