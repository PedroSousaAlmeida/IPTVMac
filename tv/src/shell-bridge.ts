import type { ShellBridge } from '../shell/contract.ts';

/**
 * Avisa a casca (carregador do .wgt) que o app abriu. Sem esse aviso em ~20 s a casca trata a
 * versão como quebrada e volta para a última que funcionou. No `npm run dev` não há casca.
 */
export function signalShellReady(bridge: ShellBridge | undefined = currentBridge()): void {
  bridge?.ready();
}

function currentBridge(): ShellBridge | undefined {
  return typeof window === 'undefined' ? undefined : window.iptvShell;
}
