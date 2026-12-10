/**
 * Database access, authentication, and service layer for Voice Confusion Reference.
 * Handles:
 * - Admin sign-in with email and password (visitors never sign in), and adding admins
 * - Server-verified user roles (admin, moderator, user) from protected database tables
 * - Community report submissions & shared persistence across all visitors
 * - Independent confirmations (+1 corroborations)
 * - Community abuse flagging
 * - Concurrent submission safety & duplicate detection
 * - Client-side rate limiting & anti-spam controls
 * - Idempotent seed observations (08MN->20AN, 16ZG->16JA, 81ZE->50ER, 01MM->Z01B)
 * - Dual-location search by voiced location or found location
 */

import { supabase, isSupabaseConfigured } from './supabaseClient.ts';
import { notifyReportsChanged } from './reportUpdates.ts';
import { normaliseLocationCode, getReportCompositeKey } from './normalizer.ts';
import { validateReportSubmission, LOCATION_FILTER_ALLOWLIST_REGEX } from './validation.ts';
import { SEED_REFERENCE_OBSERVATIONS as PURE_SEED_REFERENCE_OBSERVATIONS } from '../logic/voiceConfusion/seedObservations.ts';
import type {
  VoiceConfusionReport,
  VoiceConfusionStatus,
  VoiceConfusionReason,
  ReportSubmissionPayload,
  LocationCorrectionPayload,
  SubmissionResponse,
  ConfirmReportResponse,
  FlagReportResponse,
  SearchReportsParams,
  SearchReportsResult,
  AuthUser,
  UserRole,
  ActionResponse,
  AdminAccount,
  AddAdminResponse
} from './types.ts';

/** Shown after a new report is saved: the database holds every new report for an admin. */
export const REPORT_AWAITING_REVIEW_MESSAGE =
  'Report sent. It will be visible to everyone once an admin approves it.';

/** Shown when someone reports a pair that exists but is not public (waiting, flagged or rejected). */
export const REPORT_ALREADY_HELD_MESSAGE =
  'This mix-up was already reported. It is not public at the moment; an admin decides whether it is published.';

/**
 * Authoritative initial seed observations.
 * 
 * Requirement 3 observations (treated as user-provided reports, not universally verified rules):
 * 1. Voiced: 08MN -> Found: 20AN (Store standard format)
 * 2. Voiced: 16ZG -> Found: 16JA (Store standard format, same aisle)
 * 3. Voiced: 81ZE -> Found: 50ER (Store standard format)
 * 4. Voiced: 01MM -> Found: Z01B (Store Bulk zone with special prefix Z)
 * 
 * Plus legacy sample observations to preserve backward test compatibility.
 */
export const SEED_REFERENCE_OBSERVATIONS: VoiceConfusionReport[] = [
  ...PURE_SEED_REFERENCE_OBSERVATIONS
];

export const SEED_OBSERVATIONS = SEED_REFERENCE_OBSERVATIONS;

/** Statuses visitors can see. Must match the "Public can view active community reports" policy. */
const PUBLIC_STATUSES: VoiceConfusionStatus[] = ['community_submitted', 'confirmed', 'approved'];

// In-memory store for fallback/test mode
let localReportsStore: VoiceConfusionReport[] = [...SEED_REFERENCE_OBSERVATIONS];
let localAuthUser: AuthUser | null = null;
const localAuthListeners = new Set<(user: AuthUser | null) => void>();

function setLocalAuthUser(user: AuthUser | null): void {
  localAuthUser = user;
  for (const listener of [...localAuthListeners]) listener(user);
}

const localRateLimitMap = new Map<string, number[]>();
const localUserConfirmationsMap = new Map<string, Set<string>>(); // clientHash -> Set of report IDs confirmed
const localUserFlagsMap = new Map<string, Set<string>>(); // clientHash -> Set of report IDs flagged

// Protected mock user roles map (server-authoritative; browser cannot directly mutate this)
const protectedServerRolesMap = new Map<string, UserRole>([
  ['moderator@stockroom.test', 'moderator'],
  ['admin@stockroom.test', 'admin']
]);

const demoRoles = new Map(protectedServerRolesMap);
const localAdminAddedBy = new Map<string, string>();

/**
 * Checks whether database persistence is active (live Supabase credentials configured).
 */
export function isPersistenceConfigured(): boolean {
  return isSupabaseConfigured && supabase !== null;
}

/**
 * Resets local test store (used for test teardown).
 */
export function resetTestStore(): void {
  localReportsStore = [...SEED_REFERENCE_OBSERVATIONS];
  localAuthUser = null;
  protectedServerRolesMap.clear();
  for (const [email, role] of demoRoles) protectedServerRolesMap.set(email, role);
  localAdminAddedBy.clear();
  localRateLimitMap.clear();
  localUserConfirmationsMap.clear();
  localUserFlagsMap.clear();
}

/**
 * Overrides the current user in test environments.
 */
export function setTestCurrentUser(user: AuthUser | null): void {
  localAuthUser = user;
}

/**
 * Generates a mock or browser client fingerprint for basic rate limiting.
 */
export function getClientHash(): string {
  try {
    const raw = `${navigator.userAgent || 'unknown'}::${window.screen?.width || 0}`;
    let hash = 0;
    for (let i = 0; i < raw.length; i++) {
      hash = (hash << 5) - hash + raw.charCodeAt(i);
      hash |= 0;
    }
    return `cl_${Math.abs(hash).toString(16)}`;
  } catch {
    return 'cl_default';
  }
}

// ============================================================================
// Authentication & Server-Side Roles
// ============================================================================

/**
 * Resolves a user's verified role from the server-protected user_roles table
 * or auth metadata. Never trusts a client-supplied role claim.
 */
async function resolveServerVerifiedRole(userId: string, appMetadataRole?: string): Promise<UserRole> {
  if (appMetadataRole === 'admin') return 'admin';
  if (appMetadataRole === 'moderator') return 'moderator';

  if (isSupabaseConfigured && supabase) {
    try {
      // One person can hold both roles, so read every row and keep the highest
      const { data: roleRows, error } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', userId);

      if (!error && roleRows) {
        const roles = roleRows.map(row => row.role);
        if (roles.includes('admin')) return 'admin';
        if (roles.includes('moderator')) return 'moderator';
      }

      const { data: modRow } = await supabase
        .from('moderators')
        .select('user_id')
        .eq('user_id', userId)
        .maybeSingle();

      if (modRow) return 'moderator';
    } catch (err) {
      console.warn('Failed to query user_roles table:', err);
    }
  }

  return 'user';
}

