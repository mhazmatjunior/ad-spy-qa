// A "plan" is how a question becomes a database query.
// The AI fills in this structure; we clean it here, so it can only use allowed values.
// No SQL text ever comes from the AI.
import { ANGLE_TYPES, FORMATS, HOOK_TYPES, OFFER_TYPES } from './labels';

export const SORTS = ['winner_score', 'days_running', 'creative_variants', 'page_like_count', 'newest', 'longest_video', 'relevance'] as const;
export type Sort = (typeof SORTS)[number];

export interface Plan {
    intent: 'list' | 'count' | 'brands';
    keywords: string[];
    brand: string | null;
    hookType: string | null;
    angleType: string | null;
    offerTypes: string[];
    hasOffer: boolean | null;
    isPartnership: boolean | null;
    format: string | null;
    minDays: number | null;
    maxDays: number | null;
    minVideoSec: number | null;
    maxVideoSec: number | null;
    sort: Sort;
    limit: number;
}

export const EMPTY_PLAN: Plan = {
    intent: 'list',
    keywords: [],
    brand: null,
    hookType: null,
    angleType: null,
    offerTypes: [],
    hasOffer: null,
    isPartnership: null,
    format: null,
    minDays: null,
    maxDays: null,
    minVideoSec: null,
    maxVideoSec: null,
    sort: 'winner_score',
    limit: 8,
};

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null =>
    typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : null;

const num = (v: unknown, min: number, max: number): number | null => {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : null;
};

const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

// Short, safe search words only: letters, numbers, spaces, apostrophes, hyphens, dots.
function cleanKeywords(v: unknown): string[] {
    if (!Array.isArray(v)) return [];
    return v
        .filter((k): k is string => typeof k === 'string')
        .map((k) => k.replace(/[^\p{L}\p{N}\s'.-]/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase())
        .filter((k) => k.length >= 2 && k.length <= 40)
        .slice(0, 5);
}

export function sanitizePlan(raw: Record<string, unknown> | null): Plan {
    if (!raw) return { ...EMPTY_PLAN };
    const brand = typeof raw.brand === 'string' ? raw.brand.replace(/[%_,()]/g, ' ').trim().slice(0, 60) : '';
    return {
        intent: raw.intent === 'count' ? 'count' : raw.intent === 'brands' ? 'brands' : 'list',
        keywords: cleanKeywords(raw.keywords),
        brand: brand || null,
        hookType: oneOf(HOOK_TYPES, raw.hookType),
        angleType: oneOf(ANGLE_TYPES, raw.angleType),
        offerTypes: [oneOf(OFFER_TYPES, raw.offerType)].filter((x): x is NonNullable<typeof x> => x !== null),
        hasOffer: bool(raw.hasOffer),
        isPartnership: bool(raw.isPartnership),
        format: oneOf(FORMATS, typeof raw.format === 'string' ? raw.format.toUpperCase() : null),
        minDays: num(raw.minDays, 0, 5000),
        maxDays: num(raw.maxDays, 0, 5000),
        minVideoSec: num(raw.minVideoSec, 0, 3600),
        maxVideoSec: num(raw.maxVideoSec, 0, 3600),
        sort: oneOf(SORTS, raw.sort) ?? 'winner_score',
        limit: num(raw.limit, 1, 15) ?? 8,
    };
}

// Words joined with "or" for Postgres websearch: an ad matches if it has any of them.
export function toWebSearch(keywords: string[]): string {
    return keywords.map((k) => (k.includes(' ') ? `"${k.replace(/"/g, '')}"` : k)).join(' or ');
}
