export type HintKey =
  'ok' | 'back' | 'red' | 'green' | 'yellow' | 'blue' | 'arrows' | 'updown' | 'digits' | 'channel';

export interface Hint {
  key: HintKey;
  label: string;
}

const KEY_TEXT: Partial<Record<HintKey, string>> = {
  ok: 'OK',
  back: '↩',
  arrows: '◀▶',
  updown: '▲▼',
  digits: '0–9',
  channel: 'CH',
};

/** Rodapé com as teclas que valem nesta tela (a navegação é só pelo controle remoto). */
export function KeyHints({ hints }: { hints: readonly Hint[] }) {
  return (
    <div className="tv-hints">
      {hints.map((hint) => (
        <span className="tv-hint" key={`${hint.key}-${hint.label}`}>
          {isColor(hint.key) ? (
            <span className={`tv-hint-dot is-${hint.key}`} />
          ) : (
            <span className="tv-hint-key">{KEY_TEXT[hint.key]}</span>
          )}
          {hint.label}
        </span>
      ))}
    </div>
  );
}

function isColor(key: HintKey): boolean {
  return key === 'red' || key === 'green' || key === 'yellow' || key === 'blue';
}
