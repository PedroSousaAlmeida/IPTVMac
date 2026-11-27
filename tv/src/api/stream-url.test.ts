import { describe, expect, it } from 'vitest';
import { liveStreamUrls, streamUrl } from './stream-url';

const creds = { server: 'http://srv.example.test:8080/', username: 'joao', password: 'a/b#c?d' };

describe('streamUrl', () => {
  it('monta filme/série/ao vivo com cada segmento codificado', () => {
    expect(streamUrl(creds, 'movie', 101, 'mkv')).toBe(
      'http://srv.example.test:8080/movie/joao/a%2Fb%23c%3Fd/101.mkv',
    );
    expect(streamUrl(creds, 'series', 23, 'mp4')).toBe(
      'http://srv.example.test:8080/series/joao/a%2Fb%23c%3Fd/23.mp4',
    );
    expect(liveStreamUrls(creds, 501)).toEqual({
      ts: 'http://srv.example.test:8080/live/joao/a%2Fb%23c%3Fd/501.ts',
      m3u8: 'http://srv.example.test:8080/live/joao/a%2Fb%23c%3Fd/501.m3u8',
    });
  });
  it('extensão inválida cai no padrão', () => {
    expect(streamUrl(creds, 'movie', 1, '../x')).toMatch(/\/1\.mp4$/);
    expect(streamUrl(creds, 'live', 1)).toMatch(/\/1\.ts$/);
  });
  it('recusa id inválido', () => {
    expect(() => streamUrl(creds, 'movie', -1)).toThrow();
    expect(() => streamUrl(creds, 'movie', 1.5)).toThrow();
  });
});
