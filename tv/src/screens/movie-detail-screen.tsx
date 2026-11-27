import { useState } from 'react';
import type { Movie } from '../api';
import {
  getMovieInfo,
  resumePosition,
  setWatched,
  toggleFavorite,
  useFavorites,
  useProgress,
} from '../data';
import { Backdrop } from '../ui/backdrop';
import { formatDuration, formatRating, formatRuntime } from '../ui/format';
import { useRemoteKeys } from '../ui/key-dispatcher';
import { KeyHints } from '../ui/key-hints';
import { TvButton } from '../ui/tv-button';
import { useAsync } from './use-async';

interface MovieDetailScreenProps {
  movie: Movie;
  active: boolean;
  /** startAt em segundos (0 = do começo). */
  onPlay: (movie: Movie, startAt: number) => void;
  onClose: () => void;
}

type ActionId = 'resume' | 'play' | 'restart' | 'favorite' | 'watched' | 'retry';

/** Detalhes do filme: sinopse, elenco, Assistir/Continuar e favoritar. */
export function MovieDetailScreen({ movie, active, onPlay, onClose }: MovieDetailScreenProps) {
  const [attempt, setAttempt] = useState(0);
  const info = useAsync(() => getMovieInfo(movie.id), `movie:${movie.id}`, attempt);
  const progress = useProgress('movie', movie.id);
  const favorites = useFavorites('movie');
  const favorite = favorites.set.has(movie.id);
  const resumeAt = resumePosition(progress);
  const [focus, setFocus] = useState(0);

  const actions: { id: ActionId; label: string; icon?: string; primary?: boolean }[] = [];
  if (resumeAt > 0) {
    actions.push({
      id: 'resume',
      label: `Continuar de ${formatDuration(resumeAt)}`,
      icon: '▶',
      primary: true,
    });
    actions.push({ id: 'restart', label: 'Do início' });
  } else {
    actions.push({ id: 'play', label: 'Assistir', icon: '▶', primary: true });
  }
  actions.push({
    id: 'favorite',
    label: favorite ? 'Favorito' : 'Favoritar',
    icon: favorite ? '♥' : '♡',
  });
  if (progress) {
    actions.push({
      id: 'watched',
      label: progress.watched ? 'Marcar como não visto' : 'Marcar como visto',
    });
  }
  if (info.status === 'error') actions.push({ id: 'retry', label: 'Tentar de novo' });
  const safeFocus = Math.min(focus, actions.length - 1);

  const run = (id: ActionId) => {
    switch (id) {
      case 'resume':
        onPlay(movie, resumeAt);
        break;
      case 'play':
      case 'restart':
        onPlay(movie, 0);
        break;
      case 'favorite':
        toggleFavorite('movie', movie.id);
        break;
      case 'watched':
        setWatched({ kind: 'movie', id: movie.id, title: movie.name }, !progress?.watched);
        break;
      case 'retry':
        setAttempt((a) => a + 1);
        break;
    }
  };

  useRemoteKeys((key) => {
    switch (key.action) {
      case 'left':
        setFocus(Math.max(0, safeFocus - 1));
        return true;
      case 'right':
        setFocus(Math.min(actions.length - 1, safeFocus + 1));
        return true;
      case 'ok': {
        const action = actions[safeFocus];
        if (action) run(action.id);
        return true;
      }
      case 'play':
      case 'playPause':
        onPlay(movie, resumeAt);
        return true;
      case 'yellow':
        toggleFavorite('movie', movie.id);
        return true;
      case 'back':
        onClose();
        return true;
      default:
        return true; // tela cheia: nada vaza para a grade de trás
    }
  }, active);

  const details = info.status === 'ready' ? info.value : undefined;
  const rating = details?.rating ?? movie.rating;
  const runtime = details?.durationSecs ? formatRuntime(details.durationSecs) : '';

  // Enquanto os detalhes chegam, fundo vazio: assim a capa não entra e sai antes do backdrop.
  const backdrop =
    info.status === 'loading'
      ? undefined
      : (details?.backdropUrl ?? details?.coverUrl ?? movie.posterUrl);

  return (
    <div className="tv-detail">
      <Backdrop src={backdrop} />
      <div className="tv-detail-body">
        <h1 className="tv-detail-title tv-clamp-2">{movie.name}</h1>
        <div className="tv-meta">
          {rating !== undefined && rating > 0 && (
            <span className="tv-rating">★ {formatRating(rating)}</span>
          )}
          {details?.year !== undefined && <span>{details.year}</span>}
          {runtime && <span>{runtime}</span>}
          {details?.genre && (
            <span className="tv-ellipsis" style={{ maxWidth: 700 }}>
              {details.genre}
            </span>
          )}
          {progress?.watched && <span className="tv-rating">✓ Visto</span>}
        </div>

        <div className="tv-detail-plot">
          {info.status === 'loading' && <span className="tv-dim">Carregando detalhes…</span>}
          {info.status === 'error' && <span className="tv-error-text">{info.message}</span>}
          {details &&
            (details.plot ? (
              <span className="tv-clamp-2" style={{ WebkitLineClamp: 4 }}>
                {details.plot}
              </span>
            ) : (
              <span className="tv-dim">O servidor não tem sinopse para este filme.</span>
            ))}
        </div>

        <div className="tv-row" style={{ marginBottom: 36 }}>
          {actions.map((action, index) => (
            <TvButton
              key={action.id}
              label={action.label}
              {...(action.icon ? { icon: action.icon } : {})}
              primary={action.primary === true}
              focused={active && index === safeFocus}
              onClick={() => {
                setFocus(index);
                run(action.id);
              }}
            />
          ))}
        </div>

        {details?.director && (
          <p className="tv-detail-credit tv-ellipsis">
            Direção <span>{details.director}</span>
          </p>
        )}
        {details?.cast && (
          <p className="tv-detail-credit tv-ellipsis">
            Elenco <span>{details.cast}</span>
          </p>
        )}
      </div>

      <div className="tv-detail-hints">
        <KeyHints
          hints={[
            { key: 'arrows', label: 'Escolher' },
            { key: 'ok', label: 'Confirmar' },
            { key: 'yellow', label: 'Favoritar' },
            { key: 'back', label: 'Voltar' },
          ]}
        />
      </div>
    </div>
  );
}
