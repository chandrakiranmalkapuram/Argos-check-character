import { describe, it, expect, beforeAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

import m1 from '../../../supabase/migrations/20261014000000_voice_confusion_reports.sql?raw';
import m2 from '../../../supabase/migrations/20261014000001_auth_and_user_roles.sql?raw';
import m3 from '../../../supabase/migrations/20261014000002_allow_public_submissions.sql?raw';
import m4 from '../../../supabase/migrations/20261019000000_voice_confusion_reference.sql?raw';
import autoApprove from '../../../supabase/migrations/20261129000000_auto_approve_submissions.sql?raw';
import requireApproval from '../../../supabase/migrations/20261210000000_require_admin_approval.sql?raw';
import addAdmins from '../../../supabase/migrations/20261210000001_admins_can_add_admins.sql?raw';
import waitingSummary from '../../../supabase/migrations/20261210000002_waiting_report_summary.sql?raw';
import usageCounts from '../../../supabase/migrations/20261211000000_usage_counts.sql?raw';
import ownerRemoves from '../../../supabase/migrations/20261210000003_owner_can_remove_admins.sql?raw';

const ADMIN = '11111111-1111-4111-8111-111111111111';
const SECOND = '33333333-3333-4333-8333-333333333333';
const PICKER = '22222222-2222-4222-8222-222222222222';

describe('Admin approval migration (run on top of the production sequence)', () => {
  let pg: PGlite;

  async function as(role: 'anon' | 'authenticated' | 'owner', userId: string | null = null) {
    await pg.exec('RESET ROLE;');
    const dbRole = role === 'owner' ? 'anon' : role;
    await pg.exec(`
      CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT AS $$ SELECT '${dbRole}'::TEXT $$ LANGUAGE SQL;
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID AS $$ SELECT ${userId ? `'${userId}'` : 'NULL'}::UUID $$ LANGUAGE SQL;
    `);
    if (role !== 'owner') await pg.exec(`SET ROLE ${role};`);
  }

  async function submit(voiced: string, found: string, client: string) {
    const res = await pg.query<{ r: any }>(
      `SELECT submit_voice_confusion_reference($1, $2, $1, $2, 'similar_sounding', NULL, $3) AS r`,
      [voiced, found, client]
    );
    return res.rows[0].r;
  }

  const visible = async (voiced: string) =>
    (await pg.query<{ status: string }>(`SELECT status FROM voice_confusion_reports WHERE voiced_location = $1`, [voiced])).rows;

  beforeAll(async () => {
    pg = new PGlite({ extensions: { pgcrypto } });
    await pg.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (id UUID PRIMARY KEY, email TEXT);
      CREATE FUNCTION auth.uid() RETURNS UUID AS $$ SELECT NULL::UUID $$ LANGUAGE SQL;
      CREATE FUNCTION auth.role() RETURNS TEXT AS $$ SELECT 'anon'::TEXT $$ LANGUAGE SQL;
      CREATE FUNCTION auth.jwt() RETURNS JSONB AS $$ SELECT '{}'::JSONB $$ LANGUAGE SQL;
    `);
    for (const sql of [m1, m2, m3, m4, autoApprove]) await pg.exec(sql);
    await pg.exec(`
      GRANT USAGE ON SCHEMA public, auth TO anon, authenticated;
      GRANT ALL ON voice_confusion_reports, user_roles, moderators TO anon, authenticated;
      INSERT INTO auth.users VALUES ('${ADMIN}', 'admin@example.test'), ('${PICKER}', 'picker@example.test'), ('${SECOND}', 'second@example.test');
      INSERT INTO user_roles (user_id, role) VALUES ('${ADMIN}', 'admin');
    `);
    await as('anon');
    await submit('41AB', '41BA', 'client-before');
    await as('owner');
    await pg.exec(requireApproval);
    await pg.exec(requireApproval); // safe to run twice
    // Supabase lets anon and authenticated run every new function unless told otherwise
    await pg.exec('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;');
    await pg.exec(addAdmins);
    await pg.exec(addAdmins);
    await pg.exec(waitingSummary);
    await pg.exec(waitingSummary);
    await pg.exec(ownerRemoves);
    await pg.exec(ownerRemoves);
    await pg.exec(usageCounts);
    await pg.exec(usageCounts);
  }, 60_000);

  it('keeps reports that were already published', async () => {
    await as('anon');
    expect(await visible('41AB')).toEqual([{ status: 'approved' }]);
    const all = await pg.query(`SELECT id FROM voice_confusion_reports`);
    expect(all.rows).toHaveLength(8); // 7 reference examples + 1
  });

  it('holds a new report and hides it from visitors and other signed-in users', async () => {
    await as('anon');
    expect((await submit('42AB', '42BA', 'client-one')).success).toBe(true);
    expect(await visible('42AB')).toEqual([]);
    await as('authenticated', PICKER);
    expect(await visible('42AB')).toEqual([]);
    await as('authenticated', ADMIN);
    expect(await visible('42AB')).toEqual([{ status: 'pending' }]);
  });

  it('stays hidden however many people report the same pair', async () => {
    await as('anon');
    for (const client of ['client-two', 'client-three', 'client-four']) {
      expect((await submit('42AB', '42BA', client)).is_duplicate).toBe(true);
    }
    expect(await visible('42AB')).toEqual([]);
  });

  it('lets only an admin publish it', async () => {
    const approve = `UPDATE voice_confusion_reports SET status = 'approved' WHERE voiced_location = '42AB' RETURNING id`;
    await as('anon');
    expect((await pg.query(approve)).rows).toHaveLength(0);
    await as('authenticated', PICKER);
    expect((await pg.query(approve)).rows).toHaveLength(0);
    await as('authenticated', ADMIN);
    expect((await pg.query(approve)).rows).toHaveLength(1);
    await as('anon');
    expect(await visible('42AB')).toEqual([{ status: 'approved' }]);
  });

  it('does not let visitors insert an already-approved report or make themselves admin', async () => {
    await as('authenticated', PICKER);
    await expect(
      pg.query(`INSERT INTO voice_confusion_reports (heard_location, actual_location, reason, status) VALUES ('43AB', '43BA', 'other', 'approved')`)
    ).rejects.toThrow(/row-level security/);
    await expect(
      pg.query(`INSERT INTO user_roles (user_id, role) VALUES ('${PICKER}', 'admin')`)
    ).rejects.toThrow(/row-level security/);
  });

  it('does not record who sent a report, even when an admin sends it', async () => {
    await as('authenticated', ADMIN);
    expect((await submit('44AB', '44BA', 'client-admin')).success).toBe(true);
    const rows = (await pg.query(`SELECT user_id, status FROM voice_confusion_reports WHERE voiced_location = '44AB'`)).rows;
    expect(rows).toEqual([{ user_id: null, status: 'pending' }]);
  });

  it('refuses to add or list admins for anyone who is not one', async () => {
    const grant = `SELECT grant_admin('${PICKER}')`;
    await as('anon');
    await expect(pg.query(grant)).rejects.toThrow(/permission denied/);
    await expect(pg.query('SELECT * FROM list_admins()')).rejects.toThrow(/permission denied/);
    await as('authenticated', PICKER);
    await expect(pg.query(grant)).rejects.toThrow(/Only admins/);
    await expect(pg.query('SELECT * FROM list_admins()')).rejects.toThrow(/Only admins/);
  });

  it('lets an admin add an admin, who can add another', async () => {
    await as('authenticated', ADMIN);
    await pg.query(`SELECT grant_admin('${SECOND}')`);
    await as('authenticated', SECOND);
    await pg.query(`SELECT grant_admin('${PICKER}')`);
    const { rows } = await pg.query<{ email: string; added_by: string | null }>('SELECT email, added_by FROM list_admins()');
    expect(rows).toHaveLength(3);
    expect(rows).toContainEqual({ email: 'admin@example.test', added_by: null });
    expect(rows).toContainEqual({ email: 'second@example.test', added_by: 'admin@example.test' });
    expect(rows).toContainEqual({ email: 'picker@example.test', added_by: 'second@example.test' });
  });

  it('tells the alerts Worker how many reports wait, and nothing about what is in them', async () => {
    await as('owner');
    const { rows: pending } = await pg.query<{ created_at: Date }>(
      `SELECT created_at FROM voice_confusion_reports WHERE status = 'pending' ORDER BY created_at DESC`
    );
    expect(pending.length).toBeGreaterThan(0);

    await as('anon');
    const { rows } = await pg.query<{ s: { waiting: number; newest: string } }>('SELECT waiting_report_summary() AS s');
    expect(Object.keys(rows[0].s).sort()).toEqual(['newest', 'waiting']);
    expect(rows[0].s.waiting).toBe(pending.length);
    expect(new Date(rows[0].s.newest).getTime()).toBe(pending[0].created_at.getTime());
  });

  it('lets only the owner remove an admin, and never the owner', async () => {
    const remove = (email: string) => pg.query('SELECT remove_admin($1)', [email]);
    await as('anon');
    await expect(remove('second@example.test')).rejects.toThrow(/permission denied/);
    await as('authenticated', SECOND);
    await expect(remove('picker@example.test')).rejects.toThrow(/Only the owner/);
    await expect(remove('admin@example.test')).rejects.toThrow(/Only the owner/);
    // Nor can an admin make themselves the owner
    await pg.query(`UPDATE user_roles SET is_owner = true WHERE user_id = '${SECOND}'`);

    await as('authenticated', ADMIN);
    await expect(remove('admin@example.test')).rejects.toThrow(/owner can't be removed/);
    await expect(remove('nobody@example.test')).rejects.toThrow(/no longer an admin/);
    const { rows: before } = await pg.query('SELECT email, is_owner FROM list_admins()');
    expect(before).toContainEqual({ email: 'admin@example.test', is_owner: true });
    expect(before).toContainEqual({ email: 'second@example.test', is_owner: false });

    await remove(' Second@Example.test ');
    const { rows: after } = await pg.query('SELECT email, added_by, is_owner FROM list_admins()');
    expect(after).toEqual([
      { email: 'admin@example.test', added_by: null, is_owner: true },
      { email: 'picker@example.test', added_by: null, is_owner: false } // added by the person just removed
    ]);

    // A session that is still open can do nothing
    await as('authenticated', SECOND);
    await expect(pg.query('SELECT * FROM list_admins()')).rejects.toThrow(/Only admins/);
    await expect(pg.query(`SELECT grant_admin('${SECOND}')`)).rejects.toThrow(/Only admins/);
  });

  it('counts devices without letting anyone but an admin read the numbers', async () => {
    const [one, two] = ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'];
    const summary = async () => (await pg.query<{ s: any }>('SELECT usage_summary() AS s')).rows[0].s;

    await as('authenticated', ADMIN);
    expect(await summary()).toEqual({ since: null, today: 0, last7: 0, last30: 0, total: 0, days: [] });

    await as('owner');
    await pg.query(`INSERT INTO usage_days VALUES
      ((now() AT TIME ZONE 'Europe/London')::date - 2, '${one}', 4),
      ((now() AT TIME ZONE 'Europe/London')::date - 40, '${two}', 1)`);

    await as('anon');
    await pg.query(`SELECT record_usage('${one}', 3)`);
    await pg.query(`SELECT record_usage('${one}', 2)`);
    await pg.query(`SELECT record_usage('${two}', -50)`);
    await pg.query(`SELECT record_usage(NULL, 5)`);
    await expect(pg.query('SELECT * FROM usage_days')).rejects.toThrow(/permission denied/);
    await expect(pg.query('SELECT usage_summary()')).rejects.toThrow(/permission denied/);
    await as('authenticated', SECOND); // removed above, so no longer an admin
    await expect(pg.query('SELECT usage_summary()')).rejects.toThrow(/Only admins/);

    await as('authenticated', ADMIN);
    const res = await summary();
    expect(res).toMatchObject({ today: 2, last7: 2, last30: 2, total: 2 });
    expect(res.days).toHaveLength(30);
    expect(res.days.at(-1)).toMatchObject({ devices: 2, checks: 5 });
    expect(res.days.at(-2)).toMatchObject({ devices: 0, checks: 0 });
    expect(res.days.at(-3)).toMatchObject({ devices: 1, checks: 4 });
  });

  it('limits how much one call or one day can add', async () => {
    await as('anon');
    await pg.query(`SELECT record_usage('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 999999)`);
    await as('owner');
    const stored = await pg.query<{ checks: number }>(`SELECT checks FROM usage_days WHERE device_id::text LIKE 'cccc%'`);
    expect(stored.rows[0].checks).toBe(500);
    await pg.query(`INSERT INTO usage_days SELECT (now() AT TIME ZONE 'Europe/London')::date, gen_random_uuid(), 0 FROM generate_series(1, 5000)`);
    await as('anon');
    await pg.query(`SELECT record_usage('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 1)`);
    await as('owner');
    expect((await pg.query(`SELECT 1 FROM usage_days WHERE device_id::text LIKE 'dddd%'`)).rows).toHaveLength(0);
  });
});
