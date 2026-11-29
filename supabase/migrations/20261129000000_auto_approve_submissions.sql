-- ============================================================================
-- Migration: Auto-approve Voice Confusion Risk submissions
-- Project: Check Character by Chandra
-- Description:
--   1. Every new report is published (status = 'approved') the moment it is inserted,
--      regardless of which status the submit RPC passes in.
--   2. Backfills reports still waiting for review ('pending' / 'community_submitted').
--   3. Removes the direct-INSERT policy so every submission goes through the
--      SECURITY DEFINER RPC (validation + rate limiting). Because reports now go
--      public instantly, the RPC is the only safe entry point.
--   Moderators/admins can still reject a published report afterwards (takedown), and
--   3 flags from different clients still move a report to 'flagged' automatically
--   (flag_voice_confusion_observation), hiding it without moderator time.
--   Applied to production 2026-11-29; kept deliberately so the owner does not have to
--   approve every report by hand.
--
--   A trigger is used instead of rewriting submit_voice_confusion_report so the
--   live RPC body (which may differ from this repository) is left untouched.
--   Safe to run more than once.
-- ============================================================================

-- 1. Trigger: force approval on insert
CREATE OR REPLACE FUNCTION auto_approve_voice_confusion_report()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.status := 'approved';
  NEW.reviewed_at := COALESCE(NEW.reviewed_at, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_approve_voice_confusion_report ON voice_confusion_reports;
CREATE TRIGGER trg_auto_approve_voice_confusion_report
BEFORE INSERT ON voice_confusion_reports
FOR EACH ROW
EXECUTE FUNCTION auto_approve_voice_confusion_report();

-- 2. Backfill: publish everything still waiting for review (rejected reports stay rejected)
UPDATE voice_confusion_reports
SET status = 'approved',
    reviewed_at = COALESCE(reviewed_at, now())
WHERE status IN ('pending', 'community_submitted');

-- 3. Submissions only via the validated, rate-limited RPC
DROP POLICY IF EXISTS "Allow public and authenticated submissions" ON voice_confusion_reports;
DROP POLICY IF EXISTS "Authenticated users can submit reports" ON voice_confusion_reports;
