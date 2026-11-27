import { describe, expect, it } from 'vitest';
import { XtreamClient } from '../api/xtream-client';
import { categoriesFixture, vodStreamsFixture } from '../api/fixtures/xtream-fixtures';
import type { FetchFn } from '../api/transport';
import { CatalogStore, isItemOf, readEnvelope, REFRESH_AFTER_MS } from './catalog-store';
import { createMemoryStore, type KeyValueStore } from './kv-store';

const creds = { server: 'http://srv.example.test', username: 'u', password: 'p' };

function fakeServer(state: { fail: boolean; calls: number }): FetchFn {
  return (url) => {
    state.calls++;
    if (state.fail) return Promise.reject(new TypeError('offline'));
    const body = url.includes('get_vod_categories') ? categoriesFixture : vodStreamsFixture;
    return Promise.resolve(new Response(JSON.stringify(body)));
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
}

describe('CatalogStore', () => {
  it('rede → ready e grava cache; segunda abertura mostra o cache sem rede', async () => {
    const kv = createMemoryStore();
    const server = { fail: false, calls: 0 };
    const client = new XtreamClient(creds, { fetchFn: fakeServer(server), dev: false });
    let now = 1_000_000;
    const store = new CatalogStore('movie', kv, () => now);
    store.setAccount('acc1', client);
    expect(store.getSnapshot().status).toBe('loading');
    store.ensureLoaded();
    await settle();
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', refreshing: false });
    expect(store.getSnapshot().items).toHaveLength(3);
    expect(store.getSnapshot().categories).toHaveLength(2);
    expect(kv.data.has('catalog:movie:acc1')).toBe(true);
    expect(server.calls).toBe(2);

    const again = new CatalogStore('movie', kv, () => now);
    again.setAccount('acc1', client);
    again.ensureLoaded();
    await settle();
    expect(again.getSnapshot().items).toHaveLength(3);
    expect(server.calls).toBe(2);

    // Cache velho: mostra e atualiza; falha de rede mantém a lista e mostra erro.
    now += REFRESH_AFTER_MS + 1;
    server.fail = true;
    const old = new CatalogStore('movie', kv, () => now);
    old.setAccount('acc1', client);
    old.ensureLoaded();
    await settle();
    expect(old.getSnapshot().status).toBe('ready');
    expect(old.getSnapshot().items).toHaveLength(3);
    expect(old.getSnapshot().error).toMatch(/conectar/);
  });

  it('sem cache e sem rede → error', async () => {
    const client = new XtreamClient(creds, {
      fetchFn: fakeServer({ fail: true, calls: 0 }),
      dev: false,
    });
    const store = new CatalogStore('movie', createMemoryStore());
    store.setAccount('acc', client);
    store.ensureLoaded();
    await settle();
    expect(store.getSnapshot().status).toBe('error');
  });

  it('troca de conta descarta a resposta antiga', async () => {
    let release: (() => void) | undefined;
    const slow: FetchFn = (url) =>
      new Promise((resolve) => {
        release = () => {
          resolve(
            new Response(
              JSON.stringify(url.includes('categories') ? categoriesFixture : vodStreamsFixture),
            ),
          );
        };
      });
    const store = new CatalogStore('movie', createMemoryStore());
    store.setAccount('a', new XtreamClient(creds, { fetchFn: slow, dev: false }));
    store.ensureLoaded();
    await settle();
    store.setAccount(null, null);
    release?.();
    await settle();
    expect(store.getSnapshot().items).toHaveLength(0);
  });

  it('ignora cache corrompido', async () => {
    const kv = createMemoryStore();
    await kv.set('catalog:movie:acc', { v: 1, savedAt: 'x', items: 'lixo' });
    const server = { fail: false, calls: 0 };
    const store = new CatalogStore('movie', kv);
    store.setAccount('acc', new XtreamClient(creds, { fetchFn: fakeServer(server), dev: false }));
    store.ensureLoaded();
    await settle();
    expect(server.calls).toBe(2);
    expect(store.getSnapshot().items).toHaveLength(3);
  });

  it('"Atualizar" durante a leitura do cache: o cache antigo não sobrescreve a rede', async () => {
    const base = createMemoryStore();
    await base.set('catalog:movie:acc', {
      v: 1,
      savedAt: 0,
      categories: [],
      items: [{ id: 1, name: 'Velho', ext: 'mp4' }],
    });
    let release: (() => void) | undefined;
    const slow: KeyValueStore = {
      ...base,
      get: (key) =>
        new Promise((resolve) => {
          release = () => {
            resolve(base.get(key));
          };
        }),
    };
    const server = { fail: false, calls: 0 };
    const client = new XtreamClient(creds, { fetchFn: fakeServer(server), dev: false });
    const store = new CatalogStore('movie', slow, () => REFRESH_AFTER_MS * 2);
    store.setAccount('acc', client);
    store.ensureLoaded();
    const refreshing = store.refresh();
    await refreshing;
    release?.();
    await settle();
    expect(store.getSnapshot().items).toHaveLength(3);
    expect(store.getSnapshot().items.some((m) => m.name === 'Velho')).toBe(false);
    expect(server.calls).toBe(2);
  });

  it('cache só aceita item com o formato do tipo', () => {
    expect(isItemOf('movie', { id: 1, name: 'A', ext: 'mp4' })).toBe(true);
    expect(isItemOf('movie', { id: 1, name: 'A' })).toBe(false);
    expect(isItemOf('movie', { id: -1, name: 'A', ext: 'mp4' })).toBe(false);
    expect(isItemOf('movie', { id: 1.5, name: 'A', ext: 'mp4' })).toBe(false);
    expect(isItemOf('live', { id: 1, name: 'C' })).toBe(false);
    expect(isItemOf('live', { id: 1, name: 'C', hasArchive: false })).toBe(true);
    expect(isItemOf('series', [1, 2])).toBe(false);
    const env = readEnvelope('movie', {
      v: 1,
      savedAt: 1,
      categories: [{ id: '1', name: 'X' }, ['lixo']],
      items: [{ id: 1, name: 'A', ext: 'mp4' }, { id: 2, name: 'B' }, null],
    });
    expect(env?.items).toEqual([{ id: 1, name: 'A', ext: 'mp4' }]);
    expect(env?.categories).toEqual([{ id: '1', name: 'X' }]);
  });
});
