import { describe, expect, it } from 'vitest';
import type { PendingUpdate, ShellBridge, UpdateCheckResult } from '../shell/contract';
import { backendFor, checkMessage, describeRelease, ShellUpdateStore } from './shell-update';

/** Ponte da casca 2 falsa. */
function fakeBridge(initial: PendingUpdate | null) {
  let pending = initial;
  let postponed = false;
  const listeners = new Set<() => void>();
  const calls = { apply: 0 };
  let next: UpdateCheckResult = 'up-to-date';
  const bridge: ShellBridge = {
    shellVersion: 2,
    release: { id: '0.2.0+7', source: 'good' },
    ready: () => undefined,
    pendingUpdate: () => (postponed ? null : pending),
    applyUpdate: () => {
      calls.apply++;
    },
    postponeUpdate: () => {
      postponed = true;
    },
    checkUpdate: () => {
      postponed = false;
      return Promise.resolve(next);
    },
    onUpdateAvailable: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  return {
    bridge,
    calls,
    arrive(p: PendingUpdate) {
      pending = p;
      for (const cb of listeners) cb();
    },
    nextCheck(r: UpdateCheckResult) {
      next = r;
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

function storeFor(f: ReturnType<typeof fakeBridge>) {
  return new ShellUpdateStore(backendFor(f.bridge), f.bridge.release.id);
}

describe('ShellUpdateStore (casca 2)', () => {
  it('pergunta ao abrir se já há versão pendente; Atualizar chama a casca uma vez', async () => {
    const f = fakeBridge({ version: '0.3.0', build: 9 });
    const store = storeFor(f);
    store.start();
    await flush();
    const s = store.getSnapshot();
    expect(s.supported && s.canCheck).toBe(true);
    expect(s.current).toBe('0.2.0 (build 7)');
    expect(s.offer).toEqual({ version: '0.3.0', build: 9 });
    store.apply();
    store.apply();
    await flush();
    expect(f.calls.apply).toBe(1);
    expect(store.getSnapshot().applying).toBe(true);
  });

  it('download termina com o app aberto: passa a oferecer; Depois some', async () => {
    const f = fakeBridge(null);
    const store = storeFor(f);
    store.start();
    await flush();
    expect(store.getSnapshot().offer).toBeNull();
    f.arrive({ version: '0.3.0', build: 9 });
    await flush();
    expect(store.getSnapshot().offer).not.toBeNull();
    store.postpone();
    expect(store.getSnapshot().offer).toBeNull();
    store.stop();
  });

  it('Procurar atualização: guarda o resultado e oferece de novo depois do Depois', async () => {
    const f = fakeBridge({ version: '0.3.0', build: 9 });
    const store = storeFor(f);
    store.postpone();
    f.nextCheck('available');
    await store.check();
    expect(store.getSnapshot().offer).toEqual({ version: '0.3.0', build: 9 });
    expect(store.getSnapshot().lastCheck).toBe('available');

    const none = storeFor(fakeBridge(null));
    await none.check();
    expect(none.getSnapshot().lastCheck).toBe('up-to-date');
    expect(checkMessage('up-to-date')).toMatch(/mais nova/);
    expect(checkMessage('available')).toBeNull();
  });

  it('sem casca (dev): nada a perguntar', () => {
    const store = new ShellUpdateStore(backendFor(undefined), undefined);
    expect(store.getSnapshot().supported).toBe(false);
    expect(store.getSnapshot().current).toBe('Desenvolvimento');
    expect(describeRelease('0.1.0+0')).toBe('0.1.0 (build 0)');
  });
});
