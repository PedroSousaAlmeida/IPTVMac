// @ts-check
/**
 * Confere o pacote gerado sem abrir nada: exe, mpv.exe, mpv-config, app/index.html dentro do
 * app.asar (sem o webapis.js da TV), e o zip/instalador com o tamanho.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFile, listPackage } from '@electron/asar';
import { path7za } from '7zip-bin';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const unpacked = join(dist, 'win-unpacked');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;

/** @type {string[]} */
const problems = [];
/** @param {boolean} ok @param {string} what */
function check(ok, what) {
  console.log(`${ok ? '✓' : '✗'} ${what}`);
  if (!ok) problems.push(what);
}
/** @param {string} file */
const mb = (file) => `${(statSync(file).size / 1e6).toFixed(1)} MB`;

// Instalador em assistente (Próximo / Aceito / Instalar / Concluir) com a arte do app.
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const nsis = pkg.build?.nsis ?? {};
check(
  nsis.oneClick === false && nsis.allowToChangeInstallationDirectory === true,
  'instalador em assistente (oneClick desligado, pasta escolhível)',
);
check(
  typeof nsis.license === 'string' && existsSync(join(root, nsis.license)),
  'licença do instalador',
);
/**
 * BMP de 24 bits com o tamanho pedido pelo NSIS.
 * @param {string} rel @param {number} w @param {number} h
 */
function bmpOk(rel, w, h) {
  const file = join(root, rel);
  if (!existsSync(file)) return false;
  const b = readFileSync(file);
  return (
    b.toString('latin1', 0, 2) === 'BM' &&
    b.readInt32LE(18) === w &&
    b.readInt32LE(22) === h &&
    b.readUInt16LE(28) === 24
  );
}
check(bmpOk(nsis.installerSidebar ?? '', 164, 314), 'installerSidebar 164x314 (24 bits)');
check(bmpOk(nsis.uninstallerSidebar ?? '', 164, 314), 'uninstallerSidebar 164x314 (24 bits)');
check(bmpOk(nsis.installerHeader ?? '', 150, 57), 'installerHeader 150x57 (24 bits)');

check(existsSync(join(unpacked, 'IPTV.exe')), 'win-unpacked/IPTV.exe');
check(existsSync(join(unpacked, 'resources', 'mpv', 'mpv.exe')), 'resources/mpv/mpv.exe');
check(
  existsSync(join(unpacked, 'resources', 'mpv', 'd3dcompiler_43.dll')),
  'resources/mpv/d3dcompiler_43.dll',
);
check(
  existsSync(join(unpacked, 'resources', 'mpv-config', 'mpv.conf')),
  'resources/mpv-config/mpv.conf',
);
check(
  existsSync(join(unpacked, 'resources', 'mpv-config', 'input.conf')),
  'resources/mpv-config/input.conf',
);

const cfg = join(unpacked, 'resources', 'mpv-config');
check(
  existsSync(join(cfg, 'scripts', 'uosc', 'main.lua')),
  'resources/mpv-config/scripts/uosc/main.lua',
);
check(
  existsSync(join(cfg, 'scripts', 'iptv-info.lua')),
  'resources/mpv-config/scripts/iptv-info.lua (pausa, infos, engrenagem)',
);
check(
  existsSync(join(cfg, 'fonts', 'uosc_icons.otf')),
  'resources/mpv-config/fonts/uosc_icons.otf',
);
check(
  existsSync(join(cfg, 'script-opts', 'uosc.conf')),
  'resources/mpv-config/script-opts/uosc.conf',
);
check(
  existsSync(join(cfg, 'scripts', 'uosc', 'bin', 'ziggy-windows.exe')) &&
    !existsSync(join(cfg, 'scripts', 'uosc', 'bin', 'ziggy-darwin')) &&
    !existsSync(join(cfg, 'scripts', 'uosc', 'bin', 'ziggy-linux')),
  'uosc só com o ziggy do Windows',
);
if (existsSync(join(cfg, 'mpv.conf'))) {
  const conf = readFileSync(join(cfg, 'mpv.conf'), 'utf8');
  check(/^osc=no$/m.test(conf) && /^border=no$/m.test(conf), 'mpv.conf com osc=no e border=no');
}
if (existsSync(join(cfg, 'script-opts', 'uosc.conf'))) {
  const uosc = readFileSync(join(cfg, 'script-opts', 'uosc.conf'), 'utf8');
  check(
    /replay_30.*replay_10.*play-pause.*forward_10.*forward_30/.test(uosc),
    'uosc.conf com os botões ±10/±30',
  );
  check(
    /script-message-to iptv_info menu/.test(uosc) && /user-data\/iptv\/tech/.test(uosc),
    'uosc.conf com a engrenagem e a linha técnica',
  );
}

/** electron-updater e dependências (de `npm ls --omit=dev --all`). */
const UPDATER_MODULES = [
  'electron-updater',
  'builder-util-runtime',
  'debug',
  'ms',
  'sax',
  'fs-extra',
  'graceful-fs',
  'jsonfile',
  'universalify',
  'js-yaml',
  'argparse',
  'lazy-val',
  'lodash.escaperegexp',
  'lodash.isequal',
  'semver',
  'tiny-typed-emitter',
];

