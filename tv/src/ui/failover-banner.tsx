import { noticeText, type FailoverNotice } from '../data/failover';
import type { AccountSummary } from '../data/session-store';
import { TvButton } from './tv-button';

/** Botões do aviso, na ordem do foco (← →). */
export const FAILOVER_ACTIONS = ['return', 'dismiss'] as const;
export type FailoverAction = (typeof FAILOVER_ACTIONS)[number];

interface FailoverBannerProps {
  notice: FailoverNotice | null;
  accounts: readonly AccountSummary[];
  /** Botão com foco (índice em `FAILOVER_ACTIONS`), ou null se o foco está em outro lugar. */
  focusIndex: number | null;
  /** Dica de como chegar ao aviso pelo controle (ex.: "▲"), mostrada sem foco. */
  hint?: string;
  onAction: (action: FailoverAction) => void;
}

/** Aviso discreto "Lista X indisponível, usando Y" com "Voltar para X" (some quando fechado). */
export function FailoverBanner({
  notice,
  accounts,
  focusIndex,
  hint,
  onAction,
}: FailoverBannerProps) {
  if (!notice || notice.hidden) return null;
  const { message, action } = noticeText(notice, (id) => accounts.find((a) => a.id === id)?.name);
  return (
    <div className={`tv-failover${notice.preferredIsBack ? ' is-back' : ''}`} role="status">
      <span className="tv-failover-text tv-ellipsis">{message}</span>
      {focusIndex === null ? (
        hint && <span className="tv-failover-hint">{hint}</span>
      ) : (
        <>
          <TvButton
            label={action}
            primary
            focused={focusIndex === 0}
            onClick={() => {
              onAction('return');
            }}
          />
          <TvButton
            label="Fechar"
            focused={focusIndex === 1}
            onClick={() => {
              onAction('dismiss');
            }}
          />
        </>
      )}
    </div>
  );
}
