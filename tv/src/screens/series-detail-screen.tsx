import { memo, useMemo, useState } from 'react';
import type { Episode, Series, SeriesInfo } from '../api';
import {
  getSeriesInfo,
  resumePosition,
  toggleFavorite,
  useContinueWatching,
  useFavorites,
  useLastEpisode,
  useProgress,
} from '../data';
import { Backdrop } from '../ui/backdrop';
import { formatDuration, formatRating, fraction } from '../ui/format';
import { moveInList } from '../ui/grid-nav';
import { useRemoteKeys } from '../ui/key-dispatcher';
import { KeyHints } from '../ui/key-hints';
import { LazyImage } from '../ui/lazy-image';
import { StatusMessage } from '../ui/status-message';
import { TvButton } from '../ui/tv-button';
import { VirtualGrid } from '../ui/virtual-grid';
import { episodeCode, pickNextEpisode } from './series-logic';
import { useAsync } from './use-async';

interface SeriesDetailScreenProps {
  series: Series;
  active: boolean;
  /** Toca `episodes[index]`; a lista inteira vai junto para o "próximo episódio". */
  onPlay: (series: Series, episodes: readonly Episode[], index: number, startAt: number) => void;
  onClose: () => void;
}

type Zone = 'actions' | 'seasons' | 'episodes';
type ActionId = 'primary' | 'restart' | 'favorite' | 'retry';

const EPISODE_ROW = 156;
const LIST_HEIGHT = 780;

