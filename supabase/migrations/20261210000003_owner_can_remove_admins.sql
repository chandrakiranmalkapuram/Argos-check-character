-- ============================================================================
-- Migration: The owner can remove admins
-- Project: Check Character by Chandra
-- Description:
--   1. user_roles.is_owner marks one admin as the owner: the first admin.
--   2. remove_admin(email): takes away someone's access and deletes their
--      account. Owner only. The owner can't be removed this way.
--   3. list_admins() also says who the owner is.
--   Any admin can still add admins. Reports an admin reviewed are kept.
--
--   BEFORE APPLYING: check that the admin added first is the right owner:
--     SELECT u.email FROM user_roles r JOIN auth.users u ON u.id = r.user_id
--     WHERE r.role = 'admin' ORDER BY r.assigned_at LIMIT 1;
--   Safe to run more than once: an owner who is already set stays the owner.
-- ============================================================================

BEGIN;

ALTER TABLE public.user_roles
  ADD COLUMN IF NOT EXISTS is_owner BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS user_roles_one_owner
  ON public.user_roles (is_owner) WHERE is_owner;

UPDATE public.user_roles
SET is_owner = true
WHERE NOT EXISTS (SELECT 1 FROM public.user_roles WHERE is_owner)
  AND role = 'admin'
  AND user_id = (
    SELECT user_id FROM public.user_roles WHERE role = 'admin' ORDER BY assigned_at, user_id LIMIT 1
  );

CREATE OR REPLACE FUNCTION public.remove_admin(p_email TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID;
  v_is_owner BOOLEAN;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin' AND is_owner
  ) THEN
    RAISE EXCEPTION 'Only the owner can remove admins.' USING ERRCODE = '42501';
  END IF;

  SELECT r.user_id, r.is_owner INTO v_user_id, v_is_owner
  FROM user_roles r
  JOIN auth.users u ON u.id = r.user_id
  WHERE r.role = 'admin' AND lower(u.email) = lower(trim(p_email));

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'This person is no longer an admin.' USING ERRCODE = 'P0002';
  END IF;
  IF v_is_owner THEN
    RAISE EXCEPTION 'The owner can''t be removed.' USING ERRCODE = '42501';
  END IF;

  -- The account goes too: admins are the only people with accounts, and an
  -- account left behind would stop them being added again. Their roles and
  -- sessions are deleted with it, so access ends at once.
  DELETE FROM auth.users WHERE id = v_user_id;
END;
$$;

-- The result has a new column, which CREATE OR REPLACE can't add
DROP FUNCTION IF EXISTS public.list_admins();
CREATE FUNCTION public.list_admins()
RETURNS TABLE (email TEXT, added_at TIMESTAMPTZ, added_by TEXT, is_owner BOOLEAN)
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
  SELECT u.email::TEXT, r.assigned_at, giver.email::TEXT, r.is_owner
  FROM user_roles r
  JOIN auth.users u ON u.id = r.user_id
  LEFT JOIN auth.users giver ON giver.id = r.assigned_by
  WHERE r.role = 'admin'
  ORDER BY r.assigned_at, u.email;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.remove_admin(TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_admins() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_admin(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_admins() TO authenticated;

COMMIT;
