import { describe, expect, it } from 'vitest';
import { releaseId, type ReleaseInfo } from './contract.ts';
import {
  chooseRelease,
  EMPTY_STATE,
  markBad,
  markReady,
  MAX_TRIAL_ATTEMPTS,
  parseState,
  registerInstall,
  shouldInstall,
  type ShellState,
} from './release-state.ts';
import { FACTORY } from './test-support.ts';

const rel = (version: string, build = 1, minShell = 1): ReleaseInfo => ({
  id: releaseId(version, build),
  version,
  build,
  minShell,
  scripts: ['assets/a.js'],
  styles: [],
  files: [{ path: 'assets/a.js', sha256: 'a'.repeat(64), size: 1 }],
});

const state = (s: Partial<ShellState>): ShellState => ({ ...EMPTY_STATE, ...s });
const SHELL = 1;

describe('chooseRelease', () => {
  it('sem nada baixado roda a de fábrica', () => {
    const c = chooseRelease(EMPTY_STATE, FACTORY, SHELL);
    expect(c.source).toBe('factory');
    expect(c.release).toBe(FACTORY);
  });

  it('versão nova ainda não confirmada roda em teste e conta a tentativa', () => {
    const v2 = rel('0.2.0');
    const c = chooseRelease(state({ installed: [v2] }), FACTORY, SHELL);
    expect(c.source).toBe('trial');
    expect(c.release.id).toBe(v2.id);
    expect(c.state.trial).toEqual({ id: v2.id, attempts: 1 });
  });

  it('esgotadas as tentativas, a nova vira ruim e volta para a última boa', () => {
    const good = rel('0.2.0');
    const fresh = rel('0.3.0');
    const c = chooseRelease(
      state({
        installed: [good, fresh],
        good: good.id,
        trial: { id: fresh.id, attempts: MAX_TRIAL_ATTEMPTS },
      }),
      FACTORY,
      SHELL,
    );
    expect(c.source).toBe('good');
    expect(c.release.id).toBe(good.id);
    expect(c.state.bad).toContain(fresh.id);
    expect(c.state.installed.map((r) => r.id)).toEqual([good.id]);
    expect(c.dropped).toEqual([fresh.id]);
  });

  it('sem última boa, o rollback cai na de fábrica', () => {
    const fresh = rel('0.3.0');
    const c = chooseRelease(
      state({ installed: [fresh], trial: { id: fresh.id, attempts: MAX_TRIAL_ATTEMPTS } }),
      FACTORY,
      SHELL,
    );
    expect(c.source).toBe('factory');
    expect(c.state.bad).toEqual([fresh.id]);
  });

  it('ignora ruins, incompatíveis com a casca e as não mais novas que a de fábrica', () => {
    const bad = rel('0.5.0');
    const needsShell2 = rel('0.4.0', 1, 2);
    const older = rel('0.0.9');
    const sameAsFactory = rel(FACTORY.version, FACTORY.build);
    const c = chooseRelease(
      state({ installed: [bad, needsShell2, older, sameAsFactory], bad: [bad.id] }),
      FACTORY,
      SHELL,
    );
    expect(c.source).toBe('factory');
  });

  it('.wgt novo (de fábrica mais nova que a baixada) ganha da baixada', () => {
    const good = rel('0.2.0');
    const factory = { ...FACTORY, id: releaseId('0.3.0', 0), version: '0.3.0' };
    const c = chooseRelease(state({ installed: [good], good: good.id }), factory, SHELL);
    expect(c.source).toBe('factory');
  });
});

describe('markReady / markBad', () => {
  it('pronto vira última boa e limpa as baixadas mais velhas', () => {
    const old = rel('0.2.0');
    const cur = rel('0.3.0');
    const newer = rel('0.4.0');
    const r = markReady(
      state({ installed: [old, cur, newer], good: old.id, trial: { id: cur.id, attempts: 1 } }),
      cur,
      'trial',
    );
    expect(r.state.good).toBe(cur.id);
    expect(r.state.trial).toBeNull();
    expect(r.state.installed.map((x) => x.id)).toEqual([cur.id, newer.id]);
    expect(r.dropped).toEqual([old.id]);
  });

  it('pronto da de fábrica não mexe nas baixadas', () => {
    const v = rel('0.2.0');
    const r = markReady(state({ installed: [v], good: v.id }), FACTORY, 'factory');
    expect(r.state.installed).toEqual([v]);
    expect(r.dropped).toEqual([]);
  });

  it('ruim sai das instaladas e da última boa', () => {
    const v = rel('0.2.0');
    const s = markBad(
      state({ installed: [v], good: v.id, trial: { id: v.id, attempts: 1 } }),
      v.id,
    );
    expect(s).toEqual(state({ bad: [v.id] }));
  });
});

describe('shouldInstall / registerInstall', () => {
  it('baixa só o que é mais novo que tudo, compatível e não ruim', () => {
    const good = rel('0.2.0');
    const s = state({ installed: [good], good: good.id, bad: [releaseId('0.9.0', 1)] });
    expect(shouldInstall(s, rel('0.3.0'), FACTORY, SHELL)).toBe(true);
    expect(shouldInstall(s, rel('0.2.0'), FACTORY, SHELL)).toBe(false);
    expect(shouldInstall(s, rel('0.1.9'), FACTORY, SHELL)).toBe(false);
    expect(shouldInstall(s, rel('0.9.0'), FACTORY, SHELL)).toBe(false);
    expect(shouldInstall(s, rel('0.3.0', 1, 2), FACTORY, SHELL)).toBe(false);
    expect(shouldInstall(EMPTY_STATE, rel(FACTORY.version, FACTORY.build), FACTORY, SHELL)).toBe(
      false,
    );
  });

  it('guarda a nova e a última boa; o resto sai', () => {
    const good = rel('0.2.0');
    const stale = rel('0.3.0');
    const fresh = rel('0.4.0');
    const r = registerInstall(
      state({ installed: [good, stale], good: good.id, trial: { id: stale.id, attempts: 1 } }),
      fresh,
    );
    expect(r.state.installed.map((x) => x.id)).toEqual([good.id, fresh.id]);
    expect(r.dropped).toEqual([stale.id]);
    expect(r.state.trial).toBeNull();
  });
});

describe('parseState', () => {
  it('estado estranho vira vazio; campos ruins são descartados', () => {
    expect(parseState(undefined)).toEqual(EMPTY_STATE);
    expect(parseState('x')).toEqual(EMPTY_STATE);
    expect(parseState({ format: 2, installed: [], bad: [] })).toEqual(EMPTY_STATE);
    const v = rel('0.2.0');
    expect(
      parseState({
        format: 1,
        installed: [v, { id: 3 }],
        bad: ['x', 4],
        good: 5,
        trial: { id: 1 },
      }),
    ).toEqual(state({ installed: [v], bad: ['x'] }));
  });
});
