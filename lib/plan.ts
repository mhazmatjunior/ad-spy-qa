// The plan: what a question means, as data. The AI fills it in (strict JSON schema), Zod checks it,
// and lib/engine.ts runs it. The AI never writes numbers in answers, and never writes SQL.
import { z } from 'zod';

export const COLLECTED_ON = '2026-12-22'; // the day the ads were scraped
export const PLANNER_VERSION = 'p4'; // bump when the prompt or schema changes (old saved plans are ignored)

export const TEXT_FIELDS = ['keyword', 'brand', 'creator', 'link_domain', 'cta', 'platform'] as const;
export const LABEL_FIELDS = ['offer_type', 'angle_type', 'hook_type', 'format'] as const;
export const BOOL_FIELDS = ['is_creator_ad', 'has_video'] as const;
export const NUMBER_FIELDS = ['days_running', 'video_seconds', 'creative_variants', 'winner_score', 'page_likes'] as const;
export const DATE_FIELDS = ['start_date'] as const;
export const FIELDS = [...TEXT_FIELDS, ...LABEL_FIELDS, ...BOOL_FIELDS, ...NUMBER_FIELDS, ...DATE_FIELDS] as const;
export const OPS = ['any_of', 'all_of', 'none_of', 'is_true', 'is_false', 'between'] as const;
export const TASKS = ['list', 'count', 'distinct_count', 'percentage', 'stats', 'group', 'compare'] as const;
export const METRICS = NUMBER_FIELDS;
export const STATS = ['count', 'average', 'median', 'min', 'max', 'sum'] as const;
export const DISTINCT_FIELDS = ['brand', 'creator', 'link_domain', 'offer_type', 'angle_type', 'hook_type', 'format'] as const;
export const GROUP_FIELDS = ['brand', 'link_domain', 'offer_type', 'angle_type', 'hook_type', 'format', 'creator_vs_non_creator', 'start_month'] as const;
export const SORT_FIELDS = [...NUMBER_FIELDS, 'start_date'] as const;

export const OFFER_TYPES = ['discount', 'bogo', 'free_gift', 'free_shipping', 'trial', 'bundle', 'guarantee', 'none'] as const;
export const ANGLE_TYPES = ['problem_solution', 'testimonial', 'founder_story', 'ingredient_science', 'before_after', 'offer_led', 'contrarian', 'lifestyle', 'education', 'other'] as const;
export const HOOK_TYPES = ['question', 'bold_claim', 'problem', 'story', 'social_proof', 'offer', 'curiosity', 'other'] as const;
export const FORMATS = ['VIDEO', 'IMAGE', 'DCO', 'CAROUSEL', 'DPA'] as const;
// Why a question can't be answered. The AI only picks one; the sentence shown is written in code (lib/engine.ts).
export const UNSUPPORTED_KINDS = ['off_topic', 'spend', 'performance', 'reach', 'engagement', 'audience', 'other_countries', 'trends', 'other_data'] as const;
export const PLATFORMS = ['FACEBOOK', 'INSTAGRAM', 'AUDIENCE_NETWORK', 'MESSENGER', 'THREADS'] as const;

// ---------- Zod (what we accept) ----------
const ConditionZ = z
    .object({
        field: z.enum(FIELDS),
        op: z.enum(OPS),
        values: z.array(z.string().trim().min(1).max(80)).max(10),
        min: z.number().finite().nullable(),
        max: z.number().finite().nullable(),
        dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
        dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    })
    .strict()
    .superRefine((c, ctx) => {
        const bad = (msg: string) => ctx.addIssue({ code: 'custom', message: `${c.field}: ${msg}` });
        const isText = (TEXT_FIELDS as readonly string[]).includes(c.field);
        const isLabel = (LABEL_FIELDS as readonly string[]).includes(c.field);
        const isBool = (BOOL_FIELDS as readonly string[]).includes(c.field);
        const isNum = (NUMBER_FIELDS as readonly string[]).includes(c.field);
        const isDate = c.field === 'start_date';
        if (isBool && c.op !== 'is_true' && c.op !== 'is_false') bad('needs is_true or is_false');
        if ((isText || isLabel) && !['any_of', 'all_of', 'none_of'].includes(c.op)) bad('needs any_of, all_of or none_of');
        if ((isText || isLabel) && c.values.length === 0) bad('needs at least one value');
        if (c.op === 'all_of' && c.field !== 'keyword' && c.field !== 'platform') bad('all_of only works for keywords and platforms');
        if ((isNum || isDate) && c.op !== 'between') bad('needs between');
        if (isNum && c.min === null && c.max === null) bad('needs min or max');
        if (isNum && c.min !== null && c.max !== null && c.min > c.max) bad('min is above max');
        if (isDate && c.dateFrom === null && c.dateTo === null) bad('needs dateFrom or dateTo');
        if (isDate && c.dateFrom && c.dateTo && c.dateFrom > c.dateTo) bad('dateFrom is after dateTo');
        const allowed: Record<string, readonly string[]> = {
            offer_type: OFFER_TYPES, angle_type: ANGLE_TYPES, hook_type: HOOK_TYPES, format: FORMATS, platform: PLATFORMS,
        };
        if (allowed[c.field]) for (const v of c.values) if (!allowed[c.field].includes(v)) bad(`"${v}" is not a valid value`);
    });

