import { createIdbStore } from '../src/data/kv-store.ts';
import { bootShell, READY_TIMEOUT_MS, STATE_TIMEOUT_MS, UPDATE_DELAY_MS } from './boot.ts';
import { SHELL_VERSION } from './contract.ts';
import { canVerifyPure, createShellCrypto, environmentSubtle } from './crypto.ts';
import { createDomHost, fetchBytes } from './dom-host.ts';
import { decodePublicKey } from './manifest.ts';
import { shouldActOnResume } from './resume.ts';
import { UPDATE_PUBLIC_KEY } from './update-public-key.ts';

/**
 * Entrada da casca (script clássico do .wgt). Escolhe e roda a versão do app; procura versão
 * nova depois que o app abriu e quando a TV volta ao app depois de muito tempo em segundo plano.
 */
async function main(): Promise<void> {
  const subtle = environmentSubtle();
  const crypto = createShellCrypto(subtle);
  // Sem WebCrypto e sem BigInt não há como conferir assinatura: não atualiza (roda o que tem).
  const verifiable = subtle !== undefined || canVerifyPure();
  const handle = await bootShell(
    {
      store: createIdbStore('iptv-shell', 'kv'),
      crypto,
      fetchBytes,
      now: () => Date.now(),
    },
    createDomHost(),
    {
      factory: __SHELL_FACTORY__,
      shellVersion: SHELL_VERSION,
      manifestUrl: __SHELL_MANIFEST_URL__,
      publicKey: verifiable ? decodePublicKey(UPDATE_PUBLIC_KEY) : null,
      readyTimeoutMs: READY_TIMEOUT_MS,
      updateDelayMs: UPDATE_DELAY_MS,
      stateTimeoutMs: STATE_TIMEOUT_MS,
    },
  );

  // A TV costuma suspender o app (botão Home, desligar com Instant On) em vez de fechá-lo, então
  // "próxima abertura" pode demorar dias. Ao voltar depois de muito tempo fora: se já há versão
  // nova baixada, pergunta de novo (mesmo depois de "Depois"); senão procura uma. Nunca recarrega
  // sem o OK do usuário.
  let hiddenAt: number | null = null;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }
    const action = shouldActOnResume(hiddenAt, Date.now(), handle.hasPendingUpdate());
    hiddenAt = null;
    if (action === 'remind') handle.remind();
    else if (action === 'check') void handle.checkNow();
  });
}

void main();
