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

  it('primeira abertura sem listas: usa a conta do .env.local, sem gravar nada pela sessão', () => {
    const saved: AccountsFile[] = [];
    const data = createAppData(createMemoryStore(), {
      save: (f) => saved.push(f),
      env: () => A,
      now: () => 1,
    });
    expect(data.session.getSnapshot().activeList?.id).toBe(idA);
    expect(saved).toHaveLength(0);
  });
});

describe('failover automático', () => {
  const C = { server: 'http://c.exemplo.test', username: 'cid', password: 'pc' };
  const idC = accountKey(C);
  const three: AccountsFile = {
    activeId: idA,
    accounts: [
      { ...A, id: idA, name: 'A', addedAt: 1, lastUsedAt: 3 },
      { ...B, id: idB, name: 'B', addedAt: 1, lastUsedAt: 2 },
      { ...C, id: idC, name: 'C', addedAt: 1, lastUsedAt: 1 },
    ],
  };

  /** `up`: usuários cujas listas respondem. Catálogo da A sempre com 500. */
  function failoverSetup(up: Set<string>, auto = true, online = true, file: AccountsFile = three) {
    let now = 100_000;
    const probes: string[] = [];
    const scheduled: (() => void)[] = [];
    const saved: AccountsFile[] = [];
    const autoSaved: boolean[] = [];
    const fetchFn: FetchFn = (url) => {
      const host = new URL(url).host;
      if (host === 'a.exemplo.test') return Promise.resolve(new Response('x', { status: 500 }));
      const body = url.includes('categories') ? categoriesFixture : vodStreamsFixture;
      return Promise.resolve(new Response(JSON.stringify(body)));
    };
    const data = createAppData(createMemoryStore(), {
      load: () => file,
      save: (f) => saved.push(f),
      env: () => null,
      now: () => now,
      clientOptions: { fetchFn, dev: false },
      loadAutoFailover: () => auto,
      saveAutoFailover: (on) => autoSaved.push(on),
      probe: (creds) => {
        probes.push(creds.username);
        return Promise.resolve(up.has(creds.username));
      },
      schedule: (fn) => {
        scheduled.push(fn);
        return () => undefined;
      },
      isOnline: () => online,
    });
    return {
      data,
      probes,
      scheduled,
      saved,
      autoSaved,
      advance: (ms: number) => (now += ms),
    };
  }

  it('catálogo falhou e a lista caiu: usa a primeira das outras na ordem, sem gravar', async () => {
    const { data, probes, saved } = failoverSetup(new Set(['bia', 'cid']));
    data.catalogs.movie.ensureLoaded();
    await settle();
    const s = data.session.getSnapshot();
    expect(s.accountKey).toBe(idB);
    expect(s.preferredId).toBe(idA);
    expect(s.failover).toEqual({
      unavailableId: idA,
      usingId: idB,
      preferredId: idA,
      preferredIsBack: false,
      hidden: false,
    });
    expect(probes[0]).toBe('ana');
    expect(saved).toEqual([]);
    // O catálogo agora é o da B.
    data.catalogs.movie.ensureLoaded();
    await settle();
    expect(data.catalogs.movie.getSnapshot().status).toBe('ready');
  });

  it('lista em uso respondeu: não troca', async () => {
    const { data, probes } = failoverSetup(new Set(['ana', 'bia']));
    await data.session.checkNow();
    expect(probes).toEqual(['ana']);
    expect(data.session.getSnapshot().failover).toBeNull();
  });

  it('sem internet (nenhuma responde): fica na atual', async () => {
    const { data } = failoverSetup(new Set());
    await data.session.checkNow();
    expect(data.session.getSnapshot().accountKey).toBe(idA);
    expect(data.session.getSnapshot().failover).toBeNull();
  });

  it('no máximo uma consulta a cada 20 s', async () => {
    const { data, probes, advance } = failoverSetup(new Set(['ana']));
    data.session.reportFailure();
    await settle();
    data.session.reportFailure();
    await settle();
    expect(probes).toEqual(['ana']);
    advance(20_000);
    data.session.reportFailure();
    await settle();
    expect(probes).toEqual(['ana', 'ana']);
  });

  it('interruptor desligado: não consulta; a escolha é gravada', async () => {
    const { data, probes, autoSaved } = failoverSetup(new Set(['bia']), false);
    expect(data.session.getSnapshot().autoFailover).toBe(false);
    await data.session.checkNow();
    expect(probes).toEqual([]);
    data.session.setAutoFailover(true);
    expect(autoSaved).toEqual([true]);
    expect(data.session.getSnapshot().autoFailover).toBe(true);
  });

  it('com vídeo tocando espera o player fechar', async () => {
    const { data } = failoverSetup(new Set(['bia']));
    data.session.setPlaying(true);
    await data.session.checkNow();
    expect(data.session.getSnapshot().accountKey).toBe(idA);
    data.session.setPlaying(false);
    expect(data.session.getSnapshot().accountKey).toBe(idB);
  });

  it('a preferida voltou: o aviso muda e reaparece, mas não volta sozinho', async () => {
    const up = new Set(['bia']);
    const { data, scheduled } = failoverSetup(up);
    await data.session.checkNow();
    data.session.dismissFailover();
    expect(data.session.getSnapshot().failover?.hidden).toBe(true);
    up.add('ana');
    scheduled.at(-1)?.();
    await settle();
    const s = data.session.getSnapshot();
    expect(s.accountKey).toBe(idB);
    expect(s.failover?.preferredIsBack).toBe(true);
    expect(s.failover?.hidden).toBe(false);
    expect(scheduled.length).toBe(2);
  });

  it('"Voltar para X" e trocar de lista pelo usuário encerram o failover', async () => {
    const { data } = failoverSetup(new Set(['bia']));
    await data.session.checkNow();
    data.session.returnToPreferred();
    expect(data.session.getSnapshot().accountKey).toBe(idA);
    expect(data.session.getSnapshot().failover).toBeNull();

    data.session.reportFailure();
    await settle();
    expect(data.session.getSnapshot().accountKey).toBe(idB);
    data.session.switchAccount(idC);
    const s = data.session.getSnapshot();
    expect(s.accountKey).toBe(idC);
    expect(s.preferredId).toBe(idC);
    expect(s.failover).toBeNull();
  });

  it('renomear não mexe no failover', async () => {
    const { data } = failoverSetup(new Set(['bia']));
    await data.session.checkNow();
    data.session.renameAccount(idB, 'Reserva');
    expect(data.session.getSnapshot().accountKey).toBe(idB);
    expect(data.session.getSnapshot().activeList?.name).toBe('Reserva');
  });

  it('nenhuma respondeu com internet: "Nenhuma lista respondeu", fica na atual com o cache', async () => {
    const { data } = failoverSetup(new Set());
    await data.session.checkNow();
    const s = data.session.getSnapshot();
    expect(s.outage).toBe('noneResponded');
    expect(s.accountKey).toBe(idA);
    expect(s.failover).toBeNull();
  });

  it('sem internet: "Sem internet" em vez de "Nenhuma lista respondeu"', async () => {
    const { data } = failoverSetup(new Set(), true, false);
    await data.session.checkNow();
    expect(data.session.getSnapshot().outage).toBe('offline');
  });

  it('uma lista só e ela não responde: também avisa', async () => {
    const single: AccountsFile = {
      activeId: idA,
      accounts: [{ ...A, id: idA, name: 'A', addedAt: 1, lastUsedAt: 1 }],
    };
    const { data, probes } = failoverSetup(new Set(), true, true, single);
    await data.session.checkNow();
    expect(probes).toEqual(['ana']);
    expect(data.session.getSnapshot().outage).toBe('noneResponded');
  });

  it('"Tentar de novo": testa a preferida primeiro; ela voltou → some o aviso, sem failover', async () => {
    const up = new Set<string>();
    const { data, probes } = failoverSetup(up);
    await data.session.checkNow();
    up.add('ana');
    up.add('bia');
    probes.length = 0;
    const retry = data.session.retryAllLists();
    expect(data.session.getSnapshot().retrying).toBe(true);
    await retry;
    const s = data.session.getSnapshot();
    expect(probes[0]).toBe('ana');
    expect(s).toMatchObject({ outage: null, retrying: false, accountKey: idA, failover: null });
  });

  it('"Tentar de novo": só outra respondeu → passa a usá-la com o aviso de failover', async () => {
    const up = new Set<string>();
    const { data } = failoverSetup(up);
    await data.session.checkNow();
    up.add('cid');
    await data.session.retryAllLists();
    const s = data.session.getSnapshot();
    expect(s.outage).toBeNull();
    expect(s.accountKey).toBe(idC);
    expect(s.preferredId).toBe(idA);
    expect(s.failover).toMatchObject({ unavailableId: idA, usingId: idC, preferredId: idA });
  });

  it('"Tentar de novo" e nenhuma de novo: o aviso continua', async () => {
    const { data } = failoverSetup(new Set());
    await data.session.checkNow();
    await data.session.retryAllLists();
    expect(data.session.getSnapshot()).toMatchObject({ outage: 'noneResponded', retrying: false });
  });

  it('fechar o aviso ou escolher outra lista tira o "Nenhuma lista respondeu"', async () => {
    const { data } = failoverSetup(new Set());
    await data.session.checkNow();
    data.session.dismissOutage();
    expect(data.session.getSnapshot().outage).toBeNull();
    data.session.reportFailure();
    await data.session.checkNow();
    expect(data.session.getSnapshot().outage).toBe('noneResponded');
    data.session.switchAccount(idB);
    expect(data.session.getSnapshot().outage).toBeNull();
  });

  it('a lista em uso voltou a responder numa consulta: o aviso some sozinho', async () => {
    const up = new Set<string>();
    const { data, advance } = failoverSetup(up);
    await data.session.checkNow();
    up.add('ana');
    advance(20_000);
    data.session.reportFailure();
    await settle();
    expect(data.session.getSnapshot().outage).toBeNull();
  });

  it('outras listas para "Tentar em outra lista": sem a em uso nem as já tentadas', () => {
    const { data } = failoverSetup(new Set());
    expect(data.session.otherLists().map((l) => l.name)).toEqual(['B', 'C']);
    expect(data.session.otherLists([idB])).toEqual([{ id: idC, name: 'C', creds: C }]);
    expect(data.otherListCount([idB, idC])).toBe(0);
  });
});
