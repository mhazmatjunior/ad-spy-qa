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