/**
 * Returns the currently signed-in user with server-verified role, or null if unauthenticated.
 */
export async function getCurrentUser(): Promise<AuthUser | null> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data: { session }, error } = await supabase.auth.getSession();
      if (error || !session) return null;

      const user = session.user;
      const role = await resolveServerVerifiedRole(user.id, user.app_metadata?.role);

      return {
        id: user.id,
        email: user.email || '',
        role,
        isModerator: role === 'moderator' || role === 'admin',
        isAdmin: role === 'admin',
        mustChangePassword: user.user_metadata?.must_change_password === true
      };
    } catch (err) {
      console.warn('Error reading session:', err);
      return null;
    }
  }

  return localAuthUser;
}

function createDemoUser(email: string): AuthUser {
  const role = protectedServerRolesMap.get(email) || 'user';
  return {
    id: `local-usr-${email.replace(/[^a-z0-9]/g, '_')}`,
    email,
    role,
    isModerator: role === 'moderator' || role === 'admin',
    isAdmin: role === 'admin'
  };
}

/**
 * Signs in with an email and password. Accounts are created by the owner in the
 * Supabase dashboard; this never creates one. Signing in grants nothing by
 * itself: what the account may do comes from user_roles, checked by the database.
 */
export async function signInWithPassword(email: string, password: string): Promise<ActionResponse> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { success: false, error: 'Enter a valid email address.' };
  }
  if (!password) {
    return { success: false, error: 'Enter your password.' };
  }

  if (isSupabaseConfigured && supabase) {
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
      if (!error) return { success: true };
      return {
        success: false,
        error: /invalid login credentials/i.test(error.message)
          ? 'That email and password do not match an account.'
          : error.message
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Could not sign in. Check your connection and try again.' };
    }
  }

  // Offline / demo: no real accounts exist, and only in-memory sample data can be changed
  setLocalAuthUser(createDemoUser(cleanEmail));
  return { success: true };
}

export const MIN_PASSWORD_LENGTH = 10;

/** Sets a new password for the signed-in admin, replacing a starting password if they had one. */
export async function changePassword(password: string): Promise<ActionResponse> {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { success: false, error: `Use at least ${MIN_PASSWORD_LENGTH} characters.` };
  }

  if (isSupabaseConfigured && supabase) {
    try {
      const { error } = await supabase.auth.updateUser({ password, data: { must_change_password: false } });
      return error ? { success: false, error: error.message } : { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'The password was not changed. Try again.' };
    }
  }

  if (localAuthUser) setLocalAuthUser({ ...localAuthUser, mustChangePassword: false });
  return { success: true };
}

/** Everyone with admin access. The database returns this to admins only. */
export async function listAdmins(): Promise<AdminAccount[]> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.rpc('list_admins');
    if (error) throw new Error(error.message || 'Could not load the admins.');
    return (data as AdminAccount[]) ?? [];
  }

  if (!localAuthUser?.isAdmin) throw new Error('Unauthorized: only admins can see who has access.');
  return [...protectedServerRolesMap]
    .filter(([, role]) => role === 'admin')
    .map(([email]) => ({
      email,
      added_at: null,
      added_by: localAdminAddedBy.get(email) ?? null,
      is_owner: demoRoles.has(email)
    }));
}

/**
 * Gives someone admin access. The add-admin server function checks that the
 * caller is an admin, creates the account, and returns a starting password once.
 */
export async function addAdmin(email: string): Promise<AddAdminResponse> {
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { success: false, error: 'Enter a valid email address.' };
  }

  if (isSupabaseConfigured && supabase) {
    const fallback = 'The admin was not added. Check your connection and try again.';
    try {
      const { data, error } = await supabase.functions.invoke('add-admin', { body: { email: cleanEmail } });
      if (!error) return data as AddAdminResponse;
      // Refusals arrive as an HTTP error whose body explains why
      const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
      return { success: false, error: typeof body?.error === 'string' ? body.error : fallback };
    } catch {
      return { success: false, error: fallback };
    }
  }

  if (!localAuthUser?.isAdmin) return { success: false, error: 'Only admins can add admins.' };
  if (protectedServerRolesMap.get(cleanEmail) === 'admin') {
    return { success: false, error: `${cleanEmail} is already an admin.` };
  }
  protectedServerRolesMap.set(cleanEmail, 'admin');
  localAdminAddedBy.set(cleanEmail, localAuthUser.email);
  return { success: true, email: cleanEmail, password: 'demo-any-password' };
}

/** Takes away someone's admin access and deletes their account. The database allows this to the owner only. */
export async function removeAdmin(email: string): Promise<ActionResponse> {
  if (isSupabaseConfigured && supabase) {
    const fallback = 'The admin was not removed. Check your connection and try again.';
    try {
      const { error } = await supabase.rpc('remove_admin', { p_email: email });
      return error ? { success: false, error: error.message || fallback } : { success: true };
    } catch {
      return { success: false, error: fallback };
    }
  }

  if (!localAuthUser?.isAdmin || !demoRoles.has(localAuthUser.email)) {
    return { success: false, error: 'Only the owner can remove admins.' };
  }
  if (demoRoles.has(email)) return { success: false, error: "The owner can't be removed." };
  protectedServerRolesMap.delete(email);
  localAdminAddedBy.delete(email);
  return { success: true };
}

/**
 * Signs the user out and clears session state.
 */
export async function signOutUser(): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    await supabase.auth.signOut();
  }
  setLocalAuthUser(null);
}

/**
 * Listens to authentication state changes.
 */
