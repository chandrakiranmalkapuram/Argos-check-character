import type { VoiceConfusionReport } from '../voiceConfusion/types.ts';

const SAVE_AT_ONCE = 5;

/** Changes each report, a few at a time, and says which ones were not saved. */
export async function saveEach(
  reports: VoiceConfusionReport[],
  save: (report: VoiceConfusionReport) => Promise<{ success: boolean; error?: string }>
) {
  const saved: VoiceConfusionReport[] = [];
  const failed: VoiceConfusionReport[] = [];
  let error: string | undefined;
  for (let i = 0; i < reports.length; i += SAVE_AT_ONCE) {
    const batch = reports.slice(i, i + SAVE_AT_ONCE);
    const results = await Promise.all(
      batch.map(report => save(report).catch(() => ({ success: false, error: undefined })))
    );
    results.forEach((res, n) => {
      (res.success ? saved : failed).push(batch[n]);
      if (!res.success) error ??= res.error;
    });
  }
  return { saved, failed, error };
}
