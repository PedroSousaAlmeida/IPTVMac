import { useEffect, useState } from 'react';
import { errorMessage, type AccountInfo } from '@tv/api';
import { useSession, type AccountSummary } from '@tv/data';
import { Dialog } from '../components/common';
import { Icon, type IconName } from '../components/icon';
import { updateMessage } from '../lib/updates';
import { desktopUpdates, useDesktopUpdate } from '../lib/use-updates';
import { ListForm } from './login';

export type SettingsTab = 'lists' | 'account' | 'about';

const TABS: readonly { id: SettingsTab; label: string; icon: IconName }[] = [
  { id: 'lists', label: 'Listas', icon: 'list' },
  { id: 'account', label: 'Conta', icon: 'user' },
  { id: 'about', label: 'Atalhos e sobre', icon: 'info' },
];

function ListRow({
  account,
  active,
  onRemove,
}: {
  account: AccountSummary;
  active: boolean;
  onRemove: (a: AccountSummary) => void;
}) {
  const { switchAccount, renameAccount } = useSession();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(account.name);
  const commit = () => {
    const trimmed = name.trim();
    if (trimmed && trimmed !== account.name) renameAccount(account.id, trimmed);
    setEditing(false);
  };
  return (
    <div className="list-item">
      <Icon name="server" size={18} />
      <div className="grow">
        {editing ? (
          <input
            autoFocus
            value={name}
            aria-label="Nome da lista"
            onChange={(e) => {
              setName(e.target.value);
            }}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') {
                e.stopPropagation();
                setName(account.name);
                setEditing(false);
              }
            }}
          />
        ) : (
          <div className="name">
            {account.name}
            {active && <span className="pill">Em uso</span>}
          </div>
        )}
        <div className="sub">
          {account.username} · {account.host}
        </div>
      </div>
      {!active && (
        <button
          type="button"
          className="btn small"
          onClick={() => {
            switchAccount(account.id);
          }}
        >
          Usar
        </button>
      )}
      <button
        type="button"
        className="btn ghost icon"
        title="Renomear"
        onClick={() => {
          setName(account.name);
          setEditing(true);
        }}
      >
        <Icon name="pencil" size={15} />
      </button>
      <button
        type="button"
        className="btn ghost icon danger"
        title="Remover"
        onClick={() => {
          onRemove(account);
        }}
      >
        <Icon name="trash" size={15} />
      </button>
    </div>
  );
}

function ListsTab() {
  const { accounts, activeList, removeAccount, autoFailover, setAutoFailover } = useSession();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<AccountSummary | null>(null);
  const [deleteHistory, setDeleteHistory] = useState(false);
  return (
    <>
      <p className="muted" style={{ marginTop: 0 }}>
        Listas (contas Xtream) guardadas neste computador. A senha nunca aparece aqui.
      </p>
      <div className="list-table">
        {accounts.map((a) => (
          <ListRow
            key={a.id}
            account={a}
            active={a.id === activeList?.id}
            onRemove={(acc) => {
              setDeleteHistory(false);
              setRemoving(acc);
            }}
          />
        ))}
      </div>
      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            setAdding(true);
          }}
        >
          <Icon name="plus" size={15} />
          Adicionar lista
        </button>
      </div>
      <label className="check-row">
        <input
          type="checkbox"
          checked={autoFailover}
          onChange={(e) => {
            setAutoFailover(e.target.checked);
          }}
        />
        Trocar de lista automaticamente se a atual cair (testa as outras na ordem e avisa)
      </label>
      {adding && (
        <Dialog
          small
          title="Adicionar lista"
          onClose={() => {
            setAdding(false);
          }}
        >
          <ListForm
            submitLabel="Adicionar"
            onDone={() => {
              setAdding(false);
            }}
          />
        </Dialog>
      )}
      {removing && (
        <Dialog
          small
          title="Remover lista"
          onClose={() => {
            setRemoving(null);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setRemoving(null);
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  const id = removing.id;
                  setRemoving(null);
                  void removeAccount(id, { deleteHistory });
                }}
              >
                Remover
              </button>
            </>
          }
        >
          <p className="muted" style={{ marginTop: 0 }}>
            Remover <strong style={{ color: 'var(--screen)' }}>{removing.name}</strong> deste
            computador? O cache do catálogo dela sai junto.
            {accounts.length === 1 ? ' Era a única lista: o app volta para a tela de entrada.' : ''}
          </p>
          <label className="check-row">
            <input
              type="checkbox"
              checked={deleteHistory}
              onChange={(e) => {
                setDeleteHistory(e.target.checked);
              }}
            />
            Apagar também histórico, favoritos e “continuar assistindo” dela
          </label>
        </Dialog>
      )}
    </>
  );
}

