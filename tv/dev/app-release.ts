import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { releaseId, type ReleaseInfo } from '../shell/contract.ts';
import { isSafePath } from '../shell/manifest.ts';
import { isValidBuild, isValidVersion } from '../shell/version.ts';

/**
 * Lê o build do app (`dist/app`) e descreve a versão: entradas na ordem do index.html, arquivos
 * e SHA-256. Usado pelo build da casca (versão de fábrica) e pelo CI (manifest publicado).
 */

/** Scripts e estilos do index.html gerado pelo Vite, fora polyfills e `$WEBAPIS` (são da casca). */
export function readAppEntry(html: string): { scripts: string[]; styles: string[] } {
  const clean = (p: string) => p.replace(/^\.\//, '');
  const scripts: string[] = [];
  const scriptRe = /<script\b[^>]*\ssrc="([^"]+)"/g;
  for (let m = scriptRe.exec(html); m; m = scriptRe.exec(html)) {
    const src = m[1] ?? '';
    if (src.startsWith('$WEBAPIS') || clean(src) === 'polyfills.js') continue;
    scripts.push(clean(src));
  }
  const styles: string[] = [];
  const linkRe = /<link\b[^>]*>/g;
  for (let m = linkRe.exec(html); m; m = linkRe.exec(html)) {
    const tag = m[0];
    if (!/\srel="stylesheet"/.test(tag)) continue;
    const href = /\shref="([^"]+)"/.exec(tag)?.[1];
    if (href) styles.push(clean(href));
  }
  return { scripts, styles };
}

function listFiles(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = prefix + name;
    if (statSync(full).isDirectory()) out.push(...listFiles(full, `${rel}/`));
    else out.push(rel);
  }
  return out;
}

export interface CollectedRelease {
  readonly release: ReleaseInfo;
  /** Conteúdo de cada arquivo, pelo caminho relativo. */
  readonly contents: ReadonlyMap<string, Buffer>;
}

export function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Monta a versão a partir de `dist/app`. Falha (com mensagem) se o build tiver arquivo em
 * `assets/` fora das entradas: imagem/fonte referenciada por caminho relativo não funciona
 * quando o app roda de `blob:` (versão baixada).
 */
export function collectRelease(
  distAppDir: string,
  version: string,
  build: number,
  minShell: number,
): CollectedRelease {
  if (!isValidVersion(version)) throw new Error(`Versão inválida no package.json: "${version}"`);
  if (!isValidBuild(build)) throw new Error(`TV_BUILD_NUMBER inválido: "${String(build)}"`);
  const html = readFileSync(join(distAppDir, 'index.html'), 'utf8');
  const { scripts, styles } = readAppEntry(html);
  if (scripts.length === 0) throw new Error('dist/app/index.html não tem script do app.');

  const entries = [...scripts, ...styles];
  for (const p of entries) {
    if (!isSafePath(p)) throw new Error(`Caminho de arquivo não suportado: ${p}`);
  }
  const assetsDir = join(distAppDir, 'assets');
  const extra = listFiles(assetsDir)
    .map((f) => `assets/${f}`)
    .filter((f) => !entries.includes(f));
  if (extra.length > 0) {
    throw new Error(
      `O build tem arquivos que a casca não sabe servir: ${extra.join(', ')}.\n` +
        'A versão baixada roda de blob:, onde caminho relativo não resolve. Embuta o recurso ' +
        '(data: / no JS) ou estenda a casca.',
    );
  }

  const contents = new Map<string, Buffer>();
  const files = entries.map((path) => {
    const data = readFileSync(join(distAppDir, path));
    contents.set(path, data);
    return { path, sha256: sha256Hex(data), size: data.length };
  });
  return {
    release: { id: releaseId(version, build), version, build, minShell, scripts, styles, files },
    contents,
  };
}

/** Número de build do CI (`TV_BUILD_NUMBER`, o `github.run_number`); 0 no build local. */
export function buildNumberFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.TV_BUILD_NUMBER?.trim();
  if (!raw) return 0;
  const n = Number(raw);
  if (!isValidBuild(n)) throw new Error(`TV_BUILD_NUMBER inválido: "${raw}"`);
  return n;
}
