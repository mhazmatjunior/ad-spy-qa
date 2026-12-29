-- Run once in Supabase → SQL Editor.
-- Marks which questions actually used the AI, so the daily site-wide cap only counts those.
alter table public.ask_log add column if not exists used_ai boolean not null default false;
create index if not exists ask_log_ai_idx on public.ask_log (used_ai, created_at desc);
