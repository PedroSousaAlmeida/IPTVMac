import { memo } from 'react';
import { posterSized } from '../api';
import { LazyImage } from './lazy-image';
import { formatCount, formatRating } from './format';

interface PosterCardProps {
  title: string;
  posterUrl: string | undefined;
  focused: boolean;
  rating?: number | undefined;
  /** 0–1: barra de "continuar assistindo". */
  progress?: number | undefined;
  favorite?: boolean;
  watched?: boolean;
  /** 'always': título sempre embaixo (grade). 'focus': só na capa em foco (fileiras). */
  caption?: 'always' | 'focus';
}

/**
 * Capa 200x300. Foco = escala + anel tungstênio + "luz de projetor" (um gradiente radial
 * que só existe na capa em foco). Nada de sombra/blur nas outras: a TV não aguenta efeito
 * por item com dezenas de capas na tela.
 */
export const PosterCard = memo(function PosterCard({
  title,
  posterUrl,
  focused,
  rating,
  progress,
  favorite = false,
  watched = false,
  caption = 'always',
}: PosterCardProps) {
  const showCaption = caption === 'always' || focused;
  return (
    <div className={`tv-poster${focused ? ' is-focused' : ''}`}>
      {focused && <div className="tv-poster-glow" />}
      <div className="tv-poster-art">
        <LazyImage src={posterSized(posterUrl)} fallback={title} />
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
      {showCaption && (
        <div className={`tv-poster-title ${focused ? 'tv-clamp-2' : 'tv-ellipsis'}`}>{title}</div>
      )}
    </div>
  );
});

/** Último cartão de uma fileira: abre a lista inteira na grade. */
export const SeeAllCard = memo(function SeeAllCard({
  total,
  focused,
}: {
  total: number;
  focused: boolean;
}) {
  return (
    <div className={`tv-poster${focused ? ' is-focused' : ''}`}>
      {focused && <div className="tv-poster-glow" />}
      <div className="tv-poster-art tv-see-all">
        <span className="tv-see-all-label">Ver todos</span>
        <span className="tv-see-all-count">
          {formatCount(total)} {total === 1 ? 'título' : 'títulos'}
        </span>
      </div>
    </div>
  );
});
