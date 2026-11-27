import { describe, expect, it } from 'vitest';
import { buildCredentials, fieldsFromLink } from './login-form';

// Dados falsos: nenhum servidor real.
const M3U = 'http://iptv.exemplo.test:8080/get.php?username=joao&password=s3nha&type=m3u_plus';

describe('buildCredentials', () => {
  it('aceita o link M3U inteiro', () => {
    expect(buildCredentials({ link: M3U, username: '', password: '' })).toEqual({
      creds: { server: 'http://iptv.exemplo.test:8080', username: 'joao', password: 's3nha' },
    });
  });

  it('campos digitados ganham do link', () => {
    const result = buildCredentials({ link: M3U, username: 'maria', password: 'outra' });
    expect(result).toEqual({
      creds: { server: 'http://iptv.exemplo.test:8080', username: 'maria', password: 'outra' },
    });
  });

  it('aceita só o endereço + campos', () => {
    expect(buildCredentials({ link: 'exemplo.test:8080', username: 'u', password: 'p' })).toEqual({
      creds: { server: 'http://exemplo.test:8080', username: 'u', password: 'p' },
    });
  });

  it('explica o que falta', () => {
    expect(buildCredentials({ link: '', username: '', password: '' })).toEqual({
      error: 'Digite o link M3U ou o endereço do servidor.',
    });
    expect(buildCredentials({ link: 'abc', username: 'u', password: 'p' })).toEqual({
      error: 'Isso não parece um endereço de servidor.',
    });
    expect(buildCredentials({ link: 'exemplo.test', username: '', password: 'p' })).toEqual({
      error: 'Falta o usuário.',
    });
    expect(buildCredentials({ link: 'exemplo.test', username: 'u', password: '' })).toEqual({
      error: 'Falta a senha.',
    });
  });
});

describe('fieldsFromLink', () => {
  it('preenche usuário e senha vazios a partir do link', () => {
    expect(fieldsFromLink({ link: M3U, username: '', password: '' })).toEqual({
      link: M3U,
      username: 'joao',
      password: 's3nha',
    });
  });

  it('não apaga o que já foi digitado', () => {
    expect(fieldsFromLink({ link: M3U, username: 'x', password: '' }).username).toBe('x');
  });
});
