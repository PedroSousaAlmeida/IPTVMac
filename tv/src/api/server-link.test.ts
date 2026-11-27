import { describe, expect, it } from 'vitest';
import { displayHost, parseServerLink } from './server-link';

describe('parseServerLink', () => {
  it('extrai tudo do link M3U', () => {
    expect(
      parseServerLink(
        'http://srv.example.test:8080/get.php?username=joao&password=s3nh%40&type=m3u_plus&output=ts',
      ),
    ).toEqual({ server: 'http://srv.example.test:8080', username: 'joao', password: 's3nh@' });
  });
  it('aceita endereço solto, sem esquema, com barra final', () => {
    expect(parseServerLink(' srv.example.test:8080/ ')).toEqual({
      server: 'http://srv.example.test:8080',
    });
    expect(parseServerLink('https://srv.example.test/painel/player_api.php')).toEqual({
      server: 'https://srv.example.test/painel',
    });
  });
  it('aceita credenciais no userinfo', () => {
    expect(parseServerLink('http://u:p@srv.example.test')).toEqual({
      server: 'http://srv.example.test',
      username: 'u',
      password: 'p',
    });
  });
  it('recusa o que não é servidor', () => {
    expect(parseServerLink('')).toBeNull();
    expect(parseServerLink('abc')).toBeNull();
    expect(parseServerLink('rtmp://srv.example.test')).toBeNull();
    expect(parseServerLink('srv .example.test')).toBeNull();
  });
  it('displayHost não mostra credenciais', () => {
    expect(displayHost('http://srv.example.test:8080')).toBe('srv.example.test:8080');
    expect(displayHost('lixo u:senha')).toBe('—');
  });
});
