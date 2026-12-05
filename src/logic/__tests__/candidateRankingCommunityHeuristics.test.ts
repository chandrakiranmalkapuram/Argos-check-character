import { describe, it, expect } from 'vitest';
import { generateRankedCandidates } from '../candidateRanking.ts';
import { calculateStoreCheckChar } from '../storeCalculator.ts';

const locationsFor = (code: string) =>
  generateRankedCandidates(code, { communityReports: [] }).map(c => c.location);

describe('Unreferenced zone heuristics learned from Nov 2026 community reports', () => {
  it('suggests 28BX for voiced 28X- (BRAVO recognised as BEFORE) without any database reports', () => {
    const candidates = generateRankedCandidates('28X-', { communityReports: [] });
    expect(candidates[0].location).toBe('28BX');
    expect(candidates[0].type).toBe('inferred_heuristic');
    expect(candidates[0].reasons.some(r => r.includes('BEFORE'))).toBe(true);
  });

  it('suggests 28AX for voiced 28X+ as a low-confidence prediction (ALPHA recognised as AFTER)', () => {
    const match = generateRankedCandidates('28X+', { communityReports: [] }).find(c => c.location === '28AX');
    expect(match).toBeDefined();
    expect(match?.confidence).toBe('low');
    expect(match?.reasons.some(r => r.includes('Predicted'))).toBe(true);
  });

  it('suggests J7AO for voiced 27GO via the two-step TWO->JEWELLERY + GOLF->ALPHA rule', () => {
    const list = locationsFor('27GO');
    expect(list).toContain('J7AO');
    expect(list).toContain('J7GO'); // single prefix step
    expect(list).toContain('27AO'); // single letter step
  });

  it('suggests 36CF for voiced 26ZF via TWO->THREE + ZULU->CHARLIE', () => {
    const list = locationsFor('26ZF');
    expect(list).toContain('36CF');
    expect(list).toContain('36ZF');
    expect(list).toContain('26CF');
  });

  it('keeps suggesting J7BB for voiced 07BB (existing ZERO->JEWELLERY rule)', () => {
    expect(locationsFor('07BB')).toContain('J7BB');
  });

  it('ranks the same-check two-step match J7AO in the top 3 and only proposes valid codes', () => {
    const candidates = generateRankedCandidates('27GO', { communityReports: [] });
    const j7ao = candidates.find(c => c.location === 'J7AO')!;
    expect(j7ao.checkCharacter).toBe(calculateStoreCheckChar('27GO').checkChar);
    expect(candidates.slice(0, 3).map(c => c.location)).toContain('J7AO');
    for (const c of candidates) {
      expect(calculateStoreCheckChar(c.location).isValid).toBe(true);
      expect(c.location).not.toBe('27GO');
    }
  });

  it('speaks relative locations the way pickers hear them', () => {
    expect(calculateStoreCheckChar('28X-').spokenText).toBe('TWO EIGHT BEFORE X-RAY');
    expect(calculateStoreCheckChar('28BX').spokenText).toBe('TWO EIGHT BRAVO X-RAY');
  });
});

describe('Unreferenced zone heuristics learned from Dec 2026 community reports', () => {
  it('suggests 57DI for voiced S7DI (FIVE recognised as SECURITY) and the reverse', () => {
    const match = generateRankedCandidates('S7DI', { communityReports: [] }).find(c => c.location === '57DI');
    expect(match?.type).toBe('inferred_heuristic');
    expect(match?.reasons.some(r => r.includes('SECURITY'))).toBe(true);
    expect(locationsFor('57DI')).toContain('S7DI');
  });

  it('suggests 21GH for voiced S2GH (TWO ONE recognised as SECURITY TWO) and the reverse', () => {
    expect(locationsFor('S2GH')).toContain('21GH');
    expect(locationsFor('21GH')).toContain('S2GH');
  });

  it('suggests 37GZ for voiced Z37Z (GOLF recognised as BULK) and the reverse', () => {
    const match = generateRankedCandidates('Z37Z', { communityReports: [] }).find(c => c.location === '37GZ');
    expect(match?.reasons.some(r => r.includes('BULK'))).toBe(true);
    expect(locationsFor('37GZ')).toContain('Z37Z');
    // Only codes with GOLF in the bay slot map to Bulk
    expect(locationsFor('37AZ')).not.toContain('Z37Z');
  });

  it('speaks the reported codes the way pickers hear them', () => {
    expect(calculateStoreCheckChar('Z37Z').spokenText).toBe('THREE SEVEN BULK ZULU');
    expect(calculateStoreCheckChar('S2GH').spokenText).toBe('SECURITY TWO GOLF HOTEL');
  });
});
