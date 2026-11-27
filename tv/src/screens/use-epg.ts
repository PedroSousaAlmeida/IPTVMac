import { useEffect, useState } from 'react';
import type { LiveChannel } from '../api';
import { getShortEpg, peekShortEpg, type NowNext } from '../data';

const CLOCK_TICK_MS = 30_000;
/** Espera antes de pedir o guia: rolar a lista rápido não dispara pedidos à toa. */
const EPG_DELAY_MS = 300;

/** Relógio da tela (ms), atualizado a cada 30 s: barra do programa e troca de "agora". */
export function useClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, CLOCK_TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return now;
}

/**
 * Agora/a seguir de um canal. Pede o guia só enquanto o componente está montado (linha visível),
 * com atraso e cancelamento; concorrência e cache ficam no EpgStore do Sabito.
 * `undefined` = ainda carregando.
 */
export function useNowNext(channel: LiveChannel, clock: number): NowNext | undefined {
  const [fetched, setFetched] = useState<{ id: number; value: NowNext } | null>(null);
  const cached = peekShortEpg(channel.id);
  const current = fetched?.id === channel.id ? fetched.value : cached;
  // O programa de agora acabou: pede de novo (o store renova o cache vencido).
  const stale = current?.now !== undefined && current.now.end <= clock;
  const needsFetch = current === undefined || stale;

  useEffect(() => {
    if (!needsFetch) return undefined;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      getShortEpg(channel, controller.signal).then(
        (value) => {
          if (!controller.signal.aborted) setFetched({ id: channel.id, value });
        },
        () => {
          // Falha de guia não é erro de tela: fica sem guia.
          if (!controller.signal.aborted) setFetched({ id: channel.id, value: {} });
        },
      );
    }, EPG_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [channel, needsFetch, clock]);

  return current;
}