/** Série: informações à esquerda; temporadas e episódios (lista virtual) à direita. */
export function SeriesDetailScreen({ series, active, onPlay, onClose }: SeriesDetailScreenProps) {
  const [attempt, setAttempt] = useState(0);
  const info = useAsync(() => getSeriesInfo(series.id), `series:${series.id}`, attempt);
  const favorites = useFavorites('series');
  const favorite = favorites.set.has(series.id);
  const continueEntry = useContinueWatching('series').find((e) => e.item.id === series.id);
  const lastEpisode = useLastEpisode(series.id);

  const value: SeriesInfo | undefined = info.status === 'ready' ? info.value : undefined;
  const episodes = useMemo(() => value?.episodes ?? [], [value]);
  const seasons = useMemo(() => value?.seasons ?? [], [value]);

  const next = useMemo(
    () => pickNextEpisode(episodes, continueEntry?.progress ?? null, lastEpisode),
    [episodes, continueEntry, lastEpisode],
  );
  const nextEpisode = next ? episodes[next.index] : undefined;

  const [zone, setZone] = useState<Zone>('actions');
  const [actionIndex, setActionIndex] = useState(0);
  const [seasonPick, setSeasonPick] = useState<number | null>(null);
  // O índice vale só para a temporada em que foi escolhido: se a temporada padrão mudar (terminou
  // a última da temporada no player), começa do primeiro episódio da nova.
  const [episodeFocus, setEpisodeFocus] = useState<{ season: number | null; index: number }>({
    season: null,
    index: 0,
  });

  // Temporada inicial: a do episódio a continuar.
  const defaultSeason = nextEpisode?.season ?? seasons[0]?.number ?? 1;
  const seasonNumber = seasonPick ?? defaultSeason;
  const seasonIndex = Math.max(
    0,
    seasons.findIndex((s) => s.number === seasonNumber),
  );
  const seasonEpisodes = useMemo(
    () => episodes.filter((e) => e.season === seasonNumber),
    [episodes, seasonNumber],
  );
  const episodeIndex = episodeFocus.season === seasonNumber ? episodeFocus.index : 0;
  const setEpisodeIndex = (index: number) => {
    setEpisodeFocus({ season: seasonNumber, index });
  };
  const safeEpisode = Math.min(episodeIndex, Math.max(0, seasonEpisodes.length - 1));

  const actions: { id: ActionId; label: string; icon?: string; primary?: boolean }[] = [];
  if (nextEpisode && next) {
    actions.push({
      id: 'primary',
      label:
        next.resumeAt > 0
          ? `Continuar ${episodeCode(nextEpisode)} de ${formatDuration(next.resumeAt)}`
          : `Assistir ${episodeCode(nextEpisode)}`,
      icon: '▶',
      primary: true,
    });
    if (next.resumeAt > 0) actions.push({ id: 'restart', label: 'Do início' });
  }
  actions.push({
    id: 'favorite',
    label: favorite ? 'Favorito' : 'Favoritar',
    icon: favorite ? '♥' : '♡',
  });
  if (info.status === 'error') actions.push({ id: 'retry', label: 'Tentar de novo' });
  const safeAction = Math.min(actionIndex, actions.length - 1);

  const playEpisode = (episode: Episode | undefined, startAt: number) => {
    if (!episode) return;
    const index = episodes.indexOf(episode);
    if (index >= 0) onPlay(series, episodes, index, startAt);
  };

  const runAction = (id: ActionId) => {
    switch (id) {
      case 'primary':
        playEpisode(nextEpisode, next?.resumeAt ?? 0);
        break;
      case 'restart':
        playEpisode(nextEpisode, 0);
        break;
      case 'favorite':
        toggleFavorite('series', series.id);
        break;
      case 'retry':
        setAttempt((a) => a + 1);
        break;
    }
  };

  const pickSeason = (index: number) => {
    const season = seasons[index];
    if (!season) return;
    setSeasonPick(season.number);
    setEpisodeFocus({ season: season.number, index: 0 });
  };

  useRemoteKeys((key) => {
    if (key.action === 'back') {
      if (zone === 'actions') onClose();
      else setZone('actions');
      return true;
    }
    if (key.action === 'yellow') {
      toggleFavorite('series', series.id);
      return true;
    }
    switch (zone) {
      case 'actions': {
        if (key.action === 'up' || key.action === 'down') {
          const move = moveInList(safeAction, actions.length, key.action);
          if ('index' in move) setActionIndex(move.index);
        } else if (key.action === 'right') {
          if (seasonEpisodes.length > 0) setZone('episodes');
        } else if (key.action === 'ok') {
          const action = actions[safeAction];
          if (action) runAction(action.id);
        } else if (key.action === 'play' || key.action === 'playPause') {
          runAction('primary');
        }
        return true;
      }
      case 'seasons': {
        if (key.action === 'left' || key.action === 'right') {
          const move = moveInList(seasonIndex, seasons.length, key.action, 'horizontal');
          if ('index' in move) pickSeason(move.index);
          else if (move.edge === 'left') setZone('actions');
        } else if (key.action === 'down' || key.action === 'ok') {
          if (seasonEpisodes.length > 0) setZone('episodes');
        }
        return true;
      }
      case 'episodes': {
        if (key.action === 'up' || key.action === 'down') {
          const move = moveInList(safeEpisode, seasonEpisodes.length, key.action);
          if ('index' in move) setEpisodeIndex(move.index);
          else if (move.edge === 'up' && seasons.length > 1) setZone('seasons');
        } else if (key.action === 'channelUp' || key.action === 'channelDown') {
          const step = key.action === 'channelDown' ? 4 : -4;
          setEpisodeIndex(Math.min(Math.max(0, safeEpisode + step), seasonEpisodes.length - 1));
        } else if (key.action === 'left') {
          setZone('actions');
        } else if (key.action === 'ok' || key.action === 'play' || key.action === 'playPause') {
          const episode = seasonEpisodes[safeEpisode];
          if (episode) playEpisode(episode, -1); // -1: retoma do progresso salvo, se houver
        }
        return true;
      }
    }
  }, active);

  const details = value?.info;
  const rating = details?.rating ?? series.rating;
  const plot = details?.plot ?? series.plot;

  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: 1920,
        height: 1080,
        background: 'var(--velvet)',
      }}
    >
      <Backdrop src={details?.backdropUrl ?? series.backdropUrl ?? series.posterUrl} />
      <div
        className="tv-row"
        style={{ position: 'relative', alignItems: 'flex-start', padding: '96px 72px 0' }}
      >
        <div className="tv-col" style={{ width: 640, marginRight: 64, flex: '0 0 auto' }}>
          <div className="tv-row" style={{ alignItems: 'flex-end', marginBottom: 28 }}>
            <div
              style={{
                position: 'relative',
                width: 200,
                height: 300,
                borderRadius: 10,
                overflow: 'hidden',
                background: 'var(--velvet-raised)',
                marginRight: 32,
                flex: '0 0 auto',
              }}
            >
              <LazyImage
                src={series.posterUrl ?? details?.coverUrl}
                fallback={series.name}
                delayMs={0}
              />
            </div>
            <div className="tv-col tv-fill">
              <div className="tv-eyebrow">Série</div>
              <div className="tv-meta" style={{ marginTop: 12 }}>
                {rating !== undefined && rating > 0 && (
                  <span className="tv-rating">★ {formatRating(rating)}</span>
                )}
                {(details?.year ?? series.year) !== undefined && (
                  <span>{details?.year ?? series.year}</span>
                )}
                {seasons.length > 0 && (
                  <span>
                    {seasons.length} {seasons.length === 1 ? 'temporada' : 'temporadas'}
                  </span>
                )}
              </div>
            </div>
          </div>
          <h1 className="tv-display tv-clamp-2" style={{ fontSize: 56, marginBottom: 20 }}>
            {series.name}
          </h1>
          {plot && (
            <p style={{ fontSize: 26, lineHeight: 1.45, margin: '0 0 28px' }}>
              <span className="tv-clamp-2" style={{ WebkitLineClamp: 4 }}>
                {plot}
              </span>
            </p>
          )}
          <div className="tv-col" style={{ alignItems: 'flex-start' }}>
            {actions.map((action, index) => (
              <div key={action.id} style={{ marginBottom: 20 }}>
                <TvButton
                  label={action.label}
                  {...(action.icon ? { icon: action.icon } : {})}
                  primary={action.primary === true}
                  focused={active && zone === 'actions' && index === safeAction}
                  onClick={() => {
                    setActionIndex(index);
                    runAction(action.id);
                  }}
                />
              </div>
            ))}
          </div>
        </div>

        <div className="tv-col tv-fill">
          {info.status === 'loading' && <StatusMessage loading title="Carregando episódios…" />}
          {info.status === 'error' && (
            <StatusMessage
              error
              title="Não foi possível carregar os episódios"
              text={info.message}
            />
          )}
          {info.status === 'ready' && episodes.length === 0 && (
            <StatusMessage
              title="Sem episódios"
              text="O servidor não tem episódios para esta série."
            />
          )}
          {episodes.length > 0 && (
            <>
              <div className="tv-tabs" style={{ height: 88, overflow: 'hidden', marginBottom: 12 }}>
                {seasonWindow(seasons.length, seasonIndex).map((i) => {
                  const season = seasons[i];
                  if (!season) return null;
                  const classes = ['tv-tab'];
                  if (i === seasonIndex) classes.push('is-selected');
                  if (active && zone === 'seasons' && i === seasonIndex) classes.push('is-focused');
                  return (
                    <div
                      key={season.number}
                      className={classes.join(' ')}
                      style={{ fontSize: 30 }}
                      onClick={() => {
                        pickSeason(i);
                      }}
                    >
                      {season.name}
                    </div>
                  );
                })}
              </div>
              <VirtualGrid
                itemCount={seasonEpisodes.length}
                columns={1}
                rowHeight={EPISODE_ROW}
                height={LIST_HEIGHT}
                anchorRow={2}
                paddingTop={6}
                focusIndex={safeEpisode}
                itemKey={(i) => seasonEpisodes[i]?.id ?? i}
                renderItem={(i) => {
                  const episode = seasonEpisodes[i];
                  if (!episode) return null;
                  return (
                    <EpisodeRow
                      episode={episode}
                      focused={active && zone === 'episodes' && i === safeEpisode}
                    />
                  );
                }}
              />
            </>
          )}
        </div>
      </div>

      <div style={{ position: 'absolute', left: 72, bottom: 36 }}>
        <KeyHints
          hints={[
            { key: 'arrows', label: 'Escolher' },
            { key: 'ok', label: zone === 'episodes' ? 'Assistir episódio' : 'Confirmar' },
            { key: 'yellow', label: 'Favoritar' },
            { key: 'back', label: 'Voltar' },
          ]}
        />
      </div>
    </div>
  );
}

