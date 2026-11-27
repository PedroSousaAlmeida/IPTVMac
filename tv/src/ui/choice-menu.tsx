import { useState } from 'react';
import { moveInList } from './grid-nav';
import { useRemoteKeys } from './key-dispatcher';

export interface Choice<T extends string> {
  id: T;
  label: string;
}

interface ChoiceMenuProps<T extends string> {
  title: string;
  choices: readonly Choice<T>[];
  selected: T;
  onPick: (id: T) => void;
  onClose: () => void;
}

/** Menu modal pequeno (ordenação): ↑/↓ escolhem, OK aplica, Voltar fecha sem mudar. */
export function ChoiceMenu<T extends string>({
  title,
  choices,
  selected,
  onPick,
  onClose,
}: ChoiceMenuProps<T>) {
  const [focus, setFocus] = useState(() =>
    Math.max(
      0,
      choices.findIndex((c) => c.id === selected),
    ),
  );

  useRemoteKeys((key) => {
    switch (key.action) {
      case 'up':
      case 'down': {
        const move = moveInList(focus, choices.length, key.action);
        if ('index' in move) setFocus(move.index);
        return true;
      }
      case 'ok': {
        const choice = choices[focus];
        if (choice) onPick(choice.id);
        return true;
      }
      case 'back':
      case 'green':
        onClose();
        return true;
      default:
        return true;
    }
  });

  return (
    <div className="tv-keyboard-backdrop">
      <div className="tv-player-panel" style={{ minWidth: 640, textAlign: 'left' }}>
        <div className="tv-eyebrow" style={{ marginBottom: 24 }}>
          {title}
        </div>
        {choices.map((choice, index) => {
          const classes = ['tv-side-item'];
          if (choice.id === selected) classes.push('is-selected');
          if (index === focus) classes.push('is-focused');
          return (
            <div
              key={choice.id}
              className={classes.join(' ')}
              style={{ marginBottom: 8 }}
              onClick={() => {
                onPick(choice.id);
              }}
            >
              <span>{choice.label}</span>
              {choice.id === selected && <span className="tv-side-count">✓</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
