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
