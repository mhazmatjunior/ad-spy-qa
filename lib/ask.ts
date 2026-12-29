import 'server-only';
import { db } from './supabase';
import { PLANNER_VERSION, PlanZ, type Plan } from './plan';
import { PlanInvalid, PlannerUnavailable, normalizePlan, planQuestion } from './planner';
import { runPlan, type Row } from './engine';

// All ads, loaded once every 5 minutes (300 rows). Filtering and every calculation happen in code.
const COLUMNS =
    'ad_archive_id, brand_name, creator_name, is_partnership, page_like_count, start_date, days_running, creative_variants, ' +
    'winner_score, platforms, format, title, body, cta_text, link_domain, longest_video_sec, offer_type, angle_type, hook_type, hook';
let rowsCache: { at: number; rows: Row[] } | null = null;
export async function allAds(): Promise<Row[]> {
    if (rowsCache && Date.now() - rowsCache.at < 5 * 60 * 1000) return rowsCache.rows;
    const { data, error } = await db().from('ads').select(COLUMNS).order('ad_archive_id').limit(10000);
    if (error) throw new Error(`Database error: ${error.message}`);
    rowsCache = { at: Date.now(), rows: (data ?? []) as unknown as Row[] };
    return rowsCache.rows;
}

export function normalizeQuestion(q: string): string {
    return q.toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}%'\s-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}

// Saved plans: the same question never costs a second AI request.
async function savedPlan(q: string): Promise<Plan | null> {
    const { data } = await db().from('plan_cache').select('plan').eq('question_norm', normalizeQuestion(q)).eq('version', PLANNER_VERSION).maybeSingle();
    const parsed = data ? PlanZ.safeParse(data.plan) : null;
    return parsed?.success ? normalizePlan(parsed.data) : null;
}
async function savePlan(q: string, plan: Plan): Promise<void> {
    await db().from('plan_cache').upsert({ question_norm: normalizeQuestion(q), version: PLANNER_VERSION, plan, created_at: new Date().toISOString() }, { onConflict: 'question_norm' });
}

export type AskOutcome =
    | { kind: 'answer'; understood: string; answer: string; ads: Row[]; matching: number; total: number; aiUsed: boolean; cachedPlan: boolean; plan: Plan }
    | { kind: 'error'; message: string; aiUsed: boolean };

export async function answerQuestion(question: string, aiAllowed: boolean): Promise<AskOutcome> {
    let plan = await savedPlan(question);
    const cachedPlan = Boolean(plan);
    let aiUsed = false;

    if (!plan) {
        if (!aiAllowed) {
            return { kind: 'error', aiUsed: false, message: "Today's limit for new questions is used up. Questions that were asked before still work. Please try again tomorrow." };
        }
        try {
            aiUsed = true;
            plan = await planQuestion(question);
        } catch (err) {
            if (err instanceof PlannerUnavailable) {
                return { kind: 'error', aiUsed, message: 'The AI that reads questions is unavailable right now, so I can\'t answer this reliably. Please try again in a minute.' };
            }
            if (err instanceof PlanInvalid) {
                console.error('invalid plan', err.message);
                return { kind: 'error', aiUsed, message: "I couldn't turn that question into a reliable search. Please rephrase it, e.g. \"How many creator ads have a discount?\"" };
            }
            throw err;
        }
        await savePlan(question, plan);
    }

    const all = await allAds();
    const r = runPlan(plan, all);
    return { kind: 'answer', understood: r.understood, answer: r.text, ads: r.shown, matching: r.matching, total: r.total, aiUsed, cachedPlan, plan };
}
