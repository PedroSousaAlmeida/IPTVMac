import { describe, expect, it } from 'vitest';
import { compareVersions, isValidVersion } from './version.ts';

describe('version', () => {
  it('compara versão numérica e depois o build', () => {
    expect(compareVersions({ version: '0.10.0', build: 0 }, { version: '0.9.9', build: 99 })).toBe(
      1,
    );
    expect(
      compareVersions({ version: '1.0.0', build: 5 }, { version: '1.0.0', build: 7 }),
    ).toBeLessThan(0);
    expect(compareVersions({ version: '1.2.3', build: 4 }, { version: '1.2.3', build: 4 })).toBe(0);
  });

  it('aceita só x.y.z numérico', () => {
    expect(isValidVersion('0.2.0')).toBe(true);
    for (const v of ['0.2', '01.2.3', '1.2.3-rc.1', 'v1.2.3', '', '1.2.3.4']) {
      expect(isValidVersion(v)).toBe(false);
    }
  });
});
