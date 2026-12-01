import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Episode, Movie, MovieInfo, Series } from '@tv/api';
import {
  getMovieInfo,
  getSeriesInfo,
  resumePosition,
  setWatched,
  shouldResume,
  toggleFavorite,
  useFavorites,
  useLastEpisode,
  useProgress,
} from '@tv/data';
import { useAsync } from '@tv/screens/use-async';
import { episodeCode, pickNextEpisode } from '@tv/screens/series-logic';
import { formatDuration, formatRating, formatRuntime, fraction } from '@tv/ui/format';
import { EmptyState } from '../components/common';
import { Icon } from '../components/icon';
import { PosterArt, ProgressStrip } from '../components/poster';

function MetaLine({
  parts,
  rating,
  watched,
}: {
  parts: string[];
  rating?: number;
  watched?: boolean;
}) {
  const items: ReactNode[] = [];
  if (watched) {
    items.push(
      <span key="w" className="pill">
        <Icon name="check" size={12} strokeWidth={2.6} />
        Visto
      </span>,
    );
  }
  if (rating !== undefined && rating > 0) {
    items.push(
      <span key="r" className="rating">
        <Icon name="star" size={12} />
        {formatRating(rating)}
      </span>,
    );
  }
  parts.forEach((part, i) => {
    if (items.length > 0) {
      items.push(
        <span key={`d${i}`} className="dot">
          ·
        </span>,
      );
    }
    items.push(<span key={`p${i}`}>{part}</span>);
  });
  return <div className="meta-line">{items}</div>;
}

function metaParts(info: MovieInfo | undefined): string[] {
  if (!info) return [];
  const parts: string[] = [];
  if (info.year !== undefined) parts.push(String(info.year));
  if (info.durationSecs !== undefined) {
    const runtime = formatRuntime(info.durationSecs);
    if (runtime) parts.push(runtime);
  }
  if (info.genre) parts.push(info.genre);
  return parts;
}

function Backdrop({ info, posterUrl }: { info: MovieInfo | undefined; posterUrl?: string }) {
  const sharp = info?.backdropUrl;
  const blurred = info?.coverUrl ?? posterUrl;
  return (
    <div className="hero-bg">
      {sharp ? (
        <img className="sharp" src={sharp} alt="" decoding="async" />
      ) : blurred ? (
        <img src={blurred} alt="" decoding="async" />
      ) : null}
    </div>
  );
}

function Credits({ info }: { info: MovieInfo | undefined }) {
  if (!info) return null;
  const rows: [string, string | undefined][] = [
    ['Elenco', info.cast],
    ['Direção', info.director],
    ['Gênero', info.genre],
    ['Lançamento', info.releaseDate],
  ];
  const shown = rows.filter((r): r is [string, string] => Boolean(r[1]));
  if (shown.length === 0) return null;
  return (
    <dl className="credits">
      {shown.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function openExternal(url: string): void {
  // O Electron nega a janela e abre no navegador do sistema.
  window.open(url, '_blank', 'noopener');
}

export function MovieDetail({
  movie,
  onPlay,
}: {
  movie: Movie;
  /** `info`: o `get_vod_info` (ano, nota, sinopse) se já chegou, para a tela de pausa da mpv. */
  onPlay: (startAt: number, info?: MovieInfo) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const state = useAsync(() => getMovieInfo(movie.id), `movie:${movie.id}`, attempt);
  const info = state.status === 'ready' ? state.value : undefined;
  const progress = useProgress('movie', movie.id);
  const favorites = useFavorites('movie');
  const favorite = favorites.set.has(movie.id);
  const watched = progress?.watched === true;
  const resumable = progress !== null && shouldResume(progress);
  const poster = info?.coverUrl ?? movie.posterUrl;

  return (
    <div className="detail">
      <section className="hero">
        <Backdrop info={info} posterUrl={movie.posterUrl} />
        <div className="poster">
          <PosterArt url={poster} title={movie.name} sized={false} eager />
        </div>
        <div className="info">
          <h1 className="display">{movie.name}</h1>
          <MetaLine
            parts={metaParts(info)}
            rating={info?.rating ?? movie.rating}
            watched={watched}
          />
          <div className="actions">
            {resumable ? (
              <>
                <button
                  type="button"
                  className="btn primary"
                  autoFocus
                  onClick={() => {
                    onPlay(resumePosition(progress), info);
                  }}
                >
                  <Icon name="play" size={14} />
                  Continuar de {formatDuration(progress.position)}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    onPlay(0, info);
                  }}
                >
                  Assistir do início
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn primary"
                autoFocus
                onClick={() => {
                  onPlay(0, info);
                }}
              >
                <Icon name="play" size={14} />
                Assistir
              </button>
            )}
            {info?.trailerUrl && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  if (info.trailerUrl) openExternal(info.trailerUrl);
                }}
              >
                <Icon name="external" size={14} />
                Trailer
              </button>
            )}
            <button
              type="button"
              className={watched ? 'btn toggled' : 'btn'}
              title={watched ? 'Marcar como não visto' : 'Marcar como visto'}
              onClick={() => {
                setWatched(
                  {
                    kind: 'movie',
                    id: movie.id,
                    title: movie.name,
                    ...(movie.posterUrl ? { posterUrl: movie.posterUrl } : {}),
                  },
                  !watched,
                );
              }}
            >
              <Icon name="check" size={15} />
              {watched ? 'Visto' : 'Marcar visto'}
            </button>
            <button
              type="button"
              className={favorite ? 'btn icon toggled' : 'btn icon'}
              title={favorite ? 'Tirar dos favoritos' : 'Favoritar'}
              aria-pressed={favorite}
              onClick={() => {
                toggleFavorite('movie', movie.id);
              }}
            >
              <Icon name="heart" size={16} filled={favorite} />
            </button>
          </div>
        </div>
      </section>
      <div className="detail-body">
        <div>
          {state.status === 'loading' && <PlotSkeleton />}
          {state.status === 'error' && (
            <div className="banner">
              <Icon name="alert" size={15} />
              {state.message}
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setAttempt((a) => a + 1);
                }}
              >
                Tentar de novo
              </button>
            </div>
          )}
          {info && (
            <>
              <h3 className="section-title">Sinopse</h3>
              <p className="plot">{info.plot ?? 'Sem sinopse.'}</p>
            </>
          )}
        </div>
        <Credits info={info} />
      </div>
    </div>
  );
}

function PlotSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="skeleton" style={{ height: 16, width: 120 }} />
      <div className="skeleton" style={{ height: 12, width: '92%' }} />
      <div className="skeleton" style={{ height: 12, width: '86%' }} />
      <div className="skeleton" style={{ height: 12, width: '60%' }} />
    </div>
  );
}

function EpisodeRow({
  episode,
  fallbackImage,
  isNext,
  onPlay,
}: {
  episode: Episode;
  fallbackImage: string | undefined;
  isNext: boolean;
  onPlay: (episode: Episode, startAt: number) => void;
}) {
  const progress = useProgress('episode', episode.id);
  const resumable = progress !== null && shouldResume(progress);
  const meta = [episodeCode(episode)];
  if (progress?.watched) meta.push('visto');
  else if (resumable) meta.push(`parou em ${formatDuration(progress.position)}`);
  if (episode.durationSecs !== undefined) meta.push(formatRuntime(episode.durationSecs));
  if (episode.rating !== undefined) meta.push(`★ ${formatRating(episode.rating)}`);
  const image = episode.thumbUrl ?? fallbackImage;
  return (
    <button
      type="button"
      className={isNext ? 'episode-row next' : 'episode-row'}
      title={`Assistir ${episodeCode(episode)}`}
      onClick={() => {
        onPlay(episode, resumable ? resumePosition(progress) : 0);
      }}
    >
      <div className="episode-thumb">
        {image && (
          <img
            src={image}
            alt=""
            loading="lazy"
            decoding="async"
            className={episode.thumbUrl ? undefined : 'fallback'}
          />
        )}
        <span className="play">
          <Icon name="play" size={18} />
        </span>
        {resumable && <ProgressStrip fraction={fraction(progress.position, progress.duration)} />}
      </div>
      <div className="episode-info">
        <div className="head">
          <span className="num">{episode.episode > 0 ? episode.episode : '•'}</span>
          <span className="title">{episode.title || `Episódio ${episode.episode}`}</span>
          {progress?.watched && <Icon name="check" size={14} strokeWidth={2.4} />}
        </div>
        <span className="meta">{meta.join(' · ')}</span>
        {episode.plot && <span className="plot-2">{episode.plot}</span>}
      </div>
    </button>
  );
}

