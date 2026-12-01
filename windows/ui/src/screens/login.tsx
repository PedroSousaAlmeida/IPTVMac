import { useEffect, useRef, useState, type FormEvent } from 'react';
import { errorMessage, isAborted, parseServerLink } from '@tv/api';
import { useSession } from '@tv/data';
import { buildCredentials, maskLink } from '@tv/screens/login-form';
import { Icon } from '../components/icon';

/**
 * Formulário de lista (login do app e "Adicionar lista"): link M3U ou endereço do servidor; se o
 * link já traz usuário e senha, os campos somem (como no `LoginView` do Mac).
 */
export function ListForm({
  submitLabel,
  onDone,
  autoFocus = true,
}: {
  submitLabel: string;
  onDone?: () => void;
  autoFocus?: boolean;
}) {
  const { login } = useSession();
  const [link, setLink] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [linkFocused, setLinkFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      abort.current?.abort();
    },
    [],
  );

  const parsed = link.trim() ? parseServerLink(link) : null;
  const fromLink = Boolean(parsed?.username && parsed.password);
  const showCredentials = link.trim() !== '' && !fromLink;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const result = buildCredentials({ link, username, password });
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setBusy(true);
    setError(null);
    const controller = new AbortController();
    abort.current = controller;
    login(result.creds, controller.signal, name.trim() || undefined).then(
      () => {
        setBusy(false);
        onDone?.();
      },
      (err: unknown) => {
        if (controller.signal.aborted || isAborted(err)) return;
        setBusy(false);
        setError(errorMessage(err));
      },
    );
  };

  return (
    <form className="form-stack" onSubmit={submit} noValidate>
      <label className="field">
        <Icon name="link" size={16} />
        <input
          autoFocus={autoFocus}
          value={fromLink && !linkFocused ? maskLink(link) : link}
          placeholder="Cole seu link M3U ou o endereço do servidor"
          spellCheck={false}
          autoComplete="off"
          disabled={busy}
          onChange={(e) => {
            setLink(e.target.value);
            setError(null);
          }}
          // A senha do link só aparece enquanto o campo está em edição.
          onFocus={() => {
            setLinkFocused(true);
          }}
          onBlur={() => {
            setLinkFocused(false);
          }}
        />
      </label>
      {fromLink && parsed?.username && (
        <div className="link-status">
          <Icon name="check" size={14} />
          Usuário <strong>{parsed.username}</strong> encontrado no link
        </div>
      )}
      {showCredentials && (
        <>
          <label className="field">
            <Icon name="user" size={16} />
            <input
              value={username}
              placeholder="Usuário"
              autoComplete="username"
              spellCheck={false}
              disabled={busy}
              onChange={(e) => {
                setUsername(e.target.value);
                setError(null);
              }}
            />
          </label>
          <label className="field">
            <Icon name="lock" size={16} />
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              placeholder="Senha"
              autoComplete="current-password"
              disabled={busy}
              onChange={(e) => {
                setPassword(e.target.value);
                setError(null);
              }}
            />
            <button
              type="button"
              className="btn ghost icon small"
              title={showPassword ? 'Esconder senha' : 'Mostrar senha'}
              onClick={() => {
                setShowPassword((s) => !s);
              }}
            >
              <Icon name="eye" size={15} />
            </button>
          </label>
        </>
      )}
      <label className="field">
        <Icon name="pencil" size={16} />
        <input
          value={name}
          placeholder="Nome da lista (opcional)"
          spellCheck={false}
          disabled={busy}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </label>
      {error && (
        <div className="error-banner" role="alert">
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </div>
      )}
      <button type="submit" className="btn primary" disabled={busy} style={{ marginTop: 6 }}>
        {busy ? 'Conectando…' : submitLabel}
      </button>
    </form>
  );
}

export function LoginScreen() {
  return (
    <div className="login">
      <div className="login-card">
        <div className="login-head">
          <div className="app-glyph">
            <Icon name="film" size={30} />
          </div>
          <h1>M.E.U</h1>
          <p>Entre com os dados do seu provedor IPTV</p>
        </div>
        <ListForm submitLabel="Entrar" />
        <div className="login-foot">
          <Icon name="lock" size={12} />O login fica guardado só neste computador.
        </div>
      </div>
    </div>
  );
}
