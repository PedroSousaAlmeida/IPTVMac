import { dispatchRemoteKey } from '../ui/key-dispatcher';
import { AvplayAdapter } from './avplay-adapter';
import { FallbackPlayer } from './fallback-player';
import { Html5Adapter } from './html5-adapter';
import { MpvAdapter, MpvUnavailableError } from './mpv-adapter';
import type { PlayerAdapter } from './player-adapter';

export * from './player-adapter';

/** Esta máquina não tem mpv: os próximos players já nascem `<video>`. */
let mpvMissing = false;

/**
 * AVPlay na TV; mpv (janela própria) no app de desktop, com `<video>` se a mpv não existir;
 * `<video>` no navegador. O adapter cria o elemento (quando há) dentro de `container`.
 */
export function createPlayer(container: HTMLElement): PlayerAdapter {
  const avplay = window.webapis?.avplay;
  if (avplay) return new AvplayAdapter(container, avplay);
  const mpv = window.iptvDesktop?.mpv;
  if (mpv && !mpvMissing) {
    return new FallbackPlayer(
      new MpvAdapter(mpv, (key) => {
        dispatchRemoteKey(key);
      }),
      () => new Html5Adapter(container),
      (error) => {
        if (!(error instanceof MpvUnavailableError)) return false;
        mpvMissing = true;
        return true;
      },
    );
  }
  return new Html5Adapter(container);
}

export { AvplayAdapter, Html5Adapter, MpvAdapter };