export function SeriesDetail({
  series,
  resumeEpisodeId,
  onPlay,
}: {
  series: Series;
  /** Veio de "Continuar assistindo": toca este episódio assim que os detalhes chegarem. */
  resumeEpisodeId: number | undefined;
  onPlay: (episodes: readonly Episode[], index: number, startAt: number) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const state = useAsync(() => getSeriesInfo(series.id), `series:${series.id}`, attempt);
  const data = state.status === 'ready' ? state.value : undefined;
  const info = data?.info;
  const episodes = useMemo(() => data?.episodes ?? [], [data]);
  const lastEpisode = useLastEpisode(series.id);
  const favorites = useFavorites('series');
  const favorite = favorites.set.has(series.id);
  const next = pickNextEpisode(
    episodes,
    lastEpisode && !lastEpisode.watched ? lastEpisode : null,
    lastEpisode,
  );
  const nextEpisode = next ? episodes[next.index] : undefined;
  const [season, setSeason] = useState<number | null>(null);
  const shownSeason = season ?? nextEpisode?.season ?? data?.seasons[0]?.number ?? null;
  const seasonEpisodes = episodes.filter((e) => e.season === shownSeason);

  // "Continuar assistindo" de uma série: abre o episódio direto (uma vez).
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || resumeEpisodeId === undefined || episodes.length === 0) return;
    resumed.current = true;
    const index = episodes.findIndex((e) => e.id === resumeEpisodeId);
    if (index >= 0 && next && next.index === index) onPlay(episodes, index, next.resumeAt);
    else if (index >= 0) onPlay(episodes, index, 0);
  }, [resumeEpisodeId, episodes, next, onPlay]);

  const parts: string[] = [];
  const year = info?.year ?? series.year;
  if (year !== undefined) parts.push(String(year));
  if (data)
    parts.push(data.seasons.length === 1 ? '1 temporada' : `${data.seasons.length} temporadas`);
  const genre = info?.genre ?? series.genre;
  if (genre) parts.push(genre);

  const mainLabel = (() => {
    if (!next || !nextEpisode) return 'Assistir';
    const code = episodeCode(nextEpisode);
    if (next.resumeAt > 0) return `Continuar ${code}`;
    if (lastEpisode?.watched && next.index > 0) return `Próximo: ${code}`;
    return `Assistir ${code}`;
  })();

  return (
    <div className="detail">
      <section className="hero">
        <Backdrop
          info={info ?? (series.backdropUrl ? { backdropUrl: series.backdropUrl } : undefined)}
          posterUrl={series.posterUrl}
        />
        <div className="poster">
          <PosterArt
            url={info?.coverUrl ?? series.posterUrl}
            title={series.name}
            symbol="tv"
            sized={false}
            eager
          />
        </div>
        <div className="info">
          <h1 className="display">{series.name}</h1>
          <MetaLine parts={parts} rating={info?.rating ?? series.rating} />
          <div className="actions">
            <button
              type="button"
              className="btn primary"
              autoFocus
              disabled={!next}
              onClick={() => {
                if (next) onPlay(episodes, next.index, next.resumeAt);
              }}
            >
              <Icon name="play" size={14} />
              {mainLabel}
            </button>
            {info?.trailerUrl && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  if (info.trailerUrl) openExternal(info.trailerUrl);
                }}
              >
                <Icon name="external" size={14} />
                Trailer
              </button>
            )}
            <button
              type="button"
              className={favorite ? 'btn icon toggled' : 'btn icon'}
              title={favorite ? 'Tirar dos favoritos' : 'Favoritar'}
              aria-pressed={favorite}
              onClick={() => {
                toggleFavorite('series', series.id);
              }}
            >
              <Icon name="heart" size={16} filled={favorite} />
            </button>
          </div>
        </div>
      </section>
      <div className="detail-body">
        <div>
          {(info?.plot ?? series.plot) && (
            <>
              <h3 className="section-title">Sinopse</h3>
              <p className="plot">{info?.plot ?? series.plot}</p>
            </>
          )}
          <h3 className="section-title" style={{ marginTop: 28 }}>
            Episódios
          </h3>
          {state.status === 'loading' && <PlotSkeleton />}
          {state.status === 'error' && (
            <div className="banner" style={{ margin: 0 }}>
              <Icon name="alert" size={15} />
              {state.message}
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setAttempt((a) => a + 1);
                }}
              >
                Tentar de novo
              </button>
            </div>
          )}
          {data && data.episodes.length === 0 && (
            <div style={{ position: 'relative', height: 200 }}>
              <EmptyState
                icon="tv"
                title="Sem episódios"
                message="O servidor não mandou episódios desta série."
              />
            </div>
          )}
          {data && data.seasons.length > 1 && (
            <div className="seasons" role="tablist" aria-label="Temporadas">
              {data.seasons.map((s) => (
                <button
                  key={s.number}
                  type="button"
                  role="tab"
                  aria-selected={s.number === shownSeason}
                  className={s.number === shownSeason ? 'season-chip on' : 'season-chip'}
                  onClick={() => {
                    setSeason(s.number);
                  }}
                >
                  {s.name}
                </button>
              ))}
            </div>
          )}
          <div className="episodes">
            {seasonEpisodes.map((ep) => (
              <EpisodeRow
                key={ep.id}
                episode={ep}
                fallbackImage={info?.coverUrl ?? series.posterUrl}
                isNext={ep.id === nextEpisode?.id}
                onPlay={(episode, startAt) => {
                  onPlay(episodes, episodes.indexOf(episode), startAt);
                }}
              />
            ))}
          </div>
        </div>
        <Credits info={info} />
      </div>
    </div>
  );
}
