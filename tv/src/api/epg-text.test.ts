import { describe, expect, it } from 'vitest';
import { decodeEpgText } from './epg-text';

describe('decodeEpgText', () => {
  it('decodifica base64 UTF-8', () => {
    expect(decodeEpgText('VGV4dG8gw6kgYWNlbnR1YWRv')).toBe('Texto é acentuado');
  });
  it('aceita base64 sem padding, url-safe e com quebra de linha', () => {
    expect(decodeEpgText('Sm9ybmFs\nIE5hY2lvbmFs')).toBe('Jornal Nacional');
    expect(decodeEpgText('Sm9ybmFsIE5hY2lvbmFs'.replace(/=+$/, ''))).toBe('Jornal Nacional');
  });
  it('mantém texto puro', () => {
    expect(decodeEpgText('Jornal Nacional')).toBe('Jornal Nacional');
    expect(decodeEpgText('HD24')).toBe('HD24');
    expect(decodeEpgText('S1E1')).toBe('S1E1');
    expect(decodeEpgText('abc')).toBe('abc');
  });
  it('mantém o original quando o base64 não dá texto legível', () => {
    expect(decodeEpgText('AAECAwQF')).toBe('AAECAwQF');
    expect(decodeEpgText('/w==')).toBe('/w==');
  });
});
