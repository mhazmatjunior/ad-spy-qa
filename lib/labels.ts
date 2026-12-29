// The fixed label values. Used by the labeling script, the filters and the question planner,
// so the AI can only ever pick from these.

export const HOOK_TYPES = ['question', 'bold_claim', 'problem', 'story', 'social_proof', 'offer', 'curiosity', 'other'] as const;
export const ANGLE_TYPES = [
    'problem_solution',
    'testimonial',
    'founder_story',
    'ingredient_science',
    'before_after',
    'offer_led',
    'contrarian',
    'lifestyle',
    'education',
    'other',
] as const;
export const OFFER_TYPES = ['discount', 'bogo', 'free_gift', 'free_shipping', 'trial', 'bundle', 'guarantee', 'none'] as const;
export const FORMATS = ['VIDEO', 'IMAGE', 'DCO', 'CAROUSEL', 'DPA'] as const;

export type HookType = (typeof HOOK_TYPES)[number];
export type AngleType = (typeof ANGLE_TYPES)[number];
export type OfferType = (typeof OFFER_TYPES)[number];

export function pretty(value: string | null | undefined): string {
    if (!value) return '';
    return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
