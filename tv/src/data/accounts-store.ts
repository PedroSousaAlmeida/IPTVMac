import { isRecord } from '../api/flex';
import { displayHost } from '../api/server-link';
import type { Credentials } from '../api/types';
import { accountKey } from './account-key';
import {
  clearCredentials,
  isCredentials,
  loadCredentials,
  normalizeCredentials,
} from './credentials-store';

/**
 * Várias listas (contas Xtream) no `localStorage` do app, no mesmo lugar e com o mesmo limite
 * conhecido da conta única (isolado por app, não cifrado; ver docs/DECISOES.md).
 *
 * O id de cada lista é o `accountKey` (hash de servidor+usuário, sem senha): é a mesma chave que
 * já separa cache, histórico e favoritos no IndexedDB, então migrar não perde nada.
 */
export const ACCOUNTS_KEY = 'iptv.accounts.v1';
const FILE_VERSION = 1;
export const MAX_NAME_LENGTH = 40;

export interface SavedAccount extends Credentials {
  id: string;
  /** Dado pelo usuário; vazio vira o host do servidor. */
  name: string;
  /** ms */
  addedAt: number;
  /** ms da última vez que foi aberta (ordem da tela e "abrir na última"). */
  lastUsedAt: number;
  /**
   * Conta do `tv/.env.local` (build pessoal): a senha NUNCA é gravada no `localStorage`; vem do
   * build a cada abertura. Fazer login de novo com ela pela tela a torna uma lista comum.
   */
  fromBuild?: true;
}

export interface AccountsFile {
  activeId: string | null;
  /** Mais recente primeiro. */
  accounts: readonly SavedAccount[];
}

export const EMPTY_ACCOUNTS: AccountsFile = { activeId: null, accounts: [] };

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

/** Nome limpo: sem espaços sobrando, no máximo 40 caracteres; vazio vira o host. */
export function cleanName(name: string | undefined, server: string): string {
  const trimmed = (name ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH).trim();
  return trimmed || displayHost(server);
}

function readAccount(value: unknown): SavedAccount | null {
  if (!isRecord(value) || !isCredentials(value)) return null;
  const v = value;
  const creds = normalizeCredentials(value);
  const addedAt = finite(v.addedAt) ? v.addedAt : 0;
  return {
    ...creds,
    id: accountKey(creds),
    name: cleanName(typeof v.name === 'string' ? v.name : undefined, creds.server),
    addedAt,
    lastUsedAt: finite(v.lastUsedAt) ? v.lastUsedAt : addedAt,
  };
}

/**
 * Entrada da conta do build, gravada sem senha: só vale se o build atual ainda tem essa conta
 * (mesmo servidor + usuário); a senha vem dele.
 */
function readBuildAccount(value: unknown, build: Credentials | null): SavedAccount | null {
  if (!build || !isRecord(value)) return null;
  const v = value;
  if (typeof v.server !== 'string' || typeof v.username !== 'string') return null;
  const creds = normalizeCredentials(build);
  const id = accountKey(creds);
  if (accountKey({ server: v.server, username: v.username.trim() }) !== id) return null;
  const addedAt = finite(v.addedAt) ? v.addedAt : 0;
  return {
    ...creds,
    id,
    name: cleanName(typeof v.name === 'string' ? v.name : undefined, creds.server),
    addedAt,
    lastUsedAt: finite(v.lastUsedAt) ? v.lastUsedAt : addedAt,
    fromBuild: true,
  };
}

function byRecent(a: SavedAccount, b: SavedAccount): number {
  return b.lastUsedAt - a.lastUsedAt;
}

/**
 * Lê o arquivo sem confiar no formato: descarta entradas ruins e ids repetidos. `build`: conta do
 * `.env.local`, que completa a entrada gravada sem senha. Uma entrada antiga com a mesma conta e a
 * mesma senha do build vira "do build" (a senha sai do armazenamento na próxima gravação).
 */
export function readAccountsFile(value: unknown, build: Credentials | null = null): AccountsFile {
  if (!isRecord(value) || value.v !== FILE_VERSION || !Array.isArray(value.accounts)) {
    return EMPTY_ACCOUNTS;
  }
  const buildCreds = build ? normalizeCredentials(build) : null;
  const seen = new Set<string>();
  const accounts: SavedAccount[] = [];
  for (const raw of value.accounts as unknown[]) {
    let account =
      isRecord(raw) && raw.fromBuild === true ? readBuildAccount(raw, build) : readAccount(raw);
    if (
      account &&
      !account.fromBuild &&
      buildCreds &&
      account.id === accountKey(buildCreds) &&
      account.password === buildCreds.password
    ) {
      account = { ...account, fromBuild: true };
    }
    if (!account || seen.has(account.id)) continue;
    seen.add(account.id);
    accounts.push(account);
  }
  accounts.sort(byRecent);
  const activeId =
    typeof value.activeId === 'string' && seen.has(value.activeId) ? value.activeId : null;
  return { activeId, accounts };
}

