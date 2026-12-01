import { describe, expect, it } from 'vitest';
import { XtreamError } from '../api/errors';
import {
  CheckThrottle,
  MIN_CHECK_INTERVAL_MS,
  failoverCandidates,
  firstAvailable,
  noticeText,
  outageKind,
  outageText,
  preferredFirst,
  shouldFailOver,
  type FailoverNotice,
} from './failover';

/** Promessa controlada de fora (resolve/falha quando o teste quiser). */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('shouldFailOver', () => {
  it('troca em rede, timeout, 5xx, login recusado e conta expirada/inativa', () => {
    for (const code of [
      'network',
      'timeout',
      'badServer',
      'badResponse',
      'auth',
      'expired',
      'inactive',
    ] as const) {
      expect(shouldFailOver(new XtreamError(code))).toBe(true);
    }
    expect(shouldFailOver(new Error('x'))).toBe(true);
  });

  it('cancelamento não conta', () => {
    expect(shouldFailOver(new XtreamError('aborted'))).toBe(false);
  });
});

describe('failoverCandidates', () => {
  it('todas as outras, na ordem das listas', () => {
    const lists = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(failoverCandidates(lists, 'b').map((l) => l.id)).toEqual(['a', 'c']);
    expect(failoverCandidates(lists, null).map((l) => l.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('firstAvailable', () => {
  it('devolve a primeira na ordem, não a mais rápida', async () => {
    const d = { a: deferred<boolean>(), b: deferred<boolean>(), c: deferred<boolean>() };
    const result = firstAvailable(['a', 'b', 'c'] as const, (id) => d[id].promise);
    d.b.resolve(true);
    await settle();
    d.a.resolve(false);
    expect(await result).toBe('b');
  });

  it('espera a anterior responder antes de escolher uma posterior', async () => {
    const d = { a: deferred<boolean>(), b: deferred<boolean>() };
    let value: string | null | undefined;
    void firstAvailable(['a', 'b'] as const, (id) => d[id].promise).then((v) => (value = v));
    d.b.resolve(true);
    await settle();
    expect(value).toBeUndefined();
    d.a.resolve(true);
    await settle();
    expect(value).toBe('a');
  });

  it('no máximo 3 ao mesmo tempo; a que termina libera a próxima', async () => {
    const started: string[] = [];
    const d: Record<string, ReturnType<typeof deferred<boolean>>> = {};
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const result = firstAvailable(ids, (id) => {
      started.push(id);
      d[id] = deferred<boolean>();
      return d[id].promise;
    });
    expect(started).toEqual(['a', 'b', 'c']);
    d.a?.resolve(false);
    await settle();
    expect(started).toEqual(['a', 'b', 'c', 'd']);
    d.b?.resolve(false);
    d.c?.resolve(false);
    await settle();
    d.d?.resolve(true);
    expect(await result).toBe('d');
  });

  it('cancela as que faltam quando decide', async () => {
    const signals: AbortSignal[] = [];
    const result = firstAvailable(['a', 'b', 'c'], (id, signal) => {
      signals.push(signal);
      return id === 'a' ? Promise.resolve(true) : new Promise<boolean>(() => undefined);
    });
    expect(await result).toBe('a');
    expect(signals.map((s) => s.aborted)).toEqual([true, true, true]);
  });

  it('null quando nenhuma responde (sem internet) ou a lista está vazia', async () => {
    expect(await firstAvailable(['a', 'b'], () => Promise.resolve(false))).toBeNull();
    expect(await firstAvailable(['a'], () => Promise.reject(new Error('x')))).toBeNull();
    expect(await firstAvailable([], () => Promise.resolve(true))).toBeNull();
  });

  it('null quando cancelado de fora', async () => {
    const outer = new AbortController();
    const result = firstAvailable(['a'], () => new Promise<boolean>(() => undefined), {
      signal: outer.signal,
    });
    outer.abort();
    expect(await result).toBeNull();
    const already = new AbortController();
    already.abort();
    expect(
      await firstAvailable(['a'], () => Promise.resolve(true), { signal: already.signal }),
    ).toBeNull();
  });
});

describe('CheckThrottle', () => {
  it('libera no máximo uma consulta a cada 20 s', () => {
    let t = 0;
    const throttle = new CheckThrottle(() => t);
    expect(throttle.tryAcquire()).toBe(true);
    t = MIN_CHECK_INTERVAL_MS - 1;
    expect(throttle.tryAcquire()).toBe(false);
    t = MIN_CHECK_INTERVAL_MS;
    expect(throttle.tryAcquire()).toBe(true);
    throttle.reset();
    expect(throttle.tryAcquire()).toBe(true);
  });
});

describe('noticeText', () => {
  const names: Record<string, string> = { a: 'Casa', b: 'Reserva' };
  const base: FailoverNotice = {
    unavailableId: 'a',
    usingId: 'b',
    preferredId: 'a',
    preferredIsBack: false,
    hidden: false,
  };

  it('indisponível e de volta', () => {
    expect(noticeText(base, (id) => names[id])).toEqual({
      message: 'Lista Casa indisponível, usando Reserva.',
      action: 'Voltar para Casa',
    });
    expect(noticeText({ ...base, preferredIsBack: true }, (id) => names[id]).message).toBe(
      'A lista Casa voltou. Usando Reserva.',
    );
  });
});

describe('nenhuma lista respondeu', () => {
  it('com internet: "Nenhuma das suas listas respondeu"; sem: "Sem internet"', () => {
    expect(outageKind(true)).toBe('noneResponded');
    expect(outageKind(false)).toBe('offline');
    expect(outageText('noneResponded').title).toBe('Nenhuma das suas listas respondeu');
    expect(outageText('offline').title).toBe('Sem internet');
  });

  it('"Tentar de novo" testa a preferida primeiro e depois as outras na ordem', () => {
    const lists = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(preferredFirst(lists, 'b').map((l) => l.id)).toEqual(['b', 'a', 'c']);
    expect(preferredFirst(lists, null).map((l) => l.id)).toEqual(['a', 'b', 'c']);
  });
});
