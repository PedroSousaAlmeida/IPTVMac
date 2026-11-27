import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hexToBytes } from './bytes.ts';
import { verifyP256Pure } from './p256.ts';
import { makeKeys, signRaw } from './test-support.ts';

const digest = (data: Uint8Array) => new Uint8Array(createHash('sha256').update(data).digest());
const N = hexToBytes('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');

describe('verifyP256Pure', () => {
  it('aceita assinaturas do node:crypto (chaves e mensagens aleatórias)', () => {
    for (let i = 0; i < 12; i++) {
      const keys = makeKeys();
      const msg = new Uint8Array(randomBytes(1 + i * 37));
      const sig = signRaw(keys.privateKey, msg);
      expect(verifyP256Pure(keys.publicRaw, digest(msg), sig)).toBe(true);
    }
  });

  it('recusa mensagem, assinatura ou chave adulteradas', () => {
    const keys = makeKeys();
    const other = makeKeys();
    const msg = new Uint8Array(randomBytes(64));
    const sig = signRaw(keys.privateKey, msg);

    const msg2 = msg.slice();
    msg2[10] = (msg2[10] ?? 0) ^ 1;
    expect(verifyP256Pure(keys.publicRaw, digest(msg2), sig)).toBe(false);

    for (const pos of [0, 31, 32, 63]) {
      const bad = sig.slice();
      bad[pos] = (bad[pos] ?? 0) ^ 0x40;
      expect(verifyP256Pure(keys.publicRaw, digest(msg), bad)).toBe(false);
    }

    expect(verifyP256Pure(other.publicRaw, digest(msg), sig)).toBe(false);
  });

  it('recusa entradas fora da faixa ou malformadas', () => {
    const keys = makeKeys();
    const msg = new Uint8Array([1, 2, 3]);
    const sig = signRaw(keys.privateKey, msg);
    const d = digest(msg);

    // r = 0, s = 0, r = N
    const zeroR = sig.slice();
    zeroR.fill(0, 0, 32);
    expect(verifyP256Pure(keys.publicRaw, d, zeroR)).toBe(false);
    const zeroS = sig.slice();
    zeroS.fill(0, 32, 64);
    expect(verifyP256Pure(keys.publicRaw, d, zeroS)).toBe(false);
    const rIsN = sig.slice();
    rIsN.set(N ?? new Uint8Array(32), 0);
    expect(verifyP256Pure(keys.publicRaw, d, rIsN)).toBe(false);

    // Ponto fora da curva, formato comprimido, tamanhos errados.
    const offCurve = keys.publicRaw.slice();
    offCurve[64] = (offCurve[64] ?? 0) ^ 1;
    expect(verifyP256Pure(offCurve, d, sig)).toBe(false);
    const compressed = keys.publicRaw.slice();
    compressed[0] = 0x02;
    expect(verifyP256Pure(compressed, d, sig)).toBe(false);
    expect(verifyP256Pure(keys.publicRaw.subarray(0, 64), d, sig)).toBe(false);
    expect(verifyP256Pure(keys.publicRaw, d.subarray(0, 31), sig)).toBe(false);
    expect(verifyP256Pure(keys.publicRaw, d, sig.subarray(0, 63))).toBe(false);
  });

  it('aceita s alto e s baixo (como o WebCrypto: sem exigir s normalizado)', () => {
    const keys = makeKeys();
    const msg = new Uint8Array([9, 9, 9]);
    const sig = signRaw(keys.privateKey, msg);
    // s' = N - s também é uma assinatura válida em ECDSA.
    const n = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
    const s = BigInt(`0x${Buffer.from(sig.subarray(32)).toString('hex')}`);
    const flipped = (n - s).toString(16).padStart(64, '0');
    const sig2 = sig.slice();
    sig2.set(hexToBytes(flipped) ?? new Uint8Array(32), 32);
    expect(verifyP256Pure(keys.publicRaw, digest(msg), sig2)).toBe(true);
  });
});
