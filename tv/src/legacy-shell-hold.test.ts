import { describe, expect, it } from 'vitest';
import { releaseId, type ReleaseInfo, type ShellBridge } from '../shell/contract';
import { FACTORY } from '../shell/test-support';
import * as v1 from '../shell/v1/release-state';
import {
  createMemoryLegacyDb,
  HELD_KEY,
  LegacyHold,
  planHold,
  STATE_KEY,
  type LegacyShellDb,
} from './legacy-shell-hold';
import {
  backendFor,
  LEGACY_POLL_MS,
  legacyBackend,
  ShellUpdateStore,
  type LegacyEnv,
} from './shell-update';

const rel = (version: string, build: number): ReleaseInfo => ({
  id: releaseId(version, build),
  version,
  build,
  minShell: 1,
  scripts: ['assets/a.js'],
  styles: [],
  files: [{ path: 'assets/a.js', sha256: 'a'.repeat(64), size: 1 }],
});
const V2 = rel('0.2.0', 2);
const V3 = rel('0.3.0', 3);
const V4 = rel('0.4.0', 4);

type Db = ReturnType<typeof createMemoryLegacyDb>;

/**
 * Casca 1 simulada com o código EXATO dela (`shell/v1/release-state.ts`): abre, sinaliza
 * "pronto" e baixa como na TV, lendo e gravando o mesmo banco que o app.
 */
function casca1(db: Db) {
  const read = () => v1.parseState(db.data.get(STATE_KEY));
  const drop = (ids: readonly string[]) => {
    for (const id of ids) db.data.delete(`files:${id}`);
  };
  return {
    read,
    open() {
      const c = v1.chooseRelease(read(), FACTORY, 1);
      db.data.set(STATE_KEY, c.state);
      drop(c.dropped);
      return { release: c.release, source: c.source };
    },
    ready(r: { release: ReleaseInfo; source: v1.Choice['source'] }) {
      const n = v1.markReady(read(), r.release, r.source);
      db.data.set(STATE_KEY, n.state);
      drop(n.dropped);
    },
    /** Busca de versão nova (5 s depois do "pronto"). Devolve se baixou. */
    download(release: ReleaseInfo): boolean {
      if (!v1.shouldInstall(read(), release, FACTORY, 1)) return false;
      db.data.set(`files:${release.id}`, { 'assets/a.js': 'x' });
      const n = v1.registerInstall(read(), release);
      db.data.set(STATE_KEY, n.state);
      drop(n.dropped);
      return true;
    },
  };
}

const held = (db: Db) => db.data.get(HELD_KEY);

