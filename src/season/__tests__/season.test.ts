import { describe, expect, it } from 'vitest';
import { chooseSeason, seasonOn } from '../season.ts';

const on = (year: number, month: number, day: number) => new Date(year, month - 1, day, 12);

describe('seasons', () => {
  it('runs Christmas from 1 December to 5 January', () => {
    expect(seasonOn(on(2026, 11, 30))).toBeNull();
    expect(seasonOn(on(2026, 12, 1))?.id).toBe('christmas');
    expect(seasonOn(on(2026, 12, 31))?.id).toBe('christmas');
    expect(seasonOn(on(2027, 1, 5))?.id).toBe('christmas');
    expect(seasonOn(on(2027, 1, 6))).toBeNull();
    expect(seasonOn(on(2027, 7, 1))).toBeNull();
  });

  it('can be previewed or turned off from the address', () => {
    expect(chooseSeason('?season=christmas', on(2026, 7, 1))?.id).toBe('christmas');
    expect(chooseSeason('?season=none', on(2026, 12, 25))).toBeNull();
    expect(chooseSeason('?season=unknown', on(2026, 12, 25))?.id).toBe('christmas');
    expect(chooseSeason('', on(2026, 7, 1))).toBeNull();
  });
});
