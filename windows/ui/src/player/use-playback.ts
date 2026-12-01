import { useSyncExternalStore } from 'react';
import {
  appData,
  findAlternative,
  flushUserData,
  otherListCount,
  saveProgress,
  setLastChannel,
} from '@tv/data';
import { FallbackPlayer } from '@tv/player/fallback-player';
import { Html5Adapter } from '@tv/player/html5-adapter';
import { MpvAdapter, MpvUnavailableError } from '@tv/player/mpv-adapter';
import type { PlayerAdapter } from '@tv/player/player-adapter';
import { PlaybackController, type PlaybackState } from './playback';

/** Onde o `<video>` entra quando não há mpv (a tela "Tocando" registra o elemento). */
let videoHost: HTMLElement | null = null;
export function setVideoHost(el: HTMLElement | null): void {
  videoHost = el;
}

function hostElement(): HTMLElement {
  if (videoHost) return videoHost;
  const div = document.createElement('div');
  document.body.appendChild(div);
  return div;
}

/** Esta máquina não tem mpv: os próximos players já nascem `<video>`. */
let mpvMissing = false;

function createPlayer(): PlayerAdapter {
  const mpv = window.iptvDesktop?.mpv;
  if (!mpv || mpvMissing) return new Html5Adapter(hostElement());
  return new FallbackPlayer(
    new MpvAdapter(mpv, (key) => {
      playback().handleKey(key);
    }),
    () => new Html5Adapter(hostElement()),
    (error) => {
      if (!(error instanceof MpvUnavailableError)) return false;
      mpvMissing = true;
      return true;
    },
  );
}

let instance: PlaybackController | null = null;

export function playback(): PlaybackController {
  instance ??= new PlaybackController({
    createPlayer,
    creds: () => appData().session.getSnapshot().creds,
    saveProgress,
    setLastChannel,
    findAlternative,
    otherListCount,
    flush: () => {
      void flushUserData();
    },
  });
  return instance;
}

export function usePlayback(): PlaybackState {
  const c = playback();
  return useSyncExternalStore(c.subscribe, c.getSnapshot);
}
