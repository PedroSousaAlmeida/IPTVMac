import { describe, expect, it } from 'vitest';
import { XtreamClient } from '../api/xtream-client';
import type { FetchFn } from '../api/transport';
import { EpgStore } from './epg-store';

const creds = { server: 'http://srv.example.test', username: 'u', password: 'p' };
const NOW = Date.UTC(2026, 10, 27, 20, 30);

function listing(id: number) {
  return {
    epg_listings: [
      {
        title: btoa(`Programa ${id}`),
        start_timestamp: (NOW - 1_800_000) / 1000,
        stop_timestamp: (NOW + 1_800_000) / 1000,
      },
      {
        title: btoa(`Depois ${id}`),
        start_timestamp: (NOW + 1_800_000) / 1000,
        stop_timestamp: (NOW + 3_600_000) / 1000,
      },
    ],
  };
}

function controlled() {
  const pending: { id: number; resolve: () => void; reject: () => void }[] = [];
  const fetchFn: FetchFn = (url, init) =>
    new Promise((resolve, reject) => {
      const id = Number(/stream_id=(\d+)/.exec(url)?.[1]);
      const entry = {
        id,
        resolve: () => {
          resolve(new Response(JSON.stringify(listing(id))));
        },
        reject: () => {
          reject(new TypeError('offline'));
        },
      };
      pending.push(entry);
      init?.signal?.addEventListener('abort', () => {
        reject(new Error('abort'));
      });
    });
  return { pending, fetchFn };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('EpgStore', () => {
  it('limita concorrência, atende o mais recente primeiro e usa cache', async () => {
    const { pending, fetchFn } = controlled();
    let now = NOW;
    const epg = new EpgStore({ maxConcurrent: 2, now: () => now });
    epg.setClient(new XtreamClient(creds, { fetchFn, dev: false }));
    const results = [1, 2, 3, 4].map((id) => epg.getShortEpg(id));
    await tick();
    // LIFO: 4 e 3 primeiro.
    expect(pending.map((p) => p.id)).toEqual([4, 3]);
    pending.shift()?.resolve();
    await tick();
    await tick();
    expect(pending.map((p) => p.id)).toEqual([3, 2]);
    for (const p of pending.splice(0)) p.resolve();
    await tick();
    await tick();
    for (const p of pending.splice(0)) p.resolve();
    const all = await Promise.all(results);
    expect(all.map((r) => r.now?.title)).toEqual([
      'Programa 1',
      'Programa 2',
      'Programa 3',
      'Programa 4',
    ]);
    expect(all[0]?.next?.title).toBe('Depois 1');

    // Cache: sem rede.
    const again = await epg.getShortEpg({ id: 1, name: 'x', hasArchive: false });
    expect(again.now?.title).toBe('Programa 1');
    expect(pending).toHaveLength(0);
    now += 6 * 60_000;
    void epg.getShortEpg(1);
    await tick();
    expect(pending.map((p) => p.id)).toEqual([1]);
  });

  it('cancelar a linha cancela o pedido; falha espera 60 s', async () => {
    const { pending, fetchFn } = controlled();
    let now = NOW;
    const epg = new EpgStore({ now: () => now });
    epg.setClient(new XtreamClient(creds, { fetchFn, dev: false }));
    const c = new AbortController();
    const p = epg.getShortEpg(9, c.signal);
    await tick();
    c.abort();
    await expect(p).resolves.toEqual({});

    const failing = epg.getShortEpg(10);
    await tick();
    pending.find((x) => x.id === 10)?.reject();
    await expect(failing).resolves.toEqual({});
    const before = pending.length;
    await epg.getShortEpg(10);
    expect(pending.length).toBe(before);
    now += 61_000;
    void epg.getShortEpg(10);
    await tick();
    expect(pending.length).toBe(before + 1);
  });
});
