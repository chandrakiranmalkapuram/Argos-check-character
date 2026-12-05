// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { subscribeToReportChanges, notifyReportsChanged, REPORT_CHANGE_DEBOUNCE_MS } from '../reportUpdates.ts';
import { submitLocationCorrection, resetTestStore } from '../service.ts';

describe('Live report updates', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('notifies subscribers once per burst of changes and stops after unsubscribe', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToReportChanges(listener);

    notifyReportsChanged();
    notifyReportsChanged();
    vi.advanceTimersByTime(REPORT_CHANGE_DEBOUNCE_MS);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    notifyReportsChanged();
    vi.advanceTimersByTime(REPORT_CHANGE_DEBOUNCE_MS);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('refreshes when a backgrounded page becomes visible again', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToReportChanges(listener);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(REPORT_CHANGE_DEBOUNCE_MS);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('announces a change after a correction is submitted successfully', async () => {
    resetTestStore();
    const listener = vi.fn();
    const unsubscribe = subscribeToReportChanges(listener);

    const res = await submitLocationCorrection(
      { voiced_location: '21GH', found_location: 'S2GH', reason: 'similar_sounding' },
      'live-update-test-hash'
    );
    expect(res.success).toBe(true);
    vi.advanceTimersByTime(REPORT_CHANGE_DEBOUNCE_MS);
    expect(listener).toHaveBeenCalledTimes(1);

    // A rejected submission announces nothing
    await submitLocationCorrection({ voiced_location: '', found_location: '' }, 'live-update-test-hash');
    vi.advanceTimersByTime(REPORT_CHANGE_DEBOUNCE_MS);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});
