import 'server-only';
import { chatJson, GroqLimitError } from './groq';
import { type Plan } from './plan';
import { ruleBasedPlan } from './rules';
import { runPlan, type SearchResult } from './search';
import { pretty } from './labels';
import { db, type Ad } from './supabase';

const ANSWER_SYSTEM = `You answer questions about Facebook/Instagram ads using ONLY the ads given to you.
Rules:
- Use only facts from the numbered ads and the totals given. Never invent brands, numbers or quotes.
- Cite the ads you use with their number in square brackets, like [1] or [2][5]. Every claim about an ad needs a citation.
- If the question asks "how many", use the TOTAL MATCHING number given, not the number of ads shown.
- For questions about brands, use the BRANDS numbers exactly as given.
- If the keyword note says the search words were not found, say that first.
- Be short and useful: 2-6 sentences or a short list. Plain language, no hype.
Return ONLY a JSON object: {"answer": "text with [n] citations"}`;

// Brand names for the rule-based planner, refreshed every 10 minutes.
let brandCache: { at: number; brands: string[] } | null = null;
async function knownBrands(): Promise<string[]> {
    if (brandCache && Date.now() - brandCache.at < 10 * 60 * 1000) return brandCache.brands;
    const { data } = await db().from('ads').select('brand_name, creator_name').limit(5000);
    const set = new Set<string>();
    for (const r of (data ?? []) as { brand_name: string | null; creator_name: string | null }[]) {
        if (r.brand_name) set.add(r.brand_name);
        if (r.creator_name) set.add(r.creator_name);
    }
    brandCache = { at: Date.now(), brands: [...set] };
    return brandCache.brands;
}

function describeAd(ad: Ad, n: number): string {
    const parts = [
        `[${n}] ${ad.brand_name ?? 'Unknown brand'}${ad.creator_name ? ` (via creator ${ad.creator_name})` : ''}`,
        `running ${ad.days_running ?? '?'} days, ${ad.creative_variants ?? 1} variant(s), winner score ${ad.winner_score ?? '?'}, format ${ad.format ?? '?'}`,
        ad.longest_video_sec ? `video ${ad.longest_video_sec}s` : '',
        ad.title ? `headline: "${ad.title}"` : '',
        ad.body ? `text: "${ad.body.slice(0, 300).replace(/\s+/g, ' ')}"` : '',
        ad.cta_text ? `CTA: ${ad.cta_text}` : '',
        ad.link_domain ? `links to ${ad.link_domain}` : '',
        ad.hook_type ? `hook type: ${ad.hook_type}${ad.hook ? ` ("${ad.hook}")` : ''}` : '',
        ad.angle_type ? `angle: ${ad.angle_type}${ad.angle ? ` (${ad.angle})` : ''}` : '',
        ad.offer_type ? `offer: ${ad.offer_type}${ad.offer ? ` (${ad.offer})` : ''}` : '',
    ];
    return parts.filter(Boolean).join('; ');
}

// Used when the AI is unavailable (daily limit, error): a plain answer built from the data.
function plainAnswer(result: SearchResult, plan: Plan): string {
    const lines: string[] = [];
    if (result.brands) {
        lines.push(`Brands with the most matching ads (${result.total} ads in total):`);
        result.brands.slice(0, 5).forEach((b) => {
            const i = result.ads.findIndex((a) => a.brand_name === b.brand);
            lines.push(`- ${b.brand}: ${b.ads} ads, ${b.variants} variants in total, longest ${b.maxDays} days${i >= 0 ? ` [${i + 1}]` : ''}`);
        });
        return lines.join('\n');
    }
    lines.push(`${result.total} ads match. Top ${Math.min(result.ads.length, 5)} by ${plan.sort.replace(/_/g, ' ')}:`);
    result.ads.slice(0, 5).forEach((a, i) => {
        const bits = [`${a.days_running ?? '?'} days`, `${a.creative_variants ?? 1} variants`];
        if (a.offer_type && a.offer_type !== 'none') bits.push(`offer: ${pretty(a.offer_type)}`);
        if (a.hook) bits.push(`hook: "${a.hook}"`);
        lines.push(`- ${a.brand_name ?? 'Unknown'}${a.title ? `, "${a.title}"` : ''} (${bits.join(', ')}) [${i + 1}]`);
    });
    return lines.join('\n');
}

export interface AskResult {
    answer: string;
    ads: Ad[];
    total: number;
    plan: Plan;
    note: string | null;
    aiUsed: boolean;
}

export async function answerQuestion(question: string): Promise<AskResult> {
    // 1) Question -> search plan, with rules (no AI request)
    const plan = ruleBasedPlan(question, await knownBrands());

    // 2) Plan -> SQL filters + keyword search
    const result = await runPlan(plan);
    const note =
        result.usedKeywords === 'dropped' && plan.keywords.length
            ? `No ads contain the words: ${plan.keywords.join(', ')}.`
            : result.usedKeywords === 'partial'
              ? 'Matched part of a word, so results may be loose.'
              : null;

    if (result.ads.length === 0) {
        return {
            answer: `${note ? `${note} ` : 'No ads match that question. '}Try a broader question, for example "Which ads have run the longest?"`,
            ads: [],
            total: 0,
            plan,
            note,
            aiUsed: false,
        };
    }

    // 3) Ads -> one AI request for a short answer with [n] citations
    const context = [
        `TOTAL MATCHING ADS IN DATABASE: ${result.total} (showing the top ${result.ads.length}, sorted by ${plan.sort.replace(/_/g, ' ')})`,
        result.brands
            ? `BRANDS (among the ${result.total} matching ads; ads / total creative variants / longest-running ad in days): ${result.brands
                  .map((b) => `${b.brand}: ${b.ads} ads / ${b.variants} variants / ${b.maxDays} days`)
                  .join('; ')}. The numbered ads below are each brand's best ad.`
            : '',
        note ? `KEYWORD NOTE: ${note}` : '',
        ...result.ads.map((ad, i) => describeAd(ad, i + 1)),
    ]
        .filter(Boolean)
        .join('\n');

    let answer = '';
    let aiUsed = false;
    try {
        const out = await chatJson(ANSWER_SYSTEM, `Question: ${question}\n\nAds:\n${context}`);
        if (typeof out?.answer === 'string' && out.answer.trim()) {
            answer = out.answer.trim();
            aiUsed = true;
        }
    } catch (err) {
        if (!(err instanceof GroqLimitError)) console.error('AI answer failed', err);
    }
    if (!answer) answer = plainAnswer(result, plan);

    // Drop citations that point to ads we didn't give the model.
    answer = answer.replace(/\[(\d+)\]/g, (m, d) => (Number(d) >= 1 && Number(d) <= result.ads.length ? m : ''));

    return { answer, ads: result.ads, total: result.total, plan, note, aiUsed };
}
