import { useState } from 'react';
import { useSession, type AccountSummary } from '../data';
import { noticeText } from '../data/failover';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { useRemoteKeys } from '../ui/key-dispatcher';
import { KeyHints } from '../ui/key-hints';
import { OnscreenKeyboard } from '../ui/onscreen-keyboard';
import { LoginScreen } from './login-screen';

interface ListsScreenProps {
  /** Trocou de lista ou adicionou uma nova: o App fecha esta tela e volta ao início. */
  onSwitched: () => void;
  /** Voltar: fecha (com lista ativa) ou pergunta se sai do app (sem nenhuma). */
  onClose: () => void;
}

type Dialog =
  | { kind: 'rename'; account: AccountSummary; draft: string }
  | { kind: 'remove'; account: AccountSummary }
  | { kind: 'history'; account: AccountSummary }
  | null;

const ROW_HEIGHT = 112;
const ROW_GAP = 16;
/**
 * Linhas visíveis (o resto rola com transform, sem reflow). 5 x 128 = 640 px cabem nos ~712 px
 * entre o cabeçalho e as dicas, e nos ~656 px quando o "Removendo…" aparece; 6 cortavam a última.
 */
const VISIBLE_ROWS = 5;

/**
 * Minhas listas: cada conta Xtream com nome e host (nunca a senha). OK troca, amarelo renomeia,
 * vermelho remove (pergunta antes, e de novo se apaga o histórico), verde adiciona.
 */
