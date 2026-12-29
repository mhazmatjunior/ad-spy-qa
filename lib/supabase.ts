import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Server-only Supabase client. Uses the service role key, which must never reach the browser.
// The 'server-only' import makes the build fail if a client component ever imports this file.
let client: SupabaseClient | null = null;

export function db(): SupabaseClient {
    if (client) return client;
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.');
    client = createClient(url, key, { auth: { persistSession: false } });
    return client;
}

// Columns the app reads. (We never select the tsvector column.)
export const AD_COLUMNS =
    'ad_archive_id, ad_library_url, search_term, brand_name, creator_name, is_partnership, page_like_count, ' +
    'start_date, days_running, creative_variants, winner_score, platforms, format, is_dynamic, title, body, ' +
    'cta_text, link_domain, video_count, longest_video_sec, hook_type, hook, angle_type, angle, offer_type, ' +
    'offer, audience, why_it_works, labeled_at';

export interface Ad {
    ad_archive_id: string;
    ad_library_url: string;
    search_term: string | null;
    brand_name: string | null;
    creator_name: string | null;
    is_partnership: boolean;
    page_like_count: number | null;
    start_date: string | null;
    days_running: number | null;
    creative_variants: number | null;
    winner_score: number | null;
    platforms: string[] | null;
    format: string | null;
    is_dynamic: boolean;
    title: string | null;
    body: string | null;
    cta_text: string | null;
    link_domain: string | null;
    video_count: number | null;
    longest_video_sec: number | null;
    hook_type: string | null;
    hook: string | null;
    angle_type: string | null;
    angle: string | null;
    offer_type: string | null;
    offer: string | null;
    audience: string | null;
    why_it_works: string | null;
    labeled_at: string | null;
}
