// Server function behind "Add an admin" on the admin page. Deploy with verify_jwt on.
import { withSupabase } from 'npm:@supabase/server@1.10.0';
import { addAdmin, type AccountsClient, type CallerClient } from './addAdmin.ts';

export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (req.method !== 'POST') {
      return Response.json({ success: false, error: 'Use POST.' }, { status: 405 });
    }
    const input = await req.json().catch(() => null);
    const { status, body } = await addAdmin(
      input,
      ctx.supabase as unknown as CallerClient,
      ctx.supabaseAdmin as unknown as AccountsClient
    );
    // The reply can hold a starting password, so nothing may keep a copy
    return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  })
};