export function ListsScreen({ onSwitched, onClose }: ListsScreenProps) {
  const session = useSession();
  const { accounts, activeList, preferredId, failover, autoFailover } = session;
  const [focus, setFocus] = useState(() =>
    Math.max(
      0,
      accounts.findIndex((a) => a.id === activeList?.id),
    ),
  );
  const [dialog, setDialog] = useState<Dialog>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);

  // Depois das listas: "Adicionar lista" e o interruptor do failover.
  const addIndex = accounts.length;
  const autoIndex = accounts.length + 1;
  const count = accounts.length + 2;
  const index = Math.min(focus, count - 1);
  const focused: AccountSummary | undefined = accounts[index];

  const remove = (account: AccountSummary, deleteHistory: boolean) => {
    setDialog(null);
    setBusy(true);
    session.removeAccount(account.id, { deleteHistory }).then(
      () => {
        setBusy(false);
      },
      () => {
        setBusy(false);
      },
    );
  };

  useRemoteKeys(
    (key) => {
      if (busy) return true;
      switch (key.action) {
        case 'up':
          setFocus(Math.max(0, index - 1));
          return true;
        case 'down':
          setFocus(Math.min(count - 1, index + 1));
          return true;
        case 'ok':
          if (index === autoIndex) {
            session.setAutoFailover(!autoFailover);
          } else if (!focused) {
            setAdding(true);
          } else if (focused.id === activeList?.id) {
            onClose();
          } else {
            session.switchAccount(focused.id);
            onSwitched();
          }
          return true;
        case 'green':
          setAdding(true);
          return true;
        case 'yellow':
          if (focused) setDialog({ kind: 'rename', account: focused, draft: focused.name });
          return true;
        case 'red':
          if (focused) setDialog({ kind: 'remove', account: focused });
          return true;
        case 'back':
          onClose();
          return true;
        default:
          return false;
      }
    },
    dialog === null && !adding,
  );

  if (adding) {
    return (
      <LoginScreen
        mode="add"
        onLogin={(creds, signal, name) =>
          session.login(creds, signal, name).then(() => {
            setAdding(false);
            onSwitched();
          })
        }
        onExit={() => {
          setAdding(false);
        }}
      />
    );
  }

  const offset = Math.max(0, Math.min(index - 2, count - VISIBLE_ROWS)) * (ROW_HEIGHT + ROW_GAP);

  return (
    <div className="tv-col" style={{ height: 1080, padding: '96px 160px 56px' }}>
      <div className="tv-eyebrow">Contas Xtream</div>
      <h1 className="tv-title" style={{ margin: '12px 0 8px' }}>
        Minhas listas
      </h1>
      <p className="tv-dim" style={{ fontSize: 26, margin: '0 0 40px' }}>
        {failover
          ? `${noticeText(failover, (id) => accounts.find((a) => a.id === id)?.name).message} Escolha a preferida para voltar.`
          : activeList
            ? `Em uso: ${activeList.name}`
            : 'Escolha uma lista para abrir.'}
      </p>

      <div
        style={{
          height: VISIBLE_ROWS * (ROW_HEIGHT + ROW_GAP),
          flexShrink: 0,
          overflow: 'hidden',
          width: 1200,
        }}
      >
        <div
          style={{ transform: `translateY(${-offset}px)`, transition: 'transform 160ms ease-out' }}
        >
          {accounts.map((account, i) => (
            <ListRow
              key={account.id}
              account={account}
              active={account.id === activeList?.id}
              preferred={
                failover && account.id === preferredId
                  ? failover.preferredIsBack
                    ? 'Preferida · voltou'
                    : 'Preferida · indisponível'
                  : null
              }
              focused={i === index && dialog === null}
              onClick={() => {
                setFocus(i);
                if (account.id !== activeList?.id) {
                  session.switchAccount(account.id);
                  onSwitched();
                }
              }}
            />
          ))}
          <div
            className={`tv-side-item${index === addIndex && dialog === null ? ' is-focused' : ''}`}
            style={{ height: ROW_HEIGHT, marginBottom: ROW_GAP, fontSize: 32 }}
            onClick={() => {
              setAdding(true);
            }}
          >
            + Adicionar lista
          </div>
          <div
            className={`tv-side-item${index === autoIndex && dialog === null ? ' is-focused' : ''}`}
            style={{ height: ROW_HEIGHT, marginBottom: ROW_GAP, fontSize: 30 }}
            onClick={() => {
              setFocus(autoIndex);
              session.setAutoFailover(!autoFailover);
            }}
          >
            <span className="tv-fill">Trocar de lista automaticamente se a atual cair</span>
            <span className="tv-side-count">{autoFailover ? 'Ligado' : 'Desligado'}</span>
          </div>
        </div>
      </div>

      {busy && (
        <div className="tv-row" style={{ marginTop: 16 }}>
          <div className="tv-spinner" style={{ width: 40, height: 40 }} />
          <span className="tv-dim">Removendo…</span>
        </div>
      )}

      <div style={{ marginTop: 'auto' }}>
        <KeyHints
          hints={[
            { key: 'updown', label: 'Escolher' },
            {
              key: 'ok',
              label: focused ? 'Abrir' : index === autoIndex ? 'Ligar/desligar' : 'Adicionar',
            },
            { key: 'green', label: 'Adicionar' },
            ...(focused
              ? [
                  { key: 'yellow' as const, label: 'Renomear' },
                  { key: 'red' as const, label: 'Remover' },
                ]
              : []),
            { key: 'back', label: activeList ? 'Voltar' : 'Sair' },
          ]}
        />
      </div>

      {dialog?.kind === 'rename' && (
        <OnscreenKeyboard
          label="Nome da lista"
          value={dialog.draft}
          placeholder={dialog.account.host}
          onChange={(draft) => {
            setDialog({ ...dialog, draft });
          }}
          onClose={() => {
            session.renameAccount(dialog.account.id, dialog.draft);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'remove' && (
        <ConfirmDialog
          title={`Remover “${dialog.account.name}”?`}
          text="A lista sai desta TV. Para voltar a usá-la, adicione de novo."
          confirmLabel="Remover"
          onConfirm={() => {
            setDialog({ kind: 'history', account: dialog.account });
          }}
          onCancel={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'history' && (
        <ConfirmDialog
          title="Apagar também o histórico?"
          text="Histórico, favoritos e “continuar assistindo” desta lista. Se mantiver, eles voltam ao adicionar a mesma lista de novo."
          confirmLabel="Apagar histórico"
          cancelLabel="Manter"
          onConfirm={() => {
            remove(dialog.account, true);
          }}
          onCancel={() => {
            remove(dialog.account, false);
          }}
        />
      )}
    </div>
  );
}

interface ListRowProps {
  account: AccountSummary;
  active: boolean;
  /** Failover valendo: selo da escolhida pelo usuário (OK nela volta para ela). */
  preferred: string | null;
  focused: boolean;
  onClick: () => void;
}

function ListRow({ account, active, preferred, focused, onClick }: ListRowProps) {
  const classes = ['tv-side-item'];
  if (active) classes.push('is-selected');
  if (focused) classes.push('is-focused');
  return (
    <div
      className={classes.join(' ')}
      style={{ height: ROW_HEIGHT, marginBottom: ROW_GAP }}
      onClick={onClick}
    >
      <div className="tv-col tv-fill" style={{ minWidth: 0 }}>
        <span className="tv-ellipsis" style={{ fontSize: 34 }}>
          {account.name}
        </span>
        <span className="tv-ellipsis" style={{ fontSize: 24, opacity: 0.75 }}>
          {account.host}
        </span>
      </div>
      {active && <span className="tv-side-count">Em uso</span>}
      {preferred && <span className="tv-side-count">{preferred}</span>}
    </div>
  );
}