export function onAuthStateChange(
  callback: (user: AuthUser | null) => void
): () => void {
  if (isSupabaseConfigured && supabase) {
    const client = supabase;
    let latestEvent = 0;
    let stopped = false;

    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      const eventNumber = ++latestEvent;
      if (!session) {
        callback(null);
        return;
      }
      const user = session.user;
      // Supabase holds its auth lock while this callback runs, and a database query
      // needs that lock too. Look the role up afterwards, or sign-in can hang.
      setTimeout(async () => {
        const role = await resolveServerVerifiedRole(user.id, user.app_metadata?.role);
        // Ignore a slow answer if the person has signed out or switched account since
        if (stopped || eventNumber !== latestEvent) return;
        callback({
          id: user.id,
          email: user.email || '',
          role,
          isModerator: role === 'moderator' || role === 'admin',
          isAdmin: role === 'admin',
          mustChangePassword: user.user_metadata?.must_change_password === true
        });
      }, 0);
    });

    return () => {
      stopped = true;
      subscription.unsubscribe();
    };
  }

  localAuthListeners.add(callback);
  callback(localAuthUser);
  return () => {
    localAuthListeners.delete(callback);
  };
}

// ============================================================================
// Report Submission: Legacy & Community Reference APIs
// ============================================================================

/**
 * Legacy submission handler (preserved for existing test suite and admin workflow).
 * Submissions default to 'pending' review status and duplicate reports return is_duplicate: true with an error.
 */
