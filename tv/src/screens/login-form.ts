import { parseServerLink, type Credentials } from '../api';

export interface LoginFields {
  /** Link M3U inteiro ou só o endereço do servidor. */
  link: string;
  username: string;
  password: string;
}

export type LoginFormResult = { creds: Credentials } | { error: string };

/**
 * Junta o link e os campos manuais. O usuário e a senha do link M3U valem quando os
 * campos estão vazios; o que foi digitado à mão sempre ganha.
 */
export function buildCredentials(fields: LoginFields): LoginFormResult {
  if (!fields.link.trim()) return { error: 'Digite o link M3U ou o endereço do servidor.' };
  const parsed = parseServerLink(fields.link);
  if (!parsed?.server) return { error: 'Isso não parece um endereço de servidor.' };
  const username = fields.username.trim() || parsed.username || '';
  const password = fields.password || parsed.password || '';
  if (!username) return { error: 'Falta o usuário.' };
  if (!password) return { error: 'Falta a senha.' };
  return { creds: { server: parsed.server, username, password } };
}

/** Preenche usuário/senha a partir de um link M3U colado no primeiro campo. */
export function fieldsFromLink(fields: LoginFields): LoginFields {
  const parsed = parseServerLink(fields.link);
  return {
    link: fields.link,
    username: fields.username || parsed?.username || '',
    password: fields.password || parsed?.password || '',
  };
}
