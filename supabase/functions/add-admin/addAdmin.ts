/**
 * Adds an admin: creates their account and gives it the admin role.
 * Kept apart from index.ts so it can be tested without the Deno runtime.
 */

interface Failure {
  message: string;
  code?: string;
}

/** Acts as the person who made the request, so the database checks their role. */
export interface CallerClient {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: Failure | null }>;
}

/** Holds the secret key. Only used to create (or clean up) the account. */
export interface AccountsClient {
  auth: {
    admin: {
      createUser(attributes: {
        email: string;
        password: string;
        email_confirm: boolean;
        user_metadata: Record<string, unknown>;
      }): Promise<{ data: { user: { id: string } | null }; error: Failure | null }>;
      deleteUser(id: string): Promise<unknown>;
    };
  };
}

export interface AddAdminResult {
  status: number;
  body: { success: true; email: string; password: string } | { success: false; error: string };
}

const refuse = (status: number, error: string): AddAdminResult => ({ status, body: { success: false, error } });

// No look-alike characters (0/O, 1/l/I): the password gets read out or retyped
const PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

export function createStartingPassword(length = 16): string {
  let password = '';
  while (password.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      // Skip the uneven tail of the byte range so every character is equally likely
      if (byte < 256 - (256 % PASSWORD_CHARS.length) && password.length < length) {
        password += PASSWORD_CHARS[byte % PASSWORD_CHARS.length];
      }
    }
  }
  return password;
}

export async function addAdmin(input: unknown, caller: CallerClient, accounts: AccountsClient): Promise<AddAdminResult> {
  const { data: isAdmin, error: roleError } = await caller.rpc('is_admin');
  if (roleError || isAdmin !== true) return refuse(403, 'Only admins can add admins.');

  const rawEmail = (input as { email?: unknown } | null)?.email;
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return refuse(400, 'Enter a valid email address.');
  }

  const password = createStartingPassword();
  const { data, error } = await accounts.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { must_change_password: true }
  });

  if (error || !data.user) {
    if (error?.code === 'email_exists' || error?.code === 'user_already_exists') {
      // Never promote an existing account: a stranger may have registered this
      // email first, and would then become an admin with their own password.
      const { data: admins } = await caller.rpc('list_admins');
      const isAlreadyAdmin = Array.isArray(admins) && admins.some(a => a?.email?.toLowerCase() === email);
      return refuse(
        409,
        isAlreadyAdmin
          ? `${email} is already an admin.`
          : `${email} already has an account without admin access. Delete it in Supabase under Authentication, Users, then add it here.`
      );
    }
    console.error('add-admin: could not create the account:', error?.message);
    return refuse(502, 'The account could not be created. Try again.');
  }

  // Granted as the caller, so the database itself checks they are still an admin
  const { error: grantError } = await caller.rpc('grant_admin', { p_user_id: data.user.id });
  if (grantError) {
    console.error('add-admin: could not grant the role:', grantError.message);
    await accounts.auth.admin.deleteUser(data.user.id);
    return refuse(502, 'Admin access could not be given. Nothing was changed. Try again.');
  }

  return { status: 200, body: { success: true, email, password } };
}
