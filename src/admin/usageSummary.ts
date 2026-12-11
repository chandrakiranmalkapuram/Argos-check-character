import { isSupabaseConfigured, supabase } from '../voiceConfusion/supabaseClient.ts';

export interface UsageDay {
  /** YYYY-MM-DD */
  day: string;
  devices: number;
  checks: number;
}

export interface UsageSummary {
  /** The first day anything was counted; null before that. */
  since: string | null;
  today: number;
  last7: number;
  last30: number;
  total: number;
  days: UsageDay[];
}

function demoUsage(): UsageSummary {
  const days = Array.from({ length: 30 }, (_, i) => {
    const devices = 6 + ((i * 7) % 11) + Math.floor(i / 5);
    const day = new Date(Date.now() - (29 - i) * 86_400_000).toISOString().slice(0, 10);
    return { day, devices, checks: devices * (9 + ((i * 5) % 8)) };
  });
  return { since: days[0].day, today: days[29].devices, last7: 31, last30: 58, total: 58, days };
}

/** The database returns this to admins only. */
export async function fetchUsage(): Promise<UsageSummary> {
  if (!isSupabaseConfigured || !supabase) return demoUsage();
  const { data, error } = await supabase.rpc('usage_summary');
  if (error) throw new Error(error.message || 'Could not load the numbers.');
  return data as UsageSummary;
}
