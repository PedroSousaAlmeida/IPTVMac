import { useState } from 'react';
import { bannerView } from '../lib/updates';
import { desktopUpdates, useDesktopUpdate } from '../lib/use-updates';

/**
 * Faixa "Nova versão X disponível · Atualizar agora / Depois" no canto de baixo. Atualizar baixa
 * com progresso e abre o assistente do instalador (o app fecha). Some com vídeo tocando.
 */
export function UpdateBanner({ hidden }: { hidden: boolean }) {
  const state = useDesktopUpdate();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [errorClosed, setErrorClosed] = useState<DesktopUpdateState | null>(null);
  const view = bannerView(state, dismissed);
  if (hidden || !view || (view.kind === 'error' && errorClosed === state)) return null;
  const updates = desktopUpdates();
  return (
    <div className={`update-banner is-${view.kind}`} role="status">
      <span className="update-text">{view.text}</span>
      {view.kind === 'downloading' && (
        <span className="update-progress" aria-hidden="true">
          <span style={{ width: `${view.percent ?? 0}%` }} />
        </span>
      )}
      {view.kind === 'offer' && (
        <>
          <button type="button" className="btn small" onClick={() => void updates?.download()}>
            Atualizar agora
          </button>
          <button
            type="button"
            className="btn small ghost"
            onClick={() => {
              setDismissed(state?.version ?? null);
            }}
          >
            Depois
          </button>
        </>
      )}
      {view.kind === 'error' && (
        <>
          <button type="button" className="btn small" onClick={() => void updates?.check()}>
            Tentar de novo
          </button>
          <button
            type="button"
            className="btn small ghost"
            onClick={() => {
              setErrorClosed(state);
            }}
          >
            Fechar
          </button>
        </>
      )}
    </div>
  );
}
