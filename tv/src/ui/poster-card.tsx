import { memo } from 'react';
import { LazyImage } from './lazy-image';
import { formatRating } from './format';

interface PosterCardProps {
  title: string;
  posterUrl: string | undefined;
  focused: boolean;
  rating?: number | undefined;
  /** 0–1: barra de "continuar assistindo". */
  progress?: number | undefined;
  favorite?: boolean;
  watched?: boolean;
}

/**
 * Capa 200x300 + título. Foco = escala + contorno tungstênio; sem sombra nem blur
 * (com dezenas de células, a TV não aguenta efeito por item).
 */
export const PosterCard = memo(function PosterCard({
  title,
  posterUrl,
  focused,
  rating,
  progress,
  favorite = false,
  watched = false,
}: PosterCardProps) {
  return (
    <div className={`tv-poster${focused ? ' is-focused' : ''}`}>
      <div className="tv-poster-art">
        <LazyImage src={posterUrl} fallback={title} />
        {favorite && <span className="tv-badge is-left">♥</span>}
        {watched ? (
          <span className="tv-badge">✓</span>
        ) : (
          rating !== undefined &&
          rating > 0 && <span className="tv-badge">★ {formatRating(rating)}</span>
        )}
        {progress !== undefined && progress > 0 && (
          <div className="tv-progress">
            <div className="tv-progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        )}
      </div>
      <div className={`tv-poster-title ${focused ? 'tv-clamp-2' : 'tv-ellipsis'}`}>{title}</div>
    </div>
  );
});
