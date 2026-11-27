// Empacota o build (dist/) como .wgt para a TV Samsung usando o CLI do Tizen Studio.
// Uso: npm run package   (roda o build antes)
// Variáveis: TIZEN_CLI (caminho do `tizen`), TIZEN_PROFILE (perfil de certificado; padrão IPTVMac).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const stage = join(root, 'tizen', '.buildResult', 'app');
const profile = process.env.TIZEN_PROFILE || 'IPTVMac';

if (!existsSync(join(dist, 'index.html'))) {
  console.error('dist/index.html não existe. Rode `npm run build` antes.');
  process.exit(1);
}

// 1) Monta a pasta do pacote: build + config.xml + ícone.
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(dist, stage, { recursive: true });
cpSync(join(root, 'tizen', 'config.xml'), join(stage, 'config.xml'));
cpSync(join(root, 'tizen', 'icon.png'), join(stage, 'icon.png'));
console.log(`Pasta do pacote pronta: ${stage}`);

// 2) Aviso: conta embutida pelo .env.local.
const envLocal = join(root, '.env.local');
if (existsSync(envLocal) && /^VITE_XTREAM_PASSWORD=\S+/m.test(readFileSync(envLocal, 'utf8'))) {
  console.warn(
    '\nATENÇÃO: .env.local tem VITE_XTREAM_PASSWORD. Este .wgt leva a conta embutida:\n' +
      'use só na TV da família e NUNCA publique/anexe em release.\n',
  );
}

// 3) Acha o CLI do Tizen Studio.
function findTizenCli() {
  const candidates = [
    process.env.TIZEN_CLI,
    join(homedir(), 'tizen-studio', 'tools', 'ide', 'bin', 'tizen'),
    '/Applications/tizen-studio/tools/ide/bin/tizen',
    'C:\\tizen-studio\\tools\\ide\\bin\\tizen.bat',
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  try {
    execFileSync('tizen', ['version'], { stdio: 'ignore' });
    return 'tizen';
  } catch {
    return null;
  }
}

const cli = findTizenCli();
if (!cli) {
  console.error(`
O CLI do Tizen Studio não foi encontrado, então o .wgt não foi gerado.

Para gerar:
  1. Instale o Tizen Studio (https://developer.tizen.org/development/tizen-studio/download)
     e, no Package Manager, o "TV Extensions" (Samsung) e o "Samsung Certificate Extension".
  2. Crie um certificado Samsung (Tools > Certificate Manager > Samsung) com o DUID da TV.
     Dê ao perfil o nome "${profile}" (ou use TIZEN_PROFILE=<nome>).
  3. Rode de novo: npm run package
     (ou aponte o CLI: TIZEN_CLI=~/tizen-studio/tools/ide/bin/tizen npm run package)

Enquanto isso, a pasta ${stage} pode ser importada no Tizen Studio
(File > Import > Tizen > Tizen Project) e empacotada por lá. Veja tv/README.md.
`);
  process.exit(1);
}

// 4) Empacota e assina.
try {
  execFileSync(cli, ['package', '-t', 'wgt', '-s', profile, '--', stage], { stdio: 'inherit' });
} catch {
  console.error(
    `\nFalha ao empacotar. Confira se o perfil de certificado "${profile}" existe ` +
      '(tizen security-profiles list).',
  );
  process.exit(1);
}
const wgt = readdirSync(stage).find((f) => f.endsWith('.wgt'));
if (!wgt) {
  console.error('O CLI terminou mas nenhum .wgt apareceu na pasta do pacote.');
  process.exit(1);
}
const out = join(root, 'IPTV.wgt');
cpSync(join(stage, wgt), out);
console.log(`\nPacote gerado: ${out}\nInstale na TV: veja "Instalar na TV" em tv/README.md.`);
