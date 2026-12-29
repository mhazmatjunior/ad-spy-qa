-- Run once in Supabase → SQL Editor.
-- Saved question plans: the same question never costs a second AI request.
create table if not exists public.plan_cache (
    question_norm  text primary key,
    version        text not null,
    plan           jsonb not null,
    created_at     timestamptz not null default now()
);
alter table public.plan_cache enable row level security;

-- Old saved answers (from the previous design) are no longer used: clear them.
delete from public.answer_cache;
