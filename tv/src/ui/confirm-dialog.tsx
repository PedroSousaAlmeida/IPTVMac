import { useState } from 'react';
import { useRemoteKeys } from './key-dispatcher';
import { TvButton } from './tv-button';

interface ConfirmDialogProps {
  title: string;
  text?: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Pergunta modal (sair do app, sair da conta). Foco começa em "Cancelar": OK por engano não faz nada. */
export function ConfirmDialog({
  title,
  text,
  confirmLabel,
  cancelLabel = 'Cancelar',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [focus, setFocus] = useState(1);
  useRemoteKeys((key) => {
    switch (key.action) {
      case 'left':
        setFocus(0);
        return true;
      case 'right':
        setFocus(1);
        return true;
      case 'ok':
        if (focus === 0) onConfirm();
        else onCancel();
        return true;
      case 'back':
        onCancel();
        return true;
      default:
        return true;
    }
  });
  return (
    <div className="tv-keyboard-backdrop">
      <div className="tv-player-panel">
        <h2 className="tv-message-title">{title}</h2>
        {text && <p className="tv-message-text">{text}</p>}
        <div className="tv-row" style={{ justifyContent: 'center' }}>
          <TvButton label={confirmLabel} focused={focus === 0} onClick={onConfirm} />
          <TvButton label={cancelLabel} primary focused={focus === 1} onClick={onCancel} />
        </div>
      </div>
    </div>
  );
}