function formatDate(ms: number | undefined): string {
  if (ms === undefined) return 'Sem data';
  return new Date(ms).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function AccountTab() {
  const { activeList, account, refreshAccount } = useSession();
  const [info, setInfo] = useState<AccountInfo | null>(account);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(account === null);
  useEffect(() => {
    const controller = new AbortController();
    refreshAccount(controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return;
        setInfo(value);
        setLoading(false);
      },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(err));
        setLoading(false);
      },
    );
    return () => {
      controller.abort();
    };
  }, [refreshAccount]);
  return (
    <dl className="kv">
      <dt>Lista</dt>
      <dd>{activeList?.name ?? '—'}</dd>
      <dt>Servidor</dt>
      <dd>{activeList?.host ?? '—'}</dd>
      <dt>Usuário</dt>
      <dd>{activeList?.username ?? '—'}</dd>
      <dt>Situação</dt>
      <dd>{loading ? 'Consultando…' : error ? error : (info?.status ?? 'Desconhecida')}</dd>
      <dt>Validade</dt>
      <dd>{loading ? '…' : formatDate(info?.expiresAt)}</dd>
      <dt>Conexões</dt>
      <dd>
        {info?.maxConnections !== undefined
          ? `${info.activeConnections ?? 0} de ${info.maxConnections} em uso`
          : '—'}
      </dd>
      {info?.isTrial && (
        <>
          <dt>Teste</dt>
          <dd>Conta de teste</dd>
        </>
      )}
    </dl>
  );
}

const SHORTCUTS: readonly [string, string][] = [
  ['Ctrl+1 / 2 / 3 / 4', 'Início, Filmes, Séries, TV ao vivo'],
  ['Esc ou botão voltar do mouse', 'Voltar (detalhes, categoria) / parar o vídeo'],
  ['Ctrl+F', 'Buscar'],
  ['Setas + Enter', 'Andar nas fileiras, na grade e na lista e abrir'],
  ['Duplo clique na capa', 'Assistir direto'],
  ['F11', 'Tela cheia do app'],
  ['Na janela do vídeo', '←/→ 10 s · Shift+←/→ 30 s · espaço pausa · F tela cheia · Esc volta'],
];

/** Versão instalada + "Procurar atualização" (só no app de Windows empacotado). */
function UpdateSection() {
  const state = useDesktopUpdate();
  const updates = desktopUpdates();
  const version = state?.current ?? window.iptvDesktop?.version ?? '';
  const message = updateMessage(state);
  const busy =
    state?.status === 'checking' ||
    state?.status === 'downloading' ||
    state?.status === 'downloaded' ||
    state?.status === 'installing';
  return (
    <div className="update-section" style={{ marginTop: 24 }}>
      <p>
        <strong>Versão atual {version || '—'}</strong>
      </p>
      {message && (
        <p className="muted" role="status">
          {message}
        </p>
      )}
      {updates && state?.status !== 'disabled' && (
        <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
          {state?.status === 'available' ? (
            <button type="button" className="btn small" onClick={() => void updates.download()}>
              Atualizar agora
            </button>
          ) : (
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => void updates.check()}
            >
              {state?.status === 'checking' ? 'Procurando…' : 'Procurar atualização'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function AboutTab() {
  const desktop = typeof window !== 'undefined' && window.iptvDesktop !== undefined;
  return (
    <>
      <dl className="kv">
        {SHORTCUTS.map(([k, v]) => (
          <div key={k} style={{ display: 'contents' }}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="muted" style={{ marginTop: 24 }}>
        M.E.U · player{' '}
        {desktop ? 'mpv com a interface uosc, em janela própria' : '<video> do navegador'}. Filmes,
        séries e TV ao vivo via Xtream Codes.
      </p>
      {desktop && <UpdateSection />}
    </>
  );
}

export function SettingsDialog({ tab, onClose }: { tab: SettingsTab; onClose: () => void }) {
  const [current, setCurrent] = useState<SettingsTab>(tab);
  return (
    <Dialog
      title="Configurações"
      onClose={onClose}
      tabs={
        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={current === t.id}
              className={current === t.id ? 'on' : undefined}
              onClick={() => {
                setCurrent(t.id);
              }}
            >
              <Icon name={t.icon} size={15} />
              {t.label}
            </button>
          ))}
        </div>
      }
    >
      {current === 'lists' && <ListsTab />}
      {current === 'account' && <AccountTab />}
      {current === 'about' && <AboutTab />}
    </Dialog>
  );
}
