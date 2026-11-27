import { describe, expect, it } from 'vitest';
import type { KeyValueStore } from '../src/data/kv-store.ts';
import { bootShell, type BootOptions, type ShellHost } from './boot.ts';
import { releaseId, type ReleaseInfo, type ShellBridge } from './contract.ts';
import { loadState, saveState, type ReleaseFiles } from './release-store.ts';
import { MAX_TRIAL_ATTEMPTS } from './release-state.ts';
import {
  FACTORY,
  flush,
  MANIFEST_URL,
  makeEnv,
  makeKeys,
  makeRemote,
  makeServer,
} from './test-support.ts';
import type { ShellEnv } from './updater.ts';

type Behavior = 'ready' | 'error' | 'hang' | 'load-fail';

/** Página falsa: relógio manual e um comportamento por versão do app. */
function makeHost(behavior: (r: ReleaseInfo) => Behavior = () => 'ready') {
  let now = 0;
  const tasks: { cb: () => void; at: number; cancelled: boolean }[] = [];
  let bridge: ShellBridge | undefined;
  let onError: (() => void) | undefined;
  const runs: { id: string; files: ReleaseFiles | null }[] = [];
  let reloads = 0;
  const host: ShellHost = {
    run(release, files) {
      runs.push({ id: release.id, files });
      const b = behavior(release);
      if (b === 'load-fail') return Promise.reject(new Error('script'));
      if (b === 'error') onError?.();
      if (b === 'ready') bridge?.ready();
      return Promise.resolve();
    },
    onUncaughtError(cb) {
      onError = cb;
    },
    exposeBridge(b) {
      bridge = b;
    },
    reload() {
      reloads++;
    },
    schedule(cb, ms) {
      const task = { cb, at: now + ms, cancelled: false };
      tasks.push(task);
      return () => {
        task.cancelled = true;
      };
    },
  };
  return {
    host,
    runs,
    get reloads() {
      return reloads;
    },
    get bridge() {
      return bridge;
    },
    async advance(ms: number) {
      now += ms;
      for (const t of tasks.filter((x) => !x.cancelled && x.at <= now)) {
        t.cancelled = true;
        t.cb();
      }
      await flush();
    },
  };
}

function setup() {
  const keys = makeKeys();
  const server = makeServer(keys.privateKey);
  const { env } = makeEnv(server);
  const opts: BootOptions = {
    factory: FACTORY,
    shellVersion: 1,
    manifestUrl: MANIFEST_URL,
    publicKey: keys.publicRaw,
    readyTimeoutMs: 20000,
    updateDelayMs: 5000,
    stateTimeoutMs: 3000,
  };
  return { server, env, opts };
}

async function open(env: ShellEnv, opts: BootOptions, behavior?: (r: ReleaseInfo) => Behavior) {
  const page = makeHost(behavior);
  const handle = await bootShell(env, page.host, opts);
  await flush();
  return { page, handle };
}

const V2 = releaseId('0.2.0', 2);
const V3 = releaseId('0.3.0', 3);

