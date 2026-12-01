import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { AccountInfo, Credentials, MediaKind, Movie, Series } from '../api/types';
import { appData } from './app-data';
import type { CatalogItemOf, CatalogState } from './catalog-store';
import { indexById } from './index-by-id';
import type { FailoverNotice, OutageKind } from './failover';
import type { AccountSummary } from './session-store';
import {
  progressKey,
  selectContinueWatching,
  selectLastEpisode,
  selectRecent,
  type FavoriteKind,
  type Progress,
  type ProgressKind,
  type ShelfKind,
  type UserData,
} from './user-data-store';

export interface UseSession {
  creds: Credentials | null;
  account: AccountInfo | null;
  accountKey: string | null;
  /** Listas guardadas (sem senha), usada mais recentemente primeiro. */
  accounts: readonly AccountSummary[];
  /** Lista ativa, para mostrar o nome/host na tela. */
  activeList: AccountSummary | null;
  /** Valida e guarda como lista (nova ou atualizada) e a deixa ativa. */
  login: (creds: Credentials, signal?: AbortSignal, name?: string) => Promise<AccountInfo>;
  switchAccount: (id: string) => void;
  renameAccount: (id: string, name: string) => void;
  /** Remove a lista; `deleteHistory` apaga também histórico e favoritos dela. */
  removeAccount: (id: string, options: { deleteHistory: boolean }) => Promise<void>;
  refreshAccount: (signal?: AbortSignal) => Promise<AccountInfo | null>;
  /** A escolhida pelo usuário; com failover, a em uso (`activeList`) é outra. */
  preferredId: string | null;
  /** "Lista X indisponível, usando Y" (null fora do failover). */
  failover: FailoverNotice | null;
  autoFailover: boolean;
  returnToPreferred: () => void;
  dismissFailover: () => void;
  setAutoFailover: (on: boolean) => void;
  /** "Nenhuma das suas listas respondeu" / "Sem internet" (null: tudo certo). */
  outage: OutageKind | null;
  /** "Tentar de novo" em andamento. */
  retrying: boolean;
  retryAllLists: () => Promise<void>;
  dismissOutage: () => void;
}

export function useSession(): UseSession {
  const { session, removeAccount } = appData();
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  return useMemo(
    () => ({
      creds: state.creds,
      account: state.account,
      accountKey: state.accountKey,
      accounts: state.accounts,
      activeList: state.activeList,
      login: session.login,
      switchAccount: session.switchAccount,
      renameAccount: session.renameAccount,
      removeAccount,
      refreshAccount: session.refreshAccount,
      preferredId: state.preferredId,
      failover: state.failover,
      autoFailover: state.autoFailover,
      returnToPreferred: session.returnToPreferred,
      dismissFailover: session.dismissFailover,
      setAutoFailover: session.setAutoFailover,
      outage: state.outage,
      retrying: state.retrying,
      retryAllLists: session.retryAllLists,
      dismissOutage: session.dismissOutage,
    }),
    [state, session, removeAccount],
  );
}

export type UseCatalog<K extends MediaKind> = CatalogState<CatalogItemOf<K>> & {
  refresh: () => Promise<void>;
};

/** Catálogo da conta atual; carrega (cache → rede) sozinho ao montar. */
export function useCatalog<K extends MediaKind>(kind: K): UseCatalog<K> {
  const store = appData().catalogs[kind];
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { accountKey } = useSession();
  useEffect(() => {
    store.ensureLoaded();
  }, [store, accountKey]);
  return useMemo(() => ({ ...state, refresh: store.refresh }), [state, store]);
}

function useUserData() {
  const { userData } = appData();
  return useSyncExternalStore(userData.subscribe, userData.getSnapshot);
}

/** Progresso de um filme/episódio, ou null. */
export function useProgress(kind: ProgressKind, id: number): Progress | null {
  const data = useUserData();
  return data.progress[progressKey(kind, id)] ?? null;
}

/** Ids favoritos (mais recente primeiro) + Set para consulta rápida na grade. */
export function useFavorites(kind: FavoriteKind): {
  ids: readonly number[];
  set: ReadonlySet<number>;
} {
  const data = useUserData();
  const ids = data.favorites[kind];
  return useMemo(() => ({ ids, set: new Set(ids) }), [ids]);
}

export interface ShelfEntry<T> {
  item: T;
  progress: Progress;
  /** Série: o episódio do progresso (detalhes via getSeriesInfo). */
  episodeId?: number;
}

type ShelfItem<K extends ShelfKind> = K extends 'movie' ? Movie : Series;

type ShelfSelect = (
  data: Pick<UserData, 'progress' | 'hidden'>,
  kind: ShelfKind,
) => readonly Progress[];

function useShelf<K extends ShelfKind>(kind: K, select: ShelfSelect): ShelfEntry<ShelfItem<K>>[] {
  const data = useUserData();
  const catalog = useCatalog(kind);
  // Só progresso e "escondidos" mexem nas fileiras: favoritar ou trocar de canal não refaz nada.
  const { progress, hidden } = data;
  return useMemo(() => {
    const byId = indexById(catalog.items as readonly ShelfItem<K>[]);
    const out: ShelfEntry<ShelfItem<K>>[] = [];
    for (const p of select({ progress, hidden }, kind)) {
      const itemId = kind === 'movie' ? p.id : p.seriesId;
      const item = itemId === undefined ? undefined : byId.get(itemId);
      // Fora do catálogo (removido do servidor): não aparece.
      if (!item) continue;
      out.push(kind === 'movie' ? { item, progress: p } : { item, progress: p, episodeId: p.id });
    }
    return out;
  }, [progress, hidden, catalog.items, kind, select]);
}

/** Começados e não terminados; série = um item (episódio mais recente). */
export function useContinueWatching<K extends ShelfKind>(kind: K): ShelfEntry<ShelfItem<K>>[] {
  return useShelf(kind, selectContinueWatching);
}

/** Referência estável: uma arrow criada no render invalidaria o memo de `useShelf` a cada tecla. */
const selectRecentDefault: ShelfSelect = (d, k) => selectRecent(d, k);

/** Assistidos recentemente (inclui vistos), mais recente primeiro. */
export function useRecent<K extends ShelfKind>(kind: K): ShelfEntry<ShelfItem<K>>[] {
  return useShelf(kind, selectRecentDefault);
}

/** Último episódio tocado/visto da série (sem filtro de "remover dos recentes" nem limite). */
export function useLastEpisode(seriesId: number): Progress | null {
  const data = useUserData();
  return useMemo(() => selectLastEpisode(data, seriesId), [data, seriesId]);
}

export function useLastChannel(): { lastChannel?: number; recentChannels: readonly number[] } {
  const data = useUserData();
  return useMemo(
    () =>
      data.lastChannel === undefined
        ? { recentChannels: data.recentChannels }
        : { lastChannel: data.lastChannel, recentChannels: data.recentChannels },
    [data.lastChannel, data.recentChannels],
  );
}
