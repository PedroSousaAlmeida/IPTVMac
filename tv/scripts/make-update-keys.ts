// Gera o par de chaves ECDSA P-256 da atualização automática da TV.
// Uso: npm run update:keys            (primeira vez)
//      npm run update:keys -- --rotate (troca a chave: exige instalar um .wgt novo na TV)
//
// - Chave PRIVADA: gravada FORA do repositório, em ~/.iptvmac-tv/update-signing-key.pem
//   (ou TV_UPDATE_KEY_DIR), permissão 600. Nunca é impressa. Vira o segredo
//   TV_UPDATE_SIGNING_KEY do GitHub Actions; guarde uma cópia num cofre de senhas.
// - Chave PÚBLICA: escrita em shell/update-public-key.ts (vai para o git e para o .wgt).
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicKeyFile = join(root, 'shell', 'update-public-key.ts');
const keyDir = process.env.TV_UPDATE_KEY_DIR?.trim() || join(homedir(), '.iptvmac-tv');
const privateKeyFile = join(keyDir, 'update-signing-key.pem');
const rotate = process.argv.includes('--rotate');

if (resolve(keyDir).startsWith(resolve(root, '..'))) {
  console.error(
    `TV_UPDATE_KEY_DIR (${keyDir}) fica dentro do repositório. Use uma pasta fora dele.`,
  );
  process.exit(1);
}

const current = readFileSync(publicKeyFile, 'utf8');
const KEY_LINE = /export const UPDATE_PUBLIC_KEY: string \| null =\s*[^;]*;/;
if (!KEY_LINE.test(current)) {
  console.error(`Não achei a linha UPDATE_PUBLIC_KEY em ${publicKeyFile}.`);
  process.exit(1);
}
if (!/=\s*null;/.test(current) && !rotate) {
  console.error(
    'Já existe chave pública em shell/update-public-key.ts.\n' +
      'Trocar a chave faz as TVs instaladas pararem de aceitar atualizações até receberem um .wgt\n' +
      'novo. Se é isso mesmo: npm run update:keys -- --rotate',
  );
  process.exit(1);
}
if (existsSync(privateKeyFile)) {
  console.error(
    `${privateKeyFile} já existe e não vou sobrescrever.\n` +
      'Mova o arquivo (ou use TV_UPDATE_KEY_DIR=<outra pasta>) e rode de novo.',
  );
  process.exit(1);
}

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const jwk = publicKey.export({ format: 'jwk' });
if (!jwk.x || !jwk.y) throw new Error('Chave pública sem coordenadas.');
const raw = Buffer.concat([
  Buffer.from([0x04]),
  Buffer.from(jwk.x, 'base64url'),
  Buffer.from(jwk.y, 'base64url'),
]);
if (raw.length !== 65) throw new Error('Chave pública com tamanho inesperado.');

mkdirSync(keyDir, { recursive: true, mode: 0o700 });
writeFileSync(privateKeyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), {
  mode: 0o600,
  flag: 'wx',
});
writeFileSync(
  publicKeyFile,
  current.replace(
    KEY_LINE,
    `export const UPDATE_PUBLIC_KEY: string | null =\n  '${raw.toString('base64')}';`,
  ),
);

process.stdout.write(`Chave privada: ${privateKeyFile} (permissão 600; NÃO vai para o git)
Chave pública: shell/update-public-key.ts (commite este arquivo)

Próximos passos:
  1. Guarde uma cópia da chave privada num cofre de senhas. Perdeu = TVs precisam de .wgt novo.
  2. Cadastre o segredo no GitHub (lê do arquivo, nada aparece na tela):
       gh secret set TV_UPDATE_SIGNING_KEY --repo <dono>/IPTVMac < "${privateKeyFile}"
  3. Gere e instale o .wgt com esta chave pública (npm run package), uma vez.
  4. Commite shell/update-public-key.ts; o workflow tv-pages publica as próximas versões.\n`);
