// @ts-check
/** Download de releases do GitHub e extração com o 7za do 7zip-bin (usado por fetch-*.mjs). */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { path7za } from '7zip-bin';

/** @typedef {{ name: string, browser_download_url: string, size: number }} ReleaseAsset */
/** @typedef {{ tag_name?: string, assets?: ReleaseAsset[] }} Release */

/** @param {string} url */
export async function get(url) {
  /** @type {Record<string, string>} */
  const headers = { 'User-Agent': 'iptv-desktop-build', Accept: 'application/vnd.github+json' };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token && url.startsWith('https://api.github.com/')) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
  return res;
}

/**
 * Release mais recente de `owner/repo`.
 * @param {string} repo
 * @returns {Promise<Release>}
 */
export async function latestRelease(repo) {
  return /** @type {Release} */ (
    await (await get(`https://api.github.com/repos/${repo}/releases/latest`)).json()
  );
}

/**
 * Baixa o asset para `dir/<nome>` conferindo o tamanho. Devolve o caminho.
 * @param {ReleaseAsset} asset
 * @param {string} dir
 */
export async function downloadAsset(asset, dir) {
  console.log(`Baixando ${asset.name} (${(asset.size / 1e6).toFixed(1)} MB)...`);
  const data = Buffer.from(await (await get(asset.browser_download_url)).arrayBuffer());
  if (asset.size && data.length !== asset.size)
    throw new Error(`Download incompleto: ${asset.name}`);
  const file = join(dir, asset.name);
  writeFileSync(file, data);
  return file;
}

/**
 * Extrai .7z/.zip com o 7za empacotado no npm (não depende de nada instalado).
 * @param {string} archive
 * @param {string} out
 */
export function extract(archive, out) {
  try {
    chmodSync(path7za, 0o755);
  } catch {
    // Sem permissão para mudar: tenta assim mesmo.
  }
  const r = spawnSync(path7za, ['x', archive, `-o${out}`, '-y', '-bso0', '-bsp0'], {
    stdio: 'inherit',
  });
  if (r.status !== 0 || !existsSync(out)) throw new Error(`Falha ao extrair ${archive}.`);
}
