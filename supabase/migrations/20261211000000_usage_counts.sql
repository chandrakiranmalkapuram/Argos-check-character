-- ============================================================================
-- Migration: Count how many devices use the site
-- Project: Check Character by Chandra
-- Description:
--   1. usage_days: one row per device per day, with how many codes it checked.
--      A device is a random ID made by the browser. No names, emails, IP
--      addresses or location codes are stored.
--   2. record_usage(device, checks): called by the site. Anyone can call it, so
--      it limits how much can be added.
--   3. usage_summary(): the numbers for the admin page. Admins only.
--   Nobody can read or change the table directly. Days are UK days.
--   Safe to run more than once.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.usage_days (
  day DATE NOT NULL,
  device_id UUID NOT NULL,
  checks INTEGER NOT NULL DEFAULT 0 CHECK (checks >= 0),
  PRIMARY KEY (day, device_id)
);

-- No policies: only the two functions below can reach it
ALTER TABLE public.usage_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.usage_days FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_usage(p_device UUID, p_checks INTEGER DEFAULT 0)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Europe/London')::DATE;
  v_checks INTEGER := LEAST(GREATEST(COALESCE(p_checks, 0), 0), 500);
BEGIN
  IF p_device IS NULL THEN
    RETURN;
  END IF;

  UPDATE usage_days SET checks = LEAST(checks + v_checks, 10000)
  WHERE day = v_today AND device_id = p_device;
  IF FOUND THEN
    RETURN;
  END IF;

  -- Far above real use. Stops a script filling the table with made-up devices.
  IF (SELECT count(*) FROM usage_days WHERE day = v_today) >= 5000 THEN
    RETURN;
  END IF;

  INSERT INTO usage_days (day, device_id, checks) VALUES (v_today, p_device, v_checks)
  ON CONFLICT (day, device_id) DO UPDATE SET checks = LEAST(usage_days.checks + EXCLUDED.checks, 10000);
END;
$$;

CREATE OR REPLACE FUNCTION public.usage_summary()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Europe/London')::DATE;
  v_since DATE;
BEGIN
  IF is_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only admins can see usage.' USING ERRCODE = '42501';
  END IF;

  SELECT min(day) INTO v_since FROM usage_days;

  RETURN jsonb_build_object(
    'since', v_since,
    'today', (SELECT count(*) FROM usage_days WHERE day = v_today),
    'last7', (SELECT count(DISTINCT device_id) FROM usage_days WHERE day > v_today - 7),
    'last30', (SELECT count(DISTINCT device_id) FROM usage_days WHERE day > v_today - 30),
    'total', (SELECT count(DISTINCT device_id) FROM usage_days),
    -- Up to 30 days, quiet days included, but none from before counting began
    'days', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('day', d.day, 'devices', d.devices, 'checks', d.checks) ORDER BY d.day)
      FROM (
        SELECT s::DATE AS day, count(u.device_id) AS devices, COALESCE(sum(u.checks), 0) AS checks
        FROM generate_series(GREATEST(v_since, v_today - 29)::TIMESTAMP, v_today::TIMESTAMP, INTERVAL '1 day') s
        LEFT JOIN usage_days u ON u.day = s::DATE
        WHERE v_since IS NOT NULL
        GROUP BY s
      ) d
    ), '[]'::JSONB)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_usage(UUID, INTEGER) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.usage_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_usage(UUID, INTEGER) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_summary() TO authenticated;

COMMIT;
