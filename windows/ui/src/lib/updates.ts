/**
 * Regras da faixa "Nova versão disponível" do app de Windows (sem React, para testar).
 * O processo principal (`windows/updater.mjs`) procura ao abrir e a cada 6 h; a página só decide
 * o que mostrar e repassa "Atualizar agora".
 */
export interface BannerView {
  readonly kind: 'offer' | 'downloading' | 'installing' | 'error';
  readonly text: string;
  readonly percent?: number;
}

/**
 * O que a faixa mostra (null: nada). `dismissed` é a versão para a qual o usuário disse "Depois"
 * nesta abertura: a mesma versão não volta até reabrir o app (uma mais nova volta).
 * Resultado de busca manual sem novidade fica nas Configurações, não na faixa.
 */
export function bannerView(
  state: DesktopUpdateState | null,
  dismissed: string | null,
): BannerView | null {
  if (!state) return null;
  switch (state.status) {
    case 'available':
      if (!state.version || state.version === dismissed) return null;
      return { kind: 'offer', text: `Nova versão ${state.version} disponível` };
    case 'downloading':
      return {
        kind: 'downloading',
        text: `Baixando a versão ${state.version ?? 'nova'}… ${state.percent ?? 0}%`,
        percent: state.percent ?? 0,
      };
    case 'downloaded':
    case 'installing':
      return { kind: 'installing', text: 'Abrindo o instalador. O app vai fechar.' };
    case 'error':
      // Erro de busca automática não incomoda; erro depois do "Atualizar agora", sim.
      if (
        state.error === 'download' ||
        state.error === 'install' ||
        (state.manual && state.version)
      ) {
        return { kind: 'error', text: updateMessage(state) ?? 'Não deu para atualizar.' };
      }
      return null;
    default:
      return null;
  }
}

/** Texto do estado para Configurações › Sobre (null: nada a dizer). */
export function updateMessage(state: DesktopUpdateState | null): string | null {
  if (!state) return null;
  switch (state.status) {
    case 'disabled':
      return 'Atualização automática só no app instalado no Windows.';
    case 'checking':
      return 'Procurando atualização…';
    case 'none':
      return state.manual ? 'Você já está na versão mais nova.' : null;
    case 'available':
      return `Versão ${state.version ?? 'nova'} disponível.`;
    case 'downloading':
      return `Baixando… ${state.percent ?? 0}%`;
    case 'downloaded':
    case 'installing':
      return 'Abrindo o instalador.';
    case 'error':
      switch (state.error) {
        case 'offline':
          return 'Sem internet para procurar agora. Tente de novo mais tarde.';
        case 'download':
          return 'Não deu para baixar a versão nova. Tente de novo.';
        case 'install':
          return 'Não deu para abrir o instalador. Tente de novo.';
        default:
          return state.manual ? 'Não deu para procurar atualização agora.' : null;
      }
    default:
      return null;
  }
}
