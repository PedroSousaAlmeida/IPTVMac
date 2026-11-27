// Apoio dos testes da casca (não entra no bundle: só arquivos *.test.ts importam).
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { createMemoryStore } from '../src/data/kv-store.ts';
import { encodeUtf8 } from './bytes.ts';
import { UPDATE_APP_ID, releaseDir, releaseId, type ReleaseInfo } from './contract.ts';
import { createPureCrypto } from './crypto.ts';
import { encodePayload, makeSignedManifest, type UpdatePayload } from './manifest.ts';
import type { ShellEnv } from './updater.ts';

export interface TestKeys {
  readonly privateKey: KeyObject;
  /** 65 bytes não comprimidos. */
  readonly publicRaw: Uint8Array<ArrayBuffer>;
}

export function makeKeys(): TestKeys {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const der = publicKey.export({ format: 'der', type: 'spki' });
  // SPKI de P-256: os últimos 65 bytes são o ponto não comprimido.
  return { privateKey, publicRaw: new Uint8Array(der.subarray(der.length - 65)) };
}

export function signRaw(key: KeyObject, data: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(sign('sha256', data, { key, dsaEncoding: 'ieee-p1363' }));
}

export const sha256Hex = (text: string): string =>
  createHash('sha256').update(encodeUtf8(text)).digest('hex');

export const FACTORY: ReleaseInfo = {
  id: releaseId('0.1.0', 0),
  version: '0.1.0',
  build: 0,
  minShell: 1,
  scripts: ['assets/index-factory.js'],
  styles: [],
  files: [{ path: 'assets/index-factory.js', sha256: '0'.repeat(64), size: 0 }],
};

/** Versão publicada de teste: um script e um CSS com conteúdo derivado da versão. */
export function makeRemote(version: string, build: number, minShell = 1) {
  const js = `/* app ${version}+${build} */ window.__app = '${version}';`;
  const css = `body{--v:'${version}'}`;
  const contents: Record<string, string> = {
    [`assets/index-${version}.js`]: js,
    [`assets/index-${version}.css`]: css,
  };
  const payload: UpdatePayload = {
    app: UPDATE_APP_ID,
    version,
    build,
    minShell,
    createdAt: '2026-11-27T00:00:00.000Z',
    scripts: [`assets/index-${version}.js`],
    styles: [`assets/index-${version}.css`],
    files: Object.entries(contents).map(([path, text]) => ({
      path,
      sha256: sha256Hex(text),
      size: encodeUtf8(text).length,
    })),
  };
  return { payload, contents };
}

export function signedManifestBytes(key: KeyObject, payload: UpdatePayload): Uint8Array {
  const bytes = encodePayload(payload);
  return encodeUtf8(JSON.stringify(makeSignedManifest(bytes, signRaw(key, bytes))));
}

export const MANIFEST_URL = 'https://updates.example.test/IPTVMac/tv/manifest.json';

/** Servidor falso: manifest + arquivos de uma versão. `offline` derruba tudo. */
export function makeServer(key: KeyObject) {
  const files = new Map<string, Uint8Array>();
  const server = {
    offline: false,
    requests: [] as string[],
    publish(
      remote: ReturnType<typeof makeRemote>,
      tamper?: (path: string, text: string) => string,
    ) {
      files.clear();
      files.set(MANIFEST_URL, signedManifestBytes(key, remote.payload));
      const base = new URL(releaseDir(remote.payload.version, remote.payload.build), MANIFEST_URL);
      for (const [path, text] of Object.entries(remote.contents)) {
        files.set(new URL(path, base).href, encodeUtf8(tamper ? tamper(path, text) : text));
      }
    },
    fetchBytes(url: string): Promise<Uint8Array<ArrayBuffer>> {
      server.requests.push(url);
      if (server.offline) return Promise.reject(new Error('offline'));
      const clean = url.replace(/\?t=\d+$/, '');
      const body = files.get(clean);
      return body ? Promise.resolve(new Uint8Array(body)) : Promise.reject(new Error('HTTP 404'));
    },
  };
  return server;
}

export function makeEnv(server: ReturnType<typeof makeServer>) {
  const store = createMemoryStore();
  const env: ShellEnv = {
    store,
    crypto: createPureCrypto(),
    fetchBytes: (url) => server.fetchBytes(url),
    now: () => 1_000,
  };
  return { env, store };
}

/** Deixa as promessas pendentes andarem (o armazenamento falso resolve na hora). */
export async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}
