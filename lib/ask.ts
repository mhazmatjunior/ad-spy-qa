import 'server-only';
import { chatJson, GroqLimitError } from './groq';
import type { Plan } from './plan';
import { ruleBasedPlan } from './rules';
import { runPlan, totalAds } from './search';
import { cleanAiNote, composeAnswer } from './compose';
import { db, type Ad } from './supabase';

// The AI only adds a short description of patterns (hooks, angles, offers) in the ads we show.
// It is told not to write numbers, and any sentence with a number is removed anyway.
const NOTE_SYSTEM = `You describe patterns in a small set of Facebook/Instagram ads, to answer a marketer's question.
Rules:
- Write 1 to 3 short sentences about what these ads have in common or how they differ: hooks, angles, offers, wording.
- Cite ads with their number in square brackets, like [2] or [1][4].
- Do NOT write any numbers, counts, percentages, averages, rankings or words like "most", "all", "none", "majority". Those are given separately.
- Only use what is in the ads. Never invent brands or quotes.
Return ONLY JSON: {"note": "..."}`;

let brandCache: { at: number; brands: string[] } | null = null;
async function knownBrands(): Promise<string[]> {
    if (brandCache && Date.now() - brandCache.at < 10 * 60 * 1000) return brandCache.brands;
    const { data } = await db().from('ads').select('brand_name, creator_name').limit(10000);
    const set = new Set<string>();
    for (const r of (data ?? []) as { brand_name: string | null; creator_name: string | null }[]) {
        if (r.brand_name) set.add(r.brand_name);
        if (r.creator_name) set.add(r.creator_name);
    }
    brandCache = { at: Date.now(), brands: [...set] };
    return brandCache.brands;
}

function describeForNote(ad: Ad, n: number): string {
    return [
        `[${n}] ${ad.brand_name ?? 'Unknown brand'}${ad.creator_name ? ` (via creator ${ad.creator_name})` : ''}`,
        ad.title ? `headline: "${ad.title}"` : '',
        ad.body ? `text: "${ad.body.slice(0, 280).replace(/\s+/g, ' ')}"` : '',
        ad.hook ? `hook: "${ad.hook}"` : '',
        ad.angle ? `angle: ${ad.angle}` : '',
        ad.offer ? `offer: ${ad.offer}` : '',
        ad.cta_text ? `CTA: ${ad.cta_text}` : '',
    ]
        .filter(Boolean)
        .join('; ');
}

export interface AskResult {
    answer: string;
    ads: Ad[];
    total: number; // matching ads
    allAds: number; // all ads in the database
    plan: Plan;
    aiUsed: boolean;
}

export async function answerQuestion(question: string, aiAllowed = true): Promise<AskResult> {
    const [brands, all] = await Promise.all([knownBrands(), totalAds()]);
    const plan = ruleBasedPlan(question, brands);

    if (plan.intent === 'unsupported') {
        const c = composeAnswer(plan, [], all, 'none');
        return { answer: c.text, ads: [], total: 0, allAds: all, plan, aiUsed: false };
    }

    const { rows, usedKeywords } = await runPlan(plan);
    const composed = composeAnswer(plan, rows, all, usedKeywords);
    const shown = composed.shown as unknown as Ad[];
    let answer = composed.text;
    let aiUsed = false;

    if (plan.wantsAiNote && aiAllowed && shown.length >= 2) {
        try {
            const out = await chatJson(NOTE_SYSTEM, `Question: ${question}\n\nAds:\n${shown.map((a, i) => describeForNote(a, i + 1)).join('\n')}`, 600);
            const note = typeof out?.note === 'string' ? cleanAiNote(out.note, shown.length) : '';
            if (note) {
                answer += `\n\nPatterns (AI): ${note}`;
                aiUsed = true;
            }
        } catch (err) {
            if (!(err instanceof GroqLimitError)) console.error('AI note failed', err);
        }
    }

    return { answer, ads: shown, total: composed.matching, allAds: all, plan, aiUsed };
}
