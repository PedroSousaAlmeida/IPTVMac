import { useEffect, useRef, useState } from 'react';
import { displayHost, errorMessage, isAborted, parseServerLink, type Credentials } from '../api';
import { useRemoteKeys } from '../ui/key-dispatcher';
import { KeyHints } from '../ui/key-hints';
import { OnscreenKeyboard } from '../ui/onscreen-keyboard';
import { TvButton } from '../ui/tv-button';
import { buildCredentials, fieldsFromLink, maskLink, type LoginFields } from './login-form';

interface LoginScreenProps {
  initial?: Partial<LoginFields>;
  /** `first`: nenhuma lista guardada (Voltar sai do app). `add`: vindo de Minhas listas. */
  mode?: 'first' | 'add';
  onLogin: (creds: Credentials, signal: AbortSignal, name: string) => Promise<unknown>;
  /** Voltar: sai do app (primeira lista) ou volta para Minhas listas. */
  onExit: () => void;
}

type FieldName = 'link' | 'username' | 'password' | 'name';
const FIELDS: readonly FieldName[] = ['link', 'username', 'password', 'name'];
const ITEMS: readonly (FieldName | 'submit')[] = [...FIELDS, 'submit'];

const LABELS: Record<FieldName, string> = {
  link: 'Link M3U ou servidor',
  username: 'Usuário',
  password: 'Senha',
  name: 'Nome da lista (opcional)',
};

const PLACEHOLDERS: Record<FieldName, string> = {
  link: 'http://servidor.com:8080/get.php?username=…',
  username: 'Usuário do provedor',
  password: 'Senha do provedor',
  name: 'Ex.: Casa, Provedor 2 (vazio: nome do servidor)',
};

