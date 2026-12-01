// @ts-check
/** Confere a configuração da mpv/uosc sem abrir a mpv. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'mpv-config');

/** @param {string} name */
function readConf(name) {
  /** @type {Map<string, string>} */
  const map = new Map();
  for (const raw of readFileSync(join(dir, name), 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const sep = name === 'input.conf' ? line.search(/\s/) : line.indexOf('=');
    map.set(line.slice(0, sep), line.slice(sep + 1).trim());
  }
  return map;
}

describe('input.conf', () => {
  const keys = readConf('input.conf');
  it('±10 s nas setas, ±30 s com Shift, espaço, F e Esc', () => {
    assert.match(keys.get('LEFT') ?? '', /^seek -10\b/);
    assert.match(keys.get('RIGHT') ?? '', /^seek 10\b/);
    assert.match(keys.get('Shift+LEFT') ?? '', /^seek -30\b/);
    assert.match(keys.get('Shift+RIGHT') ?? '', /^seek 30\b/);
    assert.match(keys.get('SPACE') ?? '', /^cycle pause\b/);
    assert.equal(keys.get('f'), 'cycle fullscreen');
    assert.equal(keys.get('F'), 'cycle fullscreen');
    assert.equal(keys.get('ESC'), 'quit');
    assert.equal(keys.get('BS'), 'quit');
  });
  it('i/I abrem as informações do iptv-info (nada das estatísticas com o caminho do stream)', () => {
    assert.equal(keys.get('i'), 'script-message-to iptv_info menu info');
    assert.equal(keys.get('I'), 'script-message-to iptv_info menu info');
    assert.equal(keys.get('MBTN_RIGHT'), 'script-binding uosc/menu');
  });
  it('mantém as teclas iptv-key', () => {
    assert.equal(keys.get('UP'), 'script-message iptv-key up');
    assert.equal(keys.get('DOWN'), 'script-message iptv-key down');
    assert.equal(keys.get('PGUP'), 'script-message iptv-key channelUp');
    assert.equal(keys.get('PGDWN'), 'script-message iptv-key channelDown');
    assert.equal(keys.get('ENTER'), 'script-message iptv-key ok');
    for (let d = 0; d <= 9; d++)
      assert.equal(keys.get(String(d)), `script-message iptv-key digit:${d}`);
  });
});

describe('mpv.conf', () => {
  const conf = readConf('mpv.conf');
  it('uosc no lugar da OSC, sem borda, título sem URL', () => {
    assert.equal(conf.get('osc'), 'no');
    assert.equal(conf.get('osd-bar'), 'no');
    assert.equal(conf.get('border'), 'no');
    const title = conf.get('title') ?? '';
    assert.ok(title.includes('force-media-title'));
    assert.ok(!/\$\{(path|filename|stream-open-filename|media-title)/.test(title));
  });
});

describe('uosc.conf', () => {
  const conf = readConf(join('script-opts', 'uosc.conf'));
  it('barra com -30, -10, play/pausa, +10, +30, áudio, legenda, engrenagem e tela cheia, nessa ordem', () => {
    const controls = conf.get('controls') ?? '';
    const order = [
      'command:replay_30:seek -30',
      'command:replay_10:seek -10',
      'play-pause',
      'command:forward_10:seek 10',
      'command:forward_30:seek 30',
      'uosc/audio',
      'uosc/subtitles',
      'command:settings:script-message-to iptv_info menu',
      'fullscreen',
    ];
    let last = -1;
    for (const item of order) {
      const at = controls.indexOf(item);
      assert.ok(at > last, `${item} fora de ordem ou ausente`);
      last = at;
    }
  });
  it('linha técnica do iptv-info embaixo do título', () => {
    assert.equal(conf.get('top_bar_alt_title'), '${user-data/iptv/tech:}');
    assert.equal(conf.get('top_bar_alt_title_place'), 'below');
  });
  it('tema escuro', () => {
    assert.match(conf.get('color') ?? '', /background=[0-3][0-9a-f]{5}/);
  });
});
