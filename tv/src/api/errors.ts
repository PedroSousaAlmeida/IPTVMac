export type XtreamErrorCode =
  'network' | 'timeout' | 'auth' | 'inactive' | 'expired' | 'badServer' | 'badResponse' | 'aborted';

/** Mensagens fixas: nunca mostrar o erro cru do fetch (pode citar a URL com a senha). */
const MESSAGES: Record<XtreamErrorCode, string> = {
  network: 'Não foi possível conectar ao servidor. Verifique a internet e o endereço.',
  timeout: 'O servidor demorou demais para responder. Tente de novo.',
  auth: 'Usuário ou senha inválidos.',
  inactive: 'Esta conta não está ativa.',
  expired: 'Esta conta expirou.',
  badServer: 'O servidor respondeu com erro.',
  badResponse: 'Resposta inesperada do servidor. Confira o endereço.',
  aborted: 'Operação cancelada.',
};

export class XtreamError extends Error {
  readonly code: XtreamErrorCode;

  constructor(code: XtreamErrorCode) {
    super(MESSAGES[code]);
    this.name = 'XtreamError';
    this.code = code;
  }
}

export function isAborted(error: unknown): boolean {
  return error instanceof XtreamError && error.code === 'aborted';
}

/** Mensagem segura para a UI a partir de qualquer erro. */
export function errorMessage(error: unknown): string {
  return error instanceof XtreamError ? error.message : MESSAGES.badServer;
}
