import { useEffect, useRef, useState } from 'react';

/** Tempo do esmaecer (o CSS de `.tv-backdrop-img` usa o mesmo valor). */
export const BACKDROP_FADE_MS = 320;

type Phase = 'empty' | 'loading' | 'in' | 'out' | 'failed';

interface BackdropProps {
  src: string | undefined;
  /** 'hero': gradiente do Início (fileiras embaixo). 'detail': conteúdo por cima, à esquerda. */
  shade?: 'hero' | 'detail';
}

/**
 * Fundo em tela cheia com troca suave: UMA imagem só no DOM. Ao trocar, a atual esmaece,
 * a nova entra no lugar e aparece quando terminar de carregar. Trocas seguidas durante o
 * esmaecer ficam só com a última. Sem blur: um gradiente fixo por cima garante a leitura.
 */
export function Backdrop({ src, shade = 'detail' }: BackdropProps) {
  const [shown, setShown] = useState<string | undefined>(undefined);
  const [phase, setPhase] = useState<Phase>('empty');
  const latest = useRef(src);

  useEffect(() => {
    latest.current = src;
  });

  useEffect(() => {
    if (src === shown || phase === 'out') return undefined;
    if (phase === 'in') {
      // Esmaece a atual antes de trocar (o timer abaixo pega a mais recente).
      const timer = window.setTimeout(() => {
        setPhase('out');
      }, 0);
      return () => {
        window.clearTimeout(timer);
      };
    }
    const timer = window.setTimeout(() => {
      setShown(src);
      setPhase(src ? 'loading' : 'empty');
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [src, shown, phase]);

  useEffect(() => {
    if (phase !== 'out') return undefined;
    const timer = window.setTimeout(() => {
      const next = latest.current;
      if (next && next === shown) {
        // Voltou para a mesma imagem durante o esmaecer: o <img> não remonta e o onLoad não
        // dispara de novo; só reaparece.
        setPhase('in');
        return;
      }
      setShown(next);
      setPhase(next ? 'loading' : 'empty');
    }, BACKDROP_FADE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [phase, shown]);

  return (
    <div className="tv-backdrop">
      {shown && phase !== 'failed' && (
        <img
          key={shown}
          className={`tv-backdrop-img${phase === 'in' ? ' is-in' : ''}`}
          src={shown}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={() => {
            setPhase((p) => (p === 'loading' ? 'in' : p));
          }}
          onError={() => {
            setPhase((p) => (p === 'loading' ? 'failed' : p));
          }}
        />
      )}
      <div className={`tv-backdrop-shade is-${shade}`} />
    </div>
  );
}
