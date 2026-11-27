import { describe, expect, it, vi } from 'vitest';
import { signalShellReady } from './shell-bridge';

describe('signalShellReady', () => {
  it('avisa a casca quando ela existe e não faz nada sem ela', () => {
    const ready = vi.fn();
    signalShellReady({ shellVersion: 1, release: { id: '0.2.0+1', source: 'trial' }, ready });
    expect(ready).toHaveBeenCalledTimes(1);
    expect(() => {
      signalShellReady(undefined);
    }).not.toThrow();
  });
});
