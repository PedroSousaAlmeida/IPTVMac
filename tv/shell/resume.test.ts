import { describe, expect, it } from 'vitest';
import { RESUME_CHECK_MS, RESUME_RELOAD_MS, shouldActOnResume } from './resume.ts';

describe('shouldActOnResume', () => {
  it('recarrega só com versão nova baixada e tempo fora suficiente', () => {
    expect(shouldActOnResume(0, RESUME_RELOAD_MS, true)).toBe('reload');
    expect(shouldActOnResume(0, RESUME_RELOAD_MS - 1, true)).toBe('none');
    expect(shouldActOnResume(0, RESUME_RELOAD_MS, false)).toBe('none');
  });

  it('procura versão nova depois de muitas horas fora', () => {
    expect(shouldActOnResume(0, RESUME_CHECK_MS, false)).toBe('check');
    expect(shouldActOnResume(null, RESUME_CHECK_MS, true)).toBe('none');
  });
});
