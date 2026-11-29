import { describe, it, expect } from 'vitest';
import {
  suggestFoundLocations,
  isRelativeLocationCode,
  learnWordConfusions
} from '../voiceConfusion/foundLocations.ts';
import { calculateStoreCheckChar } from '../storeCalculator.ts';
import { parseLocationCode } from '../voiceConfusion/grammar.ts';
import type { VoiceConfusionReport } from '../voiceConfusion/types.ts';

const report = (voiced: string, found: string, extra: Partial<VoiceConfusionReport> = {}): VoiceConfusionReport =>
  ({
    id: `r-${voiced}-${found}`,
    user_id: null,
    voiced_location: voiced,
    found_location: found,
    voiced_location_norm: voiced,
    found_location_norm: found,
    reason: 'headset_misrecognition',
    status: 'community_submitted',
    provenance: 'community_submitted',
    confirmations_count: 1,
    flag_count: 0,
    created_at: '2026-11-27T22:02:01Z',
    updated_at: '2026-11-27T22:02:01Z',
    ...extra
  }) as VoiceConfusionReport;

describe('Where could the item be? (relative / unreferenced codes)', () => {
  it('only applies to relative codes', () => {
    expect(isRelativeLocationCode('28X-')).toBe(true);
    expect(isRelativeLocationCode('10A+')).toBe(true);
    expect(isRelativeLocationCode('28BX')).toBe(false);
    expect(isRelativeLocationCode('RETS')).toBe(false);
    expect(suggestFoundLocations('28BX').isApplicable).toBe(false);
  });

  it('puts 28BX first for 28X- with no database reports (BRAVO heard as BEFORE)', () => {
    const res = suggestFoundLocations('28X-');
    expect(res.inputSpokenText).toBe('TWO EIGHT BEFORE X-RAY');
    expect(res.inputCheckChar).toBe('PAPA');
    const top = res.candidates[0];
    expect(top.location).toBe('28BX');
    expect(top.checkWordMatch).toBe('sound_alike'); // QUEBEC ~ PAPA
    expect(top.explanation).toContain('BRAVO');
  });

  it('model alone ranks 28BX as the only "most likely" when the known mix-up is ignored', () => {
    // 28BX is the only 28?X where both the location word and the check word sound alike
    const res = suggestFoundLocations('28X-');
    const strong = res.candidates.filter(c => c.group === 'pattern_reported' || c.group === 'most_likely');
    expect(strong.map(c => c.location)).toEqual(['28BX']);
  });

  it('applies the reported BRAVO/BEFORE mix-up to other aisles (29X- -> 29BX, 44K- -> 44BK)', () => {
    expect(suggestFoundLocations('29X-').candidates[0].location).toBe('29BX');
    expect(suggestFoundLocations('44K-').candidates[0].location).toBe('44BK');
  });

  it('ranks a direct report for the exact code first', () => {
    const res = suggestFoundLocations('29X-', { allReports: [report('29X-', '29MX', { confirmations_count: 2 })] });
    expect(res.candidates[0].location).toBe('29MX');
    expect(res.candidates[0].group).toBe('reported');
    expect(res.candidates[0].reportCount).toBe(2);
  });

  it('learns new word mix-ups from reports and ignores rejected ones', () => {
    const learned = learnWordConfusions([report('10A+', '10OA')]);
    expect(learned.has('AFTER>OSCAR')).toBe(true);
    const ignored = learnWordConfusions([report('10A+', '10OA', { status: 'rejected' })]);
    expect(ignored.has('AFTER>OSCAR')).toBe(false);

    const res = suggestFoundLocations('33C+', { allReports: [report('10A+', '10OA')] });
    expect(res.candidates[0].location).toBe('33OC');
    expect(res.candidates[0].group).toBe('pattern_reported');
  });

  it('only suggests real grammar codes, never the input, with correct check characters', () => {
    for (const code of ['28X-', '29X-', '10A+', '44K-']) {
      const res = suggestFoundLocations(code);
      expect(res.candidates.length).toBeGreaterThan(0);
      for (const c of res.candidates) {
        expect(c.location).not.toBe(code);
        expect(parseLocationCode(c.location).kind).toBe('supported');
        expect(c.checkChar).toBe(calculateStoreCheckChar(c.location).checkChar);
      }
    }
  });
});