function parse(raw: string | null | undefined): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

/** O que vai para o `localStorage`: a conta do build vai sem senha. */
function storedAccount(a: SavedAccount): Record<string, unknown> {
  if (!a.fromBuild) return { ...a };
  return {
    id: a.id,
    name: a.name,
    server: a.server,
    username: a.username,
    addedAt: a.addedAt,
    lastUsedAt: a.lastUsedAt,
    fromBuild: true,
  };
}

/**
 * Grava as listas. Gravou: a conta única antiga (`iptv.credentials.v1`) sai, se ainda existir. Ela
 * já entrou nas listas ao carregar; mantê-la deixaria uma senha órfã (ex.: a 1ª gravação falhou
 * por falta de espaço e a lista foi removida depois).
 */
export function saveAccountsFile(
  file: AccountsFile,
  store: Storage | undefined = storage(),
): boolean {
  if (!store) return false;
  try {
    store.setItem(
      ACCOUNTS_KEY,
      JSON.stringify({
        v: FILE_VERSION,
        activeId: file.activeId,
        accounts: file.accounts.map(storedAccount),
      }),
    );
  } catch {
    // Sem espaço: segue só em memória nesta sessão.
    return false;
  }
  clearCredentials(store);
  return true;
}

/**
 * Carrega as listas e migra a conta única antiga (`iptv.credentials.v1`): ela entra como lista
 * (ativa, se não houver outra) e a chave antiga só sai depois que a nova foi gravada. `build`:
 * conta do `.env.local`, que entra sozinha só na primeira abertura (nada gravado ainda). Remover
 * a lista depois a tira de vez.
 */
export function loadAccountsFile(
  store: Storage | undefined = storage(),
  now: number = Date.now(),
  build: Credentials | null = null,
): AccountsFile {
  const current = parse(store?.getItem(ACCOUNTS_KEY));
  let file = current === undefined ? EMPTY_ACCOUNTS : readAccountsFile(current, build);
  const legacy = loadCredentials(store);
  if (legacy) {
    const id = accountKey(legacy);
    if (!file.accounts.some((a) => a.id === id)) {
      const upserted = upsertAccount(file, legacy, undefined, now).file;
      file = { ...upserted, activeId: file.activeId ?? id };
    }
  } else if (current === undefined && build) {
    const seeded = upsertAccount(EMPTY_ACCOUNTS, build, undefined, now);
    file = {
      activeId: seeded.id,
      accounts: seeded.file.accounts.map((a) => ({ ...a, fromBuild: true as const })),
    };
  }
  // Grava: apaga a chave antiga (se gravou) e marca que já abriu (a do build não volta sozinha).
  if (legacy || (current === undefined && file.accounts.length > 0)) saveAccountsFile(file, store);
  return file;
}

/**
 * Adiciona (ou atualiza, se servidor+usuário já existem) e deixa ativa. Atualizar troca a senha e,
 * se veio um nome, o nome; o histórico continua porque o id não muda.
 */
export function upsertAccount(
  file: AccountsFile,
  input: Credentials,
  name: string | undefined,
  now: number,
): { file: AccountsFile; id: string } {
  const creds = normalizeCredentials(input);
  const id = accountKey(creds);
  const previous = file.accounts.find((a) => a.id === id);
  const wantsName = (name ?? '').trim() !== '';
  const account: SavedAccount = {
    ...creds,
    id,
    name: wantsName || !previous ? cleanName(name, creds.server) : previous.name,
    addedAt: previous?.addedAt ?? now,
    lastUsedAt: now,
  };
  return {
    id,
    file: { activeId: id, accounts: [account, ...file.accounts.filter((a) => a.id !== id)] },
  };
}

/** Troca a lista ativa (id desconhecido: nada muda). */
export function activateAccount(file: AccountsFile, id: string, now: number): AccountsFile {
  const target = file.accounts.find((a) => a.id === id);
  if (!target) return file;
  return {
    activeId: id,
    accounts: [{ ...target, lastUsedAt: now }, ...file.accounts.filter((a) => a.id !== id)],
  };
}

export function renameAccount(file: AccountsFile, id: string, name: string): AccountsFile {
  if (!file.accounts.some((a) => a.id === id)) return file;
  return {
    ...file,
    accounts: file.accounts.map((a) =>
      a.id === id ? { ...a, name: cleanName(name, a.server) } : a,
    ),
  };
}

/** Remove; se era a ativa, a ativa passa a ser a usada mais recentemente (ou nenhuma). */
export function removeAccount(file: AccountsFile, id: string): AccountsFile {
  if (!file.accounts.some((a) => a.id === id)) return file;
  const accounts = file.accounts.filter((a) => a.id !== id);
  const activeId = file.activeId === id ? (accounts[0]?.id ?? null) : file.activeId;
  return { activeId, accounts };
}