async function submitVoiceConfusionReportImpl(
  payload: ReportSubmissionPayload
): Promise<SubmissionResponse> {
  const validation = validateReportSubmission(payload);
  if (!validation.isValid || !validation.cleanedPayload) {
    const firstError = Object.values(validation.errors)[0] || 'Invalid submission data.';
    return {
      success: false,
      error: firstError
    };
  }

  const cleanHeard = validation.cleanedPayload.heard_location || validation.cleanedPayload.voiced_location || '';
  const cleanActual = validation.cleanedPayload.actual_location || validation.cleanedPayload.found_location || '';
  const cleanReason: VoiceConfusionReason = validation.cleanedPayload.reason || 'similar_sounding';
  const cleanDetails = validation.cleanedPayload.details;
  const clientHash = payload.client_hash || getClientHash();

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.rpc('submit_voice_confusion_report', {
        p_heard_location: cleanHeard,
        p_actual_location: cleanActual,
        p_reason: cleanReason,
        p_details: cleanDetails ?? null,
        p_client_hash: clientHash
      });

      if (error) {
        return {
          success: false,
          error: error.message || 'Database submission failed.'
        };
      }

      if (data) {
        const res = data as Record<string, unknown>;
        return {
          success: Boolean(res.success),
          is_duplicate: Boolean(res.is_duplicate),
          error: typeof res.error === 'string' ? res.error : undefined,
          message: typeof res.message === 'string' ? res.message : undefined,
          report: res.id
            ? {
                id: String(res.id),
                user_id: null,
                voiced_location: cleanHeard,
                found_location: cleanActual,
                heard_location: cleanHeard,
                actual_location: cleanActual,
                reason: cleanReason,
                details: cleanDetails ?? null,
                status: 'pending',
                provenance: 'community_submitted',
                confirmations_count: 1,
                flag_count: 0,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
              }
            : undefined
        };
      }

      return {
        success: false,
        error: 'Database returned an empty response.'
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Database submission failed.'
      };
    }
  }

  // Local fallback (Only when Supabase is not configured / offline development)
  const isTestEnvironment =
    (typeof (globalThis as any).process !== 'undefined' && (globalThis as any).process?.env?.NODE_ENV === 'test') ||
    (import.meta as any).env?.MODE === 'test';
  if (!isPersistenceConfigured() && !isTestEnvironment) {
    return {
      success: false,
      error: 'Permanent submission is unavailable: Supabase database connection is not configured. Reports cannot be permanently saved.'
    };
  }

  const now = Date.now();
  const timestamps = (localRateLimitMap.get(clientHash) || []).filter(t => now - t < 10 * 60 * 1000);
  if (timestamps.length >= 5) {
    return {
      success: false,
      error: 'Submission limit reached. Please wait a few minutes before submitting another report.'
    };
  }
  timestamps.push(now);
  localRateLimitMap.set(clientHash, timestamps);

  const existingReport = localReportsStore.find(
    r =>
      getReportCompositeKey(r.heard_location || r.voiced_location || '', r.actual_location || r.found_location || '', r.reason) ===
      getReportCompositeKey(cleanHeard, cleanActual, cleanReason)
  );

  if (existingReport) {
    return {
      success: false,
      is_duplicate: true,
      error: `A report for this heard location, actual location, and reason has already been submitted and is currently ${existingReport.status}.`
    };
  }

  const newReport: VoiceConfusionReport = {
    id: `local-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
    user_id: null,
    voiced_location: cleanHeard,
    found_location: cleanActual,
    raw_voiced_location: cleanHeard,
    raw_found_location: cleanActual,
    voiced_location_norm: cleanHeard,
    found_location_norm: cleanActual,
    heard_location: cleanHeard,
    actual_location: cleanActual,
    heard_location_norm: cleanHeard,
    actual_location_norm: cleanActual,
    reason: cleanReason,
    details: cleanDetails ?? null,
    status: 'pending',
    provenance: 'community_submitted',
    confirmations_count: 1,
    flag_count: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  localReportsStore.unshift(newReport);

  return {
    success: true,
    message: '[Local Development] Report submitted successfully. Your report is currently pending admin review.',
    report: newReport
  };
}

/**
 * Whether visitors can see a report. The submit RPC does not say, and visitors
 * cannot read held reports, so "no row" means it is not public.
 */
async function isReportPublic(reportId: string): Promise<boolean> {
  if (!supabase) return false;
  try {
    const { data, error } = await supabase
      .from('voice_confusion_reports')
      .select('id')
      .eq('id', reportId)
      .in('status', PUBLIC_STATUSES);
    // If the check itself fails, keep the database's own message
    return Boolean(error) || (data?.length ?? 0) > 0;
  } catch {
    return true;
  }
}

/**
 * Community Reference API: Shares a location correction (Voiced location -> Found location).
 * 
 * Guarantees:
 * - Publicly accessible without requiring login.
 * - New reports wait for an admin (status 'pending') and are hidden from visitors until approved.
 * - Duplicate detection: if the pair already exists, it corroborates the record
 *   by incrementing its independent confirmation count instead of creating duplicates.
 * - Rate limiting: max 5 submissions per 10 minutes per client hash.
 */
async function submitLocationCorrectionImpl(
  payload: LocationCorrectionPayload,
  clientHashOverride?: string
): Promise<SubmissionResponse> {
  if (payload.honeypot && payload.honeypot.trim()) {
    return {
      success: false,
      error: 'Spam detection triggered. Bot submission rejected.'
    };
  }

  const validation = validateReportSubmission({
    voiced_location: payload.voiced_location,
    found_location: payload.found_location,
    reason: payload.reason || 'similar_sounding',
    details: payload.details,
    client_hash: clientHashOverride || payload.client_hash,
    honeypot: payload.honeypot
  });

  if (!validation.isValid || !validation.cleanedPayload) {
    const firstError = Object.values(validation.errors)[0] || 'Invalid submission data.';
    return {
      success: false,
      error: firstError
    };
  }

  const cleanVoiced = normaliseLocationCode(validation.cleanedPayload.voiced_location || validation.cleanedPayload.heard_location || '');
  const cleanFound = normaliseLocationCode(validation.cleanedPayload.found_location || validation.cleanedPayload.actual_location || '');
  const reason = validation.cleanedPayload.reason || 'similar_sounding';
  const details = validation.cleanedPayload.details;
  const rawVoiced = payload.voiced_location;
  const rawFound = payload.found_location;
  const clientHash = clientHashOverride || payload.client_hash || getClientHash();

  // Supabase PostgreSQL Execution
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.rpc('submit_voice_confusion_reference', {
        p_voiced_location: cleanVoiced,
        p_found_location: cleanFound,
        p_raw_voiced: rawVoiced,
        p_raw_found: rawFound,
        p_reason: reason,
        p_details: details ?? null,
        p_client_hash: clientHash
      });

      if (error) {
        return {
          success: false,
          error: error.message || 'Database submission failed. The report could not be saved to the database.'
        };
      }

      if (data) {
        const res = data as Record<string, unknown>;
        if (res.success === false) {
          return {
            success: false,
            is_duplicate: Boolean(res.is_duplicate),
            error: typeof res.error === 'string' ? res.error : 'Submission was rejected by database verification.'
          };
        }

        const isDuplicate = Boolean(res.is_duplicate);
        const isPublic = isDuplicate && (await isReportPublic(String(res.id)));

        return {
          success: true,
          is_duplicate: isDuplicate,
          is_corroboration: isDuplicate,
          is_public: isPublic,
          is_new_confirmation: res.is_new_confirmation !== undefined ? Boolean(res.is_new_confirmation) : undefined,
          // A database trigger holds new reports for review; the RPC's own text still says
          // they are public at once, so report the real outcome instead.
          message: !isDuplicate
            ? REPORT_AWAITING_REVIEW_MESSAGE
            : !isPublic
              ? REPORT_ALREADY_HELD_MESSAGE
              : typeof res.message === 'string' ? res.message : 'Existing observation found.',
          report: res.id ? (res as unknown as VoiceConfusionReport) : undefined
        };
      }

      return {
        success: false,
        error: 'Database returned an empty response. Report could not be saved.'
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Database submission failed unexpectedly.'
      };
    }
  }

  // --- Local In-Memory Fallback Mode (Only when Supabase is not configured / Offline development) ---
  const isTestEnvironment =
    (typeof (globalThis as any).process !== 'undefined' && (globalThis as any).process?.env?.NODE_ENV === 'test') ||
    (import.meta as any).env?.MODE === 'test';
  if (!isPersistenceConfigured() && !isTestEnvironment) {
    return {
      success: false,
      error: 'Permanent submission is unavailable: Supabase database connection is not configured. Submissions cannot be saved to the shared community database.'
    };
  }

  const now = Date.now();
  const timestamps = (localRateLimitMap.get(clientHash) || []).filter(t => now - t < 10 * 60 * 1000);
  if (timestamps.length >= 5) {
    return {
      success: false,
      error: 'Submission limit reached. Please wait a few minutes before sharing another correction.'
    };
  }
  timestamps.push(now);
  localRateLimitMap.set(clientHash, timestamps);

  // Duplicate detection & Corroboration in local memory
  const existingReport = localReportsStore.find(
    r =>
      (r.voiced_location_norm === cleanVoiced && r.found_location_norm === cleanFound) ||
      (r.heard_location_norm === cleanVoiced && r.actual_location_norm === cleanFound) ||
      (normaliseLocationCode(r.voiced_location || r.heard_location || '') === cleanVoiced &&
        normaliseLocationCode(r.found_location || r.actual_location || '') === cleanFound)
  );

  if (existingReport) {
    const isPublic = PUBLIC_STATUSES.includes(existingReport.status);
    const cleanClientHash = (clientHash || '').trim();
    const userConfirmations = localUserConfirmationsMap.get(cleanClientHash) || new Set<string>();
    const isNewClient = cleanClientHash.length >= 8 && !userConfirmations.has(existingReport.id);

    if (isNewClient) {
      userConfirmations.add(existingReport.id);
      localUserConfirmationsMap.set(cleanClientHash, userConfirmations);
      existingReport.confirmations_count = (existingReport.confirmations_count || 1) + 1;
      existingReport.updated_at = new Date().toISOString();

      return {
        success: true,
        is_duplicate: true,
        is_corroboration: true,
        is_new_confirmation: true,
        is_public: isPublic,
        message: !isPublic ? REPORT_ALREADY_HELD_MESSAGE : `[Local Development] Existing observation found for ${cleanVoiced} -> ${cleanFound}. Corroboration recorded (+1 confirmation, now ${existingReport.confirmations_count}).`,
        report: existingReport
      };
    } else {
      return {
        success: true,
        is_duplicate: true,
        is_corroboration: false,
        is_new_confirmation: false,
        is_public: isPublic,
        message: !isPublic
          ? REPORT_ALREADY_HELD_MESSAGE
          : cleanClientHash.length >= 8
          ? `[Local Development] Existing observation found for ${cleanVoiced} -> ${cleanFound}. You have already confirmed this location correction in this session.`
          : `[Local Development] Existing observation found for ${cleanVoiced} -> ${cleanFound}. Already recorded in community database.`,
        report: existingReport
      };
    }
  }

  // Insert new report in local memory
  const newReport: VoiceConfusionReport = {
    id: `local-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
    user_id: null,
    voiced_location: cleanVoiced,
    found_location: cleanFound,
    raw_voiced_location: rawVoiced,
    raw_found_location: rawFound,
    voiced_location_norm: cleanVoiced,
    found_location_norm: cleanFound,
    heard_location: cleanVoiced,
    actual_location: cleanFound,
    heard_location_norm: cleanVoiced,
    actual_location_norm: cleanFound,
    reason,
    details: details ?? null,
    status: 'pending',
    provenance: 'community_submitted',
    confirmations_count: 1,
    flag_count: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  localReportsStore.unshift(newReport);

  const cleanClientHash = (clientHash || '').trim();
  if (cleanClientHash.length >= 8) {
    const userConfirmations = localUserConfirmationsMap.get(cleanClientHash) || new Set<string>();
    userConfirmations.add(newReport.id);
    localUserConfirmationsMap.set(cleanClientHash, userConfirmations);
  }

  return {
    success: true,
    is_public: false,
    message: REPORT_AWAITING_REVIEW_MESSAGE,
    report: newReport
  };
}

