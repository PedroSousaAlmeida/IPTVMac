import { useEffect, useState } from 'react';

/** Valor que só muda depois de `delayMs` sem novas mudanças (busca, seleção da barra lateral). */
export function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (Object.is(value, debounced)) return undefined;
    const timer = window.setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [value, debounced, delayMs]);
  return debounced;
}
