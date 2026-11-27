import { describe, expect, it } from 'vitest';
import { XtreamClient } from '../api/xtream-client';
import { vodInfoFixture } from '../api/fixtures/xtream-fixtures';
import type { FetchFn } from '../api/transport';
import { DetailsStore, LruCache } from './details-store';

const creds = { server: 'http://srv.example.test', username: 'u', password: 'p' };

describe('DetailsStore', () => {
  it('une pedidos repetidos e não guarda falha', async () => {
    let calls = 0;
    let fail = true;
    const fetchFn: FetchFn = () => {
      calls++;
      return fail
        ? Promise.reject(new TypeError('x'))
        : Promise.resolve(new Response(JSON.stringify(vodInfoFixture)));
    };
    const store = new DetailsStore();
    store.setClient(new XtreamClient(creds, { fetchFn, dev: false }));
    await expect(store.getMovieInfo(1)).rejects.toThrow();
    fail = false;
    const [a, b] = await Promise.all([store.getMovieInfo(1), store.getMovieInfo(1)]);
    expect(a).toBe(b);
    expect(a.plot).toBe('Um filme.');
    expect(calls).toBe(2);
  });

  it('LRU descarta o mais antigo', () => {
    const c = new LruCache<number, string>(2);
    c.set(1, 'a');
    c.set(2, 'b');
    c.get(1);
    c.set(3, 'c');
    expect(c.peek(2)).toBeUndefined();
    expect(c.peek(1)).toBe('a');
  });
});
