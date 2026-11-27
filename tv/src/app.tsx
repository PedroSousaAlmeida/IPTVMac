import { useEffect, useState } from 'react';
import type { Movie, Series } from './api';
import { useSession } from './data';
import { HomeScreen } from './screens/home-screen';
import { LoginScreen } from './screens/login-screen';
import { MovieDetailScreen } from './screens/movie-detail-screen';
import { PlayerScreen, type PlayerSource } from './screens/player-screen';
import { SeriesDetailScreen } from './screens/series-detail-screen';
import { ConfirmDialog } from './ui/confirm-dialog';
import { registerTizenKeys } from './ui/remote-keys';
import { TvStage } from './ui/tv-stage';
import './ui/theme.css';

type Detail = { kind: 'movie'; movie: Movie } | { kind: 'series'; series: Series };
type Dialog = 'exit' | 'logout' | null;

/** Fecha o app na TV. No navegador não há o que fechar. */
function exitApp(): void {
  try {
    window.tizen?.application.getCurrentApplication().exit();
  } catch {
    // Sem permissão/sem Tizen: ignora.
  }
}

/**
 * Raiz: login ou início; detalhes e player por cima do início (que continua montado e
 * guarda onde o foco estava). Só a camada de cima recebe o controle remoto.
 */
export function App() {
  const session = useSession();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [player, setPlayer] = useState<PlayerSource | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);

  useEffect(() => {
    registerTizenKeys();
  }, []);

  const creds = session.creds;

  if (!creds) {
    return (
      <TvStage>
        <LoginScreen
          onLogin={(c, signal) => session.login(c, signal)}
          onExit={() => {
            setDialog('exit');
          }}
        />
        {dialog === 'exit' && (
          <ConfirmDialog
            title="Sair do app?"
            confirmLabel="Sair"
            onConfirm={exitApp}
            onCancel={() => {
              setDialog(null);
            }}
          />
        )}
      </TvStage>
    );
  }

  const homeActive = detail === null && player === null && dialog === null;
  const detailActive = player === null && dialog === null;

  return (
    <TvStage>
      {/* Escondido (não desmontado) enquanto o player toca: o fundo precisa ser transparente. */}
      <div style={{ display: player ? 'none' : 'block' }}>
        <HomeScreen
          key={session.accountKey ?? 'conta'}
          active={homeActive}
          onOpenMovie={(movie) => {
            setDetail({ kind: 'movie', movie });
          }}
          onOpenSeries={(series) => {
            setDetail({ kind: 'series', series });
          }}
          onPlayLive={(channels, index) => {
            setPlayer({ kind: 'live', channels, index });
          }}
          onLogout={() => {
            setDialog('logout');
          }}
          onExit={() => {
            setDialog('exit');
          }}
        />
        {detail?.kind === 'movie' && (
          <MovieDetailScreen
            key={detail.movie.id}
            movie={detail.movie}
            active={detailActive}
            onPlay={(movie, startAt) => {
              setPlayer({ kind: 'movie', movie, startAt });
            }}
            onClose={() => {
              setDetail(null);
            }}
          />
        )}
        {detail?.kind === 'series' && (
          <SeriesDetailScreen
            key={detail.series.id}
            series={detail.series}
            active={detailActive}
            onPlay={(series, episodes, index, startAt) => {
              setPlayer({ kind: 'episode', series, episodes, index, startAt });
            }}
            onClose={() => {
              setDetail(null);
            }}
          />
        )}
      </div>

      {player && (
        <PlayerScreen
          source={player}
          creds={creds}
          onClose={() => {
            setPlayer(null);
          }}
        />
      )}

      {dialog === 'exit' && (
        <ConfirmDialog
          title="Sair do app?"
          confirmLabel="Sair"
          onConfirm={exitApp}
          onCancel={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === 'logout' && (
        <ConfirmDialog
          title="Sair da conta?"
          text="O histórico e os favoritos desta conta continuam guardados na TV."
          confirmLabel="Sair da conta"
          onConfirm={() => {
            setDialog(null);
            setDetail(null);
            session.logout();
          }}
          onCancel={() => {
            setDialog(null);
          }}
        />
      )}
    </TvStage>
  );
}
