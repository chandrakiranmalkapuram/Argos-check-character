import { beforeEach, describe, expect, it, vi } from 'vitest';

const { from, auth } = vi.hoisted(() => ({
  from: vi.fn(),
  auth: { getSession: vi.fn(), onAuthStateChange: vi.fn(), signInWithPassword: vi.fn() }
}));
vi.mock('../supabaseClient.ts', () => ({
  isSupabaseConfigured: true,
  supabase: { from: (...a: unknown[]) => from(...a), auth }
}));

import { getCurrentUser, onAuthStateChange, signInWithPassword, updateReportStatus } from '../service.ts';

const session = { user: { id: 'u1', email: 'a@b.co', app_metadata: {} } };

/** Query stand-in: every builder method chains, and awaiting it gives `result`. */
const query = (result: unknown) => {
  const chain: any = new Proxy({}, {
    get: (_t, key) => (key === 'then' ? (resolve: (v: unknown) => void) => resolve(result) : () => chain)
  });
  return chain;
};

describe('admin sign-in against Supabase', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.getSession.mockResolvedValue({ data: { session }, error: null });
  });

  it('treats someone with both roles as an admin', async () => {
    from.mockReturnValue(query({ data: [{ role: 'moderator' }, { role: 'admin' }], error: null }));
    expect(await getCurrentUser()).toMatchObject({ role: 'admin', isAdmin: true, isModerator: true });
  });

  it('does not query inside the auth callback, and ignores an answer that arrives after sign-out', async () => {
    from.mockReturnValue(query({ data: [{ role: 'admin' }], error: null }));
    let fire!: (event: string, s: unknown) => void;
    auth.onAuthStateChange.mockImplementation(cb => {
      fire = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
    const seen: unknown[] = [];
    onAuthStateChange(u => seen.push(u?.role ?? null));

    fire('SIGNED_IN', session);
    expect(from).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(seen).toEqual(['admin']));

    fire('SIGNED_IN', session);
    fire('SIGNED_OUT', null);
    await new Promise(r => setTimeout(r, 20));
    expect(seen).toEqual(['admin', null]);
  });

  it('reports a failure when the database changes no rows', async () => {
    from.mockImplementation((table: string) =>
      query(table === 'user_roles' ? { data: [{ role: 'admin' }], error: null } : { data: [], error: null })
    );
    const res = await updateReportStatus('r1', 'approved');
    expect(res.success).toBe(false);
    expect(res.error).toContain('Nothing was changed');
  });

  it('explains a wrong password', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { message: 'Invalid login credentials' } });
    expect((await signInWithPassword('a@b.co', 'bad')).error).toContain('do not match');
  });
});
