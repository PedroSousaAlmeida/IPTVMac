import { useEffect, useState, type ReactNode } from 'react';

const WIDTH = 1920;
const HEIGHT = 1080;

function fitScale(): number {
  if (typeof window === 'undefined') return 1;
  const scale = Math.min(window.innerWidth / WIDTH, window.innerHeight / HEIGHT);
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/**
 * Palco fixo de 1920x1080. Na TV a escala é 1; no navegador do Mac encolhe para caber na janela,
 * assim o layout é sempre o da TV (um único `transform` na raiz, barato).
 */
export function TvStage({ children }: { children: ReactNode }) {
  const [scale, setScale] = useState(fitScale);
  useEffect(() => {
    const onResize = () => {
      setScale(fitScale());
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, []);
  return (
    <div className="tv-stage" style={scale === 1 ? undefined : { transform: `scale(${scale})` }}>
      {children}
    </div>
  );
}
