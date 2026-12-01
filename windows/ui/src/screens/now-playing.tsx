import { useEffect, useRef } from 'react';
import { NOT_FOUND_ELSEWHERE, playerErrorMessage } from '@tv/screens/player-logic';
import { formatDuration, fraction } from '@tv/ui/format';
import { Icon } from '../components/icon';
import { PosterArt } from '../components/poster';
import type { PlaybackState } from '../player/playback';
import { playback, setVideoHost, usePlayback } from '../player/use-playback';

function StatusLine({ state }: { state: PlaybackState }) {
  const live = state.request?.kind === 'live';
  if (state.status === 'error' && state.altSearch === 'searching')
    return <span className="np-status">PROCURANDO EM OUTRAS LISTAS…</span>;
  if (state.status === 'error')
    return <span className="np-status np-error">NÃO FOI POSSÍVEL REPRODUZIR</span>;
  if (state.status === 'countdown') return <span className="np-status">PRÓXIMO EPISÓDIO</span>;
  if (state.status === 'ended') return <span className="np-status">FIM</span>;
  if (state.status === 'loading' || state.buffering) {
    return <span className="np-status">{live ? 'SINTONIZANDO…' : 'ABRINDO…'}</span>;
  }
  if (state.status === 'paused') return <span className="np-status">PAUSADO</span>;
  return (
    <span className="np-status">
      {live && <span className="live-dot" />}
      {live ? 'AO VIVO' : 'NA JANELA DO PLAYER'}
    </span>
  );
}

/**
 * Por cima de tudo enquanto algo toca. O vídeo em si está na janela da mpv (tela cheia, com a
 * uosc); aqui ficam o título, o progresso e os botões. Sem mpv, o `<video>` aparece aqui dentro.
 */
export function NowPlaying() {
  const state = usePlayback();
  const host = useRef<HTMLDivElement>(null);
  const c = playback();

  useEffect(() => {
    setVideoHost(host.current);
    return () => {
      setVideoHost(null);
    };
  }, []);

  const active = state.request !== null;
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (c.getSnapshot().status === 'countdown') c.cancelCountdown();
        else c.stop();
      } else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        c.togglePause();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [active, c]);

  const req = state.request;
  const live = req?.kind === 'live';
  const vod = req !== null && !live;
  const playingish =
    state.status === 'playing' || state.status === 'paused' || state.status === 'loading';

  return (
    <div
      className="now-playing"
      hidden={!active}
      aria-hidden={!active}
      role="dialog"
      aria-label="Tocando"
    >
      <div className="bg">{state.posterUrl && !live && <img src={state.posterUrl} alt="" />}</div>
      {state.engine !== 'html5' && (
        <div className={live ? 'poster logo' : 'poster'}>
          <PosterArt
            url={state.posterUrl}
            title={state.title}
            symbol={live ? 'live' : 'film'}
            sized={!live}
            eager
          />
        </div>
      )}
      <div ref={host} className="video-host" />
      <StatusLine state={state} />
      <h1>
        {state.status === 'countdown' || state.status === 'ended' ? '' : 'Tocando: '}
        {state.title}
      </h1>
      {state.subtitle && <div className="sub">{state.subtitle}</div>}
      {state.fromList && <div className="np-from-list">Da lista {state.fromList}</div>}

      {vod && playingish && state.duration > 0 && (
        <div className="np-progress" aria-label="Progresso">
          <span>{formatDuration(state.time)}</span>
          <div className="track">
            <div style={{ width: `${Math.round(fraction(state.time, state.duration) * 100)}%` }} />
          </div>
          <span>{formatDuration(state.duration)}</span>
        </div>
      )}

      {state.status === 'countdown' && (
        <>
          <div className="countdown-ring">{state.countdown}</div>
          <div className="sub">{state.nextTitle}</div>
          <div className="actions">
            <button
              type="button"
              className="btn primary"
              autoFocus
              onClick={() => {
                c.playNext();
              }}
            >
              <Icon name="play" size={14} />
              Assistir agora
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                c.cancelCountdown();
              }}
            >
              Cancelar
            </button>
          </div>
        </>
      )}

      {state.status === 'ended' && (
        <div className="actions">
          <button
            type="button"
            className="btn primary"
            autoFocus
            onClick={() => {
              c.playNext();
            }}
          >
            <Icon name="next" size={14} />
            Próximo episódio
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              c.dismiss();
            }}
          >
            Fechar
          </button>
        </div>
      )}

      {state.status === 'error' && state.altSearch === 'searching' && (
        <>
          <div className="sub">A lista em uso continua a mesma.</div>
          <div className="actions">
            <button
              type="button"
              className="btn"
              autoFocus
              onClick={() => {
                c.cancelOtherList();
              }}
            >
              Cancelar
            </button>
          </div>
        </>
      )}

      {state.status === 'error' && state.altSearch !== 'searching' && (
        <>
          <div className="sub np-error">
            {state.altSearch === 'notFound'
              ? NOT_FOUND_ELSEWHERE
              : state.error
                ? playerErrorMessage(state.error)
                : ''}
          </div>
          <div className="actions">
            <button
              type="button"
              className="btn primary"
              autoFocus
              onClick={() => {
                c.retry();
              }}
            >
              <Icon name="refresh" size={14} />
              Tentar de novo
            </button>
            {state.canTryOtherList && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  c.tryOtherList();
                }}
              >
                Tentar em outra lista
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => {
                c.dismiss();
              }}
            >
              Fechar
            </button>
          </div>
        </>
      )}

      {playingish && (
        <div className="actions">
          {live && (
            <button
              type="button"
              className="btn"
              title="Canal anterior"
              onClick={() => {
                c.zap(-1);
              }}
            >
              <Icon name="prev" size={14} />
              Canal anterior
            </button>
          )}
          {vod && (
            <button
              type="button"
              className="btn icon"
              title="Voltar 30 s"
              onClick={() => {
                c.seekBy(-30);
              }}
            >
              <Icon name="skipBack" size={15} />
            </button>
          )}
          {vod && (
            <button
              type="button"
              className="btn"
              disabled={state.status === 'loading'}
              onClick={() => {
                c.togglePause();
              }}
            >
              <Icon name={state.status === 'paused' ? 'play' : 'pause'} size={14} />
              {state.status === 'paused' ? 'Continuar' : 'Pausar'}
            </button>
          )}
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              c.stop();
            }}
          >
            <Icon name="stop" size={13} />
            Parar
          </button>
          {vod && (
            <button
              type="button"
              className="btn icon"
              title="Avançar 30 s"
              onClick={() => {
                c.seekBy(30);
              }}
            >
              <Icon name="skipForward" size={15} />
            </button>
          )}
          {live && (
            <button
              type="button"
              className="btn"
              title="Próximo canal"
              onClick={() => {
                c.zap(1);
              }}
            >
              Próximo canal
              <Icon name="next" size={14} />
            </button>
          )}
        </div>
      )}

      {playingish && state.engine === 'mpv' && (
        <p className="hint">
          O vídeo abre numa janela própria, em tela cheia. Nela: ←/→ 10 s, Shift+←/→ 30 s, espaço
          pausa, F tela cheia{live ? ', ↑/↓ troca de canal' : ''} e Esc volta para cá.
        </p>
      )}
    </div>
  );
}
