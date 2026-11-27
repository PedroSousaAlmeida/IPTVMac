import { verifyP256Pure } from './p256.ts';
import { sha256Pure } from './sha256.ts';

/**
 * Hash e verificação de assinatura da casca. Usa o WebCrypto quando existe (mais rápido) e cai
 * para a implementação pura se `crypto.subtle` não existir ou recusar a operação (a TV roda de
 * `file://`, que nem todo Chromium trata como contexto seguro).
 */
export interface ShellCrypto {
  /** Qual caminho está em uso (diagnóstico e testes). */
  readonly engine: 'webcrypto' | 'pure';
  sha256(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>>;
  /** ECDSA P-256 + SHA-256. `publicKey` = 65 bytes não comprimidos; `signature` = r ‖ s. */
  verify(
    publicKey: Uint8Array<ArrayBuffer>,
    message: Uint8Array<ArrayBuffer>,
    signature: Uint8Array<ArrayBuffer>,
  ): Promise<boolean>;
}

export function createPureCrypto(): ShellCrypto {
  return {
    engine: 'pure',
    sha256: (data) => Promise.resolve(sha256Pure(data)),
    verify: (publicKey, message, signature) =>
      Promise.resolve(verifyP256Pure(publicKey, sha256Pure(message), signature)),
  };
}

/** BigInt é necessário só para a verificação pura. */
export function canVerifyPure(): boolean {
  return typeof BigInt === 'function';
}

const ECDSA_KEY = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SIG = { name: 'ECDSA', hash: { name: 'SHA-256' } } as const;

/**
 * WebCrypto com reserva pura. Exceção do `subtle` (API ausente, curva não suportada, contexto
 * inseguro) cai para a pura; um `false` do WebCrypto é resposta, não erro, e não é refeito.
 */
export function createShellCrypto(subtle: SubtleCrypto | undefined): ShellCrypto {
  const pure = createPureCrypto();
  if (!subtle) return pure;
  return {
    engine: 'webcrypto',
    async sha256(data) {
      try {
        return new Uint8Array(await subtle.digest('SHA-256', data));
      } catch {
        return pure.sha256(data);
      }
    },
    async verify(publicKey, message, signature) {
      let key: CryptoKey;
      try {
        key = await subtle.importKey('raw', publicKey, ECDSA_KEY, false, ['verify']);
      } catch {
        return pure.verify(publicKey, message, signature);
      }
      try {
        return await subtle.verify(ECDSA_SIG, key, signature, message);
      } catch {
        return pure.verify(publicKey, message, signature);
      }
    },
  };
}

/** `crypto.subtle` do ambiente, se houver (em `file://` pode faltar). */
export function environmentSubtle(): SubtleCrypto | undefined {
  try {
    const c: Crypto | undefined = typeof crypto === 'undefined' ? undefined : crypto;
    // Em contexto inseguro o Chromium deixa `crypto.subtle` undefined, apesar do tipo.
    return c?.subtle;
  } catch {
    return undefined;
  }
}
