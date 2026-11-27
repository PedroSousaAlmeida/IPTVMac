// Gera o site do GitHub Pages com a versão do app assinada (roda no CI, depois do build).
// Uso: TV_UPDATE_SIGNING_KEY="$(cat chave.pem)" TV_BUILD_NUMBER=57 npm run update:manifest
//
// Saída (pages/, fora do git):
//   pages/tv/manifest.json                 envelope assinado (ver shell/manifest.ts)
//   pages/tv/releases/<versão>-<build>/... arquivos do app (os mesmos bytes do dist/app)
//
// A chave privada vem só do ambiente e nunca é impressa nem gravada. Antes de gravar, o script
// confere a assinatura com a chave pública embutida na casca: segredo trocado = falha aqui, não
// TV recusando em silêncio.
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildNumberFromEnv, collectRelease } from '../dev/app-release.ts';
import { bytesToBase64 } from '../shell/bytes.ts';
import { APP_MIN_SHELL, UPDATE_APP_ID, releaseDir } from '../shell/contract.ts';
import { createPureCrypto } from '../shell/crypto.ts';
import {
  decodePublicKey,
  encodePayload,
  makeSignedManifest,
  openManifest,
  type UpdatePayload,
} from '../shell/manifest.ts';
import { UPDATE_PUBLIC_KEY } from '../shell/update-public-key.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, process.env.TV_PAGES_DIR?.trim() || 'pages');

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

const embedded = decodePublicKey(UPDATE_PUBLIC_KEY);
if (!embedded) {
  fail('shell/update-public-key.ts está sem chave pública. Rode `npm run update:keys` antes.');
}
const pem = process.env.TV_UPDATE_SIGNING_KEY?.trim();
if (!pem) fail('TV_UPDATE_SIGNING_KEY (chave privada PEM) não está no ambiente.');

let privateKey;
try {
  privateKey = createPrivateKey(pem);
} catch {
  fail('TV_UPDATE_SIGNING_KEY não é uma chave privada PEM válida.');
}
const derived = createPublicKey(privateKey).export({ format: 'jwk' });
if (derived.crv !== 'P-256' || !derived.x || !derived.y) fail('A chave privada não é P-256.');
const derivedRaw = Buffer.concat([
  Buffer.from([0x04]),
  Buffer.from(derived.x, 'base64url'),
  Buffer.from(derived.y, 'base64url'),
]);
if (derivedRaw.toString('base64') !== bytesToBase64(embedded)) {
  fail(
    'A chave privada do segredo não corresponde à chave pública de shell/update-public-key.ts.\n' +
      'As TVs recusariam este manifest. Confira o segredo TV_UPDATE_SIGNING_KEY.',
  );
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
const { release, contents } = collectRelease(
  join(root, 'dist', 'app'),
  pkg.version,
  buildNumberFromEnv(),
  APP_MIN_SHELL,
);

const payload: UpdatePayload = {
  app: UPDATE_APP_ID,
  version: release.version,
  build: release.build,
  minShell: release.minShell,
  createdAt: new Date().toISOString(),
  scripts: release.scripts,
  styles: release.styles,
  files: release.files,
};
const payloadBytes = encodePayload(payload);
const signature = sign('sha256', payloadBytes, { key: privateKey, dsaEncoding: 'ieee-p1363' });
const manifest = makeSignedManifest(payloadBytes, signature);
const manifestBytes = Buffer.from(JSON.stringify(manifest));

// Mesma verificação da TV (implementação pura), com a chave embutida na casca.
const check = await openManifest(manifestBytes, embedded, createPureCrypto());
if (!check.ok) fail(`O manifest gerado não passou na verificação da casca (${check.reason}).`);

rmSync(out, { recursive: true, force: true });
const tvDir = join(out, 'tv');
const relDir = join(tvDir, releaseDir(release.version, release.build));
for (const [path, data] of contents) {
  const target = join(relDir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
}
writeFileSync(join(tvDir, 'manifest.json'), manifestBytes);
writeFileSync(
  join(out, 'index.html'),
  '<!doctype html><meta charset="utf-8"><title>IPTVMac</title>' +
    '<p>Arquivos de atualização do app da TV. Nada para ver aqui.</p>\n',
);

process.stdout.write(
  `Versão ${release.id} assinada: ${release.files.length} arquivo(s) em ${out}\n` +
    `Manifest: tv/manifest.json · arquivos: tv/${releaseDir(release.version, release.build)}\n`,
);
