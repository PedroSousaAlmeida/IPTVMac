// @ts-check
/**
 * Roda os testes Lua do mpv-config/scripts/iptv-info.lua com o luajit (sem mpv, sem janela).
 * Sem luajit na máquina (`brew install luajit`), o teste é pulado.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(root, 'mpv-config', 'scripts', 'iptv-info.lua');
const hasLuajit = spawnSync('luajit', ['-v'], { stdio: 'ignore' }).status === 0;

describe('iptv-info.lua', () => {
  it('funções puras (luajit)', { skip: !hasLuajit && 'luajit ausente' }, () => {
    const r = spawnSync('luajit', [join(root, 'test', 'iptv-info.test.lua'), script], {
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  });

  it('nunca lê o caminho do stream', () => {
    const src = readFileSync(script, 'utf8');
    for (const prop of ['path', 'filename', 'stream-open-filename', 'stream-path']) {
      assert.ok(!src.includes(`'${prop}'`), `iptv-info.lua lê ${prop}`);
    }
  });
});
