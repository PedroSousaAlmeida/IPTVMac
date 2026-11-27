import type { CSSProperties, ReactNode } from 'react';

interface StatusMessageProps {
  title: string;
  text?: string;
  error?: boolean;
  loading?: boolean;
  children?: ReactNode;
  style?: CSSProperties;
}

/** Carregando / vazio / erro. Erro sempre com mensagem fixa (nunca o texto cru da rede). */
export function StatusMessage({
  title,
  text,
  error = false,
  loading = false,
  children,
  style,
}: StatusMessageProps) {
  return (
    <div className="tv-message" style={style}>
      {loading && <div className="tv-spinner" style={{ marginBottom: 32 }} />}
      <h2 className={`tv-message-title${error ? ' tv-error-text' : ''}`}>{title}</h2>
      {text && <p className="tv-message-text">{text}</p>}
      {children}
    </div>
  );
}
