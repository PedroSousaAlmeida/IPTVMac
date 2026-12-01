import { useEffect, useState } from 'react';
import { displayHost } from '../api';
import { useCatalog, useSession } from '../data';
import { checkMessage, useShellUpdate } from '../shell-update';
import { useRemoteKeys } from '../ui/key-dispatcher';
import { KeyHints } from '../ui/key-hints';
import { TvButton } from '../ui/tv-button';

interface AccountPanelProps {
  active: boolean;
  onFocusTabs: () => void;
  /** Abre Minhas listas (trocar, adicionar, renomear, remover). */
  onOpenLists: () => void;
}

type Action = 'refresh' | 'lists' | 'update';

/**
 * Aba Conta: lista em uso, servidor, validade, conexões, atualizar catálogos e trocar de lista
 * (botão ou tecla vermelha). Nunca mostra a senha.
 */
export function AccountPanel({ active, onFocusTabs, onOpenLists }: AccountPanelProps) {
  const session = useSession();
  const movies = useCatalog('movie');
  const series = useCatalog('series');
  const live = useCatalog('live');
  const update = useShellUpdate();
  const [focus, setFocus] = useState(0);
  const actions: { id: Action; label: string }[] = [
    { id: 'refresh', label: 'Atualizar catálogos' },
    { id: 'lists', label: session.accounts.length > 1 ? 'Trocar de lista' : 'Minhas listas' },
  ];
  if (update.supported) {
    actions.push({
      id: 'update',
      label: update.checking ? 'Procurando…' : 'Procurar atualização',
    });
  }
  const refreshing = movies.refreshing || series.refreshing || live.refreshing;
  const { refreshAccount } = session;
  const [accountRun, setAccountRun] = useState(0);

  // Com credenciais salvas a sessão abre sem `account`: busca situação/validade/conexões ao abrir
  // a aba (e de novo em "Atualizar catálogos"). Falha de rede só mantém o que já havia.
  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    refreshAccount(controller.signal).catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, [active, refreshAccount, accountRun]);

  const run = (id: Action) => {
    if (id === 'refresh') {
      void movies.refresh();
      void series.refresh();
      void live.refresh();
      setAccountRun((n) => n + 1);
    } else if (id === 'update') {
      void update.check();
    } else {
      onOpenLists();
    }
  };

  useRemoteKeys((key) => {
    switch (key.action) {
      case 'left':
        setFocus(Math.max(0, focus - 1));
        return true;
      case 'right':
        setFocus(Math.min(actions.length - 1, focus + 1));
        return true;
      case 'up':
      case 'back':
        onFocusTabs();
        return true;
      case 'red':
        onOpenLists();
        return true;
      case 'ok': {
        const action = actions[focus];
        if (action) run(action.id);
        return true;
      }
      default:
        return false;
    }
  }, active);

  const account = session.account;
  const rows: [string, string][] = [
    ['Lista', session.activeList?.name ?? '—'],
    ['Servidor', session.creds ? displayHost(session.creds.server) : '—'],
    ['Usuário', session.creds?.username ?? '—'],
    ['Situação', account?.status === 'Active' ? 'Ativa' : (account?.status ?? '—')],
    [
      'Validade',
      account?.expiresAt !== undefined
        ? new Date(account.expiresAt).toLocaleDateString('pt-BR')
        : 'Sem data',
    ],
    [
      'Conexões',
      account?.maxConnections !== undefined
        ? `${account.activeConnections ?? 0} de ${account.maxConnections}`
        : '—',
    ],
    ['Filmes', String(movies.items.length)],
    ['Séries', String(series.items.length)],
    ['Canais', String(live.items.length)],
    ['Versão do app', update.current],
  ];
  const updateNote = checkMessage(update.lastCheck);

  return (
    <div className="tv-col" style={{ height: 948, padding: '24px 72px 0' }}>
      <h2 className="tv-title" style={{ marginBottom: 32 }}>
        Conta
      </h2>
      <div style={{ width: 1100 }}>
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="tv-row"
            style={{ height: 58, borderBottom: '1px solid rgba(244,236,226,0.08)' }}
          >
            <span className="tv-dim" style={{ width: 300 }}>
              {label}
            </span>
            <span className="tv-ellipsis tv-fill">{value}</span>
          </div>
        ))}
      </div>
      <div className="tv-row" style={{ marginTop: 48 }}>
        {actions.map((action, index) => (
          <TvButton
            key={action.id}
            label={action.id === 'refresh' && refreshing ? 'Atualizando…' : action.label}
            primary={index === 0}
            focused={active && index === focus}
            onClick={() => {
              setFocus(index);
              run(action.id);
            }}
          />
        ))}
      </div>
      {updateNote && (
        <p role="status" style={{ fontSize: 26, marginTop: 24, maxWidth: 1200 }}>
          {updateNote}
        </p>
      )}
      <p className="tv-dim" style={{ fontSize: 24, marginTop: 32, maxWidth: 1200 }}>
        Histórico, favoritos e “continuar assistindo” ficam guardados nesta TV, separados por lista.
        {session.accounts.length > 1 && ` ${session.accounts.length} listas guardadas.`}
      </p>
      <div style={{ marginTop: 'auto', height: 72 }}>
        <KeyHints
          hints={[
            { key: 'arrows', label: 'Escolher' },
            { key: 'ok', label: 'Confirmar' },
            { key: 'red', label: 'Trocar lista' },
            { key: 'back', label: 'Abas' },
          ]}
        />
      </div>
    </div>
  );
}
