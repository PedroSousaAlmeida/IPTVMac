import { randomBytes, webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bytesToHex } from './bytes.ts';
import { createPureCrypto, createShellCrypto } from './crypto.ts';
import { makeKeys, signRaw } from './test-support.ts';

const subtle = webcrypto.subtle as SubtleCrypto;

/** WebCrypto que recusa tudo (como uma TV com `subtle` parcial). */
const brokenSubtle = {
  digest: () => Promise.reject(new Error('NotSupportedError')),
  importKey: () => Promise.reject(new Error('NotSupportedError')),
  verify: () => Promise.reject(new Error('NotSupportedError')),
} as unknown as SubtleCrypto;

describe('createShellCrypto', () => {
  const keys = makeKeys();
  const msg = new Uint8Array(randomBytes(500));
  const sig = signRaw(keys.privateKey, msg);
  const tampered = msg.slice();
  tampered[0] = (tampered[0] ?? 0) ^ 1;

  for (const [name, crypto] of [
    ['webcrypto', createShellCrypto(subtle)],
    ['sem subtle (pura)', createShellCrypto(undefined)],
    ['subtle quebrado (cai para a pura)', createShellCrypto(brokenSubtle)],
    ['pura', createPureCrypto()],
  ] as const) {
    it(`${name}: hash e assinatura batem com o node`, async () => {
      expect(bytesToHex(await crypto.sha256(msg))).toBe(
        Buffer.from(await subtle.digest('SHA-256', msg)).toString('hex'),
      );
      expect(await crypto.verify(keys.publicRaw, msg, sig)).toBe(true);
      expect(await crypto.verify(keys.publicRaw, tampered, sig)).toBe(false);
    });
  }

  it('informa o motor em uso', () => {
    expect(createShellCrypto(subtle).engine).toBe('webcrypto');
    expect(createShellCrypto(undefined).engine).toBe('pure');
  });
});
