import type { KeyValueStore } from '../src/data/kv-store.ts';
import { bytesToHex, encodeUtf8 } from './bytes.ts';
import type { ReleaseInfo } from './contract.ts';
import type { ShellCrypto } from './crypto.ts';
import { EMPTY_STATE, parseState, type ShellState } from './release-state.ts';

/**
 * Onde a casca guarda as coisas (banco `iptv-shell`, separado do banco do app):
 * - `state`: o `ShellState`;
 * - `files:<id>`: `{ caminho: texto }` de uma versão baixada.
 */
const STATE_KEY = 'state';
const filesKey = (id: string): string => `files:${id}`;

export type ReleaseFiles = Readonly<Record<string, string>>;

export async function loadState(store: KeyValueStore): Promise<ShellState> {
  try {
    return parseState(await store.get(STATE_KEY));
  } catch {
    return EMPTY_STATE;
  }
}

export async function saveState(store: KeyValueStore, state: ShellState): Promise<void> {
  await store.set(STATE_KEY, state);
}

export async function saveFiles(
  store: KeyValueStore,
  id: string,
  files: ReleaseFiles,
): Promise<void> {
  await store.set(filesKey(id), files);
}

export async function deleteReleases(store: KeyValueStore, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    try {
      await store.del(filesKey(id));
    } catch {
      // Sobra de arquivo não impede nada: é sobrescrita se a versão voltar.
    }
  }
}

export async function sha256Hex(crypto: ShellCrypto, text: string): Promise<string> {
  return bytesToHex(await crypto.sha256(encodeUtf8(text)));
}

/**
 * Lê os arquivos de uma versão baixada e confere de novo o SHA-256 de cada um (corrupção do
 * armazenamento vira "versão ruim", não tela preta). Null se faltar ou não bater nada.
 */
export async function readVerifiedFiles(
  store: KeyValueStore,
  crypto: ShellCrypto,
  release: ReleaseInfo,
): Promise<ReleaseFiles | null> {
  let raw: unknown;
  try {
    raw = await store.get(filesKey(release.id));
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const f of release.files) {
    const text = record[f.path];
    if (typeof text !== 'string') return null;
    if ((await sha256Hex(crypto, text)) !== f.sha256) return null;
    out[f.path] = text;
  }
  return out;
}
