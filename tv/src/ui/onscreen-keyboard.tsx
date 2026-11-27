import { useEffect, useRef, useState } from 'react';
import { useRemoteKeys } from './key-dispatcher';
import {
  applyKey,
  KEYBOARD_COLUMNS,
  KEYBOARD_ROWS,
  keyLabel,
  moveOnKeyboard,
  type KeyboardState,
  type KeyPosition,
} from './keyboard-layout';
import { KeyHints } from './key-hints';

interface OnscreenKeyboardProps {
  label: string;
  value: string;
  /** Senha: mostra pontos (o texto nunca vai para log nem para outro lugar da tela). */
  secret?: boolean;
  /**
   * Texto mostrado no lugar do valor (ex.: link com `password=` mascarado). Só muda a tela: o
   * valor editado continua o real.
   */
  display?: ((value: string) => string) | undefined;
  placeholder?: string;
  /** A cada tecla (a busca filtra enquanto digita). */
  onChange: (value: string) => void;
  /** OK do teclado ou Voltar: fecha mantendo o texto. */
  onClose: () => void;
}

const INNER_WIDTH = 1144;
const COLUMN_WIDTH = INNER_WIDTH / KEYBOARD_COLUMNS;
const KEY_SPACING = 12;

/**
 * Teclado na tela para o controle remoto: setas escolhem a tecla, OK digita.
 * No navegador também aceita o teclado físico (letras, números, Backspace apaga, Esc fecha).
 */
export function OnscreenKeyboard({
  label,
  value,
  secret = false,
  display,
  placeholder,
  onChange,
  onClose,
}: OnscreenKeyboardProps) {
  const [position, setPosition] = useState<KeyPosition>({ row: 1, index: 0 });
  const [shifted, setShifted] = useState(false);

  // Texto/maiúscula mais recentes: teclas que chegam antes do próximo render (teclado físico
  // rápido, colar) precisam partir do valor já digitado, não do `value` do último render.
  const latest = useRef<KeyboardState>({ text: value, shifted });
  useEffect(() => {
    latest.current = { ...latest.current, text: value };
  }, [value]);

  const update = (next: KeyboardState) => {
    const previous = latest.current;
    latest.current = next;
    setShifted(next.shifted);
    if (next.text !== previous.text) onChange(next.text);
  };

  useRemoteKeys((key, event) => {
    const state: KeyboardState = latest.current;
    switch (key.action) {
      case 'up':
      case 'down':
      case 'left':
      case 'right': {
        const next = moveOnKeyboard(position, key.action);
        if (next) setPosition(next);
        return true;
      }
      case 'ok': {
        const placed = KEYBOARD_ROWS[position.row]?.[position.index];
        if (!placed) return true;
        if (placed.key.kind === 'done') {
          onClose();
          return true;
        }
        update(applyKey(state, placed.key));
        return true;
      }
      case 'back':
        if (event.key === 'Backspace') {
          update(applyKey(state, { kind: 'backspace' }));
        } else {
          onClose();
        }
        return true;
      case 'digit':
        update(applyKey(state, { kind: 'char', value: String(key.digit ?? 0) }));
        return true;
      case 'char':
        // Teclado físico (navegador): o caractere já vem com maiúscula/minúscula certa.
        if (key.char) update(applyKey(state, { kind: 'text', value: key.char, label: key.char }));
        return true;
      case 'playPause':
        if (event.key === ' ') update(applyKey(state, { kind: 'space' }));
        return true;
      case 'red':
        update(applyKey(state, { kind: 'backspace' }));
        return true;
      case 'green':
        onClose();
        return true;
      case 'yellow':
        update(applyKey(state, { kind: 'clear' }));
        return true;
      case 'blue':
        update(applyKey(state, { kind: 'shift' }));
        return true;
      default:
        return true; // o teclado é modal: nada vaza para a tela de trás
    }
  });

  const shown = secret ? '•'.repeat(value.length) : display ? display(value) : value;

  return (
    <div className="tv-keyboard-backdrop">
      <div className="tv-keyboard">
        <div className="tv-eyebrow">{label}</div>
        <div className="tv-keyboard-field">
          {shown ? (
            <span className="tv-ellipsis" style={{ direction: 'rtl', textAlign: 'left' }}>
              <bdi>{shown}</bdi>
            </span>
          ) : (
            <span className="tv-dim">{placeholder}</span>
          )}
          <span className="tv-caret" />
        </div>
        {KEYBOARD_ROWS.map((row, rowIndex) => (
          <div className="tv-keyboard-row" key={rowIndex}>
            {row.map((placed, index) => {
              const focused = rowIndex === position.row && index === position.index;
              return (
                <div
                  key={index}
                  className={`tv-key${focused ? ' is-focused' : ''}${placed.span > 1 ? ' is-wide' : ''}`}
                  style={{
                    left: placed.column * COLUMN_WIDTH,
                    width: placed.span * COLUMN_WIDTH - KEY_SPACING,
                  }}
                  onClick={() => {
                    setPosition({ row: rowIndex, index });
                    if (placed.key.kind === 'done') onClose();
                    else update(applyKey({ text: value, shifted }, placed.key));
                  }}
                >
                  {keyLabel(placed.key, shifted)}
                </div>
              );
            })}
          </div>
        ))}
        <div style={{ marginTop: 28 }}>
          <KeyHints
            hints={[
              { key: 'red', label: 'Apagar' },
              { key: 'green', label: 'Pronto' },
              { key: 'yellow', label: 'Limpar' },
              { key: 'blue', label: 'Maiúsculas' },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
