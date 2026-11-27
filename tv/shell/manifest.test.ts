import { describe, expect, it } from 'vitest';
import { bytesToBase64, encodeUtf8 } from './bytes.ts';
import { createPureCrypto } from './crypto.ts';
import {
  decodePublicKey,
  encodePayload,
  isSafePath,
  makeSignedManifest,
  openManifest,
  parsePayload,
  type UpdatePayload,
} from './manifest.ts';
import { makeKeys, makeRemote, signedManifestBytes, signRaw } from './test-support.ts';

const crypto = createPureCrypto();

describe('openManifest', () => {
  const keys = makeKeys();
  const { payload } = makeRemote('0.2.0', 7);

  it('abre o manifest assinado com a chave certa', async () => {
    const r = await openManifest(
      signedManifestBytes(keys.privateKey, payload),
      keys.publicRaw,
      crypto,
    );
    expect(r).toEqual({ ok: true, payload });
  });

  it('recusa assinatura de outra chave', async () => {
    const other = makeKeys();
    const r = await openManifest(
      signedManifestBytes(other.privateKey, payload),
      keys.publicRaw,
      crypto,
    );
    expect(r).toEqual({ ok: false, reason: 'signature' });
  });

  it('recusa payload alterado depois de assinado (ex.: trocar o hash de um arquivo)', async () => {
    const bytes = encodePayload(payload);
    const sig = signRaw(keys.privateKey, bytes);
    const evil: UpdatePayload = {
      ...payload,
      files: payload.files.map((f) => ({ ...f, sha256: 'f'.repeat(64) })),
    };
    const forged = makeSignedManifest(encodePayload(evil), sig);
    const r = await openManifest(encodeUtf8(JSON.stringify(forged)), keys.publicRaw, crypto);
    expect(r).toEqual({ ok: false, reason: 'signature' });
  });

  it('recusa payload assinado mas inválido (caminho perigoso)', async () => {
    const evil = {
      ...payload,
      scripts: ['../../etc/x.js'],
      files: [{ path: '../../etc/x.js', sha256: 'a'.repeat(64), size: 1 }],
    };
    const r = await openManifest(
      signedManifestBytes(keys.privateKey, evil),
      keys.publicRaw,
      crypto,
    );
    expect(r).toEqual({ ok: false, reason: 'payload' });
  });

  it('recusa lixo, formato errado e assinatura com tamanho errado', async () => {
    const open = (text: string) => openManifest(encodeUtf8(text), keys.publicRaw, crypto);
    expect(await open('não é json')).toEqual({ ok: false, reason: 'format' });
    expect(await open('{"format":2,"payload":"","signature":""}')).toEqual({
      ok: false,
      reason: 'format',
    });
    const short = JSON.stringify({
      format: 1,
      payload: bytesToBase64(encodePayload(payload)),
      signature: bytesToBase64(new Uint8Array(10)),
    });
    expect(await open(short)).toEqual({ ok: false, reason: 'format' });
  });
});

describe('parsePayload', () => {
  const { payload } = makeRemote('0.2.0', 1);

  it('exige app certo, versão válida e entradas presentes na lista de arquivos', () => {
    expect(parsePayload(payload)).toEqual(payload);
    expect(parsePayload({ ...payload, app: 'outro-app' })).toBeNull();
    expect(parsePayload({ ...payload, version: '0.2' })).toBeNull();
    expect(parsePayload({ ...payload, build: -1 })).toBeNull();
    expect(parsePayload({ ...payload, minShell: 0 })).toBeNull();
    expect(parsePayload({ ...payload, scripts: ['assets/outro.js'] })).toBeNull();
    expect(parsePayload({ ...payload, scripts: [] })).toBeNull();
    expect(parsePayload({ ...payload, files: [] })).toBeNull();
    expect(parsePayload({ ...payload, files: [...payload.files, payload.files[0]] })).toBeNull();
    expect(
      parsePayload({ ...payload, files: payload.files.map((f) => ({ ...f, sha256: 'XYZ' })) }),
    ).toBeNull();
  });

  it('caminhos: só relativos, sem .., só .js/.css', () => {
    expect(isSafePath('assets/index-abc.js')).toBe(true);
    expect(isSafePath('a.css')).toBe(true);
    for (const p of [
      '/abs.js',
      '../x.js',
      'a/../b.js',
      'a/./b.js',
      'x.html',
      'a.js?x',
      'a\\b.js',
      '.hidden.js',
    ]) {
      expect(isSafePath(p)).toBe(false);
    }
  });
});

describe('decodePublicKey', () => {
  it('aceita só 65 bytes não comprimidos', () => {
    const keys = makeKeys();
    expect(decodePublicKey(bytesToBase64(keys.publicRaw))).toEqual(keys.publicRaw);
    expect(decodePublicKey(null)).toBeNull();
    expect(decodePublicKey(bytesToBase64(keys.publicRaw.subarray(1)))).toBeNull();
    expect(decodePublicKey('***')).toBeNull();
  });
});
