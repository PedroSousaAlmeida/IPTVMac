import { useState } from 'react';
import { outageText, type OutageKind } from '../data/failover';
import { useRemoteKeys } from './key-dispatcher';
import { TvButton } from './tv-button';

export type OutageAction = 'retry' | 'lists' | 'dismiss';

/** Botões na ordem do foco (← →). Sem internet não adianta ir às listas. */
export function outageActions(kind: OutageKind): { id: OutageAction; label: string }[] {
  return kind === 'offline'
    ? [
        { id: 'retry', label: 'Tentar de novo' },
        { id: 'dismiss', label: 'Fechar' },
      ]
    : [
        { id: 'retry', label: 'Tentar de novo' },
        { id: 'lists', label: 'Minhas listas' },
        { id: 'dismiss', label: 'Ver catálogo salvo' },
      ];
}

interface OutageDialogProps {
  kind: OutageKind;
  /** "Tentar de novo" testando as listas. */
  retrying: boolean;
  onAction: (action: OutageAction) => void;
}

/**
 * "Nenhuma das suas listas respondeu" / "Sem internet" por cima do início (o catálogo salvo
 * continua atrás). Foco começa em "Tentar de novo"; Voltar fecha.
 */
export function OutageDialog({ kind, retrying, onAction }: OutageDialogProps) {
  const actions = outageActions(kind);
  const [focus, setFocus] = useState(0);
  const safeFocus = Math.min(focus, actions.length - 1);
  const { title, text } = outageText(kind);

  useRemoteKeys((key) => {
    switch (key.action) {
      case 'left':
        setFocus(Math.max(0, safeFocus - 1));
        return true;
      case 'right':
        setFocus(Math.min(actions.length - 1, safeFocus + 1));
        return true;
      case 'ok': {
        const action = actions[safeFocus];
        if (action && !(retrying && action.id === 'retry')) onAction(action.id);
        return true;
      }
      case 'back':
        onAction('dismiss');
        return true;
      default:
        return true;
    }
  });

  return (
    <div className="tv-keyboard-backdrop" role="alertdialog" aria-label={title}>
      <div className="tv-player-panel">
        <h2 className={`tv-message-title${kind === 'offline' ? '' : ' tv-error-text'}`}>{title}</h2>
        <p className="tv-message-text">{retrying ? 'Testando suas listas…' : text}</p>
        {retrying && <div className="tv-spinner" style={{ margin: '0 auto 32px' }} />}
        <div className="tv-row" style={{ justifyContent: 'center' }}>
          {actions.map((action, i) => (
            <TvButton
              key={action.id}
              label={action.label}
              primary={i === 0}
              focused={i === safeFocus}
              onClick={() => {
                if (!(retrying && action.id === 'retry')) onAction(action.id);
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
