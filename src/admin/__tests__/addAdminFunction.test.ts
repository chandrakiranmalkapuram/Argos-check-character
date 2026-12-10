import { describe, expect, it, vi } from 'vitest';
import { addAdmin, createStartingPassword } from '../../../supabase/functions/add-admin/addAdmin.ts';

function setup({ isAdmin = true as unknown, createError = null as any, grantError = null as any } = {}) {
  const rpc = vi.fn(async (name: string, _args?: Record<string, unknown>) => {
    if (name === 'is_admin') return { data: isAdmin, error: null };
    if (name === 'list_admins') return { data: [{ email: 'boss@store.test' }], error: null };
    return { data: null, error: grantError };
  });
  const createUser = vi.fn(async (_attributes: any) => ({ data: { user: createError ? null : { id: 'new-id' } }, error: createError }));
  const deleteUser = vi.fn(async () => ({}));
  return { caller: { rpc }, accounts: { auth: { admin: { createUser, deleteUser } } }, rpc, createUser, deleteUser };
}

describe('add-admin server function', () => {
  it('creates the account, grants the role as the caller, and returns the password once', async () => {
    const t = setup();
    const res = await addAdmin({ email: ' New@Store.test ' }, t.caller, t.accounts);
    expect(res.status).toBe(200);
    const created = t.createUser.mock.calls[0][0];
    expect(created).toMatchObject({ email: 'new@store.test', email_confirm: true, user_metadata: { must_change_password: true } });
    expect(res.body).toEqual({ success: true, email: 'new@store.test', password: created.password });
    expect(t.rpc).toHaveBeenCalledWith('grant_admin', { p_user_id: 'new-id' });
  });

  it.each([false, null, 'true'])('creates nothing when the caller is not an admin (%s)', async isAdmin => {
    const t = setup({ isAdmin });
    expect((await addAdmin({ email: 'x@store.test' }, t.caller, t.accounts)).status).toBe(403);
    expect(t.createUser).not.toHaveBeenCalled();
  });

  it.each([null, {}, { email: 42 }, { email: 'nope' }])('rejects bad input: %j', async input => {
    const t = setup();
    expect((await addAdmin(input, t.caller, t.accounts)).status).toBe(400);
    expect(t.createUser).not.toHaveBeenCalled();
  });

  it('never promotes an account that already exists', async () => {
    const t = setup({ createError: { message: 'exists', code: 'email_exists' } });
    const stranger = await addAdmin({ email: 'stranger@store.test' }, t.caller, t.accounts);
    expect(stranger.status).toBe(409);
    expect(stranger.body).toMatchObject({ error: expect.stringContaining('without admin access') });
    const existing = await addAdmin({ email: 'boss@store.test' }, t.caller, t.accounts);
    expect(existing.body).toMatchObject({ error: 'boss@store.test is already an admin.' });
    expect(t.rpc).not.toHaveBeenCalledWith('grant_admin', expect.anything());
  });

  it('removes the new account if the role cannot be granted', async () => {
    const t = setup({ grantError: { message: 'no' } });
    expect((await addAdmin({ email: 'x@store.test' }, t.caller, t.accounts)).status).toBe(502);
    expect(t.deleteUser).toHaveBeenCalledWith('new-id');
  });

  it('makes long, different, readable passwords', () => {
    const made = new Set(Array.from({ length: 200 }, () => createStartingPassword()));
    expect(made.size).toBe(200);
    for (const p of made) expect(p).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
  });
});
