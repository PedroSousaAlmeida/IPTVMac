/**
 * Contrato entre a casca (carregador instalado no .wgt) e o app que ela roda.
 *
 * - `SHELL_VERSION`: sobe quando a casca muda de um jeito que o app pode querer usar (nova
 *   função na ponte, novo formato de arquivo). Mudou? Gere e instale um .wgt novo.
 * - `APP_MIN_SHELL`: casca mínima que o app atual precisa. Vai no manifest (`minShell`); casca
 *   mais velha ignora a versão e segue com a que tem. Só suba se o app passar a depender de algo
 *   novo da casca, senão as TVs com a casca antiga param de atualizar.
 */
export const SHELL_VERSION = 1;
export const APP_MIN_SHELL = 1;

/** Identifica o app no manifest assinado: assinatura de outro app não serve aqui. */
export const UPDATE_APP_ID = 'iptvmac-tv';

/** Uma versão do app que a casca sabe rodar (de fábrica ou baixada). */
export interface ReleaseInfo {
  /** `<versão>+<build>`, ex. `0.2.0+57`. */
  readonly id: string;
  readonly version: string;
  readonly build: number;
  readonly minShell: number;
  /** Scripts na ordem de execução e folhas de estilo, caminhos relativos à raiz da versão. */
  readonly scripts: readonly string[];
  readonly styles: readonly string[];
  readonly files: readonly ReleaseFile[];
}

export interface ReleaseFile {
  readonly path: string;
  /** SHA-256 em hex minúsculo. */
  readonly sha256: string;
  readonly size: number;
}

export type ReleaseSource = 'factory' | 'good' | 'trial';

/** O que a casca expõe ao app em `window.iptvShell`. */
export interface ShellBridge {
  readonly shellVersion: number;
  readonly release: { readonly id: string; readonly source: ReleaseSource };
  /** O app chama quando montou a primeira tela. Sem isso em N segundos, a casca volta atrás. */
  ready(): void;
}

export function releaseId(version: string, build: number): string {
  return `${version}+${build}`;
}

/** Pasta da versão no GitHub Pages, ao lado do manifest. */
export function releaseDir(version: string, build: number): string {
  return `releases/${version}-${build}/`;
}
