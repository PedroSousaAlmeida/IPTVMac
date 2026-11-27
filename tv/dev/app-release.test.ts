import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildNumberFromEnv, collectRelease, readAppEntry, sha256Hex } from './app-release';

const HTML = `<!doctype html><html><head>
<script src="$WEBAPIS/webapis/webapis.js"></script>
<script src="./polyfills.js"></script>
<link rel="stylesheet" href="./assets/index-b.css">
<script defer src="./assets/index-a.js"></script>
</head><body></body></html>`;

describe('readAppEntry', () => {
  it('pega scripts e estilos do app, fora os da casca', () => {
    expect(readAppEntry(HTML)).toEqual({
      scripts: ['assets/index-a.js'],
      styles: ['assets/index-b.css'],
    });
  });
});

describe('collectRelease', () => {
  let dir = '';
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function makeDist(extra?: string) {
    dir = mkdtempSync(join(tmpdir(), 'tv-release-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), HTML);
    writeFileSync(join(dir, 'assets', 'index-a.js'), 'console.warn(1)');
    writeFileSync(join(dir, 'assets', 'index-b.css'), 'body{}');
    if (extra) writeFileSync(join(dir, 'assets', extra), 'x');
    return dir;
  }

  it('descreve a versão com tamanho e SHA-256 de cada arquivo', () => {
    const { release, contents } = collectRelease(makeDist(), '0.2.0', 9, 1);
    expect(release.id).toBe('0.2.0+9');
    expect(release.files).toEqual([
      { path: 'assets/index-a.js', sha256: sha256Hex(Buffer.from('console.warn(1)')), size: 15 },
      { path: 'assets/index-b.css', sha256: sha256Hex(Buffer.from('body{}')), size: 6 },
    ]);
    expect(contents.size).toBe(2);
  });

  it('recusa build com arquivo que a versão baixada não conseguiria achar', () => {
    expect(() => collectRelease(makeDist('logo.png'), '0.2.0', 9, 1)).toThrow(/logo\.png/);
  });

  it('recusa versão ou build inválidos', () => {
    expect(() => collectRelease(makeDist(), '0.2', 9, 1)).toThrow(/Versão/);
    expect(() => buildNumberFromEnv({ TV_BUILD_NUMBER: 'abc' })).toThrow(/TV_BUILD_NUMBER/);
    expect(buildNumberFromEnv({})).toBe(0);
    expect(buildNumberFromEnv({ TV_BUILD_NUMBER: '57' })).toBe(57);
  });
});
