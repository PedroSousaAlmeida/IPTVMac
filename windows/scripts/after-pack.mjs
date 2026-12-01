// @ts-check
/**
 * afterPack do electron-builder. No Mac não há wine, então o rcedit não roda
 * (`signAndEditExecutable: false`) e o .exe sairia com o ícone e o nome do Electron.
 * Aqui o `resedit` (JS puro) troca o ícone e os textos de versão do `IPTV.exe`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ResEdit from 'resedit';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * @param {string} exePath
 * @param {{ icoPath: string, productName: string, version: string }} info
 */
export function patchExe(exePath, info) {
  const exe = ResEdit.NtExecutable.from(readFileSync(exePath), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);

  const ico = ResEdit.Data.IconFile.from(readFileSync(info.icoPath));
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const group = groups[0];
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    group ? group.id : 1,
    group ? group.lang : 1033,
    ico.icons.map((i) => i.data),
  );

  const [vi] = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (vi) {
    const parts = info.version.split('.').map((n) => Number.parseInt(n, 10) || 0);
    const [a = 0, b = 0, c = 0] = parts;
    vi.setFileVersion(a, b, c, 0, 1033);
    vi.setProductVersion(a, b, c, 0, 1033);
    const langs = vi.getAllLanguagesForStringValues();
    for (const lang of langs.length ? langs : [{ lang: 1033, codepage: 1200 }]) {
      vi.setStringValues(lang, {
        FileDescription: info.productName,
        ProductName: info.productName,
        CompanyName: '',
        LegalCopyright: 'Uso pessoal',
        InternalName: info.productName,
        OriginalFilename: `${info.productName}.exe`,
        FileVersion: info.version,
        ProductVersion: info.version,
      });
    }
    vi.outputToResourceEntries(res.entries);
  }

  res.outputResource(exe);
  writeFileSync(exePath, Buffer.from(exe.generate()));
}

/** @param {{ appOutDir: string, electronPlatformName: string, packager: { appInfo: { productFilename: string, productName: string, version: string } } }} context */
export default async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const { productFilename, productName, version } = context.packager.appInfo;
  const exeName = existsSync(join(context.appOutDir, 'IPTV.exe')) ? 'IPTV' : productFilename;
  const exePath = join(context.appOutDir, `${exeName}.exe`);
  patchExe(exePath, { icoPath: join(root, 'build', 'icon.ico'), productName, version });
  console.log(`  • afterPack: ícone e versão gravados em ${exeName}.exe`);
}