export const PlanZ = z
    .object({
        supported: z.boolean(),
        unsupportedKind: z.enum(UNSUPPORTED_KINDS).nullable(),
        task: z.enum(TASKS),
        conditions: z.array(ConditionZ).max(12),
        subsetConditions: z.array(ConditionZ).max(8),
        metric: z.enum(METRICS).nullable(),
        stats: z.array(z.enum(STATS)).max(6),
        distinctField: z.enum(DISTINCT_FIELDS).nullable(),
        groupBy: z.enum(GROUP_FIELDS).nullable(),
        compareGroups: z
            .array(z.object({ label: z.string().trim().min(1).max(60), conditions: z.array(ConditionZ).max(8) }).strict())
            .max(6),
        sortBy: z.enum(SORT_FIELDS).nullable(),
        sortDirection: z.enum(['desc', 'asc']),
        limit: z.number().int(),
    })
    .strict()
    .superRefine((p, ctx) => {
        const bad = (msg: string) => ctx.addIssue({ code: 'custom', message: msg });
        if (!p.supported) {
            if (!p.unsupportedKind) bad('unsupported plans need unsupportedKind');
            return;
        }
        if (p.task === 'distinct_count' && !p.distinctField) bad('distinct_count needs distinctField');
        if (p.task === 'stats' && !p.metric) bad('stats needs a metric');
        if (p.task === 'group' && !p.groupBy) bad('group needs groupBy');
        if (p.task === 'compare' && p.compareGroups.length < 2 && !p.groupBy) bad('compare needs 2+ groups or groupBy');
        if (p.task === 'percentage' && p.subsetConditions.length === 0) bad('percentage needs subsetConditions');
        if (p.stats.some((s) => s !== 'count') && !p.metric) bad('average/median/min/max/sum need a metric');
    });

export type Plan = z.infer<typeof PlanZ>;
export type Condition = Plan['conditions'][number];

// ---------- JSON schema for Groq strict mode (must describe the same shape) ----------
const nullable = (t: string) => ({ type: [t, 'null'] });
const conditionJson = {
    type: 'object',
    additionalProperties: false,
    required: ['field', 'op', 'values', 'min', 'max', 'dateFrom', 'dateTo'],
    properties: {
        field: { type: 'string', enum: [...FIELDS] },
        op: { type: 'string', enum: [...OPS] },
        values: { type: 'array', items: { type: 'string' } },
        min: nullable('number'),
        max: nullable('number'),
        dateFrom: nullable('string'),
        dateTo: nullable('string'),
    },
};

export const PLAN_JSON_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['supported', 'unsupportedKind', 'task', 'conditions', 'subsetConditions', 'metric', 'stats', 'distinctField', 'groupBy', 'compareGroups', 'sortBy', 'sortDirection', 'limit'],
    properties: {
        supported: { type: 'boolean' },
        unsupportedKind: { type: ['string', 'null'], enum: [...UNSUPPORTED_KINDS, null] },
        task: { type: 'string', enum: [...TASKS] },
        conditions: { type: 'array', items: conditionJson },
        subsetConditions: { type: 'array', items: conditionJson },
        metric: { type: ['string', 'null'], enum: [...METRICS, null] },
        stats: { type: 'array', items: { type: 'string', enum: [...STATS] } },
        distinctField: { type: ['string', 'null'], enum: [...DISTINCT_FIELDS, null] },
        groupBy: { type: ['string', 'null'], enum: [...GROUP_FIELDS, null] },
        compareGroups: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['label', 'conditions'],
                properties: { label: { type: 'string' }, conditions: { type: 'array', items: conditionJson } },
            },
        },
        sortBy: { type: ['string', 'null'], enum: [...SORT_FIELDS, null] },
        sortDirection: { type: 'string', enum: ['desc', 'asc'] },
        limit: { type: 'integer' },
    },
} as const;
