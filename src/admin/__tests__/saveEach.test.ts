import { describe, expect, it, vi } from 'vitest';
import type { VoiceConfusionReport } from '../../voiceConfusion/types.ts';
import { saveEach } from '../saveEach.ts';

const reports = Array.from({ length: 12 }, (_, i) => ({ id: `r${i}` })) as VoiceConfusionReport[];

describe('saving several reports', () => {
  it('keeps going when some fail, and says which', async () => {
    const save = vi.fn(async (report: VoiceConfusionReport) => {
      if (report.id === 'r3') return { success: false, error: 'Refused.' };
      if (report.id === 'r7') throw new Error('offline');
      return { success: true };
    });
    const { saved, failed, error } = await saveEach(reports, save);
    expect(save).toHaveBeenCalledTimes(12);
    expect(saved).toHaveLength(10);
    expect(failed.map(r => r.id)).toEqual(['r3', 'r7']);
    expect(error).toBe('Refused.');
  });

  it('saves only a few at the same time', async () => {
    let open = 0;
    let most = 0;
    await saveEach(reports, async () => {
      most = Math.max(most, ++open);
      await new Promise(resolve => setTimeout(resolve, 1));
      open--;
      return { success: true };
    });
    expect(most).toBe(5);
  });
});
