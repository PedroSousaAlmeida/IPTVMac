import { useEffect, useRef } from 'react';
import { keyToAction, type RemoteKey } from './remote-keys';

/**
 * Pilha de donos do controle. Só o handler do topo recebe as teclas: a tela de baixo
 * (ex.: a grade atrás dos detalhes) fica quieta sem precisar saber de nada.
 * Retornar `true` consome a tecla (preventDefault).
 */
export type KeyHandler = (key: RemoteKey, event: KeyboardEvent) => boolean;

interface HandlerRef {
  current: KeyHandler;
}

interface Entry {
  id: number;
  handler: HandlerRef;
}

const stack: Entry[] = [];
let nextId = 1;
let listening = false;

/** Entrega a tecla ao dono do topo. Exportado para os testes. */
export function dispatchKey(event: KeyboardEvent): void {
  const top = stack[stack.length - 1];
  if (!top) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return; // atalhos do navegador
  const key = keyToAction(event);
  if (!key) return;
  if (top.handler.current(key, event)) event.preventDefault();
}

/**
 * Entrega uma ação que não veio do teclado da página (ex.: tecla apertada na janela da mpv no
 * desktop) ao dono do topo. O handler recebe um `KeyboardEvent` vazio só para manter a assinatura.
 */
export function dispatchRemoteKey(
  key: RemoteKey,
  event: KeyboardEvent = new KeyboardEvent('keydown'),
): void {
  const top = stack[stack.length - 1];
  if (top) top.handler.current(key, event);
}

/** Coloca um dono no topo; devolve a função que o retira. */
export function pushKeyHandler(handler: HandlerRef): () => void {
  if (!listening && typeof window !== 'undefined') {
    window.addEventListener('keydown', dispatchKey);
    listening = true;
  }
  const entry: Entry = { id: nextId++, handler };
  stack.push(entry);
  return () => {
    const index = stack.findIndex((e) => e.id === entry.id);
    if (index >= 0) stack.splice(index, 1);
  };
}

/**
 * Enquanto a tela estiver montada (e `active`), ela é dona do controle.
 * O handler pode mudar a cada render: vale sempre o mais recente.
 */
export function useRemoteKeys(handler: KeyHandler, active = true): void {
  const ref = useRef<KeyHandler>(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    if (!active) return undefined;
    return pushKeyHandler(ref);
  }, [active]);
}
