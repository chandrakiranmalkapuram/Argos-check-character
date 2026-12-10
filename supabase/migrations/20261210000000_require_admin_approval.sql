-- ============================================================================
-- Migration: Hold new voice confusion reports for admin approval
-- Project: Check Character by Chandra
-- Description:
--   Replaces auto-approval (20261129000000_auto_approve_submissions.sql).
--   Every new report is stored as 'pending', whatever status the submit RPC
--   passes in, and stays hidden from the public until an admin or moderator
--   approves it on the admin page (#admin).
--
--   Visitors have no accounts, so nothing records which person sent a report.
--   Reports that are already published stay published.
--
--   BEFORE APPLYING: make sure at least one admin exists in public.user_roles
--   (see VOICE_CONFUSION_SETUP.md, section 5). Without one, nobody can approve
--   anything and new reports wait forever.
--
--   To go back to auto-approval, re-run 20261129000000_auto_approve_submissions.sql
--   after: DROP TRIGGER trg_hold_voice_confusion_report ON voice_confusion_reports;
--   Note that its backfill publishes everything still waiting.
--   Safe to run more than once.
-- ============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_auto_approve_voice_confusion_report ON voice_confusion_reports;
DROP FUNCTION IF EXISTS auto_approve_voice_confusion_report();

-- A trigger is used instead of rewriting the submit RPCs, so it covers every
-- way a report can be inserted. Review fields are cleared so a report can never
-- arrive looking as if it had been reviewed.
CREATE OR REPLACE FUNCTION hold_voice_confusion_report_for_review()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.status := 'pending';
  NEW.reviewed_by := NULL;
  NEW.reviewed_at := NULL;
  NEW.moderator_notes := NULL;
  NEW.user_id := NULL; -- an admin reporting a mix-up is as anonymous as anyone else
  RETURN NEW;
END;
$$;

-- Was for "My reports", which no longer exists
DROP POLICY IF EXISTS "Users can view own reports" ON voice_confusion_reports;

DROP TRIGGER IF EXISTS trg_hold_voice_confusion_report ON voice_confusion_reports;
CREATE TRIGGER trg_hold_voice_confusion_report
BEFORE INSERT ON voice_confusion_reports
FOR EACH ROW
EXECUTE FUNCTION hold_voice_confusion_report_for_review();

COMMIT;
