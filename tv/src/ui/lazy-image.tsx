import { useEffect, useState } from 'react';

interface LazyImageProps {
  src: string | undefined;
  /** Texto mostrado enquanto carrega ou se a imagem falhar (nome do filme/canal). */
  fallback: string;
  /** Espera antes de pedir a imagem: segurar a seta pela grade não dispara centenas de downloads. */
  delayMs?: number;
  className?: string;
}

/**
 * Imagem de capa/logo com carregamento preguiçoso. Só existe enquanto a célula está montada
 * (a lista é virtual), espera um instante antes de pedir e decodifica fora do caminho
 * (`decoding="async"`). O tamanho fica preso pelo CSS do contêiner, então a TV nunca
 * reescala nada maior que a célula na tela.
 */
export function LazyImage({ src, fallback, delayMs = 120, className }: LazyImageProps) {
  const [requested, setRequested] = useState<string | undefined>(undefined);
  const [loadedSrc, setLoadedSrc] = useState<string | undefined>(undefined);
  const [failedSrc, setFailedSrc] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!src) return undefined;
    const timer = window.setTimeout(() => {
      setRequested(src);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [src, delayMs]);

  const showImage = src !== undefined && requested === src && failedSrc !== src;
  const loaded = showImage && loadedSrc === src;

  return (
    <>
      {!loaded && <div className="tv-img-fallback">{fallback}</div>}
      {showImage && (
        <img
          className={`tv-img${loaded ? ' is-loaded' : ''}${className ? ` ${className}` : ''}`}
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={() => {
            setLoadedSrc(src);
          }}
          onError={() => {
            setFailedSrc(src);
          }}
        />
      )}
    </>
  );
}
