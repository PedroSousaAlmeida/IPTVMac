// @ts-check
/**
 * Baixa a mpv para Windows x64 (build mais recente do shinchiro/mpv-winbuild-cmake, versão
 * x86_64 comum: a "-v3" exige CPU com AVX2) e extrai em `vendor/mpv/` com o 7za do 7zip-bin.
 * Já baixada: não faz nada (use `--force` para baixar de novo).
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadAsset, extract, latestRelease } from './github-release.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'vendor', 'mpv');
/** Ex.: mpv-x86_64-20251122-git-1a2b3c4.7z (sem -v3, sem mpv-dev). */
export const ASSET_RE = /^mpv-x86_64-\d{8}-git-[0-9a-f]+\.7z$/;

async function main() {
  if (!process.argv.includes('--force') && existsSync(join(target, 'mpv.exe'))) {
    console.log('mpv já está em vendor/mpv (use --force para baixar de novo).');
    return;
  }
  const release = await latestRelease('shinchiro/mpv-winbuild-cmake');
  const asset = (release.assets ?? []).find((a) => ASSET_RE.test(a.name));
  if (!asset) throw new Error('Release sem o pacote mpv-x86_64-*.7z.');

  const work = mkdtempSync(join(tmpdir(), 'iptv-mpv-'));
  try {
    const archive = await downloadAsset(asset, work);
    const out = join(work, 'out');
    extract(archive, out);
    if (!existsSync(join(out, 'mpv.exe'))) throw new Error('Pacote sem mpv.exe.');
    rmSync(target, { recursive: true, force: true });
    mkdirSync(dirname(target), { recursive: true });
    renameSync(out, target);
    writeFileSync(
      join(target, 'IPTV-MPV-VERSION.txt'),
      `${asset.name}\n${release.tag_name ?? ''}\n`,
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const size = statSync(join(target, 'mpv.exe')).size;
  console.log(
    `mpv pronta em vendor/mpv: ${readdirSync(target).length} arquivos, mpv.exe ${(size / 1e6).toFixed(1)} MB.`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
