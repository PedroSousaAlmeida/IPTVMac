import { useEffect, useState } from 'react';
import { errorMessage } from '../api';

export type AsyncState<T> =
  { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; message: string };

/**
 * Carrega algo da camada de dados (detalhes do filme/série) e refaz quando `key` muda.
 * `attempt` força uma nova tentativa ("Tentar de novo"). Erro sempre com mensagem fixa.
 */
export function useAsync<T>(load: () => Promise<T>, key: string, attempt: number): AsyncState<T> {
  const [state, setState] = useState<{ key: string; value: AsyncState<T> } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const id = `${key}#${attempt}`;
    load().then(
      (value) => {
        if (!cancelled) setState({ key: id, value: { status: 'ready', value } });
      },
      (err: unknown) => {
        if (!cancelled)
          setState({ key: id, value: { status: 'error', message: errorMessage(err) } });
      },
    );
    return () => {
      cancelled = true;
    };
    // `load` muda a cada render; quem decide refazer é a chave.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  return state?.key === `${key}#${attempt}` ? state.value : { status: 'loading' };
}
