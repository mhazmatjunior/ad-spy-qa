// Builds the written answer from the matching ads. Every number here is calculated in code.
// (No 'server-only' import so tests can run it directly.)
import type { Metric, Plan } from './plan';
import { pretty } from './labels';

export interface AdRow {
    ad_archive_id: string;
    brand_name: string | null;
    creator_name: string | null;
    title: string | null;
    days_running: number | null;
    creative_variants: number | null;
    winner_score: number | null;
    page_like_count: number | null;
    longest_video_sec: number | null;
    offer_type: string | null;
    angle_type: string | null;
    hook_type: string | null;
    hook: string | null;
}

export interface Composed {
    text: string; // the answer, with [n] citations pointing into `shown`
    shown: AdRow[]; // ads cited / shown, in citation order
    matching: number;
    total: number;
}

const SORT_LABEL: Record<Plan['sort'], string> = {
    winner_score: 'winner score',
    days_running: 'days running (longest first)',
    creative_variants: 'number of creative variants',
    page_like_count: 'page likes',
    newest: 'newest first',
    longest_video: 'video length (longest first)',
};

const METRIC_LABEL: Record<Metric, string> = {
    days_running: 'days running',
    creative_variants: 'creative variants',
    longest_video_sec: 'video length (seconds)',
    winner_score: 'winner score',
    page_like_count: 'page likes',
};

export function pct(n: number, d: number): string {
    if (!d) return '0%';
    const v = (100 * n) / d;
    return `${v >= 10 || Number.isInteger(v) ? Math.round(v) : v.toFixed(1)}%`;
}

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });

export function sortRows(rows: AdRow[], sort: Plan['sort']): AdRow[] {
    const key = (a: AdRow): number => {
        switch (sort) {
            case 'days_running':
                return a.days_running ?? -1;
            case 'creative_variants':
                return a.creative_variants ?? -1;
            case 'page_like_count':
                return a.page_like_count ?? -1;
            case 'newest':
                return -(a.days_running ?? 1e9);
            case 'longest_video':
                return a.longest_video_sec ?? -1;
            default:
                return a.winner_score ?? -1;
        }
    };
    return [...rows].sort((a, b) => key(b) - key(a) || (b.winner_score ?? 0) - (a.winner_score ?? 0) || a.ad_archive_id.localeCompare(b.ad_archive_id));
}

function adLine(a: AdRow, n: number): string {
    const bits = [`${a.days_running ?? '?'} days`, `${a.creative_variants ?? 1} variant${a.creative_variants === 1 ? '' : 's'}`, `score ${a.winner_score ?? '?'}`];
    if (a.longest_video_sec) bits.push(`${a.longest_video_sec}s video`);
    if (a.offer_type && a.offer_type !== 'none') bits.push(`offer: ${pretty(a.offer_type).toLowerCase()}`);
    const who = `${a.brand_name ?? 'Unknown brand'}${a.creator_name ? ` (via ${a.creator_name})` : ''}`;
    const hook = a.hook ? ` Hook: "${a.hook}".` : '';
    return `${n}. ${who}${a.title ? `: "${a.title}"` : ''} (${bits.join(', ')}) [${n}]${hook}`;
}

function stats(values: number[]) {
    const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
    if (!v.length) return null;
    const mean = v.reduce((s, x) => s + x, 0) / v.length;
    const mid = Math.floor(v.length / 2);
    const median = v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
    return { n: v.length, mean, median, min: v[0], max: v[v.length - 1] };
}

function topCounts(values: (string | null)[], skip: string[] = []): string {
    const m = new Map<string, number>();
    for (const v of values) if (v && !skip.includes(v)) m.set(v, (m.get(v) ?? 0) + 1);
    const list = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    return list.length ? list.map(([k, c]) => `${pretty(k).toLowerCase()} (${c})`).join(', ') : 'none';
}

const scope = (plan: Plan) => (plan.describes ? `: ${plan.describes}` : '');

