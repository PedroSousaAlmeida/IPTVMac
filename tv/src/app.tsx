import { useEffect, useState } from 'react';
import type { Movie, Series } from './api';
import { appData, useSession } from './data';
import { HomeScreen } from './screens/home-screen';
import { ListsScreen } from './screens/lists-screen';
import { LoginScreen } from './screens/login-screen';
import { MovieDetailScreen } from './screens/movie-detail-screen';
import { PlayerScreen, type PlayerSource } from './screens/player-screen';
import { SeriesDetailScreen } from './screens/series-detail-screen';
import { useShellUpdate } from './shell-update';
import { ConfirmDialog } from './ui/confirm-dialog';
import { OutageDialog } from './ui/outage-dialog';
import { registerTizenKeys } from './ui/remote-keys';
import { TvStage } from './ui/tv-stage';
import { UpdateDialog } from './ui/update-dialog';
import './ui/theme.css';

type Detail = { kind: 'movie'; movie: Movie } | { kind: 'series'; series: Series };
type Dialog = 'exit' | null;

/** Fecha o app na TV. No navegador não há o que fechar. */
function exitApp(): void {
  try {
    window.tizen?.application.getCurrentApplication().exit();
  } catch {
    // Sem permissão/sem Tizen: ignora.
  }
}

/**
 * Raiz: login (nenhuma lista), Minhas listas (listas mas nenhuma ativa) ou início da lista ativa;
 * detalhes, player e Minhas listas por cima do início (que continua montado e guarda onde o foco
 * estava). Só a camada de cima recebe o controle remoto. Trocar de lista remonta o início
 * (`key`), e o `AppData` cancela as cargas da anterior e abre a nova com o cache dela.
 */
export function App() {
  const session = useSession();
  const update = useShellUpdate();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [player, setPlayer] = useState<PlayerSource | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [lists, setLists] = useState(false);
  // O failover trocou a lista em uso: os detalhes abertos são da anterior (ids de outra lista).
  const [shownAccount, setShownAccount] = useState(session.accountKey);
  if (shownAccount !== session.accountKey) {
    setShownAccount(session.accountKey);
    setDetail(null);
  }

  useEffect(() => {
    registerTizenKeys();
  }, []);

  // Com vídeo tocando, o failover espera o player fechar.
  const playing = player !== null;
  useEffect(() => {
    appData().session.setPlaying(playing);
  }, [playing]);

  const creds = session.creds;
  const askExit = () => {
    setDialog('exit');
  };
  const backToHome = () => {
    setLists(false);
    setDetail(null);
    setPlayer(null);
  };

  if (!creds) {
    return (
      <TvStage>
        {session.accounts.length === 0 ? (
          <LoginScreen
            onLogin={(c, signal, name) =>
              // Removeram a última lista com Minhas listas aberta: entra fechando as camadas.
              session.login(c, signal, name).then((info) => {
                backToHome();
                return info;
              })
            }
            onExit={askExit}
          />
        ) : (
          <ListsScreen onSwitched={backToHome} onClose={askExit} />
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
      </TvStage>
    );
  }

  // "Nenhuma lista respondeu" / "Sem internet": por cima do início, nunca por cima do vídeo.
  const outageShown = session.outage !== null && player === null && dialog === null && !lists;
  // Versão nova esperando o OK: pergunta fora do vídeo (espera o player fechar), fora de Minhas
  // listas e depois do aviso de queda.
  const updateShown =
    update.offer !== null && player === null && dialog === null && !lists && !outageShown;
  const homeActive =
    detail === null && player === null && dialog === null && !lists && !outageShown && !updateShown;
  const detailActive = player === null && dialog === null && !lists && !outageShown && !updateShown;
  // Início coberto (detalhes, player ou Minhas listas): escondido, não desmontado (guarda o foco).
  // Escondido não pinta nem compõe as camadas dele na GPU e não pede detalhes/fundo do destaque.
  const homeVisible = detail === null && player === null && !lists;

  return (
    <TvStage>
      {/* O player precisa do fundo transparente: tudo que fica por baixo dele sai da tela. */}
      <div style={{ display: homeVisible ? 'block' : 'none' }}>
        <HomeScreen
          key={session.accountKey ?? 'conta'}
          active={homeActive}
          visible={homeVisible}
          onOpenMovie={(movie) => {
            setDetail({ kind: 'movie', movie });
          }}
          onOpenSeries={(series) => {
            setDetail({ kind: 'series', series });
          }}
          onPlayLive={(channels, index) => {
            setPlayer({ kind: 'live', channels, index });
          }}
          onPlayMovie={(movie, startAt) => {
            setPlayer({ kind: 'movie', movie, startAt });
          }}
          onOpenLists={() => {
            setLists(true);
          }}
          onExit={askExit}
        />
      </div>
      <div style={{ display: player || lists ? 'none' : 'block' }}>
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

      {lists && (
        <ListsScreen
          onSwitched={backToHome}
          onClose={() => {
            setLists(false);
          }}
        />
      )}

      {outageShown && session.outage && (
        <OutageDialog
          kind={session.outage}
          retrying={session.retrying}
          onAction={(action) => {
            if (action === 'retry') {
              void session.retryAllLists();
              return;
            }
            session.dismissOutage();
            if (action === 'lists') setLists(true);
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

      {updateShown && (
        <UpdateDialog
          offer={update.offer}
          applying={update.applying}
          onApply={update.apply}
          onPostpone={update.postpone}
        />
      )}
    </TvStage>
  );
}
