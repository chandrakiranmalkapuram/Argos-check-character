import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alertAdmins, type Env } from './worker.ts';

const FIRST = '2026-12-10T10:00:00.123456+00:00';
const LATER = '2026-12-10T10:05:00.123456+00:00';

describe('report alerts', () => {
  let summary: { waiting: number; newest: string | null };
  let state: Map<string, string>;
  const send = vi.fn();
  let env: Env;

  beforeEach(() => {
    summary = { waiting: 0, newest: null };
    state = new Map();
    send.mockReset().mockResolvedValue({ messageId: 'id' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(summary)));
    env = {
      SUPABASE_URL: 'https://db.example.test',
      SUPABASE_PUBLISHABLE_KEY: 'public-key',
      ADMIN_URL: 'https://site.example.test/#admin',
      ALERT_TO: 'admin@example.test',
      ALERT_STATE: {
        get: async key => state.get(key) ?? null,
        put: async (key, value) => void state.set(key, value)
      },
      EMAIL: { send }
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('stays quiet when nothing is waiting', async () => {
    expect(await alertAdmins(env)).toBe('nothing-new');
    expect(send).not.toHaveBeenCalled();
  });

  it('sends one email for a batch, with the count and the admin link', async () => {
    summary = { waiting: 3, newest: FIRST };
    expect(await alertAdmins(env)).toBe('sent');
    expect(send).toHaveBeenCalledTimes(1);
    const email = send.mock.calls[0][0];
    expect(email).toMatchObject({ to: 'admin@example.test', subject: '3 reports are waiting for approval' });
    expect(email.text).toContain(env.ADMIN_URL);
    expect(email.html).toContain(env.ADMIN_URL);
  });

  it('does not repeat itself, even after some reports are reviewed', async () => {
    summary = { waiting: 2, newest: LATER };
    await alertAdmins(env);
    expect(await alertAdmins(env)).toBe('nothing-new');
    summary = { waiting: 1, newest: FIRST };
    expect(await alertAdmins(env)).toBe('nothing-new');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('emails again when another report arrives', async () => {
    summary = { waiting: 1, newest: FIRST };
    await alertAdmins(env);
    expect(send.mock.calls[0][0].subject).toBe('1 report is waiting for approval');
    summary = { waiting: 2, newest: LATER };
    expect(await alertAdmins(env)).toBe('sent');
  });

  it('tries again next time when the email fails', async () => {
    summary = { waiting: 1, newest: FIRST };
    send.mockRejectedValueOnce(new Error('down'));
    await expect(alertAdmins(env)).rejects.toThrow('No alert email');
    expect(await alertAdmins(env)).toBe('sent');
  });

  it('still emails the others when one address fails', async () => {
    env.ALERT_TO = 'one@example.test, two@example.test';
    summary = { waiting: 1, newest: FIRST };
    send.mockRejectedValueOnce(new Error('not verified'));
    expect(await alertAdmins(env)).toBe('sent');
    expect(send.mock.calls.map(([email]) => email.to)).toEqual(['one@example.test', 'two@example.test']);
  });

  it('fails visibly when the database refuses or nobody is set to be emailed', async () => {
    summary = { waiting: 1, newest: FIRST };
    env.ALERT_TO = '';
    await expect(alertAdmins(env)).rejects.toThrow('ALERT_TO');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 503 })));
    await expect(alertAdmins(env)).rejects.toThrow('503');
    expect(state.size).toBe(0);
  });
});
