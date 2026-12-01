import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { formatCount } from '@tv/ui/format';
import { filterGroups, type LabeledGroup } from '../lib/categories';
import { useDismiss } from './common';
import { Icon } from './icon';

export interface DropdownOption {
  value: string;
  label: string;
  count?: number;
  color?: string;
}

export type DropdownGroup = LabeledGroup<DropdownOption>;

/** Acima disso a lista ganha a caixa de busca. */
const SEARCH_MIN = 12;
/** Grupo com mais opções que isso vira colunas (painel largo, como o "Gêneros" da Netflix). */
const COLUMNS_MIN = 10;

/**
 * Lista suspensa de Categoria da barra de cima: plataformas (com a cor da marca) primeiro, depois
 * as demais categorias. Com muitas opções, busca dentro (o foco já vai para ela ao abrir) e o
 * grupo grande vira colunas. Mouse primeiro; ↑/↓, Enter e Esc também funcionam.
 */
export function CategoryDropdown({
  label,
  color,
  value,
  groups,
  onChange,
  title = 'Categoria',
}: {
  /** Texto do botão (a escolha atual). */
  label: string;
  color?: string | undefined;
  value: string;
  groups: readonly DropdownGroup[];
  onChange: (value: string) => void;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [active, setActive] = useState(-1);
  const wrap = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(false);
    setText('');
    setActive(-1);
  };
  useDismiss(open, wrap, close);

  const total = groups.reduce((n, g) => n + g.options.length, 0);
  const searchable = total > SEARCH_MIN;
  const shown = useMemo(() => filterGroups(groups, text), [groups, text]);
  const flat = useMemo(() => shown.flatMap((g) => g.options), [shown]);

  const choose = (v: string) => {
    close();
    onChange(v);
  };

  const move = (delta: number) => {
    if (flat.length === 0) return;
    const next =
      active < 0 ? (delta > 0 ? 0 : flat.length - 1) : (active + delta + flat.length) % flat.length;
    setActive(next);
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${next}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Enter') {
      const option = flat[active < 0 ? 0 : active];
      if (option) {
        e.preventDefault();
        choose(option.value);
      }
    }
  };

  let index = -1;
  return (
    <div className="menu-wrap category-dropdown" ref={wrap}>
      <button
        type="button"
        className={open ? 'dropdown-btn open' : 'dropdown-btn'}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={`${title}: ${label}`}
        onClick={() => {
          if (open) close();
          else setOpen(true);
        }}
      >
        {color && <span className="dot" style={{ background: color }} />}
        <span className="dropdown-label">{label}</span>
        <Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <div
          className={searchable ? 'dropdown-panel wide' : 'dropdown-panel'}
          role="dialog"
          aria-label={title}
          onKeyDown={onKeyDown}
        >
          {searchable && (
            <label className="dropdown-search">
              <Icon name="search" size={15} />
              <input
                autoFocus
                value={text}
                placeholder={`Buscar entre ${formatCount(total)} categorias`}
                spellCheck={false}
                onChange={(e) => {
                  setText(e.target.value);
                  setActive(-1);
                }}
              />
            </label>
          )}
          <div className="dropdown-list" ref={list} role="listbox" tabIndex={searchable ? -1 : 0}>
            {shown.length === 0 && <div className="dropdown-empty">Nada com “{text}”.</div>}
            {shown.map((g) => (
              <div key={g.title || '_'} className="dropdown-group">
                {g.title && <div className="dropdown-group-title">{g.title}</div>}
                <div
                  className={
                    g.options.length > COLUMNS_MIN ? 'dropdown-options cols' : 'dropdown-options'
                  }
                >
                  {g.options.map((o) => {
                    index++;
                    const i = index;
                    const selected = o.value === value;
                    return (
                      <button
                        key={o.value}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        data-index={i}
                        className={[
                          'dropdown-option',
                          selected ? 'selected' : '',
                          i === active ? 'active' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onMouseEnter={() => {
                          setActive(i);
                        }}
                        onClick={() => {
                          choose(o.value);
                        }}
                      >
                        {o.color ? (
                          <span className="dot" style={{ background: o.color }} />
                        ) : (
                          <span className="dot none" />
                        )}
                        <span className="opt-label">{o.label}</span>
                        {o.count !== undefined && <span className="n">{formatCount(o.count)}</span>}
                        {selected && <Icon name="check" size={13} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
