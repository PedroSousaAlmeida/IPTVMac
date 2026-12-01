import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Icon, type IconName } from './icon';

/**
 * Fecha um menu/painel aberto no clique fora e no Esc. O Esc é pego na captura e não segue
 * adiante (não fecha os detalhes nem volta de tela junto).
 */
export function useDismiss(
  open: boolean,
  wrap: RefObject<HTMLElement | null>,
  close: () => void,
): void {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => {
      if (wrap.current && e.target instanceof Node && !wrap.current.contains(e.target))
        closeRef.current();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      closeRef.current();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, wrap]);
}

export interface MenuItem {
  label: string;
  icon?: IconName;
  checked?: boolean;
  onSelect: () => void;
  separatorBefore?: boolean;
}

/** Botão com menu suspenso (ordenar, ações da lista). Fecha no clique fora e no Esc. */
export function MenuButton({
  label,
  icon,
  items,
  title,
}: {
  label?: string;
  icon: IconName;
  items: readonly MenuItem[];
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useDismiss(open, wrap, () => {
    setOpen(false);
  });
  return (
    <div className="menu-wrap" ref={wrap}>
      <button
        type="button"
        className={label ? 'btn ghost small' : 'btn ghost icon'}
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
        }}
      >
        <Icon name={icon} size={16} />
        {label}
      </button>
      {open && (
        <div className="menu" role="menu">
          {items.map((item) => (
            <div key={item.label}>
              {item.separatorBefore && <hr />}
              <button
                type="button"
                role="menuitemradio"
                aria-checked={item.checked}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
              >
                <span className="check">
                  {item.checked ? <Icon name="check" size={14} /> : null}
                </span>
                {item.icon && <Icon name={item.icon} size={15} />}
                {item.label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  message,
  children,
}: {
  icon: IconName;
  title: string;
  message?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <Icon name={icon} size={44} strokeWidth={1.4} />
      <h2>{title}</h2>
      {message && <p>{message}</p>}
      {children && <div className="actions">{children}</div>}
    </div>
  );
}

const dialogStack: number[] = [];
let dialogSeq = 0;

/** Algum diálogo aberto (a tela de baixo ignora Esc/atalhos). */
export function dialogOpen(): boolean {
  return dialogStack.length > 0;
}

/** Diálogo modal (Configurações, adicionar lista, confirmar). Esc e clique fora fecham. */
export function Dialog({
  title,
  onClose,
  children,
  footer,
  small,
  tabs,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  small?: boolean;
  tabs?: ReactNode;
}) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    const id = ++dialogSeq;
    dialogStack.push(id);
    const onKey = (e: globalThis.KeyboardEvent) => {
      // Só o diálogo de cima fecha (ex.: "Adicionar lista" por cima das Configurações).
      if (e.key !== 'Escape' || dialogStack[dialogStack.length - 1] !== id) return;
      e.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      const at = dialogStack.indexOf(id);
      if (at >= 0) dialogStack.splice(at, 1);
    };
  }, []);
  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={small ? 'dialog small' : 'dialog'}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="dialog-head">
          <h2>{title}</h2>
          <button type="button" className="btn ghost icon" aria-label="Fechar" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>
        {tabs}
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>
  );
}