// Atualização: generic na release fixa win-latest, sem publisherName (app sem assinatura: com
// publisherName o electron-updater exigiria assinatura e recusaria o instalador).
const updateYml = join(unpacked, 'resources', 'app-update.yml');
if (existsSync(updateYml)) {
  const yml = readFileSync(updateYml, 'utf8');
  check(
    /^provider: generic$/m.test(yml) &&
      yml.includes('https://github.com/PedroSousaAlmeida/IPTVMac/releases/download/win-latest'),
    'app-update.yml: generic em win-latest',
  );
  check(!/publisherName/.test(yml), 'app-update.yml sem publisherName (instalador sem assinatura)');
} else {
  check(false, 'resources/app-update.yml');
}
const latestYml = join(dist, 'latest.yml');
check(
  existsSync(latestYml) &&
    readFileSync(latestYml, 'utf8').includes(`MEU-Setup-${version}.exe`) &&
    existsSync(join(dist, `MEU-Setup-${version}.exe.blockmap`)),
  'latest.yml + .blockmap do instalador (para publicar)',
);

const asar = join(unpacked, 'resources', 'app.asar');
if (existsSync(asar)) {
  const files = listPackage(asar, { isPack: false }).map((f) => f.replace(/\\/g, '/'));
  for (const f of [
    '/main.mjs',
    '/mpv-controller.mjs',
    '/preload.cjs',
    '/app/index.html',
    '/package.json',
  ]) {
    check(files.includes(f), `app.asar${f}`);
  }
  check(
    files.some((f) => /^\/app\/assets\/index-.*\.js$/.test(f)),
    'app.asar/app/assets/index-*.js',
  );
  // Só o electron-updater (e o que ele puxa) entra em node_modules; nada do resto do projeto.
  const modules = new Set(
    files
      .filter((f) => f.startsWith('/node_modules/'))
      .map((f) => f.split('/').slice(2, f.split('/')[2]?.startsWith('@') ? 4 : 3).join('/'))
      .filter(Boolean),
  );
  check(modules.has('electron-updater'), 'app.asar com electron-updater');
  const allowed = new Set(UPDATER_MODULES);
  const extra = [...modules].filter((m) => !allowed.has(m));
  check(extra.length === 0, `app.asar só com as dependências do updater${extra.length ? ` (sobrou: ${extra.join(', ')})` : ''}`);
  check(files.includes('/updater.mjs'), 'app.asar/updater.mjs');
  const html = extractFile(asar, 'app/index.html').toString('utf8');
  check(!html.includes('$WEBAPIS'), 'app/index.html sem $WEBAPIS');
  check(
    html.includes('<script defer src="./assets/'),
    'app/index.html com o bundle clássico (defer)',
  );
  const bundle = files.find((f) => /^\/app\/assets\/index-.*\.js$/.test(f));
  if (bundle) {
    const js = extractFile(asar, bundle.slice(1)).toString('utf8');
    check(
      js.includes('Buscar filmes') &&
        js.includes('Continuar assistindo') &&
        !js.includes('tv-stage'),
      'bundle é a interface de notebook (windows/ui), não a da TV',
    );
    check(
      js.includes('home-hero') &&
        js.includes('dropdown-panel') &&
        js.includes('shelf-arrow') &&
        !js.includes('sidebar-row'),
      'interface estilo streaming (destaque, fileiras, Categoria em lista suspensa, sem barra lateral)',
    );
  }
  // Nome do pacote = pasta de instalação do NSIS por usuário (%LOCALAPPDATA%\Programs\IPTV).
  const pkg = JSON.parse(extractFile(asar, 'package.json').toString('utf8'));
  check(pkg.name === 'IPTV', 'package.json do app com name "IPTV" (pasta Programs\\IPTV)');
} else {
  check(false, 'resources/app.asar');
}

const zip = join(dist, `MEU-${version}-win-x64.zip`);
const setup = join(dist, `MEU-Setup-${version}.exe`);
check(existsSync(zip), `zip: ${zip}${existsSync(zip) ? ` (${mb(zip)})` : ''}`);
check(existsSync(setup), `instalador: ${setup}${existsSync(setup) ? ` (${mb(setup)})` : ''}`);
if (existsSync(zip)) {
  const r = spawnSync(path7za, ['l', '-ba', zip], { encoding: 'utf8' });
  const listing = r.stdout.replace(/\\/g, '/');
  check(/resources\/mpv\/mpv\.exe/.test(listing), 'zip contém resources/mpv/mpv.exe');
  check(
    /resources\/mpv-config\/input\.conf/.test(listing),
    'zip contém resources/mpv-config/input.conf',
  );
  check(/resources\/mpv-config\/scripts\/uosc\/main\.lua/.test(listing), 'zip contém a uosc');
  check(/resources\/mpv-config\/scripts\/iptv-info\.lua/.test(listing), 'zip contém o iptv-info.lua');
  check(/(^|\s|\/)IPTV\.exe/m.test(listing), 'zip contém IPTV.exe');
}

console.log(`\nArquivos em dist/: ${readdirSync(dist).join(', ')}`);
if (problems.length) {
  console.error(`\n${problems.length} problema(s) no pacote.`);
  process.exit(1);
}
