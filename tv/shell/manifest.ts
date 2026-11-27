import { base64ToBytes, bytesToBase64, decodeUtf8, encodeUtf8 } from './bytes.ts';
import { UPDATE_APP_ID, releaseId, type ReleaseFile, type ReleaseInfo } from './contract.ts';
import type { ShellCrypto } from './crypto.ts';
import { isValidBuild, isValidVersion } from './version.ts';

/**
 * Manifest publicado no GitHub Pages.
 *
 * Formato: um envelope `{ format, payload, signature }`. `payload` é o JSON da versão em base64
 * e a assinatura (ECDSA P-256 + SHA-256, r ‖ s em base64) cobre exatamente esses bytes. Assim não
 * existe "JSON canônico" para acertar entre o CI e a TV, e manifest + assinatura chegam num
 * arquivo só (nada de par manifest/assinatura de deploys diferentes no cache do CDN).
 */
export interface SignedManifest {
  readonly format: 1;
  readonly payload: string;
  readonly signature: string;
}

export interface UpdatePayload {
  readonly app: typeof UPDATE_APP_ID;
  readonly version: string;
  readonly build: number;
  readonly minShell: number;
  readonly createdAt: string;
  readonly scripts: readonly string[];
  readonly styles: readonly string[];
  readonly files: readonly ReleaseFile[];
}

/** Limites: o app hoje é um bundle de ~250 KB. Folga grande, mas nada de baixar gigabytes. */
export const MAX_FILES = 16;
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
export const MAX_MANIFEST_BYTES = 64 * 1024;

/** Caminho relativo seguro: sem `..`, sem barra inicial, sem `?`/`#`, só `.js` ou `.css`. */
const SAFE_PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.(?:js|css)$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export function isSafePath(path: string): boolean {
  return SAFE_PATH.test(path) && !path.split('/').some((p) => p === '..' || p === '.');
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

function parseFiles(v: unknown): ReleaseFile[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_FILES) return null;
  const files: ReleaseFile[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const item of v) {
    if (!isObject(item)) return null;
    const { path, sha256, size } = item;
    if (typeof path !== 'string' || !isSafePath(path) || seen.has(path)) return null;
    if (typeof sha256 !== 'string' || !SHA256_HEX.test(sha256)) return null;
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 0 || size > MAX_FILE_BYTES)
      return null;
    total += size;
    seen.add(path);
    files.push({ path, sha256, size });
  }
  return total <= MAX_TOTAL_BYTES ? files : null;
}

/** Valida o JSON da versão (já com assinatura conferida). Qualquer campo estranho = recusa. */
export function parsePayload(v: unknown): UpdatePayload | null {
  if (!isObject(v)) return null;
  const { app, version, build, minShell, createdAt, scripts, styles } = v;
  if (app !== UPDATE_APP_ID) return null;
  if (typeof version !== 'string' || !isValidVersion(version) || !isValidBuild(build)) return null;
  if (typeof minShell !== 'number' || !Number.isInteger(minShell) || minShell < 1) return null;
  if (typeof createdAt !== 'string' || createdAt.length > 40) return null;
  if (!isStringArray(scripts) || scripts.length === 0 || !isStringArray(styles)) return null;
  const files = parseFiles(v.files);
  if (!files) return null;
  const paths = new Set(files.map((f) => f.path));
  if (![...scripts, ...styles].every((p) => paths.has(p))) return null;
  if (!scripts.every((p) => p.endsWith('.js')) || !styles.every((p) => p.endsWith('.css')))
    return null;
  return { app, version, build, minShell, createdAt, scripts, styles, files };
}

export function payloadToRelease(p: UpdatePayload): ReleaseInfo {
  return {
    id: releaseId(p.version, p.build),
    version: p.version,
    build: p.build,
    minShell: p.minShell,
    scripts: p.scripts,
    styles: p.styles,
    files: p.files,
  };
}

export type ManifestResult =
  | { readonly ok: true; readonly payload: UpdatePayload }
  | { readonly ok: false; readonly reason: 'format' | 'signature' | 'payload' };

/**
 * Lê o envelope, confere a assinatura com a chave embutida e só então interpreta o payload.
 * Nada do conteúdo é usado antes da assinatura passar.
 */
export async function openManifest(
  bytes: Uint8Array,
  publicKey: Uint8Array<ArrayBuffer>,
  crypto: ShellCrypto,
): Promise<ManifestResult> {
  if (bytes.length > MAX_MANIFEST_BYTES) return { ok: false, reason: 'format' };
  const text = decodeUtf8(bytes);
  if (text === null) return { ok: false, reason: 'format' };
  let envelope: unknown;
  try {
    envelope = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'format' };
  }
  if (!isObject(envelope) || envelope.format !== 1) return { ok: false, reason: 'format' };
  const { payload, signature } = envelope;
  if (typeof payload !== 'string' || typeof signature !== 'string') {
    return { ok: false, reason: 'format' };
  }
  const payloadBytes = base64ToBytes(payload);
  const sigBytes = base64ToBytes(signature);
  if (!payloadBytes || sigBytes?.length !== 64) return { ok: false, reason: 'format' };

  if (!(await crypto.verify(publicKey, payloadBytes, sigBytes))) {
    return { ok: false, reason: 'signature' };
  }

  const payloadText = decodeUtf8(payloadBytes);
  if (payloadText === null) return { ok: false, reason: 'payload' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadText);
  } catch {
    return { ok: false, reason: 'payload' };
  }
  const valid = parsePayload(parsed);
  return valid ? { ok: true, payload: valid } : { ok: false, reason: 'payload' };
}

/** Bytes exatos que o CI assina. */
export function encodePayload(payload: UpdatePayload): Uint8Array<ArrayBuffer> {
  return encodeUtf8(JSON.stringify(payload));
}

export function makeSignedManifest(
  payloadBytes: Uint8Array,
  signature: Uint8Array,
): SignedManifest {
  return { format: 1, payload: bytesToBase64(payloadBytes), signature: bytesToBase64(signature) };
}

/** Chave pública embutida (base64 de 65 bytes não comprimidos) → bytes, ou null se inválida. */
export function decodePublicKey(base64: string | null): Uint8Array<ArrayBuffer> | null {
  if (base64 === null) return null;
  const bytes = base64ToBytes(base64);
  return bytes?.length === 65 && bytes[0] === 0x04 ? bytes : null;
}
