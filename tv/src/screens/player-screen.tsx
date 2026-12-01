import { useEffect, useRef, useState } from 'react';
import {
  liveStreamUrls,
  streamUrl,
  type Credentials,
  type Episode,
  type LiveChannel,
  type Movie,
  type Series,
} from '../api';
import {
  alternativeStreamUrl,
  episodeLookup,
  findAlternative,
  flushUserData,
  getProgress,
  movieLookup,
  otherListCount,
  resumePosition,
  saveProgress,
  setLastChannel,
  toggleFavorite,
  useFavorites,
  type AlternativeHit,
} from '../data';
import {
  createPlayer,
  type PlayerAdapter,
  type PlayerErrorCode,
  type PlayerInfo,
  type Track,
} from '../player';
import { episodeInfo, movieInfo } from '../player/player-info';
import { formatClock, formatDuration, fraction } from '../ui/format';
import { useRemoteKeys } from '../ui/key-dispatcher';
import { KeyHints } from '../ui/key-hints';
import { TvButton } from '../ui/tv-button';
import { findChannelByNumber } from './browse-sections';
import {
  NOT_FOUND_ELSEWHERE,
  playerErrorMessage,
  seekTarget,
  shouldSaveProgress,
  wrapIndex,
} from './player-logic';
import { episodeCode } from './series-logic';
import { useClock, useNowNext } from './use-epg';

/**
 * O que tocar. `startAt` em segundos; -1 = retomar do progresso salvo (se houver).
 * Filme: `info` opcional (ano, sinopse do `get_vod_info`) para a tela de pausa da mpv.
 */
export type PlayerSource =
  | { kind: 'movie'; movie: Movie; startAt: number; info?: PlayerInfo }
  | {
      kind: 'episode';
      series: Series;
      episodes: readonly Episode[];
      index: number;
      startAt: number;
    }
  | { kind: 'live'; channels: readonly LiveChannel[]; index: number };

interface PlayerScreenProps {
  source: PlayerSource;
  creds: Credentials;
  onClose: () => void;
}

type PanelAction = 'retry' | 'other' | 'cancelSearch' | 'next' | 'back';

/** "Tentar em outra lista": tocando da outra lista (sem gravar histórico: os ids são de lá). */
interface Alternative {
  hit: AlternativeHit;
  /** De onde retomar (a posição do item original). */
  startAt: number;
}

const CHROME_HIDE_MS = 5000;
const SEEK_APPLY_MS = 450;
const ZAP_APPLY_MS = 450;
const DIGIT_APPLY_MS = 1500;
const NEXT_EPISODE_SECS = 10;

/**
 * Player em tela cheia com controles próprios para o controle remoto.
 * VOD: OK pausa, ←/→ ±10 s, ⏪/⏩ ±30 s, Voltar sai; a barra some sozinha.
 * Ao vivo: ↑/↓ e CH+/CH− trocam de canal, números vão direto ao canal; sem seek.
 * O vídeo fica num plano atrás da página (AVPlay): esta tela não tem fundo.
 */
