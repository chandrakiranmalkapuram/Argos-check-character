-- ============================================================================
-- Migration: Summary of waiting reports, for email alerts
-- Project: Check Character by Chandra
-- Description:
--   waiting_report_summary(): how many reports wait for approval and when the
--   newest one arrived. The alerts Worker (alerts/) reads it to know when to
--   email an admin.
--
--   Anyone can call it, so the Worker needs no secret key. It must therefore
--   never return anything from inside a report: those stay hidden from the
--   public until an admin approves them.
--   Safe to run more than once.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.waiting_report_summary()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object('waiting', count(*), 'newest', max(created_at))
  FROM voice_confusion_reports
  WHERE status = 'pending';
$$;

REVOKE EXECUTE ON FUNCTION public.waiting_report_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.waiting_report_summary() TO anon, authenticated;

COMMIT;