/**
 * Corroborates an existing report (+1 confirmation).
 */
async function confirmReportImpl(
  reportId: string,
  clientHash: string = getClientHash()
): Promise<ConfirmReportResponse> {
  const cleanClientHash = (clientHash || '').trim();
  if (cleanClientHash.length < 8) {
    return {
      success: false,
      error: 'A valid client identifier is required to confirm an observation.'
    };
  }

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.rpc('confirm_voice_confusion_observation', {
        p_report_id: reportId,
        p_client_hash: clientHash
      });

      if (error) {
        return {
          success: false,
          error: error.message || 'Database confirmation failed.'
        };
      }

      if (data) {
        const res = data as Record<string, unknown>;
        if (res.success === false) {
          return {
            success: false,
            error: typeof res.error === 'string' ? res.error : 'Confirmation rejected by server.'
          };
        }
        const count = Number(res.new_count);
        return {
          success: true,
          newConfirmationsCount: count,
          new_confirmations_count: count,
          message: String(res.message || 'Observation confirmed (+1).')
        };
      }

      return {
        success: false,
        error: 'Database returned an empty response.'
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Database confirmation failed unexpectedly.'
      };
    }
  }

  // Local fallback (Only when Supabase is not configured)
  const userConfirmations = localUserConfirmationsMap.get(clientHash) || new Set<string>();
  if (userConfirmations.has(reportId)) {
    return {
      success: false,
      error: 'You have already confirmed this observation in this session.'
    };
  }

  const report = localReportsStore.find(r => r.id === reportId);
  if (!report) {
    return { success: false, error: 'Report not found.' };
  }

  report.confirmations_count = (report.confirmations_count || 1) + 1;
  report.updated_at = new Date().toISOString();

  userConfirmations.add(reportId);
  localUserConfirmationsMap.set(clientHash, userConfirmations);

  return {
    success: true,
    newConfirmationsCount: report.confirmations_count,
    new_confirmations_count: report.confirmations_count,
    message: `[Local Development] Observation corroborated (+1 confirmation, now ${report.confirmations_count}).`
  };
}

/**
 * Flags an incorrect or abusive report for review.
 */
async function flagReportImpl(
  reportId: string,
  reason?: string,
  clientHash: string = getClientHash()
): Promise<FlagReportResponse> {
  const cleanClientHash = (clientHash || '').trim();
  if (cleanClientHash.length < 8) {
    return {
      success: false,
      error: 'A valid client identifier is required to flag a report.'
    };
  }

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.rpc('flag_voice_confusion_observation', {
        p_report_id: reportId,
        p_reason: reason ?? null,
        p_client_hash: clientHash
      });

      if (error) {
        return {
          success: false,
          error: error.message || 'Database flagging failed.'
        };
      }

      if (data) {
        const res = data as Record<string, unknown>;
        if (res.success === false) {
          return {
            success: false,
            error: typeof res.error === 'string' ? res.error : 'Flagging rejected by server.'
          };
        }
        const count = Number(res.flag_count);
        return {
          success: true,
          newFlagCount: count,
          new_flag_count: count,
          isFlagged: Boolean(res.is_flagged),
          is_flagged: Boolean(res.is_flagged),
          message: String(res.message || 'Report flagged for review.')
        };
      }

      return {
        success: false,
        error: 'Database returned an empty response.'
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Database flagging failed unexpectedly.'
      };
    }
  }

  // Local fallback (Only when Supabase is not configured)
  const userFlags = localUserFlagsMap.get(clientHash) || new Set<string>();
  if (userFlags.has(reportId)) {
    return {
      success: false,
      error: 'You have already flagged this report.'
    };
  }

  const report = localReportsStore.find(r => r.id === reportId);
  if (!report) {
    return { success: false, error: 'Report not found.' };
  }

  report.flag_count = (report.flag_count || 0) + 1;
  report.updated_at = new Date().toISOString();

  let isFlagged = false;
  if (report.flag_count >= 3) {
    report.status = 'flagged';
    isFlagged = true;
  }

  userFlags.add(reportId);
  localUserFlagsMap.set(clientHash, userFlags);

  return {
    success: true,
    newFlagCount: report.flag_count,
    new_flag_count: report.flag_count,
    isFlagged,
    is_flagged: isFlagged,
    message: isFlagged
      ? '[Local Development] Report received multiple flags and has been marked for review.'
      : '[Local Development] Thank you for your feedback. Report flagged for review.'
  };
}

// ============================================================================
// Public Search & Shared Reference Retrieval
// ============================================================================

/**
 * Searches community reports accessible to all visitors.
 * Dual-location search matches either voiced location or found location.
 * Omits flagged or rejected reports.
 */
