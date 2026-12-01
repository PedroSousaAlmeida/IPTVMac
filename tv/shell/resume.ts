/** Tempo mínimo em segundo plano para a volta ao app contar como "nova abertura". */
export const RESUME_REMIND_MS = 30 * 60 * 1000;
/** Tempo mínimo em segundo plano para procurar versão nova ao voltar. */
export const RESUME_CHECK_MS = 6 * 60 * 60 * 1000;

export type ResumeAction = 'remind' | 'check' | 'none';

/**
 * Ao voltar ao app: com versão nova já baixada (esperando o OK) e mais de 30 min fora, pergunta
 * de novo mesmo que o usuário tenha dito "Depois" (conta como nova abertura); sem versão
 * baixada e mais de 6 h fora, procura uma. Volta rápida não mexe.
 */
export function shouldActOnResume(
  hiddenAt: number | null,
  now: number,
  hasPending: boolean,
): ResumeAction {
  if (hiddenAt === null) return 'none';
  const away = now - hiddenAt;
  if (hasPending && away >= RESUME_REMIND_MS) return 'remind';
  if (away >= RESUME_CHECK_MS) return 'check';
  return 'none';
}
