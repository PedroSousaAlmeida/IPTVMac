import { parseServerLink, type Credentials } from '../api';

export interface LoginFields {
  /** Link M3U inteiro ou só o endereço do servidor. */
  link: string;
  username: string;
  password: string;
  /** Nome da lista dado pelo usuário (opcional; vazio vira o host). */
  name: string;
}

/** Os campos que viram credenciais (o nome é só rótulo). */
export type ServerFields = Pick<LoginFields, 'link' | 'username' | 'password'>;

export type LoginFormResult = { creds: Credentials } | { error: string };

/**
 * Junta o link e os campos manuais. O usuário e a senha do link M3U valem quando os
 * campos estão vazios; o que foi digitado à mão sempre ganha.
 */
export function buildCredentials(fields: ServerFields): LoginFormResult {
  if (!fields.link.trim()) return { error: 'Digite o link M3U ou o endereço do servidor.' };
  const parsed = parseServerLink(fields.link);
  if (!parsed?.server) return { error: 'Isso não parece um endereço de servidor.' };
  const username = fields.username.trim() || parsed.username || '';
  const password = fields.password || parsed.password || '';
  if (!username) return { error: 'Falta o usuário.' };
  if (!password) return { error: 'Falta a senha.' };
  return { creds: { server: parsed.server, username, password } };
}

/**
 * Preenche usuário/senha a partir de um link M3U colado no primeiro campo. Se o link trazia
 * credenciais, o campo fica só com o servidor: a senha não fica em texto claro na tela.
 */
export function fieldsFromLink<T extends ServerFields>(fields: T): T {
  const parsed = parseServerLink(fields.link);
  const hadCredentials = parsed?.username !== undefined || parsed?.password !== undefined;
  return {
    ...fields,
    link: hadCredentials && parsed.server ? parsed.server : fields.link,
    username: fields.username || parsed?.username || '',
    password: fields.password || parsed?.password || '',
  };
}

/** Texto do campo do link para a tela: esconde `password=` e `usuário:senha@` se ainda estiverem lá. */
export function maskLink(link: string): string {
  return link
    .replace(/([?&]password=)[^&#]*/gi, '$1•••')
    .replace(/(\/\/[^/@:]*:)[^/@]*@/, '$1•••@');
}
