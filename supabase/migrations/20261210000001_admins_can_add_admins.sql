-- ============================================================================
-- Migration: Admins can add other admins
-- Project: Check Character by Chandra
-- Description:
--   1. Records who gave each admin their access (user_roles.assigned_by).
--   2. grant_admin(user_id): gives an account the admin role. Admins only.
--   3. list_admins(): who has admin access. Admins only.
--   user_roles still has no INSERT/UPDATE/DELETE policy, so grant_admin is the
--   only way to add an admin from the app. The first admin is added by hand
--   (VOICE_CONFUSION_SETUP.md, section 5).
--   Safe to run more than once.
-- ============================================================================

BEGIN;

ALTER TABLE public.user_roles
  ADD COLUMN IF NOT EXISTS assigned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- These decide who is an admin, so pin where they look up tables
ALTER FUNCTION public.is_admin() SET search_path = public, pg_temp;
ALTER FUNCTION public.is_moderator() SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION public.grant_admin(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- IS NOT TRUE also refuses an unknown (NULL) answer
  IF is_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only admins can add admins.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO user_roles (user_id, role, assigned_by)
  VALUES (p_user_id, 'admin', auth.uid())
  ON CONFLICT (user_id, role) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_admins()
RETURNS TABLE (email TEXT, added_at TIMESTAMPTZ, added_by TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF is_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only admins can see who has access.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT u.email::TEXT, r.assigned_at, giver.email::TEXT
  FROM user_roles r
  JOIN auth.users u ON u.id = r.user_id
  LEFT JOIN auth.users giver ON giver.id = r.assigned_by
  WHERE r.role = 'admin'
  ORDER BY r.assigned_at, u.email;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.grant_admin(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_admins() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grant_admin(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_admins() TO authenticated;

COMMIT;
