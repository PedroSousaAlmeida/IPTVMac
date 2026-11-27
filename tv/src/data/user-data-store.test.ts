import { describe, expect, it } from 'vitest';
import { createMemoryStore } from './kv-store';
import type { KeyValueStore } from './kv-store';
import {
  readUserData,
  resumePosition,
  selectLastEpisode,
  shouldResume,
  UserDataStore,
} from './user-data-store';

async function ready(account = 'acc') {
  const kv = createMemoryStore();
  let now = 1000;
  const store = new UserDataStore(kv, { now: () => now, saveDelayMs: 5 });
  await store.setAccount(account);
  return { kv, store, tick: (ms = 1000) => (now += ms) };
}

describe('UserDataStore', () => {
  it('regras de retomar e visto (92%, 60 s)', () => {
    expect(shouldResume({ position: 59, duration: 1000, watched: false })).toBe(false);
    expect(shouldResume({ position: 60, duration: 1000, watched: false })).toBe(true);
    expect(shouldResume({ position: 920, duration: 1000, watched: false })).toBe(false);
    expect(shouldResume({ position: 300, duration: 0, watched: false })).toBe(true);
    expect(resumePosition(null)).toBe(0);
  });

  it('salva progresso, marca visto a 92% e rever o começo não desmarca', async () => {
    const { store, tick } = await ready();
    store.saveProgress({ kind: 'movie', id: 1, title: 'F', position: 120, duration: 1000 });
    expect(store.getProgress('movie', 1)).toMatchObject({ position: 120, watched: false });
    expect(store.continueWatching('movie').map((p) => p.id)).toEqual([1]);
    tick();
    store.saveProgress({ kind: 'movie', id: 1, position: 930, duration: 1000 });
    expect(store.getProgress('movie', 1)).toMatchObject({ watched: true, title: 'F' });
    expect(store.continueWatching('movie')).toEqual([]);
    tick();
    store.saveProgress({ kind: 'movie', id: 1, position: 10, duration: 1000 });
    expect(store.getProgress('movie', 1)?.watched).toBe(true);
    expect(store.recent('movie').map((p) => p.id)).toEqual([1]);
  });

  it('recusa valores absurdos', async () => {
    const { store } = await ready();
    store.saveProgress({ kind: 'movie', id: 1, position: Number.NaN, duration: 1 });
    store.saveProgress({ kind: 'movie', id: 2, position: 1e9, duration: 1 });
    store.saveProgress({ kind: 'movie', id: 3, position: -1, duration: 1 });
    expect(Object.keys(store.getSnapshot().progress)).toEqual([]);
  });

  it('série: um item por série, episódio mais recente', async () => {
    const { store, tick } = await ready();
    store.saveProgress({ kind: 'episode', id: 11, seriesId: 9, position: 100, duration: 2000 });
    tick();
    store.saveProgress({ kind: 'episode', id: 12, seriesId: 9, position: 200, duration: 2000 });
    tick();
    store.saveProgress({ kind: 'episode', id: 31, seriesId: 3, position: 200, duration: 2000 });
    expect(store.continueWatching('series').map((p) => [p.seriesId, p.id])).toEqual([
      [3, 31],
      [9, 12],
    ]);
  });

  it('remover dos recentes esconde até tocar de novo', async () => {
    const { store, tick } = await ready();
    store.saveProgress({ kind: 'movie', id: 1, position: 100, duration: 1000 });
    tick();
    store.removeFromRecent('movie', 1);
    expect(store.recent('movie')).toEqual([]);
    expect(store.getProgress('movie', 1)).not.toBeNull();
    tick();
    store.saveProgress({ kind: 'movie', id: 1, position: 110, duration: 1000 });
    expect(store.recent('movie').map((p) => p.id)).toEqual([1]);
  });

  it('favoritos, último canal e recentes de canais', async () => {
    const { store } = await ready();
    store.toggleFavorite('live', 5);
    store.toggleFavorite('live', 6);
    expect(store.getSnapshot().favorites.live).toEqual([6, 5]);
    store.toggleFavorite('live', 5);
    expect(store.isFavorite('live', 5)).toBe(false);
    store.setLastChannel(7);
    store.setLastChannel(8);
    store.setLastChannel(7);
    expect(store.getSnapshot().lastChannel).toBe(7);
    expect(store.getSnapshot().recentChannels).toEqual([7, 8]);
  });

  it('persiste por conta (debounce + flush) e separa contas', async () => {
    const { kv, store } = await ready('a');
    store.toggleFavorite('movie', 1);
    store.saveProgress({ kind: 'movie', id: 2, position: 100, duration: 1000 });
    await store.flush();
    expect(readUserData(kv.data.get('user:a')).favorites.movie).toEqual([1]);

    await store.setAccount('b');
    expect(store.getSnapshot().favorites.movie).toEqual([]);
    await store.setAccount('a');
    expect(store.getSnapshot().favorites.movie).toEqual([1]);
    expect(store.getProgress('movie', 2)?.position).toBe(100);
  });

  it('dado corrompido no disco vira vazio', () => {
    expect(readUserData('lixo').progress).toEqual({});
    expect(
      readUserData({
        v: 1,
        progress: { x: { kind: 'movie', id: 'a' } },
        favorites: { live: [1, 'x'] },
      }),
    ).toMatchObject({ progress: {}, favorites: { live: [1] } });
  });

  it('próximo episódio ignora "remover dos recentes" e o limite da lista', async () => {
    const { store, tick } = await ready();
    store.saveProgress({ kind: 'episode', id: 11, seriesId: 9, position: 1900, duration: 2000 });
    tick();
    store.removeFromRecent('series', 9);
    expect(store.recent('series')).toEqual([]);
    expect(selectLastEpisode(store.getSnapshot(), 9)).toMatchObject({ id: 11, watched: true });
    expect(selectLastEpisode(store.getSnapshot(), 3)).toBeNull();
  });

  it('atualizar episódio sem seriesId mantém o vínculo com a série', async () => {
    const { store, tick } = await ready();
    store.saveProgress({ kind: 'episode', id: 11, seriesId: 9, position: 100, duration: 2000 });
    tick();
    store.saveProgress({ kind: 'episode', id: 11, position: 300, duration: 2000 });
    expect(store.getProgress('episode', 11)?.seriesId).toBe(9);
    store.setWatched({ kind: 'episode', id: 11 }, true);
    expect(store.getProgress('episode', 11)?.seriesId).toBe(9);
  });

  it('mudança feita enquanto a conta carrega não se perde', async () => {
    let release: (() => void) | undefined;
    const base = createMemoryStore();
    const slow: KeyValueStore = {
      ...base,
      get: (key) =>
        new Promise((resolve) => {
          release = () => {
            resolve(base.get(key));
          };
        }),
    };
    const store = new UserDataStore(slow, { saveDelayMs: 5 });
    const loading = store.setAccount('acc');
    await Promise.resolve();
    store.toggleFavorite('movie', 7);
    expect(store.getSnapshot().loaded).toBe(false);
    release?.();
    await loading;
    expect(store.getSnapshot().favorites.movie).toEqual([7]);
  });

  it('trocas de conta seguidas: a última vence', async () => {
    const kv = createMemoryStore();
    await kv.set('user:a', { v: 1, favorites: { movie: [1] } });
    await kv.set('user:b', { v: 1, favorites: { movie: [2] } });
    const store = new UserDataStore(kv, { saveDelayMs: 1000 });
    await store.setAccount('x');
    store.toggleFavorite('live', 5); // deixa um save pendente: setAccount vai esperar o flush
    const first = store.setAccount('a');
    const second = store.setAccount('b');
    await Promise.all([first, second]);
    expect(store.getSnapshot()).toMatchObject({ accountKey: 'b', favorites: { movie: [2] } });
  });

  it('troca de conta limpa o estado na hora, antes de gravar a anterior', async () => {
    const kv = createMemoryStore();
    const store = new UserDataStore(kv, { saveDelayMs: 1000 });
    await store.setAccount('a');
    store.toggleFavorite('movie', 1);
    const switching = store.setAccount('b');
    // Síncrono: a tela da lista B não vê os favoritos de A e o que fizer vai para B.
    expect(store.getSnapshot()).toMatchObject({
      accountKey: 'b',
      loaded: false,
      favorites: { movie: [] },
    });
    store.toggleFavorite('movie', 2);
    await switching;
    await store.flush();
    expect(kv.data.get('user:a')).toMatchObject({ favorites: { movie: [1] } });
    expect(kv.data.get('user:b')).toMatchObject({ favorites: { movie: [2] } });
  });

  it('A → B → A rápido não carrega os dados de B na conta A', async () => {
    const kv = createMemoryStore();
    await kv.set('user:a', { v: 1, favorites: { movie: [1] } });
    await kv.set('user:b', { v: 1, favorites: { movie: [2] } });
    const store = new UserDataStore(kv, { saveDelayMs: 1000 });
    await store.setAccount('a');
    store.toggleFavorite('movie', 3); // save pendente de A
    const toB = store.setAccount('b');
    const backToA = store.setAccount('a');
    await Promise.all([toB, backToA]);
    expect(store.getSnapshot()).toMatchObject({ accountKey: 'a', favorites: { movie: [3, 1] } });
  });

  it('apagar a conta depois de uma gravação em voo não recria o histórico', async () => {
    const mem = createMemoryStore();
    let releaseSet: (() => void) | undefined;
    const slow: KeyValueStore = {
      get: (key) => mem.get(key),
      set: (key, value) =>
        new Promise<void>((resolve) => {
          releaseSet = () => void mem.set(key, value).then(resolve);
        }),
      del: (key) => mem.del(key),
    };
    const store = new UserDataStore(slow, { saveDelayMs: 1000 });
    await store.setAccount('a');
    store.toggleFavorite('movie', 1);
    const switching = store.setAccount('b'); // grava A (fica em voo)
    const deleting = store.deleteAccount('a');
    await Promise.resolve();
    releaseSet?.();
    await Promise.all([switching, deleting]);
    expect(mem.data.has('user:a')).toBe(false);
  });
});
