import { describe, expect, it } from 'vitest';
import {
  authOkFixture,
  categoriesFixture,
  vodStreamsFixture,
} from '../api/fixtures/xtream-fixtures';
import type { FetchFn } from '../api/transport';
import { accountKey } from './account-key';
import { EMPTY_ACCOUNTS, type AccountsFile } from './accounts-store';
import { createAppData } from './app-data';
import { createMemoryStore } from './kv-store';

// Dados falsos: nenhum servidor real.
const A = { server: 'http://a.exemplo.test', username: 'ana', password: 'pa' };
const B = { server: 'http://b.exemplo.test', username: 'bia', password: 'pb' };
const idA = accountKey(A);
const idB = accountKey(B);

interface FakeServer {
  fetchFn: FetchFn;
  /** Catálogo pedido e ainda não respondido, por host. */
  hanging: Map<string, AbortSignal>;
  aborted: string[];
}

/** Login responde na hora; com `hang`, o catálogo daquele host fica pendurado até abortar. */
function fakeServer(hang: ReadonlySet<string> = new Set()): FakeServer {
  const hanging = new Map<string, AbortSignal>();
  const aborted: string[] = [];
  const fetchFn: FetchFn = (url, init) => {
    const host = new URL(url).host;
    if (!url.includes('action='))
      return Promise.resolve(new Response(JSON.stringify(authOkFixture)));
    if (hang.has(host)) {
      const signal = init?.signal ?? undefined;
      if (signal) hanging.set(host, signal);
      return new Promise((_, reject) => {
        signal?.addEventListener('abort', () => {
          aborted.push(host);
          reject(new DOMException('abort', 'AbortError'));
        });
      });
    }
    const body = url.includes('categories') ? categoriesFixture : vodStreamsFixture;
    return Promise.resolve(new Response(JSON.stringify(body)));
  };
  return { fetchFn, hanging, aborted };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
}

function setup(initial: AccountsFile = EMPTY_ACCOUNTS, server = fakeServer()) {
  const kv = createMemoryStore();
  const saved: AccountsFile[] = [];
  let now = 1000;
  const data = createAppData(kv, {
    load: () => initial,
    save: (f) => saved.push(f),
    env: () => null,
    now: () => (now += 10),
    clientOptions: { fetchFn: server.fetchFn, dev: false },
  });
  return { kv, data, saved, server };
}

