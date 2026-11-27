// Empacota o build (dist/) como .wgt para a TV Samsung usando o CLI do Tizen Studio.
// Uso: npm run package   (roda o build antes)
// Variáveis: TIZEN_CLI (caminho do `tizen`), TIZEN_PROFILE (perfil de certificado; padrão IPTVMac).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const distShell = join(dist, 'shell');
const distApp = join(dist, 'app');
const stage = join(root, 'tizen', '.buildResult', 'app');
const profile = process.env.TIZEN_PROFILE || 'IPTVMac';

if (!existsSync(join(distShell, 'index.html')) || !existsSync(join(distApp, 'assets'))) {
  console.error('dist/shell ou dist/app não existe. Rode `npm run build` antes.');
  process.exit(1);
}

// 1) Monta a pasta do pacote: casca (index.html + loader.js + polyfills.js) na raiz, a versão
//    de fábrica do app em app/ (só os assets: quem carrega é a casca), config.xml e ícone.
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(distShell, stage, { recursive: true });
cpSync(join(distApp, 'assets'), join(stage, 'app', 'assets'), { recursive: true });
cpSync(join(root, 'tizen', 'config.xml'), join(stage, 'config.xml'));
cpSync(join(root, 'tizen', 'icon.png'), join(stage, 'icon.png'));
console.log(`Pasta do pacote pronta: ${stage}`);

// 2) Aviso: conta embutida. Mesma resolução do `vite build` (.env, .env.local, .env.production,
//    .env.production.local e variáveis do ambiente), não só o .env.local. Nunca imprime o valor.
const buildEnv = loadEnv('production', root, 'VITE_');
if (buildEnv.VITE_XTREAM_PASSWORD?.trim()) {
  console.warn(
    '\nATENÇÃO: o build tem VITE_XTREAM_PASSWORD (arquivo .env* ou variável de ambiente).\n' +
      'Este .wgt leva a conta embutida: use só na sua TV e NUNCA publique/anexe em release.\n',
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

// 4) O perfil de certificado precisa existir: sem ele o `tizen package` só avisa
//    ("Not found tizen signature file"), gera um .wgt SEM assinatura e sai com sucesso.
try {
  execFileSync(cli, ['security-profiles', 'list', '-n', profile], { stdio: 'ignore' });
} catch {
  console.error(`
O perfil de certificado "${profile}" não existe no Tizen Studio, então o .wgt não foi gerado
(sem assinatura Samsung com o DUID a TV recusa a instalação).

Crie o certificado Samsung (autor + distribuidor) com a TV conectada (veja tv/README.md,
"Certificado Samsung") e confira com: tizen security-profiles list
Outro nome de perfil: TIZEN_PROFILE=<nome> npm run package
`);
  process.exit(1);
}

// 5) Empacota e assina.
rmSync(join(root, 'IPTV.wgt'), { force: true });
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

// 6) Confere a assinatura dentro do pacote (autor + distribuidor).
let entries = null;
try {
  entries = execFileSync('unzip', ['-Z1', join(stage, wgt)], { encoding: 'utf8' }).split('\n');
} catch {
  console.warn('Aviso: `unzip` indisponível; não deu para conferir a assinatura do .wgt.');
}
if (entries && !(entries.includes('author-signature.xml') && entries.includes('signature1.xml'))) {
  console.error(
    `\nO .wgt saiu sem assinatura completa (author-signature.xml/signature1.xml). ` +
      `Confira o perfil "${profile}" no Certificate Manager.`,
  );
  process.exit(1);
}

const out = join(root, 'IPTV.wgt');
cpSync(join(stage, wgt), out);
console.log(`\nPacote gerado: ${out}\nInstale na TV: veja "Instalar na TV" em tv/README.md.`);
