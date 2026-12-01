import { useSession } from '@tv/data';
import { outageText } from '@tv/data/failover';
import { Dialog } from './common';

/**
 * "Nenhuma das suas listas respondeu" (com "Tentar de novo" e "Minhas listas") ou "Sem internet"
 * (o app segue com o catálogo salvo). Mesmas regras da TV (tv/src/data/failover.ts). Nunca por
 * cima do vídeo.
 */
export function OutageNotice({
  hidden,
  onOpenLists,
}: {
  hidden: boolean;
  onOpenLists: () => void;
}) {
  const { outage, retrying, retryAllLists, dismissOutage } = useSession();
  if (hidden || !outage) return null;
  const { title, text } = outageText(outage);
  const offline = outage === 'offline';
  return (
    <Dialog
      title={title}
      small
      onClose={dismissOutage}
      footer={
        <>
          {!offline && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                dismissOutage();
                onOpenLists();
              }}
            >
              Minhas listas
            </button>
          )}
          <button type="button" className="btn" onClick={dismissOutage}>
            {offline ? 'Fechar' : 'Ver catálogo salvo'}
          </button>
          <button
            type="button"
            className="btn primary"
            autoFocus
            disabled={retrying}
            onClick={() => {
              void retryAllLists();
            }}
          >
            {retrying ? 'Testando…' : 'Tentar de novo'}
          </button>
        </>
      }
    >
      <p className="outage-text">{retrying ? 'Testando suas listas…' : text}</p>
    </Dialog>
  );
}
