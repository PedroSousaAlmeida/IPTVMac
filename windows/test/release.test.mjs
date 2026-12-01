// @ts-check
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkLatestYml,
  FEED_URL,
  ghCommands,
  nextVersion,
} from "../scripts/release.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("nextVersion", () => {
  assert.equal(nextVersion("0.2.0", undefined), "0.2.0");
  assert.equal(nextVersion("0.2.0", "patch"), "0.2.1");
  assert.equal(nextVersion("0.2.3", "minor"), "0.3.0");
  assert.equal(nextVersion("0.2.3", "major"), "1.0.0");
  assert.equal(nextVersion("0.2.3", "0.5.1"), "0.5.1");
  assert.throws(() => nextVersion("0.2.0", "v1"));
});

test("latest.yml conferido", () => {
  const ok =
    "version: 0.2.0\nfiles:\n  - url: MEU-Setup-0.2.0.exe\n    sha512: abc==\npath: MEU-Setup-0.2.0.exe\nsha512: abc==\n";
  assert.deepEqual(checkLatestYml(ok, "0.2.0"), []);
  assert.equal(checkLatestYml(ok, "0.2.1").length, 2);
});

test("gh: release da versão + win-latest, sem virar a Latest do repositório", () => {
  const cmds = ghCommands("0.2.1", "/d", (t) => t === "win-latest", [
    "latest.yml",
    "MEU-Setup-0.2.0.exe",
    "MEU-Setup-0.2.0.exe.blockmap",
  ]);
  const text = cmds.map((c) => c.join(" "));
  assert.match(
    text[0] ?? "",
    /^release create win-v0\.2\.1 .*MEU-Setup-0\.2\.1\.exe .*--latest=false/,
  );
  assert.match(
    text[1] ?? "",
    /^release upload win-latest .*latest\.yml .*--clobber/,
  );
  assert.deepEqual(cmds[2]?.slice(0, 4), [
    "release",
    "delete-asset",
    "win-latest",
    "MEU-Setup-0.2.0.exe",
  ]);
  assert.equal(cmds.length, 3); // o .blockmap antigo fica
  assert.throws(() => ghCommands("0.2.1", "/d", () => true, []), /já existe/);
  const first = ghCommands("0.2.1", "/d", () => false, []);
  assert.equal(first[1]?.slice(0, 3).join(" "), "release create win-latest");
});

test("package.json publica no mesmo endereço que o script", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.deepEqual(pkg.build.publish, [
    { provider: "generic", url: FEED_URL, channel: "latest" },
  ]);
  assert.match(pkg.scripts.dist, /--publish never/);
  assert.ok(pkg.build.files.includes("updater.mjs"));
});
