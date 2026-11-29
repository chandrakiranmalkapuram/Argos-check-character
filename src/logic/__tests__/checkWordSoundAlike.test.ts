import { describe, it, expect } from 'vitest';
import { suggestConfusions } from '../voiceConfusion/engine.ts';
import { getFastTokenDistance, MODEL_SIMILAR_TOKEN_THRESHOLD } from '../voiceConfusion/phonetics/tokenDistanceTable.ts';
import type { VoiceConfusionReport } from '../voiceConfusion/types.ts';

const report = (voiced: string, found: string): VoiceConfusionReport =>
  ({
    id: `r-${voiced}-${found}`,
    user_id: null,
    voiced_location: voiced,
    found_location: found,
    voiced_location_norm: voiced,
    found_location_norm: found,
    heard_location: voiced,
    actual_location: found,
    reason: 'headset_misrecognition',
    status: 'community_submitted',
    provenance: 'community_submitted',
    confirmations_count: 1,
    flag_count: 0,
    created_at: '2026-11-27T22:02:01Z',
    updated_at: '2026-11-27T22:02:01Z'
  }) as VoiceConfusionReport;

describe('Different-check reports whose check words sound alike', () => {
  it('PAPA and QUEBEC are model-similar', () => {
    expect(getFastTokenDistance('PAPA', 'QUEBEC')).toBeLessThanOrEqual(MODEL_SIMILAR_TOKEN_THRESHOLD);
  });

  it('flags 28X- (PAPA) -> 28BX (QUEBEC) as a risk the headset may not catch', () => {
    const res = suggestConfusions('28BX', { communityReports: [report('28X-', '28BX')] });
    const diff = res.differentCheckCommunityReports.find(d => d.reportedLocation === '28X-');
    expect(diff).toBeDefined();
    expect(diff?.inputCheckChar).toBe('QUEBEC');
    expect(diff?.reportedCheckChar).toBe('PAPA');
    expect(diff?.checkWordsSoundAlike).toBe(true);
    expect(diff?.explanation).toContain('may NOT catch');
    // Still isolated from the ranked tiers (Invariant I7)
    expect(res.candidates.some(c => c.location === '28X-')).toBe(false);
  });

  it('keeps the normal wording when check words do not sound alike', () => {
    const res = suggestConfusions('10AK', { communityReports: [report('10AK', '10KA')] });
    const diff = res.differentCheckCommunityReports.find(d => d.reportedLocation === '10KA');
    expect(diff?.checkWordsSoundAlike).toBe(false);
    expect(diff?.explanation).toContain('would normally be rejected by the check-character step');
  });

  it('lists sound-alike check words first', () => {
    const res = suggestConfusions('28BX', {
      communityReports: [report('28BX', '10AK'), report('28X-', '28BX')]
    });
    const flags = res.differentCheckCommunityReports.map(d => d.checkWordsSoundAlike);
    expect(flags[0]).toBe(true);
    expect([...flags].sort((a, b) => Number(b) - Number(a))).toEqual(flags);
  });
});
