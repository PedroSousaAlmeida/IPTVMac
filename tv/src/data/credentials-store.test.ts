import { describe, expect, it } from 'vitest';
import { accountKey } from './account-key';
import {
  clearCredentials,
  envCredentials,
  loadCredentials,
  saveCredentials,
} from './credentials-store';

function memoryStorage(): Storage {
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
      map.set(k, v);
    },
  };
}

describe('credenciais', () => {
  it('salva, lê e apaga (servidor normalizado)', () => {
    const s = memoryStorage();
    expect(loadCredentials(s)).toBeNull();
    saveCredentials({ server: 'http://a.test:80/', username: ' u ', password: 'p' }, s);
    expect(loadCredentials(s)).toEqual({
      server: 'http://a.test:80',
      username: 'u',
      password: 'p',
    });
    clearCredentials(s);
    expect(loadCredentials(s)).toBeNull();
  });

  it('ignora conteúdo corrompido', () => {
    const s = memoryStorage();
    s.setItem('iptv.credentials.v1', '{nao json');
    expect(loadCredentials(s)).toBeNull();
    s.setItem(
      'iptv.credentials.v1',
      JSON.stringify({ server: 'ftp://x', username: 'u', password: 'p' }),
    );
    expect(loadCredentials(s)).toBeNull();
  });

  it('lê do .env.local só quando completo', () => {
    const base = { BASE_URL: './', MODE: 'test', DEV: false, PROD: true, SSR: false };
    expect(envCredentials({ ...base })).toBeNull();
    expect(
      envCredentials({
        ...base,
        VITE_XTREAM_SERVER: 'http://a.test/',
        VITE_XTREAM_USERNAME: 'u',
        VITE_XTREAM_PASSWORD: 'p',
      }),
    ).toEqual({ server: 'http://a.test', username: 'u', password: 'p' });
  });

  it('accountKey separa por servidor e usuário, sem depender da senha', () => {
    const a = accountKey({ server: 'http://A.test/', username: 'u' });
    expect(a).toBe(accountKey({ server: 'http://a.test', username: 'u' }));
    expect(a).not.toBe(accountKey({ server: 'http://a.test', username: 'v' }));
    expect(a).not.toContain('u');
  });
});
