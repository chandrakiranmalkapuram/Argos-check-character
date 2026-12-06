import { describe, it, expect } from 'vitest';
import { predictFromReportedPatterns, REPORTED_PATTERNS } from '../voiceConfusion/reportedPatterns.ts';
import { calculateStoreCheckChar } from '../storeCalculator.ts';

const others = (code: string) => predictFromReportedPatterns(code).map(p => p.location);

describe('predictions from reported patterns', () => {
  it('reproduces every report a pattern came from, in both directions', () => {
    for (const pattern of REPORTED_PATTERNS) {
      const [real, heard] = pattern.example.split(' → ');
      expect(pattern.toHeard(real)).toBe(heard);
      expect(pattern.toReal(heard)).toBe(real);
    }
  });

  it('predicts the reported kinds of mistake for other locations', () => {
    expect(others('58AM')).toContain('S8AM'); // FIVE -> SECURITY
    expect(others('S8AM')).toContain('58AM');
    expect(others('21AK')).toContain('S2AK'); // TWO ONE -> SECURITY TWO
    expect(others('44GA')).toContain('Z44A'); // GOLF -> BULK
    expect(others('03AD')).toContain('J3AD'); // ZERO -> JEWELLERY
    expect(others('14BC')).toContain('14C-'); // BRAVO -> BEFORE
  });

  it('says which side the searched code is on and builds the pair the way it would be reported', () => {
    const [asReal] = predictFromReportedPatterns('58AM');
    expect(asReal).toMatchObject({ searchedIs: 'real', heardCode: 'S8AM', realCode: '58AM' });
    const asHeard = predictFromReportedPatterns('S8AM').find(p => p.location === '58AM')!;
    expect(asHeard).toMatchObject({ searchedIs: 'heard', heardCode: 'S8AM', realCode: '58AM' });
  });

  it('lists same-check-character predictions first', () => {
    const preds = predictFromReportedPatterns('03AD');
    expect(preds[0]).toMatchObject({ location: 'J3AD', sameCheckChar: true, checkChar: 'INDIA' });
  });

  it('only ever returns valid codes different from the searched one', () => {
    for (const code of ['58AM', 'S8AM', '37GZ', 'Z37Z', '21GH', '27GO', '26ZF', '28BX', '28X-', '07BB', 'J1PG']) {
      for (const p of predictFromReportedPatterns(code)) {
        expect(p.location).not.toBe(code);
        expect(calculateStoreCheckChar(p.location).isValid).toBe(true);
      }
    }
  });

  it('returns nothing for codes no pattern applies to, or invalid input', () => {
    expect(predictFromReportedPatterns('10AK')).toEqual([]);
    expect(predictFromReportedPatterns('CA01')).toEqual([]);
    expect(predictFromReportedPatterns('')).toEqual([]);
    expect(predictFromReportedPatterns('ZZZZ')).toEqual([]);
  });
});
