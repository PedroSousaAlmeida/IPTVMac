import { describe, expect, it } from 'vitest';
import { releaseId } from './contract.ts';
import { loadState, readVerifiedFiles, saveState } from './release-store.ts';
import { EMPTY_STATE } from './release-state.ts';
import {
  FACTORY,
  MANIFEST_URL,
  makeEnv,
  makeKeys,
  makeRemote,
  makeServer,
} from './test-support.ts';
import { checkForUpdate, type UpdateConfig } from './updater.ts';

function setup() {
  const keys = makeKeys();
  const server = makeServer(keys.privateKey);
  const { env, store } = makeEnv(server);
  const config: UpdateConfig = {
    manifestUrl: MANIFEST_URL,
    publicKey: keys.publicRaw,
    factory: FACTORY,
    shellVersion: 1,
  };
  return { keys, server, env, store, config };
}

describe('checkForUpdate', () => {
  it('baixa, confere e guarda a versão nova', async () => {
    const { server, env, config } = setup();
    const remote = makeRemote('0.2.0', 3);
    server.publish(remote);

    expect(await checkForUpdate(env, config)).toBe('installed');
    const state = await loadState(env.store);
    expect(state.installed.map((r) => r.id)).toEqual([releaseId('0.2.0', 3)]);
    // Baixada fica pendente: só roda com o OK do usuário.
    expect(state.approved).toBeNull();
    const files = await readVerifiedFiles(env.store, env.crypto, state.installed[0] ?? FACTORY);
    expect(files).toEqual(remote.contents);
    // Manifest com query anti-cache; arquivos na pasta da versão.
    expect(server.requests[0]).toMatch(/manifest\.json\?t=\d+$/);
    expect(server.requests[1]).toContain('/tv/releases/0.2.0-3/assets/');
  });

  it('arquivo com hash errado: não instala nada', async () => {
    const { server, env, config } = setup();
    server.publish(makeRemote('0.2.0', 3), (path, text) =>
      path.endsWith('.js') ? text.replace('app', 'mal') : text,
    );
    expect(await checkForUpdate(env, config)).toBe('invalid');
    expect(await loadState(env.store)).toEqual(EMPTY_STATE);
  });

  it('manifest assinado por outra chave: recusa', async () => {
    const { env, config } = setup();
    const intruder = makeServer(makeKeys().privateKey);
    intruder.publish(makeRemote('9.9.9', 1));
    const r = await checkForUpdate({ ...env, fetchBytes: (u) => intruder.fetchBytes(u) }, config);
    expect(r).toBe('invalid');
    expect((await loadState(env.store)).installed).toEqual([]);
  });

  it('sem internet: só informa, sem lançar nem mexer no estado', async () => {
    const { server, env, config } = setup();
    server.offline = true;
    expect(await checkForUpdate(env, config)).toBe('offline');
    expect(await loadState(env.store)).toEqual(EMPTY_STATE);
  });

  it('arquivo sumiu no meio (deploy novo no Pages): falha sem guardar', async () => {
    const { server, env, config } = setup();
    server.publish(makeRemote('0.2.0', 3));
    let n = 0;
    const flaky = (url: string, t: number, m: number) =>
      ++n === 3 ? Promise.reject(new Error('HTTP 404')) : env.fetchBytes(url, t, m);
    expect(await checkForUpdate({ ...env, fetchBytes: flaky }, config)).toBe('download-failed');
    expect((await loadState(env.store)).installed).toEqual([]);
  });

  it('não baixa de novo a mesma versão, nem versão marcada como ruim', async () => {
    const { server, env, config } = setup();
    server.publish(makeRemote('0.2.0', 3));
    expect(await checkForUpdate(env, config)).toBe('installed');
    expect(await checkForUpdate(env, config)).toBe('up-to-date');

    server.publish(makeRemote('0.3.0', 4));
    await saveState(env.store, { ...(await loadState(env.store)), bad: [releaseId('0.3.0', 4)] });
    expect(await checkForUpdate(env, config)).toBe('up-to-date');
  });

  it('casca velha demais para a versão: não baixa', async () => {
    const { server, env, config } = setup();
    server.publish(makeRemote('0.2.0', 3, 2));
    expect(await checkForUpdate(env, config)).toBe('up-to-date');
    expect(server.requests).toHaveLength(1);
  });

  it('desligada sem chave pública ou sem URL https', async () => {
    const { env, config, server } = setup();
    expect(await checkForUpdate(env, { ...config, publicKey: null })).toBe('disabled');
    expect(await checkForUpdate(env, { ...config, manifestUrl: 'http://x.test/m.json' })).toBe(
      'disabled',
    );
    expect(await checkForUpdate(env, { ...config, manifestUrl: null })).toBe('disabled');
    expect(server.requests).toEqual([]);
  });
});
