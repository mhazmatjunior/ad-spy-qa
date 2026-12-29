import 'server-only';
import { db, type Ad } from './supabase';
import { toSearchParams, type Plan } from './plan';

export interface SearchResult {
    rows: Ad[]; // ALL matching ads (the app computes counts, averages and rankings from these)
    usedKeywords: 'fulltext' | 'partial' | 'none' | 'dropped';
}

async function call(plan: Plan, mode: 'fulltext' | 'partial' | 'none'): Promise<Ad[]> {
    const { data, error } = await db().rpc('search_ads', { p: toSearchParams(plan, mode) }).limit(10000);
    if (error) throw new Error(`Database error: ${error.message}`);
    return (data ?? []) as Ad[];
}

function hasFilters(p: Plan): boolean {
    return Boolean(
        p.brands.length || p.excludeBrands.length || p.hookType || p.angleType || p.excludeAngleType ||
            p.offerTypes.length || p.excludeOfferTypes.length || p.format || p.hasOffer !== null || p.hasVideo !== null ||
            p.isPartnership !== null || p.minDays !== null || p.maxDays !== null || p.minVideoSec !== null || p.maxVideoSec !== null,
    );
}

// Full-text first; if the words find nothing, a looser part-of-word match; if that finds nothing either,
// we say so (and only fall back to the other filters if the question had some).
export async function runPlan(plan: Plan): Promise<SearchResult> {
    if (plan.keywords.length === 0) return { rows: await call(plan, 'none'), usedKeywords: 'none' };
    const full = await call(plan, 'fulltext');
    if (full.length) return { rows: full, usedKeywords: 'fulltext' };
    const partial = await call(plan, 'partial');
    if (partial.length) return { rows: partial, usedKeywords: 'partial' };
    if (!hasFilters(plan)) return { rows: [], usedKeywords: 'dropped' };
    return { rows: await call(plan, 'none'), usedKeywords: 'dropped' };
}

// Total number of ads in the database (always shown next to the matching total).
let totalCache: { at: number; n: number } | null = null;
export async function totalAds(): Promise<number> {
    if (totalCache && Date.now() - totalCache.at < 5 * 60 * 1000) return totalCache.n;
    const { count, error } = await db().from('ads').select('ad_archive_id', { count: 'exact', head: true });
    if (error) throw new Error(`Database error: ${error.message}`);
    totalCache = { at: Date.now(), n: count ?? 0 };
    return totalCache.n;
}