export function PlayerScreen({ source, creds, onClose }: PlayerScreenProps) {
  const live = source.kind === 'live';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<PlayerAdapter | null>(null);

  const [index, setIndex] = useState(source.kind === 'movie' ? 0 : source.index);
  const [loadId, setLoadId] = useState(0);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffering, setBuffering] = useState(true);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<PlayerErrorCode | null>(null);
  const [ended, setEnded] = useState(false);
  const [subtitle, setSubtitle] = useState('');
  const [chromeAt, setChromeAt] = useState(() => Date.now());
  const [chromeVisible, setChromeVisible] = useState(true);
  const [panelFocus, setPanelFocus] = useState(0);
  const [pendingSeek, setPendingSeek] = useState<number | null>(null);
  const [pendingZap, setPendingZap] = useState<number | null>(null);
  const [digits, setDigits] = useState('');
  const [toast, setToast] = useState('');
  const [countdown, setCountdown] = useState<number | null>(null);
  const [alternative, setAlternative] = useState<Alternative | null>(null);
  /** Listas já tentadas neste item (as do "Tentar em outra lista"). */
  const [tried, setTried] = useState<readonly string[]>([]);
  const [search, setSearch] = useState<'idle' | 'searching' | 'notFound'>('idle');
  const searchAbort = useRef<AbortController | null>(null);

  // Valores lidos pelos handlers do player (fora do ciclo do React).
  const live$ = useRef({ triedM3u8: false, lastSaved: 0, time: 0, duration: 0, firstOpen: true });
  const seekTimer = useRef<number | undefined>(undefined);
  const zapTimer = useRef<number | undefined>(undefined);
  const digitTimer = useRef<number | undefined>(undefined);
  const toastTimer = useRef<number | undefined>(undefined);

  const episode = source.kind === 'episode' ? source.episodes[index] : undefined;
  const channel = source.kind === 'live' ? source.channels[index] : undefined;
  const nextEpisode = source.kind === 'episode' ? source.episodes[index + 1] : undefined;
  const liveFavorites = useFavorites('live');
  const clock = useClock();

  // Item atual para salvar progresso, lido nos handlers.
  const itemRef = useRef<{
    kind: 'movie' | 'episode';
    id: number;
    seriesId?: number;
    title: string;
    posterUrl?: string;
  } | null>(null);
  useEffect(() => {
    if (alternative) {
      // Da outra lista: os ids são de lá e gravariam progresso errado no histórico desta.
      itemRef.current = null;
    } else if (source.kind === 'movie') {
      itemRef.current = {
        kind: 'movie',
        id: source.movie.id,
        title: source.movie.name,
        ...(source.movie.posterUrl ? { posterUrl: source.movie.posterUrl } : {}),
      };
    } else if (source.kind === 'episode' && episode) {
      itemRef.current = {
        kind: 'episode',
        id: episode.id,
        seriesId: source.series.id,
        title: `${source.series.name} · ${episodeCode(episode)}`,
        ...(source.series.posterUrl ? { posterUrl: source.series.posterUrl } : {}),
      };
    } else {
      itemRef.current = null;
    }
  }, [source, episode, alternative]);

  // Fim de filme ou do último episódio: volta sozinho. Episódio com próximo: contagem.
  // Lido no evento 'ended'.
  const endRef = useRef({ closeOnEnd: source.kind === 'movie', hasNext: false, onClose });
  useEffect(() => {
    endRef.current = {
      closeOnEnd: source.kind !== 'live' && nextEpisode === undefined,
      hasNext: nextEpisode !== undefined,
      onClose,
    };
  });

  // Fundo transparente enquanto o player existe (AVPlay desenha atrás da página).
  useEffect(() => {
    document.documentElement.classList.add('tv-playing');
    return () => {
      document.documentElement.classList.remove('tv-playing');
    };
  }, []);

  // Cria o player uma vez; eventos atualizam a tela.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const player = createPlayer(container);
    playerRef.current = player;
    const state = live$.current;

    const persist = () => {
      const item = itemRef.current;
      if (!item || state.time <= 0) return;
      saveProgress({ ...item, position: state.time, duration: state.duration });
      state.lastSaved = state.time;
    };

    const offs = [
      player.on('time', (seconds) => {
        state.time = seconds;
        setTime(seconds);
        if (itemRef.current && shouldSaveProgress(state.lastSaved, seconds)) persist();
      }),
      player.on('duration', (seconds) => {
        state.duration = seconds;
        setDuration(seconds);
      }),
      player.on('buffering', setBuffering),
      player.on('state', (s) => {
        if (s === 'playing') {
          setPaused(false);
          setBuffering(false);
        } else if (s === 'paused') {
          setPaused(true);
        }
      }),
      player.on('subtitle', setSubtitle),
      player.on('ended', () => {
        if (itemRef.current) {
          // Terminou: grava no fim (vira "visto").
          state.time = state.duration > 0 ? state.duration : state.time;
          persist();
        }
        const end = endRef.current;
        if (end.closeOnEnd) {
          end.onClose();
          return;
        }
        setEnded(true);
        if (end.hasNext) setCountdown(NEXT_EPISODE_SECS);
        setBuffering(false);
        setPanelFocus(0);
        setChromeVisible(true);
      }),
      // Janela da mpv fechada por fora (desktop): sai do player como o Voltar.
      player.on('closed', () => {
        endRef.current.onClose();
      }),
      player.on('error', (code) => {
        setBuffering(false);
        setError(code);
        setPanelFocus(0);
        setChromeVisible(true);
      }),
    ];

    return () => {
      persist();
      for (const off of offs) off();
      player.destroy();
      playerRef.current = null;
      void flushUserData();
    };
  }, []);

  // Abre o item atual (e de novo a cada "Tentar de novo").
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return undefined;
    const state = live$.current;
    state.time = 0;
    state.duration = 0;
    state.lastSaved = 0;
    state.triedM3u8 = false;

    let cancelled = false;
    let url: string | undefined;
    let startAt = 0;
    let title = '';
    let info: PlayerInfo = {};
    if (source.kind === 'movie') {
      title = source.movie.name;
      info = movieInfo(source.movie, source.info);
      url = streamUrl(creds, 'movie', source.movie.id, source.movie.ext);
      startAt = state.firstOpen
        ? source.startAt
        : resumePosition(getProgress('movie', source.movie.id));
      // "Tentar em outra lista": o mesmo filme, pela URL da outra lista.
      if (alternative) {
        url = alternativeStreamUrl(alternative.hit);
        startAt = alternative.startAt;
      }
    } else if (source.kind === 'episode' && episode) {
      title = [source.series.name, episodeCode(episode), episode.title]
        .filter((part) => part.trim() !== '')
        .join(' · ');
      info = episodeInfo(source.series, episode);
      url = streamUrl(creds, 'series', episode.id, episode.ext);
      const wanted = state.firstOpen ? source.startAt : -1;
      startAt = wanted >= 0 ? wanted : resumePosition(getProgress('episode', episode.id));
      if (alternative) {
        url = alternativeStreamUrl(alternative.hit);
        startAt = alternative.startAt;
      }
    } else if (source.kind === 'live' && channel) {
      const urls = liveStreamUrls(creds, channel.id);
      url = urls.ts;
      setLastChannel(channel.id);
      // .ts falhou: tenta o .m3u8 uma vez (alguns servidores só entregam HLS).
      const off = player.on('error', () => {
        if (cancelled || state.triedM3u8) return;
        state.triedM3u8 = true;
        setError(null);
        setBuffering(true);
        player.open(urls.m3u8, { live: true, title: channel.name }).catch(() => undefined);
      });
      player.open(url, { live: true, title: channel.name }).catch(() => undefined);
      state.firstOpen = false;
      return () => {
        cancelled = true;
        off();
      };
    }
    state.firstOpen = false;
    if (url)
      player
        .open(url, startAt > 0 ? { startAt, title, info } : { title, info })
        .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // `source`/`creds` não mudam enquanto o player está aberto; quem troca o item é index/loadId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, loadId]);

  // Barra some sozinha, exceto pausado/erro/fim.
  const sticky = paused || error !== null || ended || pendingSeek !== null;
  useEffect(() => {
    if (sticky || !chromeVisible) return undefined;
    const timer = window.setTimeout(() => {
      setChromeVisible(false);
    }, CHROME_HIDE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [chromeAt, sticky, chromeVisible]);

  // "Próximo episódio em 10 s". Só reinicia o timer quando a contagem muda (não a cada render).
  const hasNext = nextEpisode !== undefined;
  useEffect(() => {
    if (!ended || !hasNext || countdown === null) return undefined;
    const timer = window.setTimeout(() => {
      if (countdown <= 1) goToIndex(index + 1);
      else setCountdown(countdown - 1);
    }, 1000);
    return () => {
      window.clearTimeout(timer);
    };
    // goToIndex só mexe em estado (setters estáveis); recriá-lo a cada render não muda nada.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended, hasNext, countdown, index]);

  useEffect(
    () => () => {
      window.clearTimeout(seekTimer.current);
      window.clearTimeout(zapTimer.current);
      window.clearTimeout(digitTimer.current);
      window.clearTimeout(toastTimer.current);
      searchAbort.current?.abort();
    },
    [],
  );

  function resetForLoad() {
    // Seek/zap/número pendentes eram do item anterior: não podem cair no novo.
    window.clearTimeout(seekTimer.current);
    window.clearTimeout(zapTimer.current);
    window.clearTimeout(digitTimer.current);
    setPendingZap(null);
    setDigits('');
    setTime(0);
    setDuration(0);
    setBuffering(true);
    setPaused(false);
    setError(null);
    setEnded(false);
    setSubtitle('');
    setCountdown(null);
    setPendingSeek(null);
    showChrome();
  }

  function goToIndex(next: number) {
    resetForLoad();
    // Outro item: volta para a lista em uso.
    cancelSearch();
    setAlternative(null);
    setTried([]);
    setIndex(next);
  }

  function retry() {
    resetForLoad();
    setLoadId((id) => id + 1);
  }

  function cancelSearch() {
    searchAbort.current?.abort();
    searchAbort.current = null;
    setSearch('idle');
  }

  /** Procura o mesmo título nas outras listas e toca de lá, sem trocar a lista em uso. */
  function tryOtherList() {
    if (search === 'searching') return;
    let lookup = null;
    let original = 0;
    if (source.kind === 'movie') {
      lookup = movieLookup(source.movie);
      original = resumePosition(getProgress('movie', source.movie.id));
    } else if (source.kind === 'episode' && episode) {
      lookup = episodeLookup(source.series, episode);
      original = resumePosition(getProgress('episode', episode.id));
    }
    if (!lookup) return;
    // Retoma de onde estava (ou de onde o item original ia começar).
    const startAt = Math.max(live$.current.time, alternative?.startAt ?? 0, original);
    const controller = new AbortController();
    searchAbort.current?.abort();
    searchAbort.current = controller;
    setSearch('searching');
    setPanelFocus(0);
    void findAlternative(lookup, { exclude: tried, signal: controller.signal }).then((hit) => {
      if (controller.signal.aborted) return;
      searchAbort.current = null;
      setPanelFocus(0);
      if (!hit) {
        setSearch('notFound');
        return;
      }
      setSearch('idle');
      setTried((list) => [...list, hit.list.id]);
      setAlternative({ hit, startAt });
      resetForLoad();
      setLoadId((id) => id + 1);
    });
  }

  function showChrome() {
    setChromeVisible(true);
    setChromeAt(Date.now());
  }

  function flash(message: string) {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      setToast('');
    }, 2500);
  }

  function seekBy(delta: number) {
    const player = playerRef.current;
    if (!player || live) return;
    const target = seekTarget(pendingSeek ?? time, delta, duration);
    setPendingSeek(target);
    showChrome();
    window.clearTimeout(seekTimer.current);
    seekTimer.current = window.setTimeout(() => {
      player.seek(target);
      setTime(target);
      setPendingSeek(null);
      showChrome();
    }, SEEK_APPLY_MS);
  }

  function togglePause() {
    const player = playerRef.current;
    if (!player || live) {
      showChrome();
      return;
    }
    // O evento 'state' do player atualiza `paused`; carregando/fim/erro, a tecla não faz nada.
    const state = player.getState();
    if (state === 'paused') player.play();
    else if (state === 'playing') player.pause();
    showChrome();
  }

  function zap(delta: number) {
    if (source.kind !== 'live') return;
    const target = wrapIndex(pendingZap ?? index, source.channels.length, delta);
    setPendingZap(target);
    showChrome();
    window.clearTimeout(zapTimer.current);
    zapTimer.current = window.setTimeout(() => {
      setPendingZap(null);
      if (target !== index) goToIndex(target);
    }, ZAP_APPLY_MS);
  }

  function typeDigit(digit: number) {
    if (source.kind !== 'live') return;
    const next = (digits + String(digit)).slice(-4);
    setDigits(next);
    showChrome();
    window.clearTimeout(digitTimer.current);
    digitTimer.current = window.setTimeout(() => {
      setDigits('');
      const found = findChannelByNumber(source.channels, next);
      if (found >= 0 && found !== index) goToIndex(found);
      else if (found < 0) flash(`Canal ${next} não encontrado`);
    }, DIGIT_APPLY_MS);
  }

  function cycleTrack(kind: 'audio' | 'subtitle') {
    const player = playerRef.current;
    if (!player) return;
    const tracks: Track[] = kind === 'audio' ? player.audioTracks() : player.subtitleTracks();
    if (kind === 'audio') {
      if (tracks.length < 2) {
        flash('Só há um áudio');
        return;
      }
      const current = tracks.findIndex((t) => t.active);
      const next = tracks[wrapIndex(current, tracks.length, 1)];
      if (next) {
        player.selectAudio(next.id);
        flash(`Áudio: ${next.label}`);
      }
      return;
    }
    if (tracks.length === 0) {
      flash('Sem legendas');
      return;
    }
    // Sem legenda → 1ª → 2ª → … → sem legenda.
    const current = tracks.findIndex((t) => t.active);
    const next = current + 1 < tracks.length ? tracks[current + 1] : undefined;
    player.selectSubtitle(next ? next.id : null);
    if (!next) setSubtitle('');
    flash(next ? `Legenda: ${next.label}` : 'Legenda desligada');
  }

  const canTryOther = !live && search !== 'notFound' && error !== null && otherListCount(tried) > 0;
  const panel: { id: PanelAction; label: string }[] | null = error
    ? search === 'searching'
      ? [{ id: 'cancelSearch', label: 'Cancelar' }]
      : [
          { id: 'retry', label: live ? 'Reconectar' : 'Tentar de novo' },
          ...(canTryOther ? [{ id: 'other' as const, label: 'Tentar em outra lista' }] : []),
          { id: 'back', label: 'Voltar' },
        ]
    : ended && live
      ? [
          { id: 'retry', label: 'Reconectar' },
          { id: 'back', label: 'Voltar' },
        ]
      : ended && nextEpisode
        ? [
            { id: 'next', label: 'Próximo episódio' },
            { id: 'back', label: 'Voltar' },
          ]
        : null;
  const safePanelFocus = panel ? Math.min(panelFocus, panel.length - 1) : 0;

  function runPanel(id: PanelAction) {
    if (id === 'retry') retry();
    else if (id === 'other') tryOtherList();
    else if (id === 'cancelSearch') cancelSearch();
    else if (id === 'next') goToIndex(index + 1);
    else onClose();
  }

  useRemoteKeys((key) => {
    if (key.action === 'back' || key.action === 'stop') {
      onClose();
      return true;
    }
    if (panel) {
      switch (key.action) {
        case 'left':
          setPanelFocus(Math.max(0, safePanelFocus - 1));
          setCountdown(null);
          return true;
        case 'right':
          setPanelFocus(Math.min(panel.length - 1, safePanelFocus + 1));
          setCountdown(null);
          return true;
        case 'ok': {
          const action = panel[safePanelFocus];
          if (action) runPanel(action.id);
          return true;
        }
        default:
          if (!live) return true;
      }
    }

    if (live) {
      switch (key.action) {
        case 'up':
        case 'channelUp':
          zap(key.action === 'up' ? -1 : 1);
          return true;
        case 'down':
        case 'channelDown':
          zap(key.action === 'down' ? 1 : -1);
          return true;
        case 'digit':
          if (key.digit !== undefined) typeDigit(key.digit);
          return true;
        case 'yellow':
          if (channel) {
            toggleFavorite('live', channel.id);
            flash(
              liveFavorites.set.has(channel.id)
                ? 'Removido dos favoritos'
                : 'Adicionado aos favoritos',
            );
          }
          return true;
        case 'green':
          cycleTrack('audio');
          return true;
        case 'blue':
          cycleTrack('subtitle');
          return true;
        default:
          if (chromeVisible && key.action === 'ok') setChromeVisible(false);
          else showChrome();
          return true;
      }
    }

    switch (key.action) {
      case 'ok':
      case 'playPause':
        togglePause();
        return true;
      case 'play':
        if (paused) togglePause();
        return true;
      case 'pause':
        if (!paused) togglePause();
        return true;
      case 'left':
        seekBy(-10);
        return true;
      case 'right':
        seekBy(10);
        return true;
      case 'rewind':
        seekBy(-30);
        return true;
      case 'fastForward':
        seekBy(30);
        return true;
      case 'green':
        cycleTrack('audio');
        return true;
      case 'blue':
        cycleTrack('subtitle');
        return true;
      default:
        showChrome();
        return true;
    }
  });

  const shownTime = pendingSeek ?? time;
  const title =
    source.kind === 'movie'
      ? source.movie.name
      : source.kind === 'episode'
        ? source.series.name
        : (channel?.name ?? '');
  const subtitleLine =
    source.kind === 'episode' && episode ? `${episodeCode(episode)} · ${episode.title}` : '';
  const zapChannel = source.kind === 'live' ? source.channels[pendingZap ?? index] : undefined;

  return (
    <div className="tv-player">
      <div ref={containerRef} className="tv-player-video" />

      {buffering && !error && !ended && (
        <div className="tv-player-center">
          <div className="tv-spinner" />
        </div>
      )}

      {subtitle && !error && (
        <div className="tv-player-subtitle">
          <span>{subtitle}</span>
        </div>
      )}

      {digits && <div className="tv-player-digits">{digits}</div>}

      {toast && <div className="tv-player-toast">{toast}</div>}

      {panel && (
        <div className="tv-player-center">
          <div className="tv-player-panel">
            {live && zapChannel && (
              <div className="tv-eyebrow" style={{ marginBottom: 16 }}>
                {zapChannel.number !== undefined ? `${zapChannel.number} · ` : ''}
                {zapChannel.name}
              </div>
            )}
            {error && search === 'searching' ? (
              <>
                <div className="tv-spinner" style={{ margin: '0 auto 32px' }} />
                <h2 className="tv-message-title">Procurando em outras listas…</h2>
                <p className="tv-message-text">A lista em uso continua a mesma.</p>
              </>
            ) : error ? (
              <>
                {alternative && (
                  <div className="tv-eyebrow" style={{ marginBottom: 16 }}>
                    Da lista {alternative.hit.list.name}
                  </div>
                )}
                <h2 className="tv-message-title tv-error-text">Não foi possível reproduzir</h2>
                <p className="tv-message-text">
                  {search === 'notFound' ? NOT_FOUND_ELSEWHERE : playerErrorMessage(error)}
                </p>
              </>
            ) : live ? (
              <>
                <h2 className="tv-message-title">A transmissão parou</h2>
                <p className="tv-message-text">O canal deixou de enviar o sinal.</p>
              </>
            ) : (
              nextEpisode && (
                <>
                  <div className="tv-eyebrow">A seguir</div>
                  <h2 className="tv-message-title" style={{ marginTop: 12 }}>
                    {episodeCode(nextEpisode)} · {nextEpisode.title}
                  </h2>
                  {countdown !== null && <p className="tv-message-text">Começa em {countdown} s</p>}
                </>
              )
            )}
            <div className="tv-row" style={{ justifyContent: 'center' }}>
              {panel.map((action, i) => (
                <TvButton
                  key={action.id}
                  label={action.label}
                  primary={i === 0}
                  focused={i === safePanelFocus}
                  onClick={() => {
                    runPanel(action.id);
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {chromeVisible && !panel && (
        <>
          <div className="tv-player-top">
            <div className="tv-row">
              {live && zapChannel?.number !== undefined && (
                <span className="tv-player-number">{zapChannel.number}</span>
              )}
              <div className="tv-col tv-fill">
                <div className="tv-title tv-ellipsis">
                  {live ? (zapChannel?.name ?? title) : title}
                </div>
                {subtitleLine && (
                  <div className="tv-dim tv-ellipsis" style={{ fontSize: 28 }}>
                    {subtitleLine}
                  </div>
                )}
              </div>
              {live && <span className="tv-live-badge">AO VIVO</span>}
              {alternative && (
                <span className="tv-alt-badge">Da lista {alternative.hit.list.name}</span>
              )}
              <span className="tv-dim" style={{ marginLeft: 32, fontSize: 30 }}>
                {formatClock(clock)}
              </span>
            </div>
          </div>

          <div className="tv-player-bottom">
            {live && zapChannel ? (
              <LiveGuide channel={zapChannel} clock={clock} />
            ) : (
              <>
                <div className="tv-row" style={{ marginBottom: 16 }}>
                  <span style={{ fontSize: 30, fontWeight: 600, width: 170 }}>
                    {formatDuration(shownTime)}
                  </span>
                  <div className="tv-player-bar tv-fill">
                    <div
                      className="tv-player-bar-fill"
                      style={{ width: `${(fraction(shownTime, duration) * 100).toFixed(2)}%` }}
                    />
                  </div>
                  <span className="tv-dim" style={{ fontSize: 30, width: 170, textAlign: 'right' }}>
                    {duration > 0 ? formatDuration(duration) : '--:--'}
                  </span>
                </div>
                {paused && (
                  <div className="tv-eyebrow" style={{ marginBottom: 12 }}>
                    Pausado
                  </div>
                )}
              </>
            )}
            <KeyHints
              hints={
                live
                  ? [
                      { key: 'channel', label: 'Trocar canal (↑/↓)' },
                      { key: 'digits', label: 'Ir para o canal' },
                      { key: 'yellow', label: 'Favoritar' },
                      { key: 'green', label: 'Áudio' },
                      { key: 'blue', label: 'Legenda' },
                      { key: 'back', label: 'Sair' },
                    ]
                  : [
                      { key: 'ok', label: paused ? 'Continuar' : 'Pausar' },
                      { key: 'arrows', label: '−10 s / +10 s' },
                      { key: 'green', label: 'Áudio' },
                      { key: 'blue', label: 'Legenda' },
                      { key: 'back', label: 'Sair' },
                    ]
              }
            />
          </div>
        </>
      )}
    </div>
  );
}

function LiveGuide({ channel, clock }: { channel: LiveChannel; clock: number }) {
  const epg = useNowNext(channel, clock);
  if (!epg?.now) {
    return (
      <div className="tv-dim" style={{ fontSize: 28, marginBottom: 20 }}>
        {epg ? 'Sem guia para este canal.' : 'Carregando guia…'}
      </div>
    );
  }
  return (
    <div style={{ marginBottom: 20 }}>
      <div className="tv-row" style={{ marginBottom: 12 }}>
        <span className="tv-eyebrow" style={{ marginRight: 20 }}>
          Agora
        </span>
        <span className="tv-ellipsis tv-fill" style={{ fontSize: 32, fontWeight: 600 }}>
          {epg.now.title}
        </span>
        <span className="tv-dim" style={{ fontSize: 26 }}>
          {formatClock(epg.now.start)} – {formatClock(epg.now.end)}
        </span>
      </div>
      <div className="tv-player-bar" style={{ marginBottom: 12 }}>
        <div
          className="tv-player-bar-fill"
          style={{
            width: `${(fraction(clock - epg.now.start, epg.now.end - epg.now.start) * 100).toFixed(2)}%`,
          }}
        />
      </div>
      {epg.next && (
        <div className="tv-dim tv-ellipsis" style={{ fontSize: 26 }}>
          A seguir {formatClock(epg.next.start)} · {epg.next.title}
        </div>
      )}
    </div>
  );
}
