// A "plan" is what a question becomes: filters for the search, plus what to calculate.
// Plans are made by rules (lib/rules.ts). No SQL text and no numbers come from the AI.

export const SORTS = ['winner_score', 'days_running', 'creative_variants', 'page_like_count', 'newest', 'longest_video'] as const;
export type Sort = (typeof SORTS)[number];

// What the answer should be
//  list      - show matching ads
//  count     - how many match (with % of all ads)
//  percent   - what share of all ads match
//  average   - average / median of a number field over the matching ads
//  brands    - which brands have the most matching ads
//  compare   - two or more named brands side by side
//  unsupported - the data can't answer this (spend, reach, ...)
export type Intent = 'list' | 'count' | 'percent' | 'average' | 'brands' | 'compare' | 'unsupported';

export const METRICS = ['days_running', 'creative_variants', 'longest_video_sec', 'winner_score', 'page_like_count'] as const;
export type Metric = (typeof METRICS)[number];

export interface Plan {
    intent: Intent;
    unsupportedReason: string | null;
    metric: Metric | null; // for "average"
    keywords: string[];
    brands: string[];
    excludeBrands: string[];
    hookType: string | null;
    angleType: string | null;
    excludeAngleType: string | null;
    offerTypes: string[];
    excludeOfferTypes: string[];
    hasOffer: boolean | null;
    isPartnership: boolean | null;
    format: string | null;
    hasVideo: boolean | null;
    minDays: number | null;
    maxDays: number | null;
    minVideoSec: number | null;
    maxVideoSec: number | null;
    sort: Sort;
    sortExplicit: boolean;
    limit: number;
    wantsAiNote: boolean; // "what hooks / why / patterns" questions get a short AI note (no numbers)
    describes: string; // plain description of the filters, used in template sentences
}

export const EMPTY_PLAN: Plan = {
    intent: 'list',
    unsupportedReason: null,
    metric: null,
    keywords: [],
    brands: [],
    excludeBrands: [],
    hookType: null,
    angleType: null,
    excludeAngleType: null,
    offerTypes: [],
    excludeOfferTypes: [],
    hasOffer: null,
    isPartnership: null,
    format: null,
    hasVideo: null,
    minDays: null,
    maxDays: null,
    minVideoSec: null,
    maxVideoSec: null,
    sort: 'winner_score',
    sortExplicit: false,
    limit: 8,
    wantsAiNote: false,
    describes: '',
};

// Words joined with "or" for Postgres websearch: an ad matches if it has any of them.
export function toWebSearch(keywords: string[]): string {
    return keywords.map((k) => (k.includes(' ') ? `"${k.replace(/"/g, '')}"` : k)).join(' or ');
}

// Parameters for the search_ads SQL function.
export function toSearchParams(plan: Plan, mode: 'fulltext' | 'partial' | 'none'): Record<string, unknown> {
    const clean = (s: string) => s.replace(/[%_\\]/g, ' ').trim();
    return {
        q: mode === 'fulltext' && plan.keywords.length ? toWebSearch(plan.keywords) : null,
        partial: mode === 'partial' && plan.keywords.length ? clean(plan.keywords[0]) : null,
        brands: plan.brands.map(clean),
        excludeBrands: plan.excludeBrands.map(clean),
        offerTypes: plan.offerTypes,
        excludeOfferTypes: plan.excludeOfferTypes,
        hasOffer: plan.hasOffer,
        hookType: plan.hookType,
        angleType: plan.angleType,
        excludeAngleType: plan.excludeAngleType,
        isPartnership: plan.isPartnership,
        format: plan.format,
        hasVideo: plan.hasVideo,
        minDays: plan.minDays,
        maxDays: plan.maxDays,
        minVideoSec: plan.minVideoSec,
        maxVideoSec: plan.maxVideoSec,
    };
}
