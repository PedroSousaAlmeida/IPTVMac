// @ts-check
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:net';
import { describe, it } from 'node:test';
import { filterEvent, MpvController, sanitizeCommand } from '../mpv-controller.mjs';

describe('sanitizeCommand', () => {
  it('aceita só a lista permitida', () => {
    assert.deepEqual(sanitizeCommand(['loadfile', 'http://srv/movie/u/p/1.mkv', 'replace']), [
      'loadfile',
      'http://srv/movie/u/p/1.mkv',
      'replace',
    ]);
    assert.deepEqual(sanitizeCommand(['loadfile', 'https://srv/1.ts']), [
      'loadfile',
      'https://srv/1.ts',
      'replace',
    ]);
    assert.deepEqual(sanitizeCommand(['seek', 12.5, 'absolute']), ['seek', 12.5, 'absolute']);
    assert.deepEqual(sanitizeCommand(['stop']), ['stop']);
    assert.deepEqual(sanitizeCommand(['set_property', 'pause', true]), [
      'set_property',
      'pause',
      true,
    ]);
    assert.deepEqual(sanitizeCommand(['set_property', 'aid', 2]), ['set_property', 'aid', 2]);
    assert.deepEqual(sanitizeCommand(['set_property', 'sid', 'no']), ['set_property', 'sid', 'no']);
    assert.deepEqual(sanitizeCommand(['set_property', 'start', '125']), [
      'set_property',
      'start',
      '125',
    ]);
    assert.deepEqual(sanitizeCommand(['set_property', 'start', 'none']), [
      'set_property',
      'start',
      'none',
    ]);
    assert.deepEqual(sanitizeCommand(['show-text', 'Oi', 2000]), ['show-text', 'Oi', 2000]);
    assert.deepEqual(sanitizeCommand(['set_property', 'force-media-title', 'Duna · S01E02']), [
      'set_property',
      'force-media-title',
      'Duna · S01E02',
    ]);
    const info = JSON.stringify({ year: 2024, rating: 8.6, plot: 'Paul…', episode: 'S01E02', live: false });
    assert.deepEqual(sanitizeCommand(['script-message-to', 'iptv_info', 'info', info]), [
      'script-message-to',
      'iptv_info',
      'info',
      info,
    ]);
    assert.deepEqual(sanitizeCommand(['script-message-to', 'iptv_info', 'info', '{}']), [
      'script-message-to',
      'iptv_info',
      'info',
      '{}',
    ]);
  });

  it('recusa o resto', () => {
    for (const bad of [
      null,
      'stop',
      [],
      ['quit'],
      ['run', 'cmd.exe'],
      ['loadfile', 'file:///C:/Windows/win.ini'],
      ['loadfile', 'C:\\x.mkv'],
      ['loadfile', 'http://srv/1.mkv', 'append'],
      ['loadfile', 'http://srv/1.mkv', 'replace', '-1', 'x'],
      ['seek', 'abc'],
      ['seek', Infinity],
      ['seek', 10, 'keyframes+exact'],
      ['stop', 'x'],
      ['set_property', 'stream-open-filename', 'http://x'],
      ['set_property', 'pause', 'yes'],
      ['set_property', 'aid', -1],
      ['set_property', 'start', '-10'],
      ['set_property', 'start', 10],
      ['set_property', '__proto__', true],
      ['set_property', 'toString', true],
      ['show-text', 'x'.repeat(201)],
      ['show-text', 'x', -1],
      ['set_property', 'force-media-title', ''],
      ['set_property', 'force-media-title', 'x'.repeat(201)],
      ['set_property', 'force-media-title', 'http://srv/movie/u/p/1.mkv'],
      ['set_property', 'force-media-title', 'a${path}'],
      ['set_property', 'force-media-title', 'linha\nnova'],
      ['set_property', 'force-media-title', 42],
      ['script-message-to', 'iptv_info', 'info', '{"plot":"veja http://srv/u/p/1.mkv"}'],
      ['script-message-to', 'iptv_info', 'info', '{"plot":"${path}"}'],
      ['script-message-to', 'iptv_info', 'info', '{"url":"x"}'],
      ['script-message-to', 'iptv_info', 'info', '{"year":"2024"}'],
      ['script-message-to', 'iptv_info', 'info', '[1]'],
      ['script-message-to', 'iptv_info', 'info', 'não é json'],
      ['script-message-to', 'iptv_info', 'info', JSON.stringify({ plot: 'á'.repeat(2100) })],
      ['script-message-to', 'iptv_info', 'menu', '{}'],
      ['script-message-to', 'uosc', 'info', '{}'],
      ['script-message-to', 'iptv_info', 'info'],
    ]) {
      assert.equal(sanitizeCommand(bad), null, JSON.stringify(bad));
    }
  });
});

