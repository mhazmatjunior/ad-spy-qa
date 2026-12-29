import 'server-only';
import { AD_COLUMNS, db, type Ad } from './supabase';
import { toWebSearch, type Plan } from './plan';

export interface SearchResult {
    ads: Ad[];
    total: number;
    usedKeywords: 'fulltext' | 'partial' | 'none' | 'dropped';
    brands?: BrandStat[];
}

function hasFilters(p: Plan): boolean {
    return Boolean(
        p.brand || p.hookType || p.angleType || p.offerTypes.length || p.format ||
            p.hasOffer !== null || p.isPartnership !== null ||
            p.minDays !== null || p.maxDays !== null || p.minVideoSec !== null || p.maxVideoSec !== null,
    );
}

type KeywordMode = 'fulltext' | 'partial' | 'none';

// Every filter from the plan, as SQL (through Supabase's query builder, never raw SQL text).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyFilters<Q extends { [k: string]: any }>(q: Q, plan: Plan, mode: KeywordMode): Q {
    let x = q;
    if (plan.brand) x = x.or(`brand_name.ilike.%${plan.brand}%,creator_name.ilike.%${plan.brand}%,link_domain.ilike.%${plan.brand}%`);
    if (plan.hookType) x = x.eq('hook_type', plan.hookType);
    if (plan.angleType) x = x.eq('angle_type', plan.angleType);
    if (plan.offerTypes.length) x = x.in('offer_type', plan.offerTypes);
    if (plan.hasOffer === true) x = x.not('offer_type', 'is', null).neq('offer_type', 'none');
    if (plan.hasOffer === false) x = x.eq('offer_type', 'none');
    if (plan.isPartnership !== null) x = x.eq('is_partnership', plan.isPartnership);
    if (plan.format) x = x.eq('format', plan.format);
    if (plan.minDays !== null) x = x.gte('days_running', plan.minDays);
    if (plan.maxDays !== null) x = x.lte('days_running', plan.maxDays);
    if (plan.minVideoSec !== null) x = x.gte('longest_video_sec', plan.minVideoSec);
    if (plan.maxVideoSec !== null) x = x.lte('longest_video_sec', plan.maxVideoSec);
    if (mode === 'fulltext' && plan.keywords.length) {
        x = x.textSearch('fts', toWebSearch(plan.keywords), { type: 'websearch', config: 'english' });
    }
    if (mode === 'partial' && plan.keywords.length) {
        const k = plan.keywords[0].replace(/[%_,()]/g, ' ');
        x = x.or(`title.ilike.%${k}%,body.ilike.%${k}%,brand_name.ilike.%${k}%,hook.ilike.%${k}%,offer.ilike.%${k}%`);
    }
    return x;
}

function applySort<Q extends { order: (c: string, o: { ascending: boolean; nullsFirst: boolean }) => Q }>(q: Q, plan: Plan): Q {
    const desc = { ascending: false, nullsFirst: false };
    switch (plan.sort) {
        case 'days_running':
            return q.order('days_running', desc);
        case 'creative_variants':
            return q.order('creative_variants', desc);
        case 'page_like_count':
            return q.order('page_like_count', desc);
        case 'newest':
            return q.order('days_running', { ascending: true, nullsFirst: false });
        case 'longest_video':
            return q.order('longest_video_sec', desc);
        default:
            return q.order('winner_score', desc);
    }
}

async function fetchAds(plan: Plan, mode: KeywordMode) {
    let q = db().from('ads').select(AD_COLUMNS, { count: 'exact' });
    q = applyFilters(q, plan, mode);
    q = applySort(q, plan).order('ad_archive_id').limit(plan.limit);
    const { data, count, error } = await q;
    if (error) throw new Error(`Database error: ${error.message}`);
    return { ads: (data ?? []) as unknown as Ad[], total: count ?? 0 };
}

// "Which brands run the most ads?" Per brand: number of ads, total creative variants, longest-running ad.
export interface BrandStat {
    brand: string;
    ads: number;
    variants: number;
    maxDays: number;
}
async function fetchBrands(plan: Plan, mode: KeywordMode): Promise<BrandStat[]> {
    let q = db().from('ads').select('brand_name, creative_variants, days_running');
    q = applyFilters(q, plan, mode).limit(5000);
    const { data, error } = await q;
    if (error) throw new Error(`Database error: ${error.message}`);
    const stats = new Map<string, BrandStat>();
    for (const row of (data ?? []) as { brand_name: string | null; creative_variants: number | null; days_running: number | null }[]) {
        const b = row.brand_name ?? 'Unknown';
        const s = stats.get(b) ?? { brand: b, ads: 0, variants: 0, maxDays: 0 };
        s.ads += 1;
        s.variants += row.creative_variants ?? 1;
        s.maxDays = Math.max(s.maxDays, row.days_running ?? 0);
        stats.set(b, s);
    }
    const key: keyof BrandStat = plan.sort === 'creative_variants' ? 'variants' : plan.sort === 'days_running' ? 'maxDays' : 'ads';
    return [...stats.values()]
        .sort((a, b) => (b[key] as number) - (a[key] as number) || b.ads - a.ads || a.brand.localeCompare(b.brand))
        .slice(0, 10);
}

async function runMode(plan: Plan, mode: KeywordMode): Promise<Omit<SearchResult, 'usedKeywords'>> {
    const found = await fetchAds(plan, mode);
    if (plan.intent !== 'brands' || found.total === 0) return found;
    const brands = await fetchBrands(plan, mode);
    // Show the best ad of each top brand, so the answer can link to them.
    const topBrands = brands.slice(0, Math.min(plan.limit, 8)).map((b) => b.brand);
    const brandAds: Ad[] = [];
    for (const name of topBrands) {
        let q = db().from('ads').select(AD_COLUMNS);
        q = applyFilters(q, plan, mode).eq('brand_name', name);
        const { data } = await applySort(q, plan).limit(1);
        brandAds.push(...((data ?? []) as unknown as Ad[]));
    }
    return { ads: brandAds, total: found.total, brands };
}

// Filters first (SQL), then keyword search. If the words find nothing, try a looser match,
// then fall back to filters only (and say so).
export async function runPlan(plan: Plan): Promise<SearchResult> {
    if (plan.keywords.length === 0) return { ...(await runMode(plan, 'none')), usedKeywords: 'none' };

    const full = await runMode(plan, 'fulltext');
    if (full.total > 0) return { ...full, usedKeywords: 'fulltext' };

    const partial = await runMode(plan, 'partial');
    if (partial.total > 0) return { ...partial, usedKeywords: 'partial' };

    if (!hasFilters(plan)) return { ads: [], total: 0, usedKeywords: 'dropped' };
    return { ...(await runMode(plan, 'none')), usedKeywords: 'dropped' };
}
