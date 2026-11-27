import { describe, expect, it } from 'vitest';
import { buildCredentials, fieldsFromLink, maskLink } from './login-form';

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
  it('preenche usuário e senha vazios e tira a senha do campo do link', () => {
    expect(fieldsFromLink({ link: M3U, username: '', password: '' })).toEqual({
      link: 'http://iptv.exemplo.test:8080',
      username: 'joao',
      password: 's3nha',
    });
    expect(fieldsFromLink({ link: 'http://u:p@srv.test', username: '', password: '' }).link).toBe(
      'http://srv.test',
    );
  });

  it('link sem credenciais fica como foi digitado', () => {
    expect(fieldsFromLink({ link: 'exemplo.test:8080', username: '', password: '' }).link).toBe(
      'exemplo.test:8080',
    );
  });

  it('maskLink esconde a senha do texto mostrado', () => {
    expect(maskLink(M3U)).not.toContain('s3nha');
    expect(maskLink(M3U)).toContain('username=joao');
    expect(maskLink('http://joao:s3nha@srv.test/get.php')).toBe('http://joao:•••@srv.test/get.php');
    expect(maskLink('srv.test:8080')).toBe('srv.test:8080');
  });

  it('não apaga o que já foi digitado', () => {
    expect(fieldsFromLink({ link: M3U, username: 'x', password: '' }).username).toBe('x');
  });
});

describe('maskLink (campo e teclado na tela)', () => {
  it('esconde a senha enquanto ela é digitada, letra a letra', () => {
    const typing = 'http://srv.example.test/get.php?username=u&password=se';
    expect(maskLink(typing)).toBe('http://srv.example.test/get.php?username=u&password=•••');
    expect(maskLink(`${typing}gredo&type=m3u`)).not.toContain('segredo');
  });
});
