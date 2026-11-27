import { describe, expect, it } from 'vitest';
import {
  flexInt,
  flexNumber,
  imageUrl,
  posterSized,
  safeExt,
  secondsFromDuration,
  text,
  trailerUrl,
  yearIn,
} from './flex';

describe('flex', () => {
  it('flexInt aceita número ou string inteira e recusa o resto', () => {
    expect(flexInt(42)).toBe(42);
    expect(flexInt(' 42 ')).toBe(42);
    expect(flexInt('7.5')).toBeUndefined();
    expect(flexInt(7.5)).toBeUndefined();
    expect(flexInt(1e300)).toBeUndefined();
    expect(flexInt(null)).toBeUndefined();
    expect(flexInt('')).toBeUndefined();
  });

  it('flexNumber aceita vírgula e recusa lixo', () => {
    expect(flexNumber('4,5')).toBe(4.5);
    expect(flexNumber('abc')).toBeUndefined();
    expect(flexNumber(Number.NaN)).toBeUndefined();
  });

  it('text limpa vazios e marcadores de ausência', () => {
    expect(text('  oi ')).toBe('oi');
    for (const v of ['', 'null', 'N/A', '0', '-', null, undefined, {}]) {
      expect(text(v)).toBeUndefined();
    }
    expect(text(7)).toBe('7');
  });

  it('imageUrl só aceita http(s) ou caminho do TMDB', () => {
    expect(imageUrl('http://a.test/x.jpg')).toBe('http://a.test/x.jpg');
    expect(imageUrl('/abc.jpg')).toBe('https://image.tmdb.org/t/p/w780/abc.jpg');
    expect(imageUrl('//evil.test/x.jpg')).toBeUndefined();
    expect(imageUrl('file:///etc/passwd')).toBeUndefined();
    expect(imageUrl('javascript:alert(1)')).toBeUndefined();
  });

  it('safeExt só deixa alfanumérico', () => {
    expect(safeExt('MKV')).toBe('mkv');
    expect(safeExt('mp4/../x')).toBeUndefined();
    expect(safeExt('')).toBeUndefined();
  });

  it('yearIn acha o ano em vários formatos', () => {
    expect(yearIn('2019-05-24')).toBe(2019);
    expect(yearIn('24/05/2019')).toBe(2019);
    expect(yearIn('12345 1999')).toBe(1999);
    expect(yearIn('3000')).toBeUndefined();
  });

  it('secondsFromDuration entende os formatos comuns', () => {
    expect(secondsFromDuration('01:47:39')).toBe(6459);
    expect(secondsFromDuration('107:39')).toBe(6459);
    expect(secondsFromDuration('1:47')).toBe(6420);
    expect(secondsFromDuration('1h 47m')).toBe(6420);
    expect(secondsFromDuration('1 h 47 m 30 s')).toBe(6450);
    expect(secondsFromDuration('107 min')).toBe(6420);
    expect(secondsFromDuration('107')).toBe(6420);
    expect(secondsFromDuration('99:99:99:99')).toBeUndefined();
    expect(secondsFromDuration('5000 h')).toBeUndefined();
  });

  it('trailerUrl só aceita YouTube', () => {
    expect(trailerUrl('dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(trailerUrl('https://youtu.be/dQw4w9WgXcQ')).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    expect(trailerUrl('https://m.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    expect(trailerUrl('https://evil.test/watch?v=dQw4w9WgXcQ')).toBeUndefined();
  });

  it('capa do TMDB no tamanho da célula; outras URLs iguais', () => {
    expect(posterSized('https://image.tmdb.org/t/p/w780/abc.jpg')).toBe(
      'https://image.tmdb.org/t/p/w342/abc.jpg',
    );
    expect(posterSized('http://image.tmdb.org/t/p/original/abc.jpg')).toBe(
      'http://image.tmdb.org/t/p/w342/abc.jpg',
    );
    expect(posterSized('http://srv.example.test/t/p/original/abc.jpg')).toBe(
      'http://srv.example.test/t/p/original/abc.jpg',
    );
    expect(posterSized(undefined)).toBeUndefined();
  });
});
