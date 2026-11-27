import { AvplayAdapter } from './avplay-adapter';
import { Html5Adapter } from './html5-adapter';
import type { PlayerAdapter } from './player-adapter';

export * from './player-adapter';

/** AVPlay na TV; `<video>` no navegador. O adapter cria o elemento dentro de `container`. */
export function createPlayer(container: HTMLElement): PlayerAdapter {
  const avplay = window.webapis?.avplay;
  return avplay ? new AvplayAdapter(container, avplay) : new Html5Adapter(container);
}

export { AvplayAdapter, Html5Adapter };
