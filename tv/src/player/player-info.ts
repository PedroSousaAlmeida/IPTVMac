import type { Episode, Movie, Series } from '../api';
import { episodeCode } from '../screens/series-logic';
import type { PlayerInfo } from './player-adapter';

/**
 * Infos do filme para a tela de pausa da mpv: ano/sinopse quando quem abre tem o `get_vod_info`,
 * e a nota (do `get_vod_info` ou do catálogo).
 */
export function movieInfo(
  movie: Movie,
  details?: { year?: number; rating?: number; plot?: string },
): PlayerInfo {
  const info: PlayerInfo = {};
  if (details?.year !== undefined) info.year = details.year;
  const rating = details?.rating ?? movie.rating;
  if (rating !== undefined) info.rating = rating;
  if (details?.plot) info.plot = details.plot;
  return info;
}

/** Infos do episódio: ano da série, nota (do episódio ou da série), sinopse e "S01E02 · nome". */
export function episodeInfo(series: Series, episode: Episode): PlayerInfo {
  const info: PlayerInfo = {};
  const label = [episodeCode(episode), episode.title].filter((p) => p.trim() !== '').join(' · ');
  if (label) info.episode = label;
  if (series.year !== undefined) info.year = series.year;
  const rating = episode.rating ?? series.rating;
  if (rating !== undefined) info.rating = rating;
  const plot = episode.plot ?? series.plot;
  if (plot) info.plot = plot;
  return info;
}
