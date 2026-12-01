import type { MediaKind } from '../api/types';
import { CatalogStore, catalogCacheKey, type CatalogItemOf } from './catalog-store';
import { DetailsStore } from './details-store';
import { EpgStore } from './epg-store';
import { appStore, type KeyValueStore } from './kv-store';
import { SessionStore, type SessionDeps } from './session-store';
import { UserDataStore } from './user-data-store';

export interface AppData {
  session: SessionStore;
  catalogs: { [K in MediaKind]: CatalogStore<K> };
  details: DetailsStore;
  epg: EpgStore;
  userData: UserDataStore;
  /**
   * Tira a lista da TV e apaga o cache de catálogos dela. Com `deleteHistory`, apaga também
   * histórico, favoritos e "continuar assistindo"; sem, ficam guardados (adicionar a mesma
   * lista de novo traz tudo de volta).
   */
  removeAccount: (id: string, options: { deleteHistory: boolean }) => Promise<void>;
}

const MEDIA_KINDS: readonly MediaKind[] = ['movie', 'series', 'live'];

/** Liga as peças: trocar de conta troca catálogo, detalhes, guia e histórico juntos. */
export function createAppData(kv: KeyValueStore, sessionDeps?: SessionDeps): AppData {
  const session = new SessionStore(sessionDeps);
  const catalogs = {
    movie: new CatalogStore('movie', kv),
    series: new CatalogStore('series', kv),
    live: new CatalogStore('live', kv),
  };
  const details = new DetailsStore();
  const epg = new EpgStore();
  const userData = new UserDataStore(kv);

  const sync = (): void => {
    const { accountKey } = session.getSnapshot();
    const client = session.client();
    catalogs.movie.setAccount(accountKey, client);
    catalogs.series.setAccount(accountKey, client);
    catalogs.live.setAccount(accountKey, client);
    details.setClient(client);
    epg.setClient(client);
    void userData.setAccount(accountKey);
  };
  sync();
  session.subscribe(sync);

  // Catálogo que falha ao atualizar dispara a consulta leve do failover (limitada a 1x/20 s).
  for (const kind of MEDIA_KINDS) {
    const store = catalogs[kind];
    let hadError = false;
    store.subscribe(() => {
      const hasError = store.getSnapshot().error !== undefined;
      if (hasError && !hadError) session.reportFailure();
      hadError = hasError;
    });
  }

  const removeAccount = async (
    id: string,
    { deleteHistory }: { deleteHistory: boolean },
  ): Promise<void> => {
    // Antes de trocar: descarta a gravação pendente desta lista (síncrono até o primeiro await).
    const history = deleteHistory ? userData.deleteAccount(id) : Promise.resolve();
    session.removeAccount(id);
    await Promise.all([
      history,
      ...MEDIA_KINDS.map((kind) => kv.del(catalogCacheKey(kind, id)).catch(() => undefined)),
    ]);
  };

  return { session, catalogs, details, epg, userData, removeAccount };
}

let instance: AppData | undefined;

/** Instância única do app (IndexedDB + localStorage). */
export function appData(): AppData {
  if (!instance) {
    instance = createAppData(appStore());
    const data = instance;
    // A lista abre na hora com o cache; a conferência (e o failover) roda em background.
    void data.session.checkNow();
    // Grava o histórico pendente quando a TV esconde/fecha o app.
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) void data.userData.flush();
      });
      window.addEventListener('pagehide', () => {
        void data.userData.flush();
      });
    }
  }
  return instance;
}

export type { CatalogItemOf };
