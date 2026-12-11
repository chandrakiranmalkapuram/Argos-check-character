// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUsageCounter } from '../usage.ts';

describe('usage counter', () => {
  const send = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    send.mockReset().mockResolvedValue(true);
  });
  afterEach(() => vi.useRealTimers());

  it('sends nothing, and saves no ID, until the device is used', async () => {
    const counter = createUsageCounter(send);
    await counter.flush();
    expect(send).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });

  it('sends checks together, with the same random ID each time', async () => {
    const counter = createUsageCounter(send);
    counter.countCheck();
    counter.countCheck();
    await vi.advanceTimersByTimeAsync(30_000);
    counter.countCheck();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(send.mock.calls.map(([, checks]) => checks)).toEqual([2, 1]);
    expect(send.mock.calls[0][0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(send.mock.calls[1][0]).toBe(send.mock.calls[0][0]);
  });

  it('counts a visit once a day', async () => {
    const counter = createUsageCounter(send);
    counter.countVisit();
    counter.countVisit();
    await counter.flush();
    counter.countVisit();
    await counter.flush();
    expect(send).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    counter.countVisit();
    await counter.flush();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('keeps the count when sending fails', async () => {
    const counter = createUsageCounter(send);
    send.mockRejectedValueOnce(new Error('offline'));
    counter.countCheck();
    await counter.flush();
    counter.countCheck();
    await counter.flush();
    expect(send.mock.calls.at(-1)?.[1]).toBe(2);
  });

  it('stops and forgets the ID when turned off, and starts afresh when turned on', async () => {
    const counter = createUsageCounter(send);
    counter.countCheck();
    await counter.flush();
    const firstId = send.mock.calls[0][0];

    counter.countCheck();
    counter.setOn(false);
    counter.countCheck();
    counter.countVisit();
    await counter.flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify({ ...localStorage })).not.toContain(firstId);

    counter.setOn(true);
    counter.countCheck();
    await counter.flush();
    expect(send.mock.calls[1][0]).not.toBe(firstId);
  });
});
