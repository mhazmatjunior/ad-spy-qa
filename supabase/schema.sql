-- Ads Q&A: run this once in Supabase → SQL Editor → New query → Run.

create table if not exists public.ads (
    ad_archive_id      text primary key,
    ad_library_url     text not null,
    search_term        text,
    brand_name         text,
    creator_name       text,
    is_partnership     boolean default false,
    page_like_count    integer,
    is_active          boolean,
    start_date         date,
    days_running       integer,
    creative_variants  integer,
    winner_score       integer,
    platforms          text[],
    format             text,
    is_dynamic         boolean default false,
    title              text,
    body               text,
    cta_text           text,
    link_domain        text,
    video_count        integer,
    longest_video_sec  integer,
    scraped_at         timestamptz,

    -- AI labels (filled by scripts/label-ads.mjs)
    hook_type          text,   -- question | bold_claim | problem | story | social_proof | offer | curiosity | other
    hook               text,
    angle_type         text,   -- problem_solution | testimonial | founder_story | ingredient_science | before_after | offer_led | contrarian | lifestyle | education | other
    angle              text,
    offer_type         text,   -- discount | bogo | free_gift | free_shipping | trial | bundle | guarantee | none
    offer              text,
    audience           text,
    why_it_works       text,
    labeled_at         timestamptz,

    -- Full-text search over everything a person might ask about
    fts tsvector generated always as (
        to_tsvector('english',
            coalesce(brand_name, '') || ' ' || coalesce(creator_name, '') || ' ' ||
            coalesce(title, '') || ' ' || coalesce(body, '') || ' ' ||
            coalesce(cta_text, '') || ' ' || coalesce(link_domain, '') || ' ' ||
            coalesce(hook, '') || ' ' || coalesce(angle, '') || ' ' ||
            coalesce(offer, '') || ' ' || coalesce(audience, ''))
    ) stored
);

create index if not exists ads_fts_idx on public.ads using gin (fts);
create index if not exists ads_score_idx on public.ads (winner_score desc);
create index if not exists ads_days_idx on public.ads (days_running desc);

-- One row per question asked (for per-visitor and per-day limits)
create table if not exists public.ask_log (
    id          bigint generated always as identity primary key,
    visitor_id  text not null,
    ip_hash     text not null,
    question    text not null,
    created_at  timestamptz not null default now()
);
create index if not exists ask_log_visitor_idx on public.ask_log (visitor_id, created_at desc);
create index if not exists ask_log_ip_idx on public.ask_log (ip_hash, created_at desc);
create index if not exists ask_log_time_idx on public.ask_log (created_at desc);

-- Saved answers, so the same question never uses the AI twice
create table if not exists public.answer_cache (
    question_norm  text primary key,
    response       jsonb not null,
    created_at     timestamptz not null default now()
);
alter table public.answer_cache enable row level security;

-- Key safety: lock both tables. Only the server (service role key) can read or write.
-- The public "anon" key gets nothing, even if someone finds it.
alter table public.ads enable row level security;
alter table public.ask_log enable row level security;

-- ---------------------------------------------------------------
-- Run once in Supabase → SQL Editor (also included at the end of schema.sql).
-- One search function used by the app. It only FINDS matching ads; every count, percentage,
-- average and ranking is then calculated in the app's code from the rows it returns.
-- All values come in as JSON parameters, never as SQL text.

create or replace function public.search_ads(p jsonb)
returns setof public.ads
language sql
stable
as $$
    select a.*
    from public.ads a
    where
        -- keywords: Postgres full-text search ("serum" also finds "serums")
        (coalesce(p->>'q', '') = '' or a.fts @@ websearch_to_tsquery('english', p->>'q'))
        -- looser part-of-word match (used only when full-text finds nothing)
        and (coalesce(p->>'partial', '') = '' or
             a.title ilike '%' || (p->>'partial') || '%' or a.body ilike '%' || (p->>'partial') || '%' or
             a.brand_name ilike '%' || (p->>'partial') || '%' or a.hook ilike '%' || (p->>'partial') || '%' or
             a.offer ilike '%' || (p->>'partial') || '%')
        -- brands: any of them (brand, creator or landing domain)
        and (coalesce(jsonb_array_length(p->'brands'), 0) = 0 or exists (
                select 1 from jsonb_array_elements_text(p->'brands') b(name)
                where a.brand_name ilike '%' || b.name || '%' or a.creator_name ilike '%' || b.name || '%'
                   or a.link_domain ilike '%' || b.name || '%'))
        and not exists (
                select 1 from jsonb_array_elements_text(coalesce(p->'excludeBrands', '[]'::jsonb)) b(name)
                where a.brand_name ilike '%' || b.name || '%' or coalesce(a.creator_name, '') ilike '%' || b.name || '%'
                   or coalesce(a.link_domain, '') ilike '%' || b.name || '%')
        -- labels
        and (coalesce(jsonb_array_length(p->'offerTypes'), 0) = 0
             or a.offer_type in (select jsonb_array_elements_text(p->'offerTypes')))
        and (coalesce(jsonb_array_length(p->'excludeOfferTypes'), 0) = 0
             or coalesce(a.offer_type, 'none') not in (select jsonb_array_elements_text(p->'excludeOfferTypes')))
        and (p->>'hasOffer' is null or (coalesce(a.offer_type, 'none') <> 'none') = (p->>'hasOffer')::boolean)
        and (p->>'hookType' is null or a.hook_type = p->>'hookType')
        and (p->>'angleType' is null or a.angle_type = p->>'angleType')
        and (p->>'excludeAngleType' is null or coalesce(a.angle_type, '') <> p->>'excludeAngleType')
        -- facts
        and (p->>'isPartnership' is null or a.is_partnership = (p->>'isPartnership')::boolean)
        and (p->>'format' is null or a.format = p->>'format')
        and (p->>'minDays' is null or a.days_running >= (p->>'minDays')::int)
        and (p->>'maxDays' is null or a.days_running <= (p->>'maxDays')::int)
        and (p->>'minVideoSec' is null or a.longest_video_sec >= (p->>'minVideoSec')::int)
        and (p->>'maxVideoSec' is null or a.longest_video_sec <= (p->>'maxVideoSec')::int)
        and (p->>'hasVideo' is null or (coalesce(a.longest_video_sec, 0) > 0) = (p->>'hasVideo')::boolean)
$$;

-- Only the server (service role) may call it. RLS also blocks the public key from the table.
revoke all on function public.search_ads(jsonb) from public;
revoke all on function public.search_ads(jsonb) from anon, authenticated;
grant execute on function public.search_ads(jsonb) to service_role;

-- ---------------------------------------------------------------
-- Run once in Supabase → SQL Editor.
-- Marks which questions actually used the AI, so the daily site-wide cap only counts those.
alter table public.ask_log add column if not exists used_ai boolean not null default false;
create index if not exists ask_log_ai_idx on public.ask_log (used_ai, created_at desc);

-- ---------------------------------------------------------------
-- Run once in Supabase → SQL Editor.
-- Saved question plans: the same question never costs a second AI request.
create table if not exists public.plan_cache (
    question_norm  text primary key,
    version        text not null,
    plan           jsonb not null,
    created_at     timestamptz not null default now()
);
alter table public.plan_cache enable row level security;

