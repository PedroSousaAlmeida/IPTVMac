import { describe, expect, it } from 'vitest';
import { categoriesFixture, vodStreamsFixture } from '../api/fixtures/xtream-fixtures';
import type { FetchFn } from '../api/transport';
import type { Episode, Movie, Series, SeriesInfo } from '../api/types';
import {
  alternativeStreamUrl,
  episodeLookup,
  findAlternative,
  movieLookup,
  xtreamAlternativeSource,
  type AlternativeList,
  type AlternativeSource,
} from './alternative-finder';
import { catalogCacheKey, readEnvelope, type CatalogItemOf } from './catalog-store';
import { createMemoryStore } from './kv-store';

// Dados falsos: nenhum servidor real.
const list = (id: string): AlternativeList => ({
  id,
  name: id.toUpperCase(),
  creds: { server: `http://${id}.exemplo.test`, username: `u${id}`, password: `p${id}` },
});
const B = list('b');
const C = list('c');
const D = list('d');

const movie = (id: number, name: string): Movie => ({ id, name, ext: 'mkv' });
const series = (id: number, name: string): Series => ({ id, name });
const episode = (id: number, season: number, number: number): Episode => ({
  id,
  season,
  episode: number,
  title: `Ep ${number}`,
  ext: 'mp4',
});

interface Fake {
  source: AlternativeSource;
  downloads: string[];
  infos: string[];
}

/** `cache`/`server`: catálogo por lista. Sem entrada no servidor, o download falha. */
function fakeSource(options: {
  cache?: Record<string, { movie?: Movie[]; series?: Series[] }>;
  server?: Record<string, { movie?: Movie[]; series?: Series[] }>;
  infos?: Record<string, SeriesInfo>;
}): Fake {
  const downloads: string[] = [];
  const infos: string[] = [];
  const source: AlternativeSource = {
    cached: <K extends 'movie' | 'series'>(kind: K, l: AlternativeList) =>
      Promise.resolve((options.cache?.[l.id]?.[kind] ?? null) as CatalogItemOf<K>[] | null),
    download: <K extends 'movie' | 'series'>(kind: K, l: AlternativeList) => {
      downloads.push(`${l.id}:${kind}`);
      const items = options.server?.[l.id]?.[kind];
      return items
        ? Promise.resolve(items as CatalogItemOf<K>[])
        : Promise.reject(new Error('fora do ar'));
    },
    seriesInfo: (l, id) => {
      infos.push(`${l.id}:${id}`);
      const info = options.infos?.[`${l.id}:${id}`];
      return info ? Promise.resolve(info) : Promise.reject(new Error('sem info'));
    },
  };
  return { source, downloads, infos };
}

