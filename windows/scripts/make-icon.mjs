// @ts-check
/**
 * Gera `build/icon.ico` a partir de `tv/tizen/icon.png` (512x423): completa para quadrado
 * transparente e redimensiona com o `sips` do macOS; o .ico guarda cada tamanho como PNG
 * (formato aceito desde o Windows Vista). Fora do Mac, usa o .ico que já existir.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, '..', 'tv', 'tizen', 'icon.png');
const output = join(root, 'build', 'icon.ico');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

/** @param {{ size: number, png: Buffer }[]} images */
export function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // 1 = ícone
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, png } of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0); // 0 = 256
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4); // planos
    e.writeUInt16LE(32, 6); // bits por pixel
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += png.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

/** @param {string[]} args */
function sips(args) {
  const r = spawnSync('sips', args, { stdio: 'ignore' });
  if (r.status !== 0) throw new Error(`sips falhou: ${args.join(' ')}`);
}

function main() {
  if (process.platform !== 'darwin') {
    if (existsSync(output)) return;
    throw new Error('build/icon.ico não existe e só dá para gerar no macOS (sips).');
  }
  const work = mkdtempSync(join(tmpdir(), 'iptv-icon-'));
  try {
    const square = join(work, 'square.png');
    sips(['-p', '512', '512', source, '--out', square]);
    const images = SIZES.map((size) => {
      const file = join(work, `${size}.png`);
      sips(['-z', String(size), String(size), square, '--out', file]);
      return { size, png: readFileSync(file) };
    });
    writeFileSync(output, buildIco(images));
    console.log(`build/icon.ico: ${SIZES.join(', ')} px.`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main();
