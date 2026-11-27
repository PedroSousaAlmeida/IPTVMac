import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bytesToHex, encodeUtf8 } from './bytes.ts';
import { sha256Pure } from './sha256.ts';

const hexOf = (data: Uint8Array) => bytesToHex(sha256Pure(data));

describe('sha256Pure', () => {
  it('bate com os vetores do NIST (FIPS 180-4)', () => {
    expect(hexOf(encodeUtf8(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(hexOf(encodeUtf8('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(hexOf(encodeUtf8('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
    expect(hexOf(encodeUtf8('a'.repeat(1_000_000)))).toBe(
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
    );
  });

  it('bate com o node:crypto em todos os tamanhos perto das bordas de bloco', () => {
    for (let len = 0; len <= 200; len++) {
      const data = new Uint8Array(randomBytes(len));
      expect(hexOf(data)).toBe(createHash('sha256').update(data).digest('hex'));
    }
    const big = new Uint8Array(randomBytes(300_000));
    expect(hexOf(big)).toBe(createHash('sha256').update(big).digest('hex'));
  });
});
