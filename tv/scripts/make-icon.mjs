// Gera tizen/icon.png (512x423, tamanho recomendado para app de TV Samsung) a partir do ícone do
// app do Mac (Resources/AppIcon.icns, desenhado por scripts/make-icon.swift). Usa o `sips` do macOS.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const source = join(repo, 'Resources', 'AppIcon.icns');
const output = resolve(here, '..', 'tizen', 'icon.png');

if (!existsSync(source)) {
  console.error(`Não achei ${source}. Gere com: swift scripts/make-icon.swift (na raiz do repo).`);
  process.exit(1);
}
if (process.platform !== 'darwin') {
  console.error('Este script usa o sips do macOS. O tizen/icon.png já versionado serve.');
  process.exit(1);
}

const tmp = mkdtempSync(join(tmpdir(), 'iptv-icon-'));
try {
  const square = join(tmp, 'square.png');
  execFileSync('sips', ['-s', 'format', 'png', '-z', '423', '423', source, '--out', square], {
    stdio: 'ignore',
  });
  // Centraliza o quadrado numa tela 512x423 transparente.
  execFileSync('sips', ['--padToHeightWidth', '423', '512', square, '--out', output], {
    stdio: 'ignore',
  });
  console.log(`Ícone gerado: ${output}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