describe('várias listas (sessão + dados)', () => {
  it('adiciona duas listas, a última fica ativa e é gravada; summary nunca traz a senha', async () => {
    const { data, saved } = setup();
    await data.session.login(A, undefined, 'Casa');
    await data.session.login(B, undefined, '');
    const s = data.session.getSnapshot();
    expect(s.accountKey).toBe(idB);
    expect(s.creds).toEqual(B);
    expect(s.accounts.map((a) => [a.name, a.host])).toEqual([
      ['b.exemplo.test', 'b.exemplo.test'],
      ['Casa', 'a.exemplo.test'],
    ]);
    expect(JSON.stringify(s.accounts)).not.toContain('pa');
    expect(saved.at(-1)?.activeId).toBe(idB);
  });

  it('abre direto na última lista usada', () => {
    const { data } = setup({
      activeId: idB,
      accounts: [
        { ...B, id: idB, name: 'B', addedAt: 1, lastUsedAt: 2 },
        { ...A, id: idA, name: 'A', addedAt: 1, lastUsedAt: 1 },
      ],
    });
    expect(data.session.getSnapshot().activeList?.name).toBe('B');
    expect(data.catalogs.movie.getSnapshot().status).toBe('loading');
  });

  it('trocar cancela a carga da anterior e abre a nova com o cache dela', async () => {
    const server = fakeServer(new Set(['a.exemplo.test']));
    const { data, kv } = setup(EMPTY_ACCOUNTS, server);
    await data.session.login(B);
    data.catalogs.movie.ensureLoaded();
    await settle();
    expect(kv.data.has(`catalog:movie:${idB}`)).toBe(true);

    await data.session.login(A);
    data.catalogs.movie.ensureLoaded();
    await settle();
    expect(server.hanging.has('a.exemplo.test')).toBe(true);

    data.session.switchAccount(idB);
    await settle();
    expect(server.aborted).toContain('a.exemplo.test');
    data.catalogs.movie.ensureLoaded();
    await settle();
    expect(data.catalogs.movie.getSnapshot()).toMatchObject({ status: 'ready' });
    expect(data.catalogs.movie.getSnapshot().items).toHaveLength(3);
    expect(data.session.getSnapshot().accounts[0]?.id).toBe(idB);
  });

  it('histórico e favoritos ficam separados por lista e voltam ao trocar', async () => {
    const { data } = setup();
    await data.session.login(A);
    await settle();
    data.userData.toggleFavorite('movie', 7);
    data.userData.saveProgress({ kind: 'movie', id: 7, position: 300, duration: 1000 });

    await data.session.login(B);
    await settle();
    expect(data.userData.isFavorite('movie', 7)).toBe(false);
    expect(data.userData.getProgress('movie', 7)).toBeNull();

    data.session.switchAccount(idA);
    await settle();
    expect(data.userData.isFavorite('movie', 7)).toBe(true);
    expect(data.userData.getProgress('movie', 7)?.position).toBe(300);
  });

  it('renomear não recarrega a lista ativa', async () => {
    const { data } = setup();
    await data.session.login(A);
    const creds = data.session.getSnapshot().creds;
    const client = data.session.client();
    data.session.renameAccount(idA, 'Sala');
    expect(data.session.getSnapshot().activeList?.name).toBe('Sala');
    expect(data.session.getSnapshot().creds).toBe(creds);
    expect(data.session.client()).toBe(client);
  });

  it('remover mantendo o histórico: some a lista e o cache, o histórico volta ao adicionar de novo', async () => {
    const { data, kv } = setup();
    await data.session.login(A);
    data.catalogs.movie.ensureLoaded();
    await settle();
    data.userData.toggleFavorite('series', 3);
    await data.userData.flush();
    await data.session.login(B);
    await settle();

    await data.removeAccount(idA, { deleteHistory: false });
    expect(data.session.getSnapshot().accounts.map((a) => a.id)).toEqual([idB]);
    expect(kv.data.has(`catalog:movie:${idA}`)).toBe(false);
    expect(kv.data.has(`user:${idA}`)).toBe(true);

    await data.session.login(A);
    await settle();
    expect(data.userData.isFavorite('series', 3)).toBe(true);
  });

  it('remover a ativa apagando o histórico: descarta o pendente e passa para a próxima', async () => {
    const { data, kv } = setup();
    await data.session.login(B);
    await settle();
    await data.session.login(A);
    await settle();
    data.userData.toggleFavorite('movie', 1);
    await data.userData.flush();
    // Mudança ainda não gravada (debounce): não pode recriar a chave depois de apagar.
    data.userData.toggleFavorite('movie', 2);

    await data.removeAccount(idA, { deleteHistory: true });
    await settle();
    expect(data.session.getSnapshot().accountKey).toBe(idB);
    expect(kv.data.has(`user:${idA}`)).toBe(false);
    await new Promise((r) => setTimeout(r, 1100));
    expect(kv.data.has(`user:${idA}`)).toBe(false);

    await data.removeAccount(idB, { deleteHistory: false });
    expect(data.session.getSnapshot()).toMatchObject({
      creds: null,
      accountKey: null,
      activeList: null,
      accounts: [],
    });
  });

  it('login que falha não guarda nada', async () => {
    const failing: FetchFn = () => Promise.reject(new TypeError('offline'));
    const { data, saved } = setup(EMPTY_ACCOUNTS, {
      fetchFn: failing,
      hanging: new Map(),
      aborted: [],
    });
    await expect(data.session.login(A)).rejects.toThrow();
    expect(data.session.getSnapshot().accounts).toEqual([]);
    expect(saved).toEqual([]);
  });

  it('sem listas, usa a conta do .env.local como primeira lista', () => {
    const saved: AccountsFile[] = [];
    const data = createAppData(createMemoryStore(), {
      load: () => EMPTY_ACCOUNTS,
      save: (f) => saved.push(f),
      env: () => A,
      now: () => 1,
    });
    expect(data.session.getSnapshot().activeList?.id).toBe(idA);
    expect(saved).toHaveLength(1);
  });
});