describe('findAlternative', () => {
  it('filme: acha pelo cache na ordem das listas, com a melhor correspondência', async () => {
    const { source, downloads } = fakeSource({
      cache: {
        b: { movie: [movie(1, 'Matrix Reloaded')] },
        c: { movie: [movie(2, 'Duna'), movie(3, 'BR | Duna (2021) 4K'), movie(4, 'Duna (1984)')] },
        d: { movie: [movie(5, 'Duna (2021)')] },
      },
    });
    const hit = await findAlternative(movieLookup({ name: 'Duna (2021)' }), [B, C, D], source);
    expect(hit).toMatchObject({ list: { id: 'c' }, kind: 'movie', movie: { id: 3 } });
    expect(downloads).toEqual([]);
  });

  it('sem cache baixa, no máximo 2 listas por tentativa', async () => {
    const { source, downloads } = fakeSource({
      server: { b: { movie: [] }, c: { movie: [] }, d: { movie: [movie(9, 'Duna')] } },
    });
    expect(await findAlternative(movieLookup({ name: 'Duna' }), [B, C, D], source)).toBeNull();
    expect(downloads).toEqual(['b:movie', 'c:movie']);
  });

  it('lista que não baixa é pulada', async () => {
    const { source } = fakeSource({ server: { c: { movie: [movie(7, 'Duna')] } } });
    const hit = await findAlternative(movieLookup({ name: 'Duna' }), [B, C], source);
    expect(hit).toMatchObject({ list: { id: 'c' }, movie: { id: 7 } });
  });

  it('episódio: mesma série + temporada + episódio; até 3 séries com o mesmo nome', async () => {
    const info = (episodes: Episode[]): SeriesInfo => ({ info: {}, seasons: [], episodes });
    const { source, infos } = fakeSource({
      cache: {
        b: {
          series: [
            series(1, 'Dark'),
            series(2, 'Dark (2017)'),
            series(3, 'BR | Dark'),
            series(4, 'Dark Dublado'),
            series(5, 'Dark Matter'),
          ],
        },
      },
      infos: {
        'b:1': info([episode(11, 1, 1)]),
        'b:2': info([episode(21, 2, 3)]),
        'b:4': info([episode(41, 2, 4)]),
      },
    });
    // Candidatas: 1, 3, 4 (mesmo nome, sem ano) e depois 2 (com ano); só as 3 primeiras abrem.
    const s2e4 = await findAlternative(
      episodeLookup({ name: 'Dark' }, { season: 2, episode: 4 }),
      [B],
      source,
    );
    expect(s2e4).toMatchObject({ kind: 'episode', series: { id: 4 }, episode: { id: 41 } });
    infos.length = 0;
    const s2e3 = await findAlternative(
      episodeLookup({ name: 'Dark' }, { season: 2, episode: 3 }),
      [B],
      source,
    );
    expect(s2e3).toBeNull();
    expect(infos).toEqual(['b:1', 'b:3', 'b:4']);

    const found = await findAlternative(
      episodeLookup({ name: 'Dark (2017)' }, { season: 2, episode: 3 }),
      [B],
      source,
    );
    expect(found).toMatchObject({ kind: 'episode', series: { id: 2 }, episode: { id: 21 } });
  });

  it('cancelado: para e devolve null', async () => {
    const controller = new AbortController();
    controller.abort();
    const { source, downloads } = fakeSource({ server: { b: { movie: [movie(1, 'Duna')] } } });
    const hit = await findAlternative(movieLookup({ name: 'Duna' }), [B], source, {
      signal: controller.signal,
    });
    expect(hit).toBeNull();
    expect(downloads).toEqual([]);
  });

  it('URL de reprodução usa as credenciais da outra lista', () => {
    const url = alternativeStreamUrl({ list: B, kind: 'movie', movie: movie(3, 'Duna') });
    expect(url).toBe('http://b.exemplo.test/movie/ub/pb/3.mkv');
  });
});

describe('xtreamAlternativeSource', () => {
  it('baixa o catálogo da outra lista, grava o cache e usa o cache na próxima vez', async () => {
    const kv = createMemoryStore();
    const hosts: string[] = [];
    const fetchFn: FetchFn = (url) => {
      hosts.push(new URL(url).host);
      const body = url.includes('categories') ? categoriesFixture : vodStreamsFixture;
      return Promise.resolve(new Response(JSON.stringify(body)));
    };
    const source = xtreamAlternativeSource(kv, {
      clientOptions: { fetchFn, dev: false },
      now: () => 5,
    });
    expect(await source.cached('movie', B)).toBeNull();
    const hit = await findAlternative(movieLookup({ name: 'Ação Épica (2020)' }), [B], source);
    expect(hit).toMatchObject({ kind: 'movie', movie: { id: 101 } });
    const saved = readEnvelope('movie', kv.data.get(catalogCacheKey('movie', 'b')));
    expect(saved?.savedAt).toBe(5);
    expect(saved?.items.length).toBeGreaterThan(0);

    hosts.length = 0;
    await findAlternative(movieLookup({ name: 'Ação Épica' }), [B], source);
    expect(hosts).toEqual([]);
  });
});
