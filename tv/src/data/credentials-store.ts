import { baseUrl } from '../api/stream-url';
import type { Credentials } from '../api/types';

/**
 * Credenciais na TV: `localStorage` do app. LIMITE CONHECIDO: o Tizen não tem Keychain; o
 * armazenamento é isolado por app (outros apps não leem), mas não é cifrado. Aceito para uso
 * pessoal; registrado em docs/DECISOES.md.
 */
const STORAGE_KEY = 'iptv.credentials.v1';

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function isCredentials(value: unknown): value is Credentials {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.server === 'string' &&
    /^https?:\/\//i.test(v.server) &&
    typeof v.username === 'string' &&
    v.username.length > 0 &&
    typeof v.password === 'string' &&
    v.password.length > 0
  );
}

export function normalizeCredentials(creds: Credentials): Credentials {
  return {
    server: baseUrl(creds.server),
    username: creds.username.trim(),
    password: creds.password,
  };
}

export function loadCredentials(store: Storage | undefined = storage()): Credentials | null {
  const raw = store?.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isCredentials(parsed) ? normalizeCredentials(parsed) : null;
  } catch {
    return null;
  }
}

export function saveCredentials(creds: Credentials, store: Storage | undefined = storage()): void {
  try {
    store?.setItem(STORAGE_KEY, JSON.stringify(normalizeCredentials(creds)));
  } catch {
    // Sem espaço: a sessão segue só em memória.
  }
}

export function clearCredentials(store: Storage | undefined = storage()): void {
  store?.removeItem(STORAGE_KEY);
}

/**
 * Preenchimento opcional vindo de `tv/.env.local` (fora do git) no build/dev.
 * Um .wgt gerado assim leva a conta embutida: nunca publicar.
 */
export function envCredentials(env: ImportMetaEnv = import.meta.env): Credentials | null {
  const candidate = {
    server: env.VITE_XTREAM_SERVER?.trim() ?? '',
    username: env.VITE_XTREAM_USERNAME?.trim() ?? '',
    password: env.VITE_XTREAM_PASSWORD ?? '',
  };
  return isCredentials(candidate) ? normalizeCredentials(candidate) : null;
}
