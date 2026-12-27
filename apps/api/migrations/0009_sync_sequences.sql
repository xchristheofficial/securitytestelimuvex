-- 0009_sync_sequences.sql — grant the application role usage on the sync
-- change-feed sequence.
--
-- sync_changes.id is a bigserial, so appending to the pull feed needs USAGE on
-- sync_changes_id_seq. The sync_record_change() trigger fires on every mutation
-- of a covered table, and app.protect() grants table privileges but not
-- sequence USAGE. Without this grant, any covered write (including creating a
-- school) fails with "permission denied for sequence sync_changes_id_seq".
grant usage on sequence public.sync_changes_id_seq to elimuvex_app;
