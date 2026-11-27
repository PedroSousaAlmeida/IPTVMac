/** Versão `x.y.z` (só números) + número de build do CI. */
export interface VersionRef {
  readonly version: string;
  readonly build: number;
}

const SEMVER = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

export function isValidVersion(version: string): boolean {
  return SEMVER.test(version);
}

export function isValidBuild(build: unknown): build is number {
  return typeof build === 'number' && Number.isInteger(build) && build >= 0 && build <= 1e9;
}

function parts(version: string): [number, number, number] {
  const m = SEMVER.exec(version);
  if (!m) return [-1, -1, -1];
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Negativo se a < b, zero se iguais, positivo se a > b. Compara versão e depois o build. */
export function compareVersions(a: VersionRef, b: VersionRef): number {
  const pa = parts(a.version);
  const pb = parts(b.version);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return a.build - b.build;
}
