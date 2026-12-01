import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { MediaKind } from '@tv/api';
import { useSession } from '@tv/data';
import { useDismiss } from './common';
import { Icon } from './icon';

/** Abas da barra de cima. */
export type Tab = 'home' | MediaKind;

export const TABS: readonly { tab: Tab; label: string }[] = [
  { tab: 'home', label: 'Início' },
  { tab: 'movie', label: 'Filmes' },
  { tab: 'series', label: 'Séries' },
  { tab: 'live', label: 'TV ao vivo' },
];

/**
 * Busca da barra de cima: um ícone que abre o campo (Ctrl+F também). Fica aberta enquanto tem
 * texto ou foco. Esc limpa; Esc de novo (vazia) fecha. Enter leva o foco aos resultados.
 */
export function SearchToggle({
  value,
  onChange,
  placeholder,
  onSubmit,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  onSubmit?: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const open = focused || value !== '';
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'k')) {
        e.preventDefault();
        ref.current?.focus();
        ref.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);
  return (
    <label className={open ? 'search-toggle open' : 'search-toggle'} title="Buscar (Ctrl+F)">
      <Icon name="search" size={18} />
      <input
        ref={ref}
        type="search"
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        aria-label={placeholder}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (value) onChange('');
            else ref.current?.blur();
          } else if (e.key === 'Enter') {
            onSubmit?.();
          }
        }}
      />
      {value && (
        <button
          className="clear"
          type="button"
          aria-label="Limpar busca"
          onMouseDown={(e) => {
            e.preventDefault();
          }}
          onClick={() => {
            onChange('');
            ref.current?.focus();
          }}
        >
          <Icon name="close" size={14} />
        </button>
      )}
    </label>
  );
}

/** Canto direito: lista em uso (trocar), Gerenciar listas, Atualizar catálogo e Configurações. */
function ProfileMenu({
  onSettings,
  onRefresh,
  refreshing,
}: {
  onSettings: (tab?: 'lists') => void;
  onRefresh: (() => void) | undefined;
  refreshing: boolean;
}) {
  const { accounts, activeList, switchAccount } = useSession();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useDismiss(open, wrap, () => {
    setOpen(false);
  });
  const name = activeList?.name ?? 'Lista';
  const initial = name.trim().charAt(0).toLocaleUpperCase('pt-BR') || 'L';
  return (
    <div className="menu-wrap" ref={wrap}>
      <button
        type="button"
        className="profile-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        title={`Lista: ${name}`}
        onClick={() => {
          setOpen((o) => !o);
        }}
      >
        <span className="avatar">{initial}</span>
        <span className="profile-name">{name}</span>
        <Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <div className="menu profile-menu" role="menu">
          <div className="menu-label">Lista em uso</div>
          {accounts.map((a) => (
            <button
              key={a.id}
              type="button"
              role="menuitemradio"
              aria-checked={a.id === activeList?.id}
              onClick={() => {
                setOpen(false);
                if (a.id !== activeList?.id) switchAccount(a.id);
              }}
            >
              <span className="check">
                {a.id === activeList?.id ? <Icon name="check" size={14} /> : null}
              </span>
              <span className="grow-ellipsis">{a.name}</span>
            </button>
          ))}
          <hr />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onSettings('lists');
            }}
          >
            <span className="check" />
            <Icon name="list" size={15} />
            Gerenciar listas…
          </button>
          {onRefresh && (
            <button
              type="button"
              role="menuitem"
              disabled={refreshing}
              onClick={() => {
                setOpen(false);
                onRefresh();
              }}
            >
              <span className="check" />
              <Icon name="refresh" size={15} />
              {refreshing ? 'Atualizando…' : 'Atualizar catálogo'}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onSettings();
            }}
          >
            <span className="check" />
            <Icon name="gear" size={15} />
            Configurações
          </button>
        </div>
      )}
    </div>
  );
}

export interface TopBarProps {
  tab: Tab;
  onTab: (tab: Tab) => void;
  /** Rolou a página: barra escura (no topo ela é um degradê sobre o destaque). */
  solid: boolean;
  category?: ReactNode;
  search: ReactNode;
  onSettings: (tab?: 'lists') => void;
  onRefresh?: () => void;
  refreshing?: boolean;
}

/** Barra de cima fixa, por cima do conteúdo (estilo streaming), sem barra lateral. */
export function TopBar(p: TopBarProps) {
  return (
    <header className={p.solid ? 'topbar solid' : 'topbar'}>
      <div className="brand" aria-hidden>
        <span className="brand-glyph">
          <Icon name="play" size={12} />
        </span>
        <span className="brand-name">M.E.U</span>
      </div>
      <nav className="tabs-top" role="tablist" aria-label="Seção">
        {TABS.map((t, i) => (
          <button
            key={t.tab}
            type="button"
            role="tab"
            aria-selected={p.tab === t.tab}
            className={p.tab === t.tab ? 'on' : undefined}
            title={`${t.label} (Ctrl+${i + 1})`}
            onClick={() => {
              p.onTab(t.tab);
            }}
          >
            {t.label}
          </button>
        ))}
      </nav>
      {p.category}
      <span className="topbar-spacer" />
      {p.search}
      <ProfileMenu
        onSettings={p.onSettings}
        onRefresh={p.onRefresh}
        refreshing={p.refreshing ?? false}
      />
    </header>
  );
}