export async function searchCommunityReports(
  params: SearchReportsParams
): Promise<SearchReportsResult> {
  const query = normaliseLocationCode(params.query || '');
  const page = Math.max(1, params.page || 1);
  const pageSize = Math.max(1, params.pageSize || 10);
  const offset = (page - 1) * pageSize;

  if (isSupabaseConfigured && supabase) {
    try {
      let req = supabase
        .from('voice_confusion_reports')
        .select('*', { count: 'exact' })
        .in('status', ['community_submitted', 'confirmed', 'approved']);

      if (query) {
        const cleanSearch = query.replace(/[(),]/g, ' ').trim();
        if (cleanSearch) {
          req = req.or(
            `voiced_location.ilike.%${cleanSearch}%,found_location.ilike.%${cleanSearch}%,heard_location.ilike.%${cleanSearch}%,actual_location.ilike.%${cleanSearch}%,details.ilike.%${cleanSearch}%`
          );
        }
      }

      req = req
        .order('confirmations_count', { ascending: false })
        .order('created_at', { ascending: false })
        .range(offset, offset + pageSize - 1);

      const { data, count, error } = await req;

      if (error) {
        console.error('Supabase searchCommunityReports error:', error);
        return {
          reports: [],
          totalCount: 0,
          page,
          pageSize,
          totalPages: 1,
          error: error.message || 'Database search failed.'
        };
      }

      const total = count || 0;
      return {
        reports: (data as VoiceConfusionReport[]) || [],
        totalCount: total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1
      };
    } catch (err: any) {
      console.error('Supabase searchCommunityReports failed:', err);
      return {
        reports: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 1,
        error: err?.message || 'Database search failed.'
      };
    }
  }

  // Local fallback: includes all non-flagged, non-rejected, non-pending reports
  let filtered = localReportsStore.filter(
    r => r.status !== 'flagged' && r.status !== 'rejected' && r.status !== 'pending'
  );

  if (query) {
    filtered = filtered.filter(r => {
      const v = (r.voiced_location || r.heard_location || '').toUpperCase();
      const f = (r.found_location || r.actual_location || '').toUpperCase();
      const d = (r.details || '').toUpperCase();
      return v.includes(query) || f.includes(query) || d.includes(query);
    });
  }

  filtered.sort((a, b) => {
    const confDiff = (b.confirmations_count || 0) - (a.confirmations_count || 0);
    if (confDiff !== 0) return confDiff;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });

  const total = filtered.length;
  const paged = filtered.slice(offset, offset + pageSize);

  return {
    reports: paged,
    totalCount: total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize) || 1
  };
}

/**
 * Backwards compatibility: searches approved voice confusion reports only.
 */
export async function searchApprovedReports(
  params: SearchReportsParams
): Promise<SearchReportsResult> {
  const query = normaliseLocationCode(params.query || '');
  const page = Math.max(1, params.page || 1);
  const pageSize = Math.max(1, params.pageSize || 10);
  const offset = (page - 1) * pageSize;

  if (isSupabaseConfigured && supabase) {
    try {
      let req = supabase
        .from('voice_confusion_reports')
        .select('*', { count: 'exact' })
        .eq('status', 'approved');

      if (query) {
        const cleanSearch = query.replace(/[(),]/g, ' ').trim();
        if (cleanSearch) {
          req = req.or(
            `heard_location.ilike.%${cleanSearch}%,actual_location.ilike.%${cleanSearch}%,heard_location_norm.eq.${cleanSearch},actual_location_norm.eq.${cleanSearch}`
          );
        }
      }

      req = req.order('created_at', { ascending: false }).range(offset, offset + pageSize - 1);
      const { data, count, error } = await req;

      if (error) {
        console.error('Supabase searchApprovedReports error:', error);
        return {
          reports: [],
          totalCount: 0,
          page,
          pageSize,
          totalPages: 1,
          error: error.message || 'Database search failed.'
        };
      }

      const total = count || 0;
      return {
        reports: (data as VoiceConfusionReport[]) || [],
        totalCount: total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1
      };
    } catch (err: any) {
      console.error('Supabase searchApprovedReports failed:', err);
      return {
        reports: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 1,
        error: err?.message || 'Database search failed.'
      };
    }
  }

  // Local fallback for approved reports
  let filtered = localReportsStore.filter(r => r.status === 'approved');
  if (query) {
    filtered = filtered.filter(
      r =>
        (r.heard_location || r.voiced_location || '').includes(query) ||
        (r.actual_location || r.found_location || '').includes(query)
    );
  }

  const total = filtered.length;
  const paged = filtered.slice(offset, offset + pageSize);

  return {
    reports: paged,
    totalCount: total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize) || 1
  };
}

/**
 * Returns all active community reports to feed the candidate ranking engine.
 */
export async function getAllActiveReports(): Promise<VoiceConfusionReport[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('voice_confusion_reports')
        .select('*')
        .in('status', ['community_submitted', 'confirmed', 'approved'])
        .order('confirmations_count', { ascending: false });

      if (error) {
        console.error('getAllActiveReports query failed:', error);
        return [];
      }

      return (data as VoiceConfusionReport[]) || [];
    } catch (err) {
      console.error('getAllActiveReports query exception:', err);
      return [];
    }
  }

  return localReportsStore.filter(
    r => r.status !== 'flagged' && r.status !== 'rejected' && r.status !== 'pending'
  );
}

export interface LocationReportsResult {
  reports: VoiceConfusionReport[];
  isTruncated: boolean;
  isHighTrustTruncated: boolean;
  isUnverifiedTruncated: boolean;
}

/**
 * Exact columns required by the voice confusion engine.
 * Selecting only these columns reduces payload size, avoids leaking user_id or
 * internal moderator_notes, and improves query performance.
 */
export const ENGINE_REPORT_SELECT_COLUMNS = [
  'id',
  'voiced_location',
  'found_location',
  'voiced_location_norm',
  'found_location_norm',
  'reason',
  'details',
  'status',
  'provenance',
  'confirmations_count',
  'created_at'
].join(', ');

/**
 * Milestone 5 & Item 3: Targeted exact-location lookup for the suggestion engine.
 *
 * Hardening & Security Guarantees:
 * - Validates normalized input against strict allow-list (^[A-Z0-9+/-]{2,10}$) BEFORE placing in any filter.
 * - Parameter-safe filters: uses four indexed .eq() queries merged client-side, avoiding filter injection.
 * - Four parallel limit+1 queries per committed input:
 *   1. High-trust group (status: approved, confirmed), voiced direction
 *   2. High-trust group (status: approved, confirmed), found direction
 *   3. Community/unverified group (status: community_submitted), voiced direction
 *   4. Community/unverified group (status: community_submitted), found direction
 * - Per-group truncation tracking: signals isHighTrustTruncated and isUnverifiedTruncated separately.
 * - Exact column projection: selects only engine-consumed columns (ENGINE_REPORT_SELECT_COLUMNS) instead of '*'.
 * - Deterministic ordering: orders by created_at DESC with id ASC as a tie-breaker.
 */
