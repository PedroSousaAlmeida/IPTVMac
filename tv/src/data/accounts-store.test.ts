import { describe, expect, it } from 'vitest';
import { accountKey } from './account-key';
import {
  ACCOUNTS_KEY,
  activateAccount,
  cleanName,
  EMPTY_ACCOUNTS,
  loadAccountsFile,
  readAccountsFile,
  removeAccount,
  renameAccount,
  saveAccountsFile,
  upsertAccount,
} from './accounts-store';

// Dados falsos: nenhum servidor real.
const A = { server: 'http://a.exemplo.test:8080/', username: 'ana', password: 'pa' };
const B = { server: 'http://b.exemplo.test', username: 'bia', password: 'pb' };
const LEGACY_KEY = 'iptv.credentials.v1';

/** `full.on = true` simula o armazenamento cheio (setItem lança). */
function memoryStorage(full = { on: false }): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => {
      map.clear();
    },
    getItem: (k) => map.get(k) ?? null,
    key: (i) => Array.from(map.keys())[i] ?? null,
    removeItem: (k) => {
      map.delete(k);
    },
    setItem: (k, v) => {
      if (full.on) throw new Error('QuotaExceededError');
      map.set(k, v);
    },
  };
}

describe('listas guardadas', () => {
  it('migra a conta única antiga como lista ativa, com o mesmo id do histórico', () => {
    const s = memoryStorage();
    s.setItem(LEGACY_KEY, JSON.stringify(A));
    const file = loadAccountsFile(s, 500);
    expect(file.accounts).toHaveLength(1);
    const [only] = file.accounts;
    expect(only).toMatchObject({
      server: 'http://a.exemplo.test:8080',
      username: 'ana',
      password: 'pa',
      name: 'a.exemplo.test:8080',
      addedAt: 500,
    });
    // Mesmo hash de antes (user:<id>, catalog:*:<id>): histórico e favoritos continuam.
    expect(only?.id).toBe(accountKey(A));
    expect(file.activeId).toBe(only?.id);
    expect(s.getItem(LEGACY_KEY)).toBeNull();
    expect(loadAccountsFile(s, 900)).toEqual(file);
  });

  it('não apaga a conta antiga se não conseguiu gravar a nova', () => {
    const full = { on: false };
    const s = memoryStorage(full);
    s.setItem(LEGACY_KEY, JSON.stringify(A));
    full.on = true;
    expect(loadAccountsFile(s, 1).accounts).toHaveLength(1);
    expect(s.getItem(LEGACY_KEY)).not.toBeNull();
  });

  it('sem nada guardado: vazio', () => {
    expect(loadAccountsFile(memoryStorage(), 1)).toEqual(EMPTY_ACCOUNTS);
  });

  it('adiciona, atualiza a mesma conta sem duplicar e troca', () => {
    let { file } = upsertAccount(EMPTY_ACCOUNTS, A, 'Casa', 1);
    ({ file } = upsertAccount(file, B, '', 2));
    expect(file.accounts.map((a) => a.name)).toEqual(['b.exemplo.test', 'Casa']);
    expect(file.activeId).toBe(accountKey(B));

    // Mesma conta com senha nova e sem nome: troca a senha, mantém nome e data de entrada.
    const again = upsertAccount(file, { ...A, password: 'nova' }, undefined, 3);
    expect(again.file.accounts).toHaveLength(2);
    expect(again.file.accounts[0]).toMatchObject({
      name: 'Casa',
      password: 'nova',
      addedAt: 1,
      lastUsedAt: 3,
    });

    const switched = activateAccount(again.file, accountKey(B), 4);
    expect(switched.activeId).toBe(accountKey(B));
    expect(switched.accounts[0]?.id).toBe(accountKey(B));
    expect(activateAccount(switched, 'desconhecida', 5)).toBe(switched);
  });

  it('renomeia (limpa espaços, limita o tamanho, vazio vira o host)', () => {
    const { file, id } = upsertAccount(EMPTY_ACCOUNTS, A, 'Casa', 1);
    expect(renameAccount(file, id, '  Sala   da TV ').accounts[0]?.name).toBe('Sala da TV');
    expect(renameAccount(file, id, '   ').accounts[0]?.name).toBe('a.exemplo.test:8080');
    expect(cleanName('x'.repeat(80), A.server)).toHaveLength(40);
  });

  it('remove: a ativa passa para a usada mais recentemente', () => {
    let { file } = upsertAccount(EMPTY_ACCOUNTS, A, 'A', 1);
    ({ file } = upsertAccount(file, B, 'B', 2));
    const c = { server: 'http://c.exemplo.test', username: 'cy', password: 'pc' };
    ({ file } = upsertAccount(file, c, 'C', 3));
    file = activateAccount(file, accountKey(A), 4); // ordem: A, C, B
    const removed = removeAccount(file, accountKey(A));
    expect(removed.activeId).toBe(accountKey(c));
    expect(removed.accounts.map((a) => a.name)).toEqual(['C', 'B']);
    // Remover outra que não a ativa não muda a ativa.
    expect(removeAccount(removed, accountKey(B)).activeId).toBe(accountKey(c));
    // A última: nenhuma ativa.
    expect(removeAccount(removeAccount(removed, accountKey(B)), accountKey(c))).toEqual(
      EMPTY_ACCOUNTS,
    );
  });

  it('grava e lê de volta; descarta lixo, repetidos e ativa inexistente', () => {
    const s = memoryStorage();
    const { file } = upsertAccount(EMPTY_ACCOUNTS, A, 'Casa', 1);
    expect(saveAccountsFile(file, s)).toBe(true);
    expect(loadAccountsFile(s, 2)).toEqual(file);

    const messy = {
      v: 1,
      activeId: 'sumiu',
      accounts: [
        { ...A, name: 'Um', lastUsedAt: 1 },
        { ...A, name: 'Repetida', lastUsedAt: 9 },
        { server: 'ftp://x', username: 'u', password: 'p' },
        'lixo',
        { ...B, name: 42, lastUsedAt: 5 },
      ],
    };
    const read = readAccountsFile(messy);
    expect(read.activeId).toBeNull();
    expect(read.accounts.map((a) => a.name)).toEqual(['b.exemplo.test', 'Um']);
    expect(readAccountsFile({ v: 2, accounts: [] })).toEqual(EMPTY_ACCOUNTS);

    s.setItem(ACCOUNTS_KEY, '{nao json');
    expect(loadAccountsFile(s, 3)).toEqual(EMPTY_ACCOUNTS);
    expect(saveAccountsFile(file, memoryStorage({ on: true }))).toBe(false);
  });
});