describe('bootShell', () => {
  it('ciclo completo: fábrica → baixa → roda a nova → confirma', async () => {
    const { server, env, opts } = setup();
    const remote = makeRemote('0.2.0', 2);
    server.publish(remote);

    const first = await open(env, opts);
    expect(first.handle.source).toBe('factory');
    expect(first.page.runs).toEqual([{ id: FACTORY.id, files: null }]);
    expect(first.page.bridge?.release).toEqual({ id: FACTORY.id, source: 'factory' });
    expect(server.requests).toEqual([]); // nada de rede antes do "pronto" + espera
    await first.page.advance(opts.updateDelayMs);
    expect(first.handle.hasPendingUpdate()).toBe(true);

    const second = await open(env, opts);
    expect(second.handle.source).toBe('trial');
    expect(second.page.runs).toEqual([{ id: V2, files: remote.contents }]);
    const state = await loadState(env.store);
    expect(state.good).toBe(V2);
    expect(state.trial).toBeNull();

    const third = await open(env, opts);
    expect(third.handle.source).toBe('good');
  });

  it('versão nova com erro fatal: marca ruim, recarrega e volta para a última boa', async () => {
    const { server, env, opts } = setup();
    server.publish(makeRemote('0.2.0', 2));
    await (await open(env, opts)).page.advance(opts.updateDelayMs);
    const good = await open(env, opts);
    expect(good.handle.release.id).toBe(V2);

    server.publish(makeRemote('0.3.0', 3));
    await good.page.advance(opts.updateDelayMs);

    const broken = await open(env, opts, (r) => (r.id === V3 ? 'error' : 'ready'));
    expect(broken.handle.release.id).toBe(V3);
    expect(broken.page.reloads).toBe(1);
    const state = await loadState(env.store);
    expect(state.bad).toEqual([V3]);
    expect(state.installed.map((r) => r.id)).toEqual([V2]);

    const back = await open(env, opts);
    expect(back.handle.source).toBe('good');
    expect(back.handle.release.id).toBe(V2);
    // A ruim não volta a ser baixada.
    expect(await back.handle.checkNow()).toBe('up-to-date');
  });

  it('sem "pronto" dentro do prazo: rollback', async () => {
    const { server, env, opts } = setup();
    server.publish(makeRemote('0.2.0', 2));
    await (await open(env, opts)).page.advance(opts.updateDelayMs);

    const hung = await open(env, opts, () => 'hang');
    expect(hung.page.reloads).toBe(0);
    await hung.page.advance(opts.readyTimeoutMs);
    expect(hung.page.reloads).toBe(1);
    expect((await loadState(env.store)).bad).toEqual([V2]);

    const next = await open(env, opts);
    expect(next.handle.source).toBe('factory');
  });

  it('script da versão nova não carrega: rollback', async () => {
    const { server, env, opts } = setup();
    server.publish(makeRemote('0.2.0', 2));
    await (await open(env, opts)).page.advance(opts.updateDelayMs);
    const failed = await open(env, opts, () => 'load-fail');
    expect(failed.page.reloads).toBe(1);
    expect((await loadState(env.store)).bad).toEqual([V2]);
  });

  it('TV desligada antes do "pronto" conta tentativa; esgotou, desiste da versão', async () => {
    const { server, env, opts } = setup();
    server.publish(makeRemote('0.2.0', 2));
    await (await open(env, opts)).page.advance(opts.updateDelayMs);
    for (let i = 0; i < MAX_TRIAL_ATTEMPTS; i++) {
      const r = await open(env, opts, () => 'hang'); // fechado antes do prazo: nada é marcado
      expect(r.handle.source).toBe('trial');
    }
    const after = await open(env, opts);
    expect(after.handle.source).toBe('factory');
    expect((await loadState(env.store)).bad).toEqual([V2]);
  });

  it('última boa que falha uma vez ganha mais uma chance antes de virar ruim', async () => {
    const { server, env, opts } = setup();
    server.publish(makeRemote('0.2.0', 2));
    await (await open(env, opts)).page.advance(opts.updateDelayMs);
    await open(env, opts); // confirma a 0.2.0

    const slow = await open(env, opts, () => 'error');
    expect(slow.handle.source).toBe('good');
    expect(slow.page.reloads).toBe(1);
    expect((await loadState(env.store)).bad).toEqual([]);

    const retry = await open(env, opts);
    expect(retry.handle.source).toBe('trial');
    expect(retry.handle.release.id).toBe(V2);
    expect((await loadState(env.store)).good).toBe(V2);
  });

  it('sem internet: abre a última boa normalmente', async () => {
    const { server, env, opts } = setup();
    server.publish(makeRemote('0.2.0', 2));
    await (await open(env, opts)).page.advance(opts.updateDelayMs);
    await open(env, opts);

    server.offline = true;
    const offline = await open(env, opts);
    expect(offline.handle.source).toBe('good');
    expect(offline.handle.release.id).toBe(V2);
    expect(await offline.handle.checkNow()).toBe('offline');
  });

  it('arquivo guardado corrompido: não roda, marca ruim e cai para a de fábrica', async () => {
    const { server, env, opts } = setup();
    server.publish(makeRemote('0.2.0', 2));
    await (await open(env, opts)).page.advance(opts.updateDelayMs);
    const key = `files:${V2}`;
    const files = (await env.store.get(key)) as Record<string, string>;
    const js = Object.keys(files).find((p) => p.endsWith('.js')) ?? '';
    await env.store.set(key, { ...files, [js]: `${files[js] ?? ''}/*x*/` });

    const r = await open(env, opts);
    expect(r.handle.source).toBe('factory');
    expect((await loadState(env.store)).bad).toEqual([V2]);
    expect(await env.store.get(key)).toBeUndefined();
  });

  it('IndexedDB travado não segura a abertura: roda a de fábrica depois do prazo', async () => {
    const { env, opts } = setup();
    const stuck: KeyValueStore = {
      get: () => new Promise(() => undefined),
      set: () => Promise.resolve(),
      del: () => Promise.resolve(),
    };
    const page = makeHost();
    const booting = bootShell({ ...env, store: stuck }, page.host, opts);
    await page.advance(opts.stateTimeoutMs);
    const handle = await booting;
    expect(handle.source).toBe('factory');
  });

  it('erro depois do "pronto" não derruba a versão', async () => {
    const { server, env, opts } = setup();
    server.publish(makeRemote('0.2.0', 2));
    await (await open(env, opts)).page.advance(opts.updateDelayMs);
    const r = await open(env, opts);
    await r.page.advance(opts.readyTimeoutMs);
    expect(r.page.reloads).toBe(0);
    const state = await loadState(env.store);
    expect(state.good).toBe(V2);
    await saveState(env.store, state);
  });
});
