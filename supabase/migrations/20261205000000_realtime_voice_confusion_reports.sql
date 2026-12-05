-- Broadcast report changes so open pages refresh without a reload.
-- Realtime applies the table's RLS: anonymous visitors only receive rows the
-- "Public can view active community reports" policy already lets them read.
alter publication supabase_realtime add table public.voice_confusion_reports;
