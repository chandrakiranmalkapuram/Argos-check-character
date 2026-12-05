import { describe, it, expect } from 'vitest';
import { isSupabaseConfigured, supabase } from '../supabaseClient.ts';

// Guards against the test suite writing to the live database when a local .env exists.
describe('test isolation', () => {
  it('never connects to Supabase under test', () => {
    expect(isSupabaseConfigured).toBe(false);
    expect(supabase).toBeNull();
  });
});
