import { createStore, del, get, set, type UseStore } from 'idb-keyval';

/** Chave-valor assíncrono. IndexedDB na TV/navegador; memória nos testes ou se o IDB falhar. */
export interface KeyValueStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
}

export function createMemoryStore(): KeyValueStore & { readonly data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: (key) => Promise.resolve(data.get(key)),
    set: (key, value) => {
      // Clona como o IndexedDB faria (estruturas simples: JSON basta).
      data.set(key, JSON.parse(JSON.stringify(value)) as unknown);
      return Promise.resolve();
    },
    del: (key) => {
      data.delete(key);
      return Promise.resolve();
    },
  };
}

export function createIdbStore(dbName = 'iptv-tv', storeName = 'kv'): KeyValueStore {
  let store: UseStore | undefined;
  const fallback = createMemoryStore();
  const idb = (): UseStore | undefined => {
    if (typeof indexedDB === 'undefined') return undefined;
    store ??= createStore(dbName, storeName);
    return store;
  };
  return {
    async get(key) {
      const s = idb();
      if (!s) return fallback.get(key);
      try {
        return (await get<unknown>(key, s)) ?? undefined;
      } catch {
        return fallback.get(key);
      }
    },
    async set(key, value) {
      const s = idb();
      if (!s) return fallback.set(key, value);
      try {
        await set(key, value, s);
      } catch {
        // Cota cheia ou IDB indisponível: segue só em memória nesta sessão.
        await fallback.set(key, value);
      }
    },
    async del(key) {
      // O IndexedDB executa as transações na ordem em que são criadas: chamar o `del` dele antes
      // de qualquer `await` garante que um `set` pedido antes nunca termine depois dele.
      const s = idb();
      const pending = s ? del(key, s) : undefined;
      await fallback.del(key);
      if (!pending) return;
      try {
        await pending;
      } catch {
        // nada a fazer
      }
    },
  };
}

let shared: KeyValueStore | undefined;

/** Instância do app (IndexedDB). Testes passam a própria. */
export function appStore(): KeyValueStore {
  shared ??= createIdbStore();
  return shared;
}
