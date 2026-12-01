// @ts-check
/**
 * Baixa a uosc (interface da mpv, github.com/tomasklaen/uosc, release mais recente) para
 * `vendor/uosc/` e copia `scripts/` e `fonts/` para `mpv-config/` (pasta da mpv do app; essas
 * duas subpastas ficam fora do git). A configuração nossa é `mpv-config/script-opts/uosc.conf`.
 * Já baixada: só copia de novo (use `--force` para baixar de novo).
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadAsset, extract, latestRelease } from './github-release.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = join(root, 'vendor', 'uosc');
const config = join(root, 'mpv-config');

async function download() {
  const release = await latestRelease('tomasklaen/uosc');
  const asset = (release.assets ?? []).find((a) => a.name === 'uosc.zip');
  if (!asset) throw new Error('Release da uosc sem o uosc.zip.');
  const work = mkdtempSync(join(tmpdir(), 'iptv-uosc-'));
  try {
    const archive = await downloadAsset(asset, work);
    const out = join(work, 'out');
    extract(archive, out);
    if (!existsSync(join(out, 'scripts', 'uosc', 'main.lua')))
      throw new Error('uosc.zip sem scripts/uosc/main.lua.');
    if (!existsSync(join(out, 'fonts'))) throw new Error('uosc.zip sem fonts/.');
    rmSync(vendor, { recursive: true, force: true });
    mkdirSync(dirname(vendor), { recursive: true });
    renameSync(out, vendor);
    writeFileSync(join(vendor, 'IPTV-UOSC-VERSION.txt'), `${release.tag_name ?? ''}\n`);
    console.log(`uosc ${release.tag_name ?? '?'} em vendor/uosc.`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function main() {
  if (
    process.argv.includes('--force') ||
    !existsSync(join(vendor, 'scripts', 'uosc', 'main.lua'))
  ) {
    await download();
  } else {
    console.log('uosc já está em vendor/uosc (use --force para baixar de novo).');
  }
  // `scripts/` também tem o nosso iptv-info.lua (versionado): só a pasta da uosc é trocada.
  for (const dir of ['scripts/uosc', 'fonts']) {
    rmSync(join(config, dir), { recursive: true, force: true });
    cpSync(join(vendor, dir), join(config, dir), { recursive: true });
  }
  console.log('uosc copiada para mpv-config/scripts e mpv-config/fonts.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