describe('casca 1: o app segura a versão baixada até o OK', () => {
  it('segura: a casca 1 não roda, não baixa de novo e não apaga os arquivos', async () => {
    const db = createMemoryLegacyDb();
    const shell = casca1(db);
    const first = shell.open();
    expect(first.source).toBe('factory');
    shell.ready(first);
    expect(shell.download(V2)).toBe(true);

    const hold = new LegacyHold(db, FACTORY.id);
    expect(await hold.sync()).toEqual({ version: '0.2.0', build: 2 });
    expect(held(db)).toEqual([V2.id]);

    const again = shell.open();
    expect(again.source).toBe('factory'); // não rodou sozinha
    expect(shell.download(V2)).toBe(false); // nem baixa de novo
    expect(db.data.has(`files:${V2.id}`)).toBe(true);
    expect(shell.read().installed.map((r) => r.id)).toEqual([V2.id]);
  });

  it('aprovar devolve à casca 1, que roda em teste e confirma; nada fica segurado', async () => {
    const db = createMemoryLegacyDb();
    const shell = casca1(db);
    shell.ready(shell.open());
    shell.download(V2);
    const hold = new LegacyHold(db, FACTORY.id);
    const offer = await hold.sync();
    expect(offer).not.toBeNull();
    expect(await hold.approve(offer ?? { version: '', build: 0 })).toBe(true);
    // Depois de aprovar, a sincronia periódica não volta a segurar antes do reload.
    expect(await hold.sync()).toBeNull();
    expect(shell.read().bad).toEqual([]);

    const next = shell.open();
    expect(next.source).toBe('trial');
    expect(next.release.id).toBe(V2.id);
    shell.ready(next);
    expect(shell.read().good).toBe(V2.id);

    const running = new LegacyHold(db, V2.id);
    expect(await running.sync()).toBeNull();
    expect(held(db)).toEqual([]);
  });

  it('"Depois": continua segurando e pergunta na próxima abertura', async () => {
    const db = createMemoryLegacyDb();
    const shell = casca1(db);
    shell.ready(shell.open());
    shell.download(V2);
    const env = fakeEnv();
    const backend = legacyBackend(new LegacyHold(db, FACTORY.id), env);
    expect(await backend.pending()).not.toBeNull();
    backend.postpone();
    expect(await backend.pending()).toBeNull();
    expect(shell.open().source).toBe('factory');

    const nextOpening = legacyBackend(new LegacyHold(db, FACTORY.id), env);
    expect(await nextOpening.pending()).toEqual({ version: '0.2.0', build: 2 });
    // "Procurar atualização" com casca 1 reconsidera mesmo depois do "Depois".
    nextOpening.postpone();
    expect(await nextOpening.check()).toBe('available');
    expect(await nextOpening.pending()).not.toBeNull();
  });

  it('download durante a sessão: a conferência periódica segura e o app pergunta', async () => {
    const db = createMemoryLegacyDb();
    const shell = casca1(db);
    const opened = shell.open();
    const env = fakeEnv();
    const store = new ShellUpdateStore(
      legacyBackend(new LegacyHold(db, FACTORY.id), env),
      FACTORY.id,
    );
    store.start();
    shell.ready(opened);
    await flush();
    expect(store.getSnapshot().offer).toBeNull();

    shell.download(V2); // 5 s depois do "pronto"
    env.tick();
    await flush();
    expect(store.getSnapshot().offer).toEqual({ version: '0.2.0', build: 2 });
    expect(shell.read().bad).toEqual([V2.id]);

    store.apply();
    await flush();
    expect(env.reloads).toBe(1);
    expect(shell.read().bad).toEqual([]);
    store.stop();
  });

  it('segurada mais velha que uma nova: a nova toma o lugar e a última boa fica', async () => {
    const db = createMemoryLegacyDb();
    const shell = casca1(db);
    // A 0.2.0 já é a boa (instalada antes do app novo).
    shell.ready(shell.open());
    shell.download(V2);
    const run2 = shell.open();
    shell.ready(run2);
    expect(shell.read().good).toBe(V2.id);

    shell.download(V3);
    const hold = new LegacyHold(db, V2.id);
    expect(await hold.sync()).toEqual({ version: '0.3.0', build: 3 });

    expect(shell.download(V4)).toBe(true); // a casca 1 baixa a mais nova e descarta a 0.3.0
    expect(db.data.has(`files:${V3.id}`)).toBe(false);
    expect(await hold.sync()).toEqual({ version: '0.4.0', build: 4 });
    const state = shell.read();
    expect(state.bad).toEqual([V4.id]);
    expect(held(db)).toEqual([V4.id]);
    expect(state.good).toBe(V2.id);
    expect(state.installed.map((r) => r.id)).toEqual([V2.id, V4.id]);

    const opened = shell.open();
    expect(opened.source).toBe('good'); // nunca cai na de fábrica
    expect(opened.release.id).toBe(V2.id);
  });

  it('casca regravando estado velho (corrida) só desfaz até a próxima conferência', async () => {
    const db = createMemoryLegacyDb();
    const shell = casca1(db);
    const opened = shell.open();
    shell.download(V2);
    const stale = shell.read(); // casca leu antes do app segurar...
    const hold = new LegacyHold(db, FACTORY.id);
    await hold.sync();
    db.data.set(STATE_KEY, v1.markReady(stale, opened.release, opened.source).state); // ...e grava
    expect(shell.read().bad).toEqual([]);
    await hold.sync();
    expect(shell.read().bad).toEqual([V2.id]);
  });

  it('versão ruim de verdade continua ruim; o app só solta o que ele segurou', async () => {
    const db = createMemoryLegacyDb({
      state: { format: 1, installed: [V2], good: null, bad: [V2.id], trial: null },
    });
    const hold = new LegacyHold(db, FACTORY.id);
    expect(await hold.sync()).toBeNull();
    expect(await hold.approve({ version: '0.2.0', build: 2 })).toBe(false);
    await hold.releaseAll();
    expect(casca1(db).read().bad).toEqual([V2.id]);
  });

  it('erro no meio: solta tudo e a casca 1 volta a atualizar sozinha', async () => {
    const db = createMemoryLegacyDb();
    const shell = casca1(db);
    shell.ready(shell.open());
    shell.download(V2);
    let failNext = false;
    const flaky: LegacyShellDb = {
      transact(fn) {
        if (failNext) {
          failNext = false;
          return Promise.reject(new Error('IDB'));
        }
        return db.transact(fn);
      },
    };
    const hold = new LegacyHold(flaky, FACTORY.id);
    await hold.sync();
    expect(shell.read().bad).toEqual([V2.id]);
    failNext = true;
    expect(await hold.sync()).toBeNull();
    expect(shell.read().bad).toEqual([]);
    expect(held(db)).toEqual([]);
    expect(shell.open().release.id).toBe(V2.id); // comportamento antigo
  });

  it('planHold não segura a boa, a em teste nem a que está rodando', () => {
    const state = { ...v1.EMPTY_STATE, installed: [V2, V3], good: V2.id, approved: null };
    expect(planHold(state, [], V2).held).toEqual([V3.id]);
    expect(planHold({ ...state, trial: { id: V3.id, attempts: 1 } }, [], V2).held).toEqual([]);
    expect(planHold(state, [V3.id], V3).held).toEqual([]);
    expect(planHold(state, [V3.id], V3).bad).toEqual([]);
  });
});