export async function fetchLocationReports(
  normalizedLocation: string,
  limit: number = 50
): Promise<LocationReportsResult> {
  const cleanLoc = normaliseLocationCode(normalizedLocation);
  if (!cleanLoc) {
    return {
      reports: [],
      isTruncated: false,
      isHighTrustTruncated: false,
      isUnverifiedTruncated: false
    };
  }

  // Input hardening: validate against strict allow-list BEFORE placing in any filter.
  // Hostile strings are rejected immediately and never reach Supabase.
  if (!LOCATION_FILTER_ALLOWLIST_REGEX.test(cleanLoc)) {
    throw new Error(`Invalid location code format for reports query: "${cleanLoc}"`);
  }

  if (isSupabaseConfigured && supabase) {
    // Four parallel limit + 1 queries
    const [htVoicedRes, htFoundRes, unvVoicedRes, unvFoundRes] = await Promise.all([
      supabase
        .from('voice_confusion_reports')
        .select(ENGINE_REPORT_SELECT_COLUMNS)
        .in('status', ['approved', 'confirmed'])
        .eq('voiced_location_norm', cleanLoc)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .limit(limit + 1),
      supabase
        .from('voice_confusion_reports')
        .select(ENGINE_REPORT_SELECT_COLUMNS)
        .in('status', ['approved', 'confirmed'])
        .eq('found_location_norm', cleanLoc)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .limit(limit + 1),
      supabase
        .from('voice_confusion_reports')
        .select(ENGINE_REPORT_SELECT_COLUMNS)
        .eq('status', 'community_submitted')
        .eq('voiced_location_norm', cleanLoc)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .limit(limit + 1),
      supabase
        .from('voice_confusion_reports')
        .select(ENGINE_REPORT_SELECT_COLUMNS)
        .eq('status', 'community_submitted')
        .eq('found_location_norm', cleanLoc)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .limit(limit + 1)
    ]);

    if (htVoicedRes.error) {
      console.error('fetchLocationReports query failed (high-trust voiced):', htVoicedRes.error);
      throw new Error(htVoicedRes.error.message || 'Database query failed (high-trust voiced)');
    }
    if (htFoundRes.error) {
      console.error('fetchLocationReports query failed (high-trust found):', htFoundRes.error);
      throw new Error(htFoundRes.error.message || 'Database query failed (high-trust found)');
    }
    if (unvVoicedRes.error) {
      console.error('fetchLocationReports query failed (unverified voiced):', unvVoicedRes.error);
      throw new Error(unvVoicedRes.error.message || 'Database query failed (unverified voiced)');
    }
    if (unvFoundRes.error) {
      console.error('fetchLocationReports query failed (unverified found):', unvFoundRes.error);
      throw new Error(unvFoundRes.error.message || 'Database query failed (unverified found)');
    }

    const htVoicedRows = ((htVoicedRes.data as unknown as VoiceConfusionReport[]) || []);
    const htFoundRows = ((htFoundRes.data as unknown as VoiceConfusionReport[]) || []);
    const unvVoicedRows = ((unvVoicedRes.data as unknown as VoiceConfusionReport[]) || []);
    const unvFoundRows = ((unvFoundRes.data as unknown as VoiceConfusionReport[]) || []);

    // Detect truncation per group (limit + 1 rows fetched), never from the merged length
    const isHighTrustTruncated = htVoicedRows.length > limit || htFoundRows.length > limit;
    const isUnverifiedTruncated = unvVoicedRows.length > limit || unvFoundRows.length > limit;
    const isTruncated = isHighTrustTruncated || isUnverifiedTruncated;

    // Take at most `limit` rows from each query if truncated
    const htVoicedSlice = htVoicedRows.length > limit ? htVoicedRows.slice(0, limit) : htVoicedRows;
    const htFoundSlice = htFoundRows.length > limit ? htFoundRows.slice(0, limit) : htFoundRows;
    const unvVoicedSlice = unvVoicedRows.length > limit ? unvVoicedRows.slice(0, limit) : unvVoicedRows;
    const unvFoundSlice = unvFoundRows.length > limit ? unvFoundRows.slice(0, limit) : unvFoundRows;

    // Merge and deduplicate client-side by id
    const reportMap = new Map<string, VoiceConfusionReport>();
    for (const r of htVoicedSlice) {
      reportMap.set(r.id, r);
    }
    for (const r of htFoundSlice) {
      reportMap.set(r.id, r);
    }
    for (const r of unvVoicedSlice) {
      reportMap.set(r.id, r);
    }
    for (const r of unvFoundSlice) {
      reportMap.set(r.id, r);
    }

    // Sort deterministically: created_at DESC with id ASC as tie-breaker
    const allData = Array.from(reportMap.values()).sort((a, b) => {
      const timeDiff = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });

    return {
      reports: allData,
      isTruncated,
      isHighTrustTruncated,
      isUnverifiedTruncated
    };
  }

  // Local fallback: includes non-flagged, non-rejected, non-pending reports
  const htVoiced = localReportsStore.filter(r => {
    const vNorm = normaliseLocationCode(r.voiced_location_norm || r.voiced_location || r.heard_location || '');
    return vNorm === cleanLoc && (r.status === 'confirmed' || r.status === 'approved');
  });
  const htFound = localReportsStore.filter(r => {
    const fNorm = normaliseLocationCode(r.found_location_norm || r.found_location || r.actual_location || '');
    return fNorm === cleanLoc && (r.status === 'confirmed' || r.status === 'approved');
  });
  const unvVoiced = localReportsStore.filter(r => {
    const vNorm = normaliseLocationCode(r.voiced_location_norm || r.voiced_location || r.heard_location || '');
    return vNorm === cleanLoc && r.status === 'community_submitted';
  });
  const unvFound = localReportsStore.filter(r => {
    const fNorm = normaliseLocationCode(r.found_location_norm || r.found_location || r.actual_location || '');
    return fNorm === cleanLoc && r.status === 'community_submitted';
  });

  const isHighTrustTruncated = htVoiced.length > limit || htFound.length > limit;
  const isUnverifiedTruncated = unvVoiced.length > limit || unvFound.length > limit;
  const isTruncated = isHighTrustTruncated || isUnverifiedTruncated;

  const htVoicedSlice = htVoiced.length > limit ? htVoiced.slice(0, limit) : htVoiced;
  const htFoundSlice = htFound.length > limit ? htFound.slice(0, limit) : htFound;
  const unvVoicedSlice = unvVoiced.length > limit ? unvVoiced.slice(0, limit) : unvVoiced;
  const unvFoundSlice = unvFound.length > limit ? unvFound.slice(0, limit) : unvFound;

  const reportMap = new Map<string, VoiceConfusionReport>();
  for (const r of htVoicedSlice) {
    reportMap.set(r.id, r);
  }
  for (const r of htFoundSlice) {
    reportMap.set(r.id, r);
  }
  for (const r of unvVoicedSlice) {
    reportMap.set(r.id, r);
  }
  for (const r of unvFoundSlice) {
    reportMap.set(r.id, r);
  }

  // Sort deterministically: created_at DESC with id ASC tie-breaker
  const allData = Array.from(reportMap.values()).sort((a, b) => {
    const timeDiff = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    if (timeDiff !== 0) return timeDiff;
    return a.id.localeCompare(b.id);
  });

  return {
    reports: allData,
    isTruncated,
    isHighTrustTruncated,
    isUnverifiedTruncated
  };
}