/** Login pelo controle: cada campo abre o teclado na tela; o link M3U preenche o resto. */
export function LoginScreen({ initial, mode = 'first', onLogin, onExit }: LoginScreenProps) {
  const adding = mode === 'add';
  const [fields, setFields] = useState<LoginFields>({
    link: initial?.link ?? '',
    username: initial?.username ?? '',
    password: initial?.password ?? '',
    name: initial?.name ?? '',
  });
  const [focus, setFocus] = useState(0);
  const [editing, setEditing] = useState<FieldName | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const submit = () => {
    if (busy) return;
    const result = buildCredentials(fields);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError(null);
    onLogin(result.creds, controller.signal, fields.name).then(
      () => {
        // A sessão muda e quem abriu esta tela troca de tela; nada a fazer aqui.
      },
      (err: unknown) => {
        if (controller.signal.aborted || isAborted(err)) return;
        setBusy(false);
        setError(errorMessage(err)); // mensagem fixa, nunca o erro cru
      },
    );
  };

  useRemoteKeys((key) => {
    if (busy) {
      if (key.action === 'back') {
        abortRef.current?.abort();
        setBusy(false);
      }
      return true;
    }
    switch (key.action) {
      case 'up':
        setFocus((f) => Math.max(0, f - 1));
        return true;
      case 'down':
        setFocus((f) => Math.min(ITEMS.length - 1, f + 1));
        return true;
      case 'ok': {
        const item = ITEMS[focus];
        if (item === 'submit') submit();
        else if (item) setEditing(item);
        return true;
      }
      case 'green':
        submit();
        return true;
      case 'back':
        onExit();
        return true;
      default:
        return false;
    }
  }, editing === null);

  const parsed = fields.link.trim() ? parseServerLink(fields.link) : null;

  return (
    <div className="tv-row" style={{ height: 1080, alignItems: 'stretch' }}>
      <div
        className="tv-col"
        style={{
          width: 760,
          padding: '140px 72px',
          background: 'linear-gradient(160deg, #6e1527 0%, #2a1018 55%, #170d11 100%)',
        }}
      >
        <div className="tv-eyebrow">Sala de projeção</div>
        <h1 className="tv-display" style={{ fontSize: 96, margin: '16px 0 28px' }}>
          IPTV
        </h1>
        <p className="tv-dim" style={{ fontSize: 30, margin: 0 }}>
          Filmes, séries e TV ao vivo do seu provedor Xtream.
        </p>
        <p className="tv-dim" style={{ fontSize: 24, marginTop: 'auto' }}>
          Dica: cole o link M3U inteiro no primeiro campo e o usuário e a senha são preenchidos
          sozinhos.
        </p>
      </div>

      <div className="tv-col tv-fill" style={{ padding: '80px 120px 56px' }}>
        <h2 className="tv-title" style={{ marginBottom: 28 }}>
          {adding ? 'Adicionar lista' : 'Entrar'}
        </h2>
        {FIELDS.map((name, index) => {
          const focused = focus === index && !busy;
          const value = fields[name];
          const shown =
            name === 'password'
              ? '•'.repeat(value.length)
              : name === 'link'
                ? maskLink(value)
                : value;
          return (
            <div
              key={name}
              style={{ marginBottom: 20 }}
              onClick={() => {
                setFocus(index);
                setEditing(name);
              }}
            >
              <div className="tv-dim" style={{ fontSize: 24, marginBottom: 10 }}>
                {LABELS[name]}
              </div>
              <div
                className="tv-ellipsis"
                style={{
                  height: 76,
                  lineHeight: '70px',
                  padding: '0 28px',
                  borderRadius: 10,
                  fontSize: 30,
                  background: focused ? '#3a2029' : '#26161d',
                  border: `3px solid ${focused ? '#f2b65a' : 'rgba(244,236,226,0.12)'}`,
                  transform: focused ? 'scale(1.02)' : undefined,
                  transformOrigin: '0 50%',
                  transition: 'transform 120ms ease-out',
                }}
              >
                {shown || <span className="tv-dim">{PLACEHOLDERS[name]}</span>}
              </div>
              {name === 'link' && parsed?.server && (
                <div className="tv-dim" style={{ fontSize: 22, marginTop: 8 }}>
                  Servidor {displayHost(parsed.server)}
                </div>
              )}
            </div>
          );
        })}

        <div className="tv-row" style={{ marginTop: 16 }}>
          <TvButton
            label={busy ? (adding ? 'Conferindo…' : 'Entrando…') : adding ? 'Adicionar' : 'Entrar'}
            primary
            focused={focus === ITEMS.length - 1 && !busy}
            onClick={submit}
          />
          {busy && <div className="tv-spinner" style={{ width: 48, height: 48 }} />}
        </div>

        <div style={{ minHeight: 72, marginTop: 20 }}>
          {error && (
            <p className="tv-error-text" style={{ fontSize: 28, margin: 0 }} role="alert">
              {error}
            </p>
          )}
        </div>

        <div style={{ marginTop: 'auto' }}>
          <KeyHints
            hints={[
              { key: 'updown', label: 'Escolher campo' },
              { key: 'ok', label: 'Editar' },
              { key: 'green', label: adding ? 'Adicionar' : 'Entrar' },
              { key: 'back', label: busy ? 'Cancelar' : adding ? 'Voltar' : 'Sair' },
            ]}
          />
        </div>
      </div>

      {editing && (
        <OnscreenKeyboard
          label={LABELS[editing]}
          value={fields[editing]}
          secret={editing === 'password'}
          display={editing === 'link' ? maskLink : undefined}
          placeholder={PLACEHOLDERS[editing]}
          onChange={(value) => {
            setError(null);
            setFields((current) => ({ ...current, [editing]: value }));
          }}
          onClose={() => {
            if (editing === 'link') {
              const filled = fieldsFromLink(fields);
              setFields(filled);
              // Link M3U completo: vai direto para o nome (opcional), um passo antes de "Entrar".
              setFocus(filled.username && filled.password ? FIELDS.indexOf('name') : 1);
            } else {
              // Depois de editar, o foco desce sozinho para o próximo campo.
              setFocus((f) => Math.min(ITEMS.length - 1, f + 1));
            }
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