describe('backendFor', () => {
  const base: ShellBridge = {
    shellVersion: 1,
    release: { id: FACTORY.id, source: 'factory' },
    ready: () => undefined,
  };
  const legacy = { db: () => createMemoryLegacyDb(), env: fakeEnv };

  it('sem casca: nada; casca 1: o app segura; casca 2: a ponte', () => {
    expect(backendFor(undefined, legacy)).toBeNull();
    expect(backendFor(base, legacy)?.canCheck).toBe(false);
    const v2: ShellBridge = {
      ...base,
      shellVersion: 2,
      pendingUpdate: () => null,
      applyUpdate: () => undefined,
      postponeUpdate: () => undefined,
      checkUpdate: () => Promise.resolve('up-to-date'),
      onUpdateAvailable: () => () => undefined,
    };
    expect(backendFor(v2, legacy)?.canCheck).toBe(true);
  });

  it('casca 1 sem IndexedDB ou com versão ilegível: comportamento antigo', () => {
    expect(
      backendFor(base, {
        db: () => {
          throw new Error('x');
        },
        env: fakeEnv,
      }),
    ).toBeNull();
    expect(backendFor({ ...base, release: { id: '???', source: 'good' } }, legacy)).toBeNull();
  });
});

function fakeEnv(): LegacyEnv & { tick(): void; reloads: number } {
  const timers = new Set<() => void>();
  const env = {
    reloads: 0,
    reload() {
      env.reloads++;
    },
    every(cb: () => void, ms: number) {
      expect(ms).toBe(LEGACY_POLL_MS);
      timers.add(cb);
      return () => {
        timers.delete(cb);
      };
    },
    onVisible: () => () => undefined,
    tick() {
      for (const cb of Array.from(timers)) cb();
    },
  };
  return env;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}
