interface TvButtonProps {
  label: string;
  focused: boolean;
  primary?: boolean;
  icon?: string;
  /** Clique de mouse no navegador de desenvolvimento (o controle usa OK). */
  onClick?: () => void;
}

/** Botão de TV: só desenhado; quem decide o foco e o OK é a tela dona do controle. */
export function TvButton({ label, focused, primary = false, icon, onClick }: TvButtonProps) {
  const classes = ['tv-button'];
  if (primary) classes.push('is-primary');
  if (focused) classes.push('is-focused');
  return (
    <div className={classes.join(' ')} onClick={onClick} role="button">
      {icon && <span className="tv-button-icon">{icon}</span>}
      {label}
    </div>
  );
}
