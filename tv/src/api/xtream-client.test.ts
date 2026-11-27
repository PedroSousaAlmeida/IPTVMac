import { describe, expect, it } from 'vitest';
import { XtreamError } from './errors';
import { authOkFixture, vodStreamsFixture } from './fixtures/xtream-fixtures';
import type { FetchFn } from './transport';
import { apiUrl, XtreamClient } from './xtream-client';

const creds = { server: 'http://srv.example.test:8080', username: 'joao', password: 'p&ss word' };

function jsonFetch(body: unknown, status = 200, calls: string[] = []): FetchFn {
  return (input) => {
    calls.push(input);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof XtreamError ? e.code : 'outro';
  }
}

describe('XtreamClient', () => {
  it('apiUrl codifica a query', () => {
    expect(apiUrl(creds, 'get_vod_info', { vod_id: '5' })).toBe(
      'http://srv.example.test:8080/player_api.php?username=joao&password=p%26ss+word&action=get_vod_info&vod_id=5',
    );
  });

  it('usa o proxy de desenvolvimento quando dev', async () => {
    const calls: string[] = [];
    const client = new XtreamClient(creds, { fetchFn: jsonFetch([], 200, calls), dev: true });
    await client.vodCategories();
    expect(calls[0]?.startsWith('/__proxy?url=http%3A%2F%2Fsrv.example.test')).toBe(true);
  });

  it('chama direto fora do dev e decodifica', async () => {
    const calls: string[] = [];
    const client = new XtreamClient(creds, {
      fetchFn: jsonFetch(vodStreamsFixture, 200, calls),
      dev: false,
    });
    const movies = await client.vodStreams();
    expect(calls[0]).toContain('action=get_vod_streams');
    expect(calls[0]?.startsWith('http://')).toBe(true);
    expect(movies).toHaveLength(3);
  });

  it('login ok devolve a conta', async () => {
    const client = new XtreamClient(creds, { fetchFn: jsonFetch(authOkFixture), dev: false });
    await expect(client.login(undefined, Date.UTC(2026, 0, 1))).resolves.toMatchObject({
      status: 'Active',
      maxConnections: 2,
    });
  });

  it('login: erros com código', async () => {
    const make = (body: unknown, status = 200) =>
      new XtreamClient(creds, { fetchFn: jsonFetch(body, status), dev: false });
    expect(await codeOf(make({ user_info: { auth: 0 } }).login())).toBe('auth');
    expect(await codeOf(make({ user_info: [] }).login())).toBe('auth');
    expect(await codeOf(make({}, 403).login())).toBe('auth');
    expect(await codeOf(make({}, 500).login())).toBe('badServer');
    expect(await codeOf(make('oi').login())).toBe('badResponse');
    expect(await codeOf(make({ user_info: { auth: 1, status: 'Banned' } }).login())).toBe(
      'inactive',
    );
    expect(await codeOf(make({ user_info: { auth: 1, status: 'Expired' } }).login())).toBe(
      'expired',
    );
    expect(
      await codeOf(make({ user_info: { auth: 1, status: 'Active', exp_date: 1000 } }).login()),
    ).toBe('expired');
  });

  it('rede fora e JSON inválido', async () => {
    const down: FetchFn = () => Promise.reject(new TypeError('Failed to fetch http://segredo'));
    const err = await new XtreamClient(creds, { fetchFn: down, dev: false })
      .login()
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(XtreamError);
    expect((err as XtreamError).code).toBe('network');
    expect((err as XtreamError).message).not.toContain('segredo');

    const html: FetchFn = () => Promise.resolve(new Response('<html>', { status: 200 }));
    expect(await codeOf(new XtreamClient(creds, { fetchFn: html, dev: false }).vodStreams())).toBe(
      'badResponse',
    );
  });

  it('timeout e cancelamento', async () => {
    const hang: FetchFn = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new Error('abort'));
        });
      });
    const slow = new XtreamClient(creds, { fetchFn: hang, dev: false, timeoutMs: 10 });
    expect(await codeOf(slow.vodCategories())).toBe('timeout');

    const controller = new AbortController();
    const p = new XtreamClient(creds, { fetchFn: hang, dev: false }).vodCategories(
      controller.signal,
    );
    controller.abort();
    expect(await codeOf(p)).toBe('aborted');
  });
});