// ============================================================================
// Moderator Workflow
// ============================================================================

export async function fetchModerationQueue(
  statusFilter: VoiceConfusionStatus | readonly VoiceConfusionStatus[] = 'pending'
): Promise<VoiceConfusionReport[]> {
  const statuses = typeof statusFilter === 'string' ? [statusFilter] : [...statusFilter];
  const currentUser = await getCurrentUser();
  if (!currentUser || !currentUser.isModerator) {
    throw new Error('Unauthorized: only verified administrators and moderators can view moderation queues.');
  }

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('voice_confusion_reports')
        .select('*')
        .in('status', statuses)
        .order('created_at', { ascending: false });

      if (error) throw new Error(error.message);
      return (data as VoiceConfusionReport[]) || [];
    } catch (err: any) {
      throw new Error(err.message || 'Failed to fetch moderation queue from Supabase.');
    }
  }

  return localReportsStore.filter(r => statuses.includes(r.status));
}

/** The four groups shown on the admin page, and the statuses in each. */
export const REVIEW_GROUPS = {
  waiting: ['pending'],
  flagged: ['flagged'],
  published: PUBLIC_STATUSES,
  rejected: ['rejected']
} as const satisfies Record<string, readonly VoiceConfusionStatus[]>;

export type ReviewGroup = keyof typeof REVIEW_GROUPS;
export type ReviewCounts = Record<ReviewGroup, number>;

/** How many reports are in each review group. Moderators and admins only. */
export async function fetchReviewCounts(): Promise<ReviewCounts> {
  const currentUser = await getCurrentUser();
  if (!currentUser?.isModerator) {
    throw new Error('Unauthorized: only administrators and moderators can see review counts.');
  }

  const groups = Object.keys(REVIEW_GROUPS) as ReviewGroup[];
  const counts = await Promise.all(
    groups.map(async group => {
      const statuses: readonly VoiceConfusionStatus[] = REVIEW_GROUPS[group];
      if (isSupabaseConfigured && supabase) {
        const { count, error } = await supabase
          .from('voice_confusion_reports')
          .select('id', { count: 'exact', head: true })
          .in('status', [...statuses]);
        if (error) throw new Error(error.message || 'Could not load the report counts.');
        return count ?? 0;
      }
      return localReportsStore.filter(r => statuses.includes(r.status)).length;
    })
  );

  return Object.fromEntries(groups.map((group, i) => [group, counts[i]])) as ReviewCounts;
}

async function updateReportStatusImpl(
  reportId: string,
  newStatus: VoiceConfusionStatus,
  moderatorNotes?: string,
  /** Set to 0 when approving a flagged report, so old flags do not hide it again. */
  flagCount?: number
): Promise<{ success: boolean; error?: string }> {
  const currentUser = await getCurrentUser();
  if (!currentUser || !currentUser.isModerator) {
    return {
      success: false,
      error: 'Unauthorized: only administrators and moderators can update report statuses.'
    };
  }

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('voice_confusion_reports')
        .update({
          ...(flagCount === undefined ? {} : { flag_count: flagCount }),
          status: newStatus,
          moderator_notes: moderatorNotes || null,
          reviewed_by: currentUser.id,
          reviewed_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq('id', reportId)
        .select('id');

      if (error) return { success: false, error: error.message };
      // A change the database refuses comes back as "no rows changed", not as an error
      if (!data?.length) {
        return {
          success: false,
          error: 'Nothing was changed. The report no longer exists, or your account lost its admin access.'
        };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Database update failed.' };
    }
  }

  const report = localReportsStore.find(r => r.id === reportId);
  if (!report) return { success: false, error: 'Report not found in local store.' };

  report.status = newStatus;
  report.moderator_notes = moderatorNotes || null;
  if (flagCount !== undefined) report.flag_count = flagCount;
  report.updated_at = new Date().toISOString();

  return { success: true };
}


// ============================================================================
// Write APIs: every successful write tells open views to refetch evidence
// ============================================================================

function announcingChanges<A extends unknown[], R extends { success: boolean }>(
  write: (...args: A) => Promise<R>
): (...args: A) => Promise<R> {
  return async (...args: A) => {
    const result = await write(...args);
    if (result.success) notifyReportsChanged();
    return result;
  };
}

export const submitVoiceConfusionReport = announcingChanges(submitVoiceConfusionReportImpl);
export const submitLocationCorrection = announcingChanges(submitLocationCorrectionImpl);
export const confirmReport = announcingChanges(confirmReportImpl);
export const flagReport = announcingChanges(flagReportImpl);
export const updateReportStatus = announcingChanges(updateReportStatusImpl);
export const updateReportModerationStatus = updateReportStatus;