/** Mostra até 6 temporadas em volta da escolhida (séries longas não estouram a linha). */
function seasonWindow(count: number, selected: number): number[] {
  const size = 6;
  const start = Math.max(0, Math.min(selected - 2, count - size));
  const out: number[] = [];
  for (let i = start; i < Math.min(count, start + size); i++) out.push(i);
  return out;
}

const EpisodeRow = memo(function EpisodeRow({
  episode,
  focused,
}: {
  episode: Episode;
  focused: boolean;
}) {
  const progress = useProgress('episode', episode.id);
  const resume = resumePosition(progress);
  const part = progress && !progress.watched ? fraction(progress.position, progress.duration) : 0;
  return (
    <div
      className="tv-row"
      style={{
        height: EPISODE_ROW - 16,
        padding: '0 20px',
        borderRadius: 10,
        background: focused ? 'var(--tungsten)' : 'rgba(38, 22, 29, 0.85)',
        color: focused ? 'var(--on-tungsten)' : 'var(--screen)',
        transform: focused ? 'scale(1.02)' : undefined,
        transition: 'transform 120ms ease-out',
      }}
    >
      <div
        style={{
          position: 'relative',
          width: 192,
          height: 108,
          borderRadius: 6,
          overflow: 'hidden',
          background: 'var(--velvet-high)',
          marginRight: 24,
          flex: '0 0 auto',
        }}
      >
        <LazyImage src={episode.thumbUrl} fallback={`E${episode.episode}`} />
        {part > 0 && (
          <div className="tv-progress">
            <div className="tv-progress-fill" style={{ width: `${Math.round(part * 100)}%` }} />
          </div>
        )}
      </div>
      <div className="tv-col tv-fill">
        <div className="tv-ellipsis" style={{ fontSize: 28, fontWeight: 600 }}>
          <span className="tv-serif">{episode.episode}.</span> {episode.title}
        </div>
        <div className="tv-ellipsis" style={{ fontSize: 22, opacity: 0.8, marginTop: 4 }}>
          {progress?.watched
            ? '✓ Visto'
            : resume > 0
              ? `Parou em ${formatDuration(resume)}`
              : episode.durationSecs
                ? formatDuration(episode.durationSecs)
                : ''}
        </div>
        {episode.plot && (
          <div className="tv-ellipsis" style={{ fontSize: 22, opacity: 0.7, marginTop: 4 }}>
            {episode.plot}
          </div>
        )}
      </div>
    </div>
  );
});
