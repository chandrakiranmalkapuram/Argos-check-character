/** Emails admins when new voice mix-up reports are waiting for approval. */

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  ADMIN_URL: string;
  /** Who gets the emails, separated by commas. Each must be a verified address in Cloudflare Email Routing. */
  ALERT_TO: string;
  ALERT_STATE: {
    get(key: string): Promise<string | null>;
    put(key: string, value: string): Promise<void>;
  };
  EMAIL: {
    send(message: {
      to: string;
      from: { email: string; name: string };
      subject: string;
      text: string;
      html: string;
    }): Promise<unknown>;
  };
}

const FROM = { email: 'alerts@chandrakiran.dev', name: 'Check Character' };
const NEWEST_ALERTED = 'newest-alerted';

async function fetchSummary(env: Env): Promise<{ waiting: number; newest: string | null }> {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/waiting_report_summary`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) throw new Error(`Could not read the waiting reports: HTTP ${response.status}`);
  return response.json();
}

/** Sends at most one email per run, and only if a report arrived since the last email. */
export async function alertAdmins(env: Env): Promise<'sent' | 'nothing-new'> {
  const { waiting, newest } = await fetchSummary(env);
  if (!waiting || !newest) return 'nothing-new';

  const lastAlerted = await env.ALERT_STATE.get(NEWEST_ALERTED);
  if (lastAlerted && Date.parse(newest) <= Date.parse(lastAlerted)) return 'nothing-new';

  const recipients = (env.ALERT_TO ?? '').split(',').map(address => address.trim()).filter(Boolean);
  if (recipients.length === 0) throw new Error('ALERT_TO is not set, so nobody can be emailed.');

  const subject = waiting === 1 ? '1 report is waiting for approval' : `${waiting} reports are waiting for approval`;
  const text = `${subject}.\n\nReview: ${env.ADMIN_URL}\n\nPickers can't see a report until an admin approves it.`;
  const html =
    `<p>${subject}.</p>` +
    `<p><a href="${env.ADMIN_URL}">Review on the admin page</a></p>` +
    `<p>Pickers can't see a report until an admin approves it.</p>`;

  // One email each, so a problem with one address doesn't stop the others
  const results = await Promise.allSettled(
    recipients.map(async to => env.EMAIL.send({ to, from: FROM, subject, text, html }))
  );
  const failures = results.filter(result => result.status === 'rejected');
  for (const failure of failures) console.error('Alert email failed:', failure.reason);
  // Not remembered as sent, so the next run tries again
  if (failures.length === recipients.length) throw new Error('No alert email could be sent.');

  await env.ALERT_STATE.put(NEWEST_ALERTED, newest);
  return 'sent';
}

export default {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    console.log(`Report alerts: ${await alertAdmins(env)}`);
  }
};
