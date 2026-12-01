// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";
import { UpdateService } from "../updater.mjs";

/** autoUpdater falso: respostas programáveis e registro das chamadas. */
function fakeUpdater() {
  /** @type {Map<string, (...args: never[]) => void>} */
  const handlers = new Map();
  const u = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    allowDowngrade: true,
    allowPrerelease: true,
    /** @type {unknown} */
    logger: {},
    /** @type {() => Promise<unknown>} */
    nextCheck: () =>
      Promise.resolve({
        isUpdateAvailable: false,
        updateInfo: { version: "0.2.0" },
      }),
    /** @type {() => Promise<unknown>} */
    nextDownload: () => Promise.resolve([]),
    installs: /** @type {[boolean | undefined, boolean | undefined][]} */ ([]),
    checks: 0,
    /** @param {string} event @param {(...args: never[]) => void} listener */
    on(event, listener) {
      handlers.set(event, listener);
      return u;
    },
    checkForUpdates() {
      u.checks++;
      return u.nextCheck();
    },
    downloadUpdate() {
      return u.nextDownload();
    },
    /** @param {boolean} [silent] @param {boolean} [run] */
    quitAndInstall(silent, run) {
      u.installs.push([silent, run]);
    },
    /** @param {number} percent */
    progress(percent) {
      const h = /** @type {((p: {percent: number}) => void) | undefined} */ (
        /** @type {unknown} */ (handlers.get("download-progress"))
      );
      h?.({ percent });
    },
  };
  return u;
}

function setup() {
  const updater = fakeUpdater();
  /** @type {import('../updater.mjs').UpdateState[]} */
  const states = [];
  const service = new UpdateService({
    updater,
    currentVersion: "0.2.0",
    onState: (s) => states.push(s),
  });
  return { updater, service, states };
}

test("nunca baixa nem instala sozinho", () => {
  const { updater } = setup();
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.allowPrerelease, false);
});

test("sem versão nova: none; com versão nova: available com a versão", async () => {
  const { updater, service } = setup();
  assert.equal((await service.check(false)).status, "none");
  updater.nextCheck = () =>
    Promise.resolve({
      isUpdateAvailable: true,
      updateInfo: { version: "0.3.0" },
    });
  const s = await service.check(false);
  assert.equal(s.status, "available");
  assert.equal(s.version, "0.3.0");
  assert.equal(s.manual, false);
  assert.equal(updater.installs.length, 0);
});

test("buscas simultâneas viram uma só; manual fica marcado", async () => {
  const { updater, service } = setup();
  const a = service.check(false);
  const b = service.check(true);
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(updater.checks, 1);
  assert.equal(ra, rb);
  assert.equal(rb.manual, true);
});

test("sem internet: erro offline (sem detalhes do servidor)", async () => {
  const { updater, service } = setup();
  updater.nextCheck = () =>
    Promise.reject(new Error("net::ERR_INTERNET_DISCONNECTED https://x"));
  const s = await service.check(true);
  assert.deepEqual(s, {
    status: "error",
    current: "0.2.0",
    error: "offline",
    manual: true,
  });
  updater.nextCheck = () => Promise.reject(new Error("HttpError: 404"));
  assert.equal((await service.check(true)).error, "check");
});

test("Atualizar agora: baixa com progresso e abre o assistente do instalador", async () => {
  const { updater, service, states } = setup();
  updater.nextCheck = () =>
    Promise.resolve({
      isUpdateAvailable: true,
      updateInfo: { version: "0.3.0" },
    });
  await service.check(false);
  /** @type {() => void} */
  let finish = () => undefined;
  updater.nextDownload = () =>
    new Promise((r) => {
      finish = () => r([]);
    });
  const done = service.download();
  updater.progress(41.6);
  assert.equal(service.current().percent, 42);
  // Busca no meio do download não atrapalha.
  assert.equal((await service.check(false)).status, "downloading");
  finish();
  const s = await done;
  assert.equal(s.status, "installing");
  assert.deepEqual(updater.installs, [[false, true]]); // não silencioso: o usuário clica
  assert.ok(states.some((x) => x.status === "downloaded"));
});

test("download falhou: erro e nada é instalado", async () => {
  const { updater, service } = setup();
  updater.nextCheck = () =>
    Promise.resolve({
      isUpdateAvailable: true,
      updateInfo: { version: "0.3.0" },
    });
  await service.check(false);
  updater.nextDownload = () =>
    Promise.reject(new Error("sha512 checksum mismatch"));
  const s = await service.download();
  assert.equal(s.status, "error");
  assert.equal(s.error, "download");
  assert.equal(updater.installs.length, 0);
});

test("download/instalar fora de hora não fazem nada", async () => {
  const { updater, service } = setup();
  assert.equal((await service.download()).status, "idle");
  assert.equal(service.install().status, "idle");
  assert.equal(updater.installs.length, 0);
});

test("desligado (dev, fora do Windows): disabled e nada a fazer", async () => {
  const service = new UpdateService({
    updater: null,
    currentVersion: "0.2.0",
    onState: () => undefined,
  });
  assert.equal((await service.check(true)).status, "disabled");
  assert.equal((await service.download()).status, "disabled");
});
