import { useState } from 'react';
import type { PendingUpdate } from '../../shell/contract';
import { formatRelease } from '../shell-update';
import { useRemoteKeys } from './key-dispatcher';
import { TvButton } from './tv-button';

interface UpdateDialogProps {
  offer: PendingUpdate;
  applying: boolean;
  onApply: () => void;
  onPostpone: () => void;
}

/**
 * "Nova versão disponível": Atualizar agora (recarrega já na nova) ou Depois (pergunta na próxima
 * abertura). Foco começa em "Atualizar agora"; Voltar = Depois. Nunca aparece por cima do vídeo.
 */
export function UpdateDialog({ offer, applying, onApply, onPostpone }: UpdateDialogProps) {
  const [focus, setFocus] = useState(0);
  useRemoteKeys((key) => {
    if (applying) return true;
    switch (key.action) {
      case 'left':
        setFocus(0);
        return true;
      case 'right':
        setFocus(1);
        return true;
      case 'ok':
        if (focus === 0) onApply();
        else onPostpone();
        return true;
      case 'back':
        onPostpone();
        return true;
      default:
        return true;
    }
  });
  return (
    <div className="tv-keyboard-backdrop" role="dialog" aria-label="Nova versão disponível">
      <div className="tv-player-panel">
        <h2 className="tv-message-title">Nova versão disponível</h2>
        <p className="tv-message-text">
          {applying
            ? 'Atualizando…'
            : `Versão ${formatRelease(offer.version, offer.build)}. O app reabre já na nova.`}
        </p>
        {!applying && (
          <div className="tv-row" style={{ justifyContent: 'center' }}>
            <TvButton label="Atualizar agora" primary focused={focus === 0} onClick={onApply} />
            <TvButton label="Depois" focused={focus === 1} onClick={onPostpone} />
          </div>
        )}
      </div>
    </div>
  );
}