export function composeAnswer(plan: Plan, rows: AdRow[], total: number, usedKeywords: 'fulltext' | 'partial' | 'none' | 'dropped'): Composed {
    if (plan.intent === 'unsupported') {
        return { text: plan.unsupportedReason ?? "The ad data can't answer that question.", shown: [], matching: 0, total };
    }

    const notes: string[] = [];
    if (usedKeywords === 'dropped' && plan.keywords.length) notes.push(`None of the ${total} ads mention ${plan.keywords.map((k) => `"${k}"`).join(' or ')}.`);
    if (usedKeywords === 'partial') notes.push('No exact word match, so this uses a part-of-word match and may be loose.');

    // Compare: each named brand, even ones with no ads
    if (plan.intent === 'compare') {
        const lines: string[] = [];
        const shown: AdRow[] = [];
        for (const brand of plan.brands) {
            const b = brand.toLowerCase();
            const mine = rows.filter((r) => `${r.brand_name ?? ''} ${r.creator_name ?? ''}`.toLowerCase().includes(b));
            if (!mine.length) {
                lines.push(`- ${brand}: no ads${plan.describes ? ' matching the question' : ''} in this dataset.`);
                continue;
            }
            const d = stats(mine.map((r) => r.days_running ?? NaN))!;
            const variants = mine.reduce((s, r) => s + (r.creative_variants ?? 1), 0);
            const best = sortRows(mine, plan.sortExplicit ? plan.sort : 'winner_score').slice(0, 3);
            const cites = best.map((r) => {
                shown.push(r);
                return `[${shown.length}]`;
            });
            lines.push(
                `- ${brand}: ${mine.length} ad${mine.length === 1 ? '' : 's'}, average ${fmt(d.mean)} days running (longest ${d.max}), ` +
                    `${variants} creative variant${variants === 1 ? '' : 's'} in total. Offers: ${topCounts(mine.map((r) => r.offer_type), ['none'])}. ` +
                    `Angles: ${topCounts(mine.map((r) => r.angle_type))}. ${cites.join('')}`,
            );
        }
        return { text: [...notes, `Comparing ${plan.brands.join(' and ')} (out of ${total} ads in total):`, ...lines].join('\n'), shown, matching: rows.length, total };
    }

    if (!rows.length) {
        const text = notes.length ? notes.join(' ') : `None of the ${total} ads match${scope(plan)}.`;
        return { text: `${text} Try a broader question, for example "Which ads have run the longest?"`, shown: [], matching: 0, total };
    }

    const n = rows.length;
    const sorted = sortRows(rows, plan.sort);

    if (plan.intent === 'brands') {
        const m = new Map<string, { ads: number; variants: number; maxDays: number; best: AdRow }>();
        for (const r of sorted) {
            const k = r.brand_name ?? 'Unknown';
            const e = m.get(k) ?? { ads: 0, variants: 0, maxDays: 0, best: r };
            e.ads++;
            e.variants += r.creative_variants ?? 1;
            e.maxDays = Math.max(e.maxDays, r.days_running ?? 0);
            m.set(k, e);
        }
        const key = plan.sort === 'creative_variants' ? 'variants' : plan.sort === 'days_running' ? 'maxDays' : 'ads';
        const top = [...m.entries()].sort((a, b) => b[1][key] - a[1][key] || b[1].ads - a[1].ads || a[0].localeCompare(b[0])).slice(0, 5);
        const by = key === 'variants' ? 'total creative variants' : key === 'maxDays' ? 'longest-running ad' : 'number of ads';
        const shown: AdRow[] = [];
        const lines = top.map(([brand, e], i) => {
            shown.push(e.best);
            return `${i + 1}. ${brand}: ${e.ads} ad${e.ads === 1 ? '' : 's'}, ${e.variants} variants in total, longest ${e.maxDays} days [${shown.length}]`;
        });
        return {
            text: [...notes, `Top brands by ${by}, among ${n} of the ${total} ads (${m.size} brands)${scope(plan)}:`, ...lines].join('\n'),
            shown,
            matching: n,
            total,
        };
    }

    const examples = sorted.slice(0, Math.min(plan.limit, n));
    const exampleLines = examples.map((a, i) => adLine(a, i + 1));
    const showing = examples.length === n ? `All ${n} matching ads, sorted by ${SORT_LABEL[plan.sort]}:` : `Showing ${examples.length} of ${n} matching ads, sorted by ${SORT_LABEL[plan.sort]}:`;

    if (plan.intent === 'average') {
        const metric = plan.metric ?? 'days_running';
        const s = stats(rows.map((r) => Number(r[metric] ?? NaN)));
        if (!s) return { text: `None of the matching ads have a ${METRIC_LABEL[metric]} value.`, shown: [], matching: n, total };
        const head =
            `Average ${METRIC_LABEL[metric]}: ${fmt(s.mean)} (median ${fmt(s.median)}, lowest ${fmt(s.min)}, highest ${fmt(s.max)}), ` +
            `across ${s.n} ad${s.n === 1 ? '' : 's'}${s.n < total ? ` (out of ${total} in total)` : ''}${scope(plan)}.`;
        const top = sortRows(rows, metric === 'days_running' ? 'days_running' : metric === 'creative_variants' ? 'creative_variants' : metric === 'longest_video_sec' ? 'longest_video' : metric === 'page_like_count' ? 'page_like_count' : 'winner_score').slice(0, 3);
        return { text: [...notes, head, `Highest:`, ...top.map((a, i) => adLine(a, i + 1))].join('\n'), shown: top, matching: n, total };
    }

    let head = '';
    if (plan.intent === 'count') head = `${n} of the ${total} ads (${pct(n, total)}) match${scope(plan)}.`;
    if (plan.intent === 'percent') head = `${pct(n, total)} of all ${total} ads (${n} of ${total}) match${scope(plan)}.`;
    if (plan.intent === 'list' && n < total) head = `${n} of the ${total} ads match${scope(plan)}.`;

    return { text: [...notes, head, showing, ...exampleLines].filter(Boolean).join('\n'), shown: examples, matching: n, total };
}

// The AI's optional note may describe patterns but may not state numbers or leak prompt tags.
export function cleanAiNote(note: string, maxCite: number): string {
    let t = note.replace(/\[(?!\d+\])[^\]]*\]/g, ''); // tags like [BRANDS] or [TOTAL MATCHING ADS ...]
    t = t.replace(/\[(\d+)\]/g, (m, d) => (Number(d) >= 1 && Number(d) <= maxCite ? m : ''));
    const sentences = t.split(/(?<=[.!?])\s+/);
    const ok = sentences.filter((s) => {
        const withoutCites = s.replace(/\[\d+\]/g, '');
        return !/\d|%|\b(percent|average|median|total|majority|minority|half|most|all|none|every|count|many|few|several|leads?|leading|top|biggest|largest|best|only|one|two|three|four|five|six|seven|eight|nine|ten|dozens?)\b/i.test(withoutCites);
    });
    return ok.join(' ').replace(/\s+/g, ' ').trim();
}
