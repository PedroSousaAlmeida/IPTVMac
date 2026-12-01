// @ts-check
/**
 * Publica uma versão do app de Windows (rode no Mac, com `gh` autenticado):
 *
 *   npm run release -- 0.2.1          # sobe a versão, gera, confere e publica
 *   npm run release -- patch          # 0.2.0 → 0.2.1 (também minor/major)
 *   npm run release -- 0.2.1 --dry-run  # gera e confere, só MOSTRA os comandos do gh
 *   npm run release -- --skip-build   # publica o que já está em dist/ (versão do package.json)
 *
 * Publica em dois lugares:
 * - `win-v<versão>`: release da versão (histórico), com instalador, .blockmap e latest.yml;
 * - `win-latest`: release FIXA de onde os apps instalados procuram (`build.publish` = generic
 *   `.../releases/download/win-latest/`). Troca o latest.yml e o instalador; mantém os .blockmap
 *   antigos (o electron-updater usa o da versão instalada para baixar só a diferença).
 * As duas com `--latest=false`: a "Latest" do repositório continua sendo a do Mac.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = "PedroSousaAlmeida/IPTVMac";
export const LATEST_TAG = "win-latest";
export const FEED_URL = `https://github.com/${REPO}/releases/download/${LATEST_TAG}/`;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgPath = join(root, "package.json");

/**
 * Próxima versão: explícita (x.y.z) ou patch/minor/major sobre a atual.
 * @param {string} current @param {string | undefined} arg
 */
export function nextVersion(current, arg) {
  if (!arg) return current;
  if (/^\d+\.\d+\.\d+$/.test(arg)) return arg;
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
  if (!m) throw new Error(`Versão atual inválida: ${current}`);
  const [maj, min, pat] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (arg === "patch") return `${maj}.${min}.${pat + 1}`;
  if (arg === "minor") return `${maj}.${min + 1}.0`;
  if (arg === "major") return `${maj + 1}.0.0`;
  throw new Error(`Versão inválida: ${arg} (use x.y.z, patch, minor ou major)`);
}

/** @param {string} version */
export function releaseFiles(version) {
  const setup = `MEU-Setup-${version}.exe`;
  return { setup, blockmap: `${setup}.blockmap`, latest: "latest.yml" };
}

/**
 * Confere o latest.yml gerado: versão certa e apontando para o instalador desta versão.
 * @param {string} yml @param {string} version
 */
export function checkLatestYml(yml, version) {
  const problems = [];
  if (!new RegExp(`^version: ${version.replace(/\./g, "\\.")}$`, "m").test(yml))
    problems.push(`latest.yml sem "version: ${version}"`);
  if (!yml.includes(`MEU-Setup-${version}.exe`))
    problems.push(`latest.yml não aponta para MEU-Setup-${version}.exe`);
  if (!/sha512: \S+/.test(yml)) problems.push("latest.yml sem sha512");
  return problems;
}

/**
 * Comandos do gh, na ordem.
 * @param {string} version @param {string} dist @param {(tag: string) => boolean} exists
 * @param {readonly string[]} latestAssets nomes dos arquivos hoje em win-latest
 */
export function ghCommands(version, dist, exists, latestAssets) {
  const f = releaseFiles(version);
  const paths = [f.setup, f.blockmap, f.latest].map((n) => join(dist, n));
  const tag = `win-v${version}`;
  /** @type {string[][]} */
  const cmds = [];
  if (exists(tag))
    throw new Error(`A release ${tag} já existe: suba a versão.`);
  cmds.push([
    "release",
    "create",
    tag,
    ...paths,
    "--repo",
    REPO,
    "--latest=false",
    "--title",
    `M.E.U ${version} (Windows)`,
    "--notes",
    `Instalador do M.E.U ${version} para Windows.`,
  ]);
  if (!exists(LATEST_TAG)) {
    cmds.push([
      "release",
      "create",
      LATEST_TAG,
      "--repo",
      REPO,
      "--latest=false",
      "--title",
      "M.E.U para Windows: atualização",
      "--notes",
      "Release fixa de onde o app de Windows procura atualização. Não apague.",
    ]);
  }
  cmds.push([
    "release",
    "upload",
    LATEST_TAG,
    ...paths,
    "--repo",
    REPO,
    "--clobber",
  ]);
  // Instaladores antigos saem (só o .blockmap fica, para o download diferencial).
  for (const name of latestAssets) {
    if (/^MEU-Setup-.*\.exe$/.test(name) && name !== f.setup) {
      cmds.push([
        "release",
        "delete-asset",
        LATEST_TAG,
        name,
        "--repo",
        REPO,
        "--yes",
      ]);
    }
  }
  return cmds;
}

/** @param {string[]} args @param {boolean} [quiet] */
function gh(args, quiet = false) {
  return spawnSync("gh", args, {
    encoding: "utf8",
    stdio: quiet ? "pipe" : "inherit",
  });
}

function main() {
  const argv = process.argv.slice(2);
  const dry = argv.includes("--dry-run");
  const skipBuild = argv.includes("--skip-build");
  const arg = argv.find((a) => !a.startsWith("--"));

  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const version = nextVersion(pkg.version, arg);
  if (version !== pkg.version) {
    if (skipBuild)
      throw new Error(
        "--skip-build publica a versão do package.json; não passe versão.",
      );
    pkg.version = version;
    writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
    console.log(`package.json: ${version}`);
  }

  if (!dry && gh(["auth", "status"], true).status !== 0) {
    throw new Error("gh não está autenticado (gh auth login).");
  }

  if (!skipBuild) {
    const r = spawnSync("npm", ["run", "dist"], {
      cwd: root,
      stdio: "inherit",
    });
    if (r.status !== 0) throw new Error("npm run dist falhou.");
  }

  const dist = join(root, "dist");
  const f = releaseFiles(version);
  for (const name of [f.setup, f.blockmap, f.latest]) {
    if (!existsSync(join(dist, name))) throw new Error(`Falta dist/${name}.`);
  }
  const problems = checkLatestYml(
    readFileSync(join(dist, f.latest), "utf8"),
    version,
  );
  if (problems.length) throw new Error(problems.join("\n"));

  const exists = (/** @type {string} */ tag) =>
    !dry && gh(["release", "view", tag, "--repo", REPO], true).status === 0;
  /** @type {string[]} */
  let latestAssets = [];
  if (exists(LATEST_TAG)) {
    const r = gh(
      [
        "release",
        "view",
        LATEST_TAG,
        "--repo",
        REPO,
        "--json",
        "assets",
        "--jq",
        ".assets[].name",
      ],
      true,
    );
    latestAssets = r.stdout.split("\n").filter(Boolean);
  }
  const cmds = ghCommands(version, dist, exists, latestAssets);
  for (const c of cmds) {
    console.log(
      `gh ${c.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`,
    );
    if (dry) continue;
    const r = gh(c);
    if (r.status !== 0)
      throw new Error(`Falhou: gh ${c.slice(0, 3).join(" ")}`);
  }
  console.log(
    dry
      ? "\n(--dry-run: nada publicado)"
      : `\nPublicado: win-v${version} e ${LATEST_TAG}.`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
