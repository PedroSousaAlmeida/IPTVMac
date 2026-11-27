/** Tempo mínimo em segundo plano para a volta ao app contar como "nova abertura". */
export const RESUME_RELOAD_MS = 30 * 60 * 1000;
/** Tempo mínimo em segundo plano para procurar versão nova ao voltar. */
export const RESUME_CHECK_MS = 6 * 60 * 60 * 1000;

export type ResumeAction = 'reload' | 'check' | 'none';

/**
 * Ao voltar ao app: com versão nova já baixada e mais de 30 min fora, recarrega (o usuário não
 * estava no meio de nada); com mais de 6 h fora, só procura versão nova. Volta rápida não mexe.
 */
export function shouldActOnResume(
  hiddenAt: number | null,
  now: number,
  hasPending: boolean,
): ResumeAction {
  if (hiddenAt === null) return 'none';
  const away = now - hiddenAt;
  if (hasPending && away >= RESUME_RELOAD_MS) return 'reload';
  if (away >= RESUME_CHECK_MS) return 'check';
  return 'none';
}
