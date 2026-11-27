import { describe, expect, it } from 'vitest';
import {
  formatClock,
  formatCount,
  formatDuration,
  formatRating,
  formatRuntime,
  fraction,
} from './format';

describe('format', () => {
  it('formatDuration', () => {
    expect(formatDuration(42)).toBe('0:42');
    expect(formatDuration(725)).toBe('12:05');
    expect(formatDuration(5025)).toBe('1:23:45');
    expect(formatDuration(Number.NaN)).toBe('0:00');
    expect(formatDuration(-5)).toBe('0:00');
  });

  it('formatRuntime', () => {
    expect(formatRuntime(48 * 60)).toBe('48min');
    expect(formatRuntime(112 * 60)).toBe('1h 52min');
    expect(formatRuntime(120 * 60)).toBe('2h');
    expect(formatRuntime(0)).toBe('');
  });

  it('formatClock usa a hora local', () => {
    const ms = new Date(2026, 10, 27, 20, 5).getTime();
    expect(formatClock(ms)).toBe('20:05');
    expect(formatClock(Number.NaN)).toBe('');
  });

  it('fraction fica entre 0 e 1', () => {
    expect(fraction(30, 60)).toBe(0.5);
    expect(fraction(90, 60)).toBe(1);
    expect(fraction(10, 0)).toBe(0);
    expect(fraction(Number.NaN, 10)).toBe(0);
  });

  it('formatRating', () => {
    expect(formatRating(7.46)).toBe('7,5');
  });

  it('formatCount', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(999)).toBe('999');
    expect(formatCount(21345)).toBe('21.345');
    expect(formatCount(1234567)).toBe('1.234.567');
    expect(formatCount(Number.NaN)).toBe('0');
  });
});
