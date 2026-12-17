-- alert_preferences: add the columns the app reads and writes.
--
-- 002 created alert_preferences with per-flag columns (due_soon_enabled, ...).
-- 007 meant to replace it with recipients / alert_types / active, but used
-- CREATE TABLE IF NOT EXISTS, so it did nothing where 002 had already run.
-- The settings route upserts recipients, alert_types and active, and
-- sendAlertEmail filters on active, so saving alert settings failed and no
-- alert email could be sent. The old columns are kept; nothing reads them.

alter table public.alert_preferences
  add column if not exists recipients text[] not null default '{}',
  add column if not exists alert_types jsonb not null default '{}'::jsonb,
  add column if not exists active boolean not null default true;
