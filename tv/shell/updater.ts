import type { KeyValueStore } from '../src/data/kv-store.ts';
import { bytesToHex, decodeUtf8 } from './bytes.ts';
import { releaseDir, type ReleaseInfo } from './contract.ts';
import type { ShellCrypto } from './crypto.ts';
import { MAX_FILE_BYTES, MAX_MANIFEST_BYTES, openManifest, payloadToRelease } from './manifest.ts';
import { deleteReleases, loadState, saveFiles, saveState } from './release-store.ts';
import { registerInstall, shouldInstall } from './release-state.ts';

/** Acesso ao mundo externo, injetado (na TV: IndexedDB, fetch, WebCrypto; nos testes: falsos). */
export interface ShellEnv {
  readonly store: KeyValueStore;
  readonly crypto: ShellCrypto;
  /** GET sem credenciais; rejeita em erro HTTP, timeout ou resposta maior que `maxBytes`. */
  fetchBytes(url: string, timeoutMs: number, maxBytes: number): Promise<Uint8Array<ArrayBuffer>>;
  now(): number;
}

export interface UpdateConfig {
  /** URL https do manifest; null desliga a atualização. */
  readonly manifestUrl: string | null;
  /** Chave pública (65 bytes); null desliga a atualização. */
  readonly publicKey: Uint8Array<ArrayBuffer> | null;
  readonly factory: ReleaseInfo;
  readonly shellVersion: number;
}

export type UpdateResult =
  'disabled' | 'offline' | 'invalid' | 'up-to-date' | 'installed' | 'download-failed';

export const MANIFEST_TIMEOUT_MS = 8000;
export const FILE_TIMEOUT_MS = 60000;

/** Só https: manifest por http poderia ser trocado no caminho (a assinatura pegaria, mas nem tenta). */
export function isHttpsUrl(url: string | null): url is string {
  if (url === null) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Procura versão nova. Baixa o manifest (timeout curto, sem cache), confere a assinatura, decide
 * se vale instalar, baixa cada arquivo, confere tamanho e SHA-256 e só então grava. Qualquer falha
 * deixa tudo como estava: a versão atual segue e a próxima abertura tenta de novo.
 * Nunca lança.
 */
export async function checkForUpdate(env: ShellEnv, config: UpdateConfig): Promise<UpdateResult> {
  const { manifestUrl, publicKey } = config;
  if (!publicKey || !isHttpsUrl(manifestUrl)) return 'disabled';

  let manifestBytes: Uint8Array;
  try {
    // Query que muda a cada vez: o CDN do GitHub Pages guarda o arquivo por ~10 min.
    const sep = manifestUrl.includes('?') ? '&' : '?';
    manifestBytes = await env.fetchBytes(
      `${manifestUrl}${sep}t=${env.now()}`,
      MANIFEST_TIMEOUT_MS,
      MAX_MANIFEST_BYTES,
    );
  } catch {
    return 'offline';
  }

  try {
    const opened = await openManifest(manifestBytes, publicKey, env.crypto);
    if (!opened.ok) return 'invalid';
    const release = payloadToRelease(opened.payload);

    const before = await loadState(env.store);
    if (!shouldInstall(before, release, config.factory, config.shellVersion)) return 'up-to-date';

    const files: Record<string, string> = {};
    const base = new URL(releaseDir(release.version, release.build), manifestUrl);
    for (const f of release.files) {
      let bytes: Uint8Array<ArrayBuffer>;
      try {
        bytes = await env.fetchBytes(
          new URL(f.path, base).href,
          FILE_TIMEOUT_MS,
          Math.min(f.size, MAX_FILE_BYTES),
        );
      } catch {
        return 'download-failed';
      }
      if (bytes.length !== f.size) return 'download-failed';
      if (bytesToHex(await env.crypto.sha256(bytes)) !== f.sha256) return 'invalid';
      const text = decodeUtf8(bytes);
      if (text === null) return 'invalid';
      files[f.path] = text;
    }

    // Arquivos primeiro, estado depois: se a TV desligar no meio, sobra só lixo inofensivo.
    await saveFiles(env.store, release.id, files);
    const latest = await loadState(env.store);
    if (!shouldInstall(latest, release, config.factory, config.shellVersion)) return 'up-to-date';
    const { state, dropped } = registerInstall(latest, release);
    await saveState(env.store, state);
    await deleteReleases(env.store, dropped);
    return 'installed';
  } catch {
    return 'download-failed';
  }
}
