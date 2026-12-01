import { memo, useState } from 'react';
import { posterSized } from '@tv/api';
import { formatRating } from '@tv/ui/format';
import { Icon, type IconName } from './icon';

/**
 * Capa: imagem reduzida (`posterSized`, w342 do TMDB), `loading="lazy"` e decodificação
 * assíncrona. Sem imagem ou com erro, a cartela com o título (como o `PosterArt` do Mac).
 */
export const PosterArt = memo(function PosterArt({
  url,
  title,
  symbol = 'film',
  sized = true,
  eager = false,
}: {
  url: string | undefined;
  title: string;
  symbol?: IconName;
  sized?: boolean;
  eager?: boolean;
}) {
  const src = sized ? posterSized(url) : url;
  const [state, setState] = useState<{
    src: string | undefined;
    status: 'loading' | 'ok' | 'error';
  }>({ src, status: 'loading' });
  const status = state.src === src ? state.status : 'loading';
  const showImage = src !== undefined && status !== 'error';
  return (
    <>
      {status !== 'ok' && (
        <div className="placeholder">
          <Icon name={symbol} size={28} />
          {!showImage && <span>{title}</span>}
        </div>
      )}
      {showImage && (
        <img
          key={src}
          src={src}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          className={status === 'ok' ? 'loaded' : undefined}
          onLoad={() => {
            setState({ src, status: 'ok' });
          }}
          onError={() => {
            setState({ src, status: 'error' });
          }}
        />
      )}
    </>
  );
});

export function RatingBadge({ rating }: { rating: number | undefined }) {
  if (rating === undefined || rating <= 0) return null;
  return (
    <span className="badge-rating">
      <Icon name="star" size={10} />
      {formatRating(rating)}
    </span>
  );
}

export function ProgressStrip({ fraction }: { fraction: number }) {
  return (
    <div className="progress-strip">
      <div style={{ width: `${Math.round(fraction * 100)}%` }} />
    </div>
  );
}
