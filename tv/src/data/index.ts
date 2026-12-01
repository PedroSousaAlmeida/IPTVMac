export { appData, createAppData, type AppData } from './app-data';
export * from './hooks';
export {
  filterCatalog,
  normalizeSearch,
  countByCategory,
  type CatalogSort,
  type FilterOptions,
} from './search';
export {
  shouldResume,
  resumePosition,
  WATCHED_THRESHOLD,
  MIN_RESUME_SECONDS,
  type Progress,
  type ProgressKind,
  type FavoriteKind,
  type ShelfKind,
  type SaveProgressInput,
} from './user-data-store';
export type { CatalogState, CatalogItemOf } from './catalog-store';
export type { AccountSummary } from './session-store';
export {
  alternativeStreamUrl,
  episodeLookup,
  movieLookup,
  type AlternativeHit,
  type MediaLookup,
} from './alternative-finder';
export { outageText, type OutageKind } from './failover';
export type { NowNext } from './epg-store';

import type { LiveChannel, MovieInfo, SeriesInfo } from '../api/types';
import type { AlternativeHit, MediaLookup } from './alternative-finder';
import { appData } from './app-data';
import type { NowNext } from './epg-store';
import type {
  FavoriteKind,
  Progress,
  ProgressKind,
  SaveProgressInput,
  ShelfKind,
} from './user-data-store';

// Funções soltas (fora do React) que delegam para a instância do app.
export const findAlternative = (
  lookup: MediaLookup,
  options?: { exclude?: readonly string[]; signal?: AbortSignal },
): Promise<AlternativeHit | null> => appData().findAlternative(lookup, options);
export const otherListCount = (exclude?: readonly string[]): number =>
  appData().otherListCount(exclude);
export const getMovieInfo = (id: number): Promise<MovieInfo> => appData().details.getMovieInfo(id);
export const getSeriesInfo = (id: number): Promise<SeriesInfo> =>
  appData().details.getSeriesInfo(id);
export const getShortEpg = (
  channel: LiveChannel | number,
  signal?: AbortSignal,
): Promise<NowNext> => appData().epg.getShortEpg(channel, signal);
export const peekShortEpg = (channelId: number): NowNext | undefined =>
  appData().epg.peek(channelId);
export const getProgress = (kind: ProgressKind, id: number): Progress | null =>
  appData().userData.getProgress(kind, id);
export const saveProgress = (input: SaveProgressInput): void => {
  appData().userData.saveProgress(input);
};
export const setWatched = (
  input: Omit<SaveProgressInput, 'position' | 'duration'>,
  watched: boolean,
): void => {
  appData().userData.setWatched(input, watched);
};
export const flushUserData = (): Promise<void> => appData().userData.flush();
export const toggleFavorite = (kind: FavoriteKind, id: number): void => {
  appData().userData.toggleFavorite(kind, id);
};
export const isFavorite = (kind: FavoriteKind, id: number): boolean =>
  appData().userData.isFavorite(kind, id);
export const removeFromRecent = (kind: ShelfKind, id: number): void => {
  appData().userData.removeFromRecent(kind, id);
};
export const setLastChannel = (id: number | null): void => {
  appData().userData.setLastChannel(id);
};
