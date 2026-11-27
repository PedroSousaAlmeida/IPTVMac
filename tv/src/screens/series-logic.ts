import type { Episode } from '../api';
import { resumePosition, type Progress } from '../data';

/** "T1 E3": curto para caber no botão e na barra do player. */
export function episodeCode(episode: Pick<Episode, 'season' | 'episode'>): string {
  return `T${episode.season} E${episode.episode}`;
}

export interface NextEpisode {
  index: number;
  /** segundos; 0 = do começo */
  resumeAt: number;
}

/**
 * Qual episódio o botão principal toca:
 * 1. o que está pela metade ("Continuar");
 * 2. senão, o seguinte ao último visto;
 * 3. senão, o primeiro.
 */
export function pickNextEpisode(
  episodes: readonly Episode[],
  inProgress: Progress | null,
  lastWatched: Progress | null,
): NextEpisode | null {
  if (episodes.length === 0) return null;
  if (inProgress?.kind === 'episode') {
    const index = episodes.findIndex((e) => e.id === inProgress.id);
    if (index >= 0) return { index, resumeAt: resumePosition(inProgress) };
  }
  if (lastWatched?.kind === 'episode') {
    const index = episodes.findIndex((e) => e.id === lastWatched.id);
    if (index >= 0) {
      if (lastWatched.watched) {
        return index + 1 < episodes.length
          ? { index: index + 1, resumeAt: 0 }
          : { index, resumeAt: 0 };
      }
      return { index, resumeAt: resumePosition(lastWatched) };
    }
  }
  return { index: 0, resumeAt: 0 };
}
