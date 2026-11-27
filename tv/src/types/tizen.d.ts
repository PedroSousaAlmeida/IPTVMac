/**
 * Tipos à mão das APIs da TV Samsung (Tizen 5.5) que o app usa. Não há pacote oficial de tipos.
 * Ambos são opcionais em `window`: no navegador de desenvolvimento não existem.
 * Referência: developer.samsung.com/smarttv (AVPlay, TVInputDevice, Application).
 */

export {};

declare global {
  type AVPlayState = 'NONE' | 'IDLE' | 'READY' | 'PLAYING' | 'PAUSED';
  type AVPlayTrackType = 'VIDEO' | 'AUDIO' | 'TEXT';
  type AVPlayDisplayMethod =
    | 'PLAYER_DISPLAY_MODE_LETTER_BOX'
    | 'PLAYER_DISPLAY_MODE_FULL_SCREEN'
    | 'PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO';
  type AVPlayStreamingPropertyType =
    'COOKIE' | 'USER_AGENT' | 'PREBUFFER_MODE' | 'ADAPTIVE_INFO' | 'SET_MODE_4K';

  interface AVPlayStreamInfo {
    index: number;
    type: AVPlayTrackType;
    /** JSON em texto, ex. `{"language":"por","channels":"2"}` (áudio) ou `{"track_lang":"pt"}`. */
    extra_info: string;
  }

  interface AVPlayPlaybackCallback {
    onbufferingstart?: () => void;
    onbufferingprogress?: (percent: number) => void;
    onbufferingcomplete?: () => void;
    /** Posição atual em ms. */
    oncurrentplaytime?: (ms: number) => void;
    onstreamcompleted?: () => void;
    onevent?: (eventType: string, eventData: string) => void;
    onerror?: (eventType: string) => void;
    onsubtitlechange?: (duration: number, text: string, type: number, attributes: unknown) => void;
    ondrmevent?: (drmEvent: string, drmData: unknown) => void;
  }

  /** Erro das Web APIs do Tizen/Samsung (WebAPIException): `name` é o código. */
  interface TizenWebAPIError {
    name: string;
    message: string;
  }

  type AVPlayError = TizenWebAPIError;

  interface AVPlayManager {
    open(url: string): void;
    close(): void;
    prepare(): void;
    prepareAsync(onSuccess?: () => void, onError?: (error: AVPlayError) => void): void;
    play(): void;
    pause(): void;
    stop(): void;
    /** ms */
    seekTo(ms: number, onSuccess?: () => void, onError?: (error: AVPlayError) => void): void;
    jumpForward(ms: number, onSuccess?: () => void, onError?: (error: AVPlayError) => void): void;
    jumpBackward(ms: number, onSuccess?: () => void, onError?: (error: AVPlayError) => void): void;
    getState(): AVPlayState;
    /** ms */
    getDuration(): number;
    /** ms */
    getCurrentTime(): number;
    setDisplayRect(x: number, y: number, width: number, height: number): void;
    setDisplayMethod(method: AVPlayDisplayMethod): void;
    setListener(listener: AVPlayPlaybackCallback): void;
    getTotalTrackInfo(): AVPlayStreamInfo[];
    getCurrentStreamInfo(): AVPlayStreamInfo[];
    setSelectTrack(type: AVPlayTrackType, index: number): void;
    setSilentSubtitle(silent: boolean): void;
    setTimeoutForBuffering(seconds: number): void;
    setStreamingProperty(type: AVPlayStreamingPropertyType, value: string): void;
    suspend(): void;
    restore(url?: string, resumeTimeMs?: number, prepare?: boolean): void;
  }

  interface WebApis {
    avplay: AVPlayManager;
  }

  interface TizenInputDeviceKey {
    name: string;
    code: number;
  }

  interface TizenTVInputDeviceManager {
    getSupportedKeys(): TizenInputDeviceKey[];
    getKey(keyName: string): TizenInputDeviceKey | null;
    registerKey(keyName: string): void;
    unregisterKey(keyName: string): void;
    registerKeyBatch(
      keyNames: string[],
      onSuccess?: () => void,
      onError?: (error: TizenWebAPIError) => void,
    ): void;
  }

  interface TizenApplication {
    exit(): void;
    hide(): void;
  }

  interface TizenApplicationManager {
    getCurrentApplication(): TizenApplication;
  }

  interface Tizen {
    tvinputdevice: TizenTVInputDeviceManager;
    application: TizenApplicationManager;
  }

  interface Window {
    tizen?: Tizen;
    webapis?: WebApis;
  }
}
