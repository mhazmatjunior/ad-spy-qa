import 'server-only';
import { COLLECTED_ON, PLAN_JSON_SCHEMA, PlanZ, type Plan } from './plan';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const PLANNER_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

export class PlannerUnavailable extends Error {}
export class PlanInvalid extends Error {}

const SYSTEM = `You turn a question about a table of Facebook/Instagram ads into a JSON plan. You never answer the question and never write numbers that are answers; code will compute everything from your plan.

THE DATA: one row per ad. 300 ads found by searching "skincare" in the US Meta Ad Library, active ads, collected on ${COLLECTED_ON}.
Fields you can filter on (condition.field):
- keyword: words in the ad's own text (headline + body). Use any_of (OR), all_of (AND) or none_of (exclude). One word or short phrase per value, lowercase.
- brand: the advertiser's name ("from X", "by X", "X's ads", "X advertising"). Use the name as written in the question.
- creator: the creator/influencer page that posted a partnership ad ("posted by creator X").
- link_domain: the landing page domain ("link to amazon", "send people to sephora.com", "sold on walmart"). A brand name is NOT a link_domain unless the question is about where the ad links.
- cta: call-to-action button text (e.g. "shop now", "learn more").
- platform: FACEBOOK, INSTAGRAM, AUDIENCE_NETWORK, MESSENGER, THREADS.
- offer_type (AI label): discount, bogo, free_gift, free_shipping, trial, bundle, guarantee, none ("none" = no offer).
- angle_type (AI label): problem_solution, testimonial, founder_story, ingredient_science, before_after, offer_led, contrarian, lifestyle, education, other.
- hook_type (AI label): question, bold_claim, problem, story, social_proof, offer, curiosity, other.
- format: VIDEO, IMAGE, DCO (dynamic), CAROUSEL, DPA.
- is_creator_ad: true for creator/influencer/partnership/UGC-creator ads. Use is_true / is_false.
- has_video: whether the ad has a video. Use is_true / is_false.
- days_running, video_seconds, creative_variants (number of versions of the creative), winner_score (0-100), page_likes: numbers, op "between" with min and/or max (inclusive; null = open).
- start_date: date the ad started, op "between" with dateFrom/dateTo as YYYY-MM-DD (inclusive).

CONDITIONS: every condition in a list must hold (AND). Inside one condition, any_of = OR over values, all_of = AND over values, none_of = none of the values.
Exclusions ("not", "without", "except", "other than", "excluding") use none_of or is_false.
Ranges: "more than N" -> min N+1; "less than N" -> max N-1; "at least N" -> min N; "N to M" / "between N and M" -> min N, max M.
Units: a week = 7 days, a month = 30 days, a year = 365 days ("over a year" -> min 366). Video minutes x 60 = seconds.
A month or date without a year means the most recent one on or before ${COLLECTED_ON} (e.g. "December" -> 2026-12-01 to 2026-12-31; "November" -> 2026-11-01 to 2026-11-30).

TASKS:
- list: show ads. Set sortBy/sortDirection when the question implies an order (longest running -> days_running desc; newest -> days_running asc; lowest/shortest/smallest -> asc; highest/longest/most/best -> desc). Default sortBy winner_score desc.
- count: how many ads match "conditions".
- distinct_count: how many different values of distinctField among matching ads ("how many brands" -> brand).
- percentage: share of a set. "conditions" = the whole set (empty = all ads); "subsetConditions" = the part to measure. E.g. "what share of creator ads have a discount": conditions = creator ads, subsetConditions = discount.
- stats: numbers about "metric" over matching ads; "stats" lists which: average, median, min, max, sum, count. "lowest winner score" -> stats ["min"], metric winner_score. "shortest video" -> metric video_seconds, stats ["min"].
- group: break matching ads down by groupBy ("most common offer" -> groupBy offer_type; "which brands run the most ads" -> groupBy brand; "ads per month" -> start_month). If a metric is asked per group, set metric and stats. sortDirection desc = biggest groups first, asc = least common first.
- compare: two or more named groups side by side. Use compareGroups (each with a short label and its own conditions; "conditions" still apply to all groups), or groupBy creator_vs_non_creator for "creator vs non-creator / other ads". Set metric + stats if a number is compared (e.g. average days running).
- limit: how many ads to show (1-20, default 8).

UNSUPPORTED: set supported=false and pick unsupportedKind when the question can't be answered from these ads:
- off_topic: not about these ads at all (weather, news, general knowledge, coding...)
- spend: ad spend or budgets
- performance: clicks, CTR, conversions, sales, revenue, ROAS
- reach: impressions, reach, views
- engagement: likes, comments or shares on the ads
- audience: demographics, age, gender or targeting
- other_countries: ads in countries other than the US
- trends: changes over time or trends (we have one snapshot)
- other_data: anything else the table does not have
For supported=true, unsupportedKind is null. For supported=false, still fill every field (task "list", empty arrays, nulls, sortDirection "desc", limit 8).

Fill every field. Unused fields: empty arrays or null.`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// One AI request: question -> plan JSON (Groq strict schema), then Zod validation.
export async function planQuestion(question: string): Promise<Plan> {
    const key = process.env.GROQ_API_KEY;
    if (!key) throw new PlannerUnavailable('GROQ_API_KEY is missing.');

    let res: Response | null = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            res = await fetch(GROQ_URL, {
                method: 'POST',
                headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: PLANNER_MODEL,
                    temperature: 0,
                    max_tokens: 2500,
                    reasoning_effort: 'medium',
                    response_format: { type: 'json_schema', json_schema: { name: 'ad_question_plan', strict: true, schema: PLAN_JSON_SCHEMA } },
                    messages: [
                        { role: 'system', content: SYSTEM },
                        { role: 'user', content: question },
                    ],
                }),
                signal: AbortSignal.timeout(45_000),
            });
        } catch {
            throw new PlannerUnavailable('The AI service did not respond.');
        }
        if (res.status === 429) {
            const wait = Number(res.headers.get('retry-after')) || 0;
            if (attempt === 1 && wait > 0 && wait <= 12) {
                await sleep(wait * 1000);
                continue;
            }
            throw new PlannerUnavailable('The AI request limit is reached for now.');
        }
        if (res.status >= 500 && attempt === 1) {
            await sleep(1500);
            continue;
        }
        break;
    }
    if (!res || !res.ok) {
        const detail = res ? (await res.text()).slice(0, 200) : '';
        throw new PlannerUnavailable(`The AI service returned an error${res ? ` (${res.status})` : ''}. ${detail}`);
    }

    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content ?? '';
    let raw: unknown;
    try {
        raw = JSON.parse(content);
    } catch {
        throw new PlanInvalid('The AI did not return valid JSON.');
    }
    const parsed = PlanZ.safeParse(raw);
    if (!parsed.success) {
        throw new PlanInvalid(parsed.error.issues.map((i) => i.message).slice(0, 3).join('; '));
    }
    return normalizePlan(parsed.data);
}

// Small, safe clean-ups that don't change meaning.
export function normalizePlan(p: Plan): Plan {
    const q: Plan = { ...p, limit: Math.min(20, Math.max(1, p.limit || 8)) };
    if (q.task === 'stats' && q.stats.length === 0) q.stats = ['average', 'median', 'min', 'max'];
    if ((q.task === 'group' || q.task === 'compare') && q.metric && q.stats.length === 0) q.stats = ['average'];
    q.conditions = q.conditions.map((c) => ({ ...c, values: c.values.map((v) => (c.field === 'keyword' ? v.toLowerCase() : v)) }));
    return q;
}
