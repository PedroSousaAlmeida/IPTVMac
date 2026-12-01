import { useSession } from '@tv/data';
import { noticeText } from '@tv/data/failover';

/**
 * Faixa discreta embaixo da barra de cima: "Lista X indisponível, usando Y" com "Voltar para X".
 * Mesmo aviso da TV (regras em tv/src/data/failover.ts). Some com vídeo tocando.
 */
export function FailoverStrip({ hidden }: { hidden: boolean }) {
  const { failover, accounts, returnToPreferred, dismissFailover } = useSession();
  if (hidden || !failover || failover.hidden) return null;
  const { message, action } = noticeText(failover, (id) => accounts.find((a) => a.id === id)?.name);
  return (
    <div className={`failover-strip${failover.preferredIsBack ? ' is-back' : ''}`} role="status">
      <span className="failover-text">{message}</span>
      <button type="button" className="btn small" onClick={returnToPreferred}>
        {action}
      </button>
      <button type="button" className="btn small ghost" onClick={dismissFailover}>
        Fechar
      </button>
    </div>
  );
}
