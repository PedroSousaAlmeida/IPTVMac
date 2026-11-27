import { LazyImage } from './lazy-image';

/** Fundo da tela de detalhes: uma imagem só, escurecida por gradiente (sem blur ao vivo). */
export function Backdrop({ src }: { src: string | undefined }) {
  return (
    <div className="tv-backdrop">
      <LazyImage src={src} fallback="" delayMs={0} />
      <div className="tv-backdrop-shade" />
    </div>
  );
}