describe('filterEvent', () => {
  it('repassa só o que interessa, sem path/filename', () => {
    assert.deepEqual(filterEvent({ event: 'property-change', id: 1, name: 'time-pos', data: 3 }), {
      event: 'property-change',
      name: 'time-pos',
      data: 3,
    });
    assert.equal(
      filterEvent({ event: 'property-change', name: 'path', data: 'http://u:p@x' }),
      null,
    );
    assert.deepEqual(
      filterEvent({
        event: 'end-file',
        reason: 'error',
        file_error: 'loading failed',
        playlist_entry_id: 1,
      }),
      {
        event: 'end-file',
        reason: 'error',
        file_error: 'loading failed',
      },
    );
    assert.deepEqual(filterEvent({ event: 'client-message', args: ['iptv-key', 'up', 3] }), {
      event: 'client-message',
      args: ['iptv-key', 'up'],
    });
    assert.equal(filterEvent({ request_id: 0, error: 'success' }), null);
    assert.equal(filterEvent({ event: 'start-file' }), null);
    assert.equal(filterEvent('lixo'), null);
  });
});

/**
 * "mpv" falsa: o spawn sobe um servidor no pipe pedido, grava os comandos recebidos e deixa o
 * teste mandar linhas. Nenhum processo de verdade é criado.
 */
function fakeMpv() {
  /** @type {string[]} */
  const received = [];
  /** @type {import('node:net').Socket[]} */
  const clients = [];
  /** @type {import('node:net').Server[]} */
  const servers = [];
  /** @type {(EventEmitter & { exitCode: number | null, signalCode: string | null, kill: () => boolean, args: string[] })[]} */
  const procs = [];
  /** @type {import('../mpv-controller.mjs').SpawnFn} */
  const spawnFn = (_cmd, args) => {
    const proc = Object.assign(new EventEmitter(), {
      exitCode: /** @type {number | null} */ (null),
      signalCode: /** @type {string | null} */ (null),
      args,
      kill: () => {
        proc.exitCode = 1;
        setImmediate(() => proc.emit('exit', 1));
        return true;
      },
    });
    procs.push(proc);
    const pipe = args.find((a) => a.startsWith('--input-ipc-server='))?.split('=')[1] ?? '';
    const server = createServer((socket) => {
      clients.push(socket);
      socket.setEncoding('utf8');
      socket.on('data', (chunk) => {
        for (const line of String(chunk).split('\n')) if (line) received.push(line);
      });
    });
    servers.push(server);
    setTimeout(() => server.listen(pipe), 150); // a mpv demora um pouco para criar o pipe
    return proc;
  };
  return {
    spawnFn,
    received,
    procs,
    /** @param {object} obj */
    send: (obj) => {
      for (const c of clients) c.write(`${JSON.stringify(obj)}\n`);
    },
    close: () => {
      for (const c of clients) c.destroy();
      for (const s of servers) s.close();
    },
  };
}

const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

describe('MpvController', () => {
  it('sem mpv: start devolve false', async () => {
    const c = new MpvController({ mpvPath: null, configDir: '/x', onMessage: () => undefined });
    assert.equal(await c.start(), false);
    assert.equal(c.command(['stop']), false);
  });

  it('abre, observa, repassa eventos (time-pos limitado) e avisa closed só do atual', async () => {
    const fake = fakeMpv();
    /** @type {import('../mpv-controller.mjs').MpvMessage[]} */
    const messages = [];
    const c = new MpvController({
      mpvPath: '/fake/mpv',
      configDir: '/cfg',
      onMessage: (m) => messages.push(m),
      spawnFn: fake.spawnFn,
    });
    try {
      const [a, b] = await Promise.all([c.start(), c.start()]);
      assert.equal(a, true);
      assert.equal(b, true);
      assert.equal(fake.procs.length, 1, 'um processo só');
      const args = fake.procs[0]?.args ?? [];
      assert.ok(args.includes('--idle=yes'));
      assert.ok(args.includes('--force-window=yes'));
      assert.ok(args.includes('--config-dir=/cfg'));
      assert.ok(args.includes('--no-terminal'));
      assert.ok(!args.some((x) => x.includes('http')), 'URL nunca no argv');

      assert.equal(c.command(['loadfile', 'http://srv/u/p/1.mkv', 'replace']), true);
      assert.equal(c.command(['run', 'calc.exe']), false);
      await wait(50);
      const commands = fake.received.map((l) => JSON.parse(l).command);
      assert.deepEqual(
        commands.slice(0, 5).map((x) => x[2]),
        ['time-pos', 'duration', 'pause', 'paused-for-cache', 'track-list'],
      );
      assert.deepEqual(commands.at(-1), ['loadfile', 'http://srv/u/p/1.mkv', 'replace']);
      assert.ok(!commands.some((x) => x[0] === 'run'));

      fake.send({ event: 'file-loaded' });
      fake.send({ event: 'property-change', name: 'time-pos', data: 1 });
      fake.send({ event: 'property-change', name: 'time-pos', data: 1.1 });
      fake.send({ request_id: 0, error: 'success' });
      await wait(50);
      assert.deepEqual(messages, [
        { event: 'file-loaded' },
        { event: 'property-change', name: 'time-pos', data: 1 },
      ]);

      // quit zera o atual: a saída do processo velho não vira "closed".
      c.quit();
      await c.start();
      assert.equal(fake.procs.length, 2);
      fake.procs[0]?.emit('exit', 0);
      await wait(20);
      assert.ok(!messages.some((m) => m.event === 'closed'));

      // O atual saiu sozinho (usuário fechou a janela): closed.
      fake.procs[1]?.emit('exit', 0);
      await wait(20);
      assert.deepEqual(messages.at(-1), { event: 'closed' });
      assert.equal(c.current, null);
    } finally {
      c.quit();
      fake.close();
    }
  });
});
