// Runs a validated plan over the ads and writes the answer. Every number is calculated here.
// No 'server-only' import, so tests can run it directly.
import { COLLECTED_ON, type Condition, type Plan, type UNSUPPORTED_KINDS } from './plan';

// Fixed refusal sentences. The AI only chooses which one applies.
const UNSUPPORTED_TEXT: Record<(typeof UNSUPPORTED_KINDS)[number], string> = {
    off_topic: 'I can only answer questions about these 300 ads.',
    spend: "Meta doesn't publish how much brands spend on these ads, so I can't answer that.",
    performance: "The Ad Library has no clicks, conversions or sales data, so I can't say how well an ad performs. The winner score (days running + variants) is the closest signal here.",
    reach: "The Ad Library doesn't show impressions, reach or views for these ads, so I can't answer that.",
    engagement: "The data doesn't include likes, comments or shares on the ads, so I can't answer that.",
    audience: "The data doesn't include who the ads are shown to (age, gender or targeting), so I can't answer that.",
    other_countries: `These are 300 ads from the US Ad Library only, so I can't answer for other countries.`,
    trends: `The data is one snapshot collected on 22 Dec 2026, so I can't show changes over time.`,
    other_data: "The ad data doesn't include what's needed to answer that.",
};

export interface Row {
    ad_archive_id: string;
    brand_name: string | null;
    creator_name: string | null;
    is_partnership: boolean;
    page_like_count: number | null;
    start_date: string | null;
    days_running: number | null;
    creative_variants: number | null;
    winner_score: number | null;
    platforms: string[] | null;
    format: string | null;
    title: string | null;
    body: string | null;
    cta_text: string | null;
    link_domain: string | null;
    longest_video_sec: number | null;
    offer_type: string | null;
    angle_type: string | null;
    hook_type: string | null;
    hook: string | null;
}

export interface EngineResult {
    understood: string; // how the question was understood, shown above the answer
    text: string; // the answer; [n] cites shown[n-1]
    shown: Row[];
    matching: number;
    total: number;
}

// ---------- formatting ----------
export function pct(n: number, d: number): string {
    if (!d) return '0%';
    const v = (100 * n) / d;
    return `${v >= 10 || Number.isInteger(v) ? Math.round(v) : v.toFixed(1)}%`;
}
export const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const nice = (s: string) => s.replace(/_/g, ' ');
const OFFER_NAME: Record<string, string> = {
    discount: 'discount', bogo: 'buy-one-get-one', free_gift: 'free gift', free_shipping: 'free shipping',
    trial: 'trial', bundle: 'bundle', guarantee: 'guarantee', none: 'no',
};

// ---------- matching ----------
const norm = (s: string | null | undefined) =>
    (s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, ' ').trim();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "Mentions X" = X appears as a whole word in the ad's own text (headline + body), singular or plural.
export function keywordRegex(k: string): RegExp {
    const words = norm(k).split(' ').filter(Boolean);
    const parts = words.map((w, i) => {
        if (i < words.length - 1) return esc(w);
        const base = w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
        return `${esc(base)}(?:s|es)?`;
    });
    return new RegExp(`(?<![\\p{L}\\p{N}])${parts.join('[\\s-]+')}(?![\\p{L}\\p{N}])`, 'u');
}
const adText = (r: Row) => norm(`${r.title ?? ''} ${r.body ?? ''}`);

// A brand matches if the name is the same, or the question's name is the start/a whole word of it
// ("CeraVe" -> "CeraVe Skincare"). Only the advertiser name is used, never the landing domain.
export function nameMatches(name: string | null, wanted: string): boolean {
    const a = norm(name);
    const b = norm(wanted);
    if (!a || !b) return false;
    if (a === b || a.replace(/ /g, '') === b.replace(/ /g, '')) return true;
    return new RegExp(`(^| )${esc(b)}( |$)`).test(a);
}

function numberOf(r: Row, field: string): number | null {
    switch (field) {
        case 'days_running': return r.days_running;
        case 'video_seconds': return r.longest_video_sec && r.longest_video_sec > 0 ? r.longest_video_sec : null;
        case 'creative_variants': return r.creative_variants ?? 1;
        case 'winner_score': return r.winner_score;
        case 'page_likes': return r.page_like_count;
        default: return null;
    }
}

function valueMatch(r: Row, field: string, v: string): boolean {
    switch (field) {
        case 'keyword': return keywordRegex(v).test(adText(r));
        case 'brand': return nameMatches(r.brand_name, v);
        case 'creator': return nameMatches(r.creator_name, v);
        case 'link_domain': return norm(r.link_domain).includes(norm(v));
        case 'cta': return norm(r.cta_text).includes(norm(v));
        case 'platform': return (r.platforms ?? []).includes(v);
        case 'offer_type': return (r.offer_type ?? 'none') === v;
        case 'angle_type': return r.angle_type === v;
        case 'hook_type': return r.hook_type === v;
        case 'format': return r.format === v;
        default: return false;
    }
}

export function matches(r: Row, c: Condition): boolean {
    if (c.field === 'is_creator_ad') return c.op === 'is_true' ? r.is_partnership : !r.is_partnership;
    if (c.field === 'has_video') {
        const has = (r.longest_video_sec ?? 0) > 0;
        return c.op === 'is_true' ? has : !has;
    }
    if (c.field === 'start_date') {
        if (!r.start_date) return false;
        const d = r.start_date.slice(0, 10);
        return (!c.dateFrom || d >= c.dateFrom) && (!c.dateTo || d <= c.dateTo);
    }
    if (c.op === 'between') {
        const n = numberOf(r, c.field);
        if (n === null) return false;
        return (c.min === null || n >= c.min) && (c.max === null || n <= c.max);
    }
    if (c.op === 'any_of') return c.values.some((v) => valueMatch(r, c.field, v));
    if (c.op === 'all_of') return c.values.every((v) => valueMatch(r, c.field, v));
    if (c.op === 'none_of') return !c.values.some((v) => valueMatch(r, c.field, v));
    return false;
}
const filterRows = (rows: Row[], conds: Condition[]) => rows.filter((r) => conds.every((c) => matches(r, c)));

// ---------- describing the plan ("understood as") ----------
const METRIC_LABEL: Record<string, string> = {
    days_running: 'days running', video_seconds: 'video length (seconds)', creative_variants: 'creative variants',
    winner_score: 'winner score', page_likes: 'page likes', start_date: 'start date',
};
const quoteList = (vals: string[], joiner: string) => vals.map((v) => `"${v}"`).join(joiner);
function rangeText(c: Condition, unit: string): string {
    if (c.min !== null && c.max !== null) return c.min === c.max ? `${fmt(c.min)} ${unit}` : `${fmt(c.min)} to ${fmt(c.max)} ${unit}`;
    if (c.min !== null) return `at least ${fmt(c.min)} ${unit}`;
    return `at most ${fmt(c.max!)} ${unit}`;
}
function dateText(c: Condition): string {
    const f = c.dateFrom;
    const t = c.dateTo;
    const d = (s: string) => `${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1].slice(0, 3)} ${s.slice(0, 4)}`;
    if (f && t && f.slice(0, 7) === t.slice(0, 7) && f.endsWith('-01') && Number(t.slice(8, 10)) >= 28) {
        return `started in ${MONTHS[Number(f.slice(5, 7)) - 1]} ${f.slice(0, 4)}`;
    }
    if (f && t) return `started ${d(f)} to ${d(t)}`;
    if (f) return `started on or after ${d(f)}`;
    return `started on or before ${d(t!)}`;
}

export function describeCondition(c: Condition): string {
    const join = c.op === 'all_of' ? ' and ' : ' or ';
    const not = c.op === 'none_of';
    switch (c.field) {
        case 'keyword': return `${not ? 'not ' : ''}mentioning ${quoteList(c.values, join)}`;
        case 'brand': return `${not ? 'not ' : ''}from ${c.values.join(join)}`;
        case 'creator': return `${not ? 'not ' : ''}posted by creator ${c.values.join(join)}`;
        case 'link_domain': return `${not ? 'not ' : ''}linking to ${c.values.join(join)}`;
        case 'cta': return `${not ? 'without' : 'with'} the button ${quoteList(c.values, join)}`;
        case 'platform': return `${not ? 'not ' : ''}shown on ${c.values.map((v) => nice(v).toLowerCase()).join(join)}`;
        case 'offer_type': {
            if (c.values.length === 1 && c.values[0] === 'none') return not ? 'with an offer' : 'with no offer';
            return `${not ? 'without' : 'with'} a ${c.values.map((v) => OFFER_NAME[v] ?? v).join(join)} offer`;
        }
        case 'angle_type': return `${not ? 'without' : 'with'} a ${c.values.map(nice).join(join)} angle`;
        case 'hook_type': return `${not ? 'without' : 'with'} a ${c.values.map(nice).join(join)} hook`;
        case 'format': return `${not ? 'not in' : 'in'} ${c.values.join(join)} format`;
        case 'is_creator_ad': return c.op === 'is_true' ? 'creator ads' : 'non-creator ads';
        case 'has_video': return c.op === 'is_true' ? 'with a video' : 'without a video';
        case 'days_running': return `running ${rangeText(c, 'days')}`;
        case 'video_seconds': return `with a video of ${rangeText(c, 'seconds')}`;
        case 'creative_variants': return `with ${rangeText(c, 'variants')}`;
        case 'winner_score': return `with a winner score of ${rangeText(c, '')}`.trim();
        case 'page_likes': return `from pages with ${rangeText(c, 'likes')}`;
        case 'start_date': return dateText(c);
        default: return '';
    }
}

function scopeText(conds: Condition[]): string {
    if (!conds.length) return 'All ads';
    const parts = conds.map(describeCondition);
    const lead = parts.findIndex((p) => p === 'creator ads' || p === 'non-creator ads');
    if (lead >= 0) {
        const head = parts.splice(lead, 1)[0];
        return `${head[0].toUpperCase()}${head.slice(1)}${parts.length ? `, ${parts.join(', ')}` : ''}`;
    }
    return `Ads ${parts.join(', ')}`;
}
const GROUP_LABEL: Record<string, string> = {
    brand: 'brand', link_domain: 'landing domain', offer_type: 'offer', angle_type: 'angle', hook_type: 'hook type',
    format: 'format', creator_vs_non_creator: 'creator vs non-creator', start_month: 'start month',
};
const STAT_LABEL: Record<string, string> = { count: 'count', average: 'average', median: 'median', min: 'lowest', max: 'highest', sum: 'total' };

export function describePlan(p: Plan): string {
    const scope = scopeText(p.conditions);
    const metric = p.metric ? METRIC_LABEL[p.metric] : '';
    const stats = p.stats.filter((s) => s !== 'count').map((s) => STAT_LABEL[s]).join(' / ');
    const dir = p.sortDirection === 'asc' ? 'lowest first' : 'highest first';
    switch (p.task) {
        case 'list': return `${scope} · list, sorted by ${METRIC_LABEL[p.sortBy ?? 'winner_score']} (${dir})`;
        case 'count': return `${scope} · count`;
        case 'distinct_count': return `${scope} · number of different ${GROUP_LABEL[p.distinctField ?? 'brand'] ?? p.distinctField}s`;
        case 'percentage': return `${scope} · share that are ${p.subsetConditions.map(describeCondition).join(', ')}`;
        case 'stats': return `${scope} · ${stats || 'summary'} of ${metric}`;
        case 'group': return `${scope} · grouped by ${GROUP_LABEL[p.groupBy ?? '']}${metric ? `, ${stats || 'average'} ${metric}` : ', number of ads'} (${p.sortDirection === 'asc' ? 'smallest first' : 'biggest first'})`;
        case 'compare': {
            const groups = p.compareGroups.length ? p.compareGroups.map((g) => g.label).join(' vs ') : 'Creator ads vs other ads';
            return `${p.conditions.length ? `${scope} · ` : ''}${groups}${metric ? `, ${stats || 'average'} ${metric}` : ', number of ads'}`;
        }
    }
}

// ---------- calculations ----------
function stats(values: number[]) {
    const v = [...values].sort((a, b) => a - b);
    if (!v.length) return null;
    const sum = v.reduce((s, x) => s + x, 0);
    const mid = Math.floor(v.length / 2);
    return { count: v.length, sum, average: sum / v.length, median: v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2, min: v[0], max: v[v.length - 1] };
}

function sortRows(rows: Row[], by: string | null, dir: 'asc' | 'desc'): Row[] {
    const key = (r: Row): number | null => (by === 'start_date' ? (r.start_date ? Date.parse(r.start_date) : null) : numberOf(r, by ?? 'winner_score'));
    return [...rows].sort((a, b) => {
        const x = key(a);
        const y = key(b);
        if (x === null && y === null) return a.ad_archive_id.localeCompare(b.ad_archive_id);
        if (x === null) return 1; // missing values always last
        if (y === null) return -1;
        return (dir === 'asc' ? x - y : y - x) || (b.winner_score ?? 0) - (a.winner_score ?? 0) || a.ad_archive_id.localeCompare(b.ad_archive_id);
    });
}

function adLine(a: Row, n: number): string {
    const bits = [`${a.days_running === null ? '?' : fmt(a.days_running)} days`, plural(a.creative_variants ?? 1, 'variant'), `score ${a.winner_score ?? '?'}`];
    if (a.longest_video_sec) bits.push(`${fmt(a.longest_video_sec)}s video`);
    if (a.offer_type && a.offer_type !== 'none') bits.push(`offer: ${OFFER_NAME[a.offer_type] ?? a.offer_type}`);
    const who = `${a.brand_name ?? 'Unknown brand'}${a.creator_name ? ` (via ${a.creator_name})` : ''}`;
    return `${n}. ${who}${a.title ? `: "${a.title}"` : ''} (${bits.join(', ')}) [${n}]${a.hook ? ` Hook: "${a.hook}".` : ''}`;
}

function groupKey(r: Row, by: string): string {
    switch (by) {
        case 'brand': return r.brand_name ?? 'Unknown brand';
        case 'link_domain': return r.link_domain ?? 'no link';
        case 'offer_type': return r.offer_type ?? 'none';
        case 'angle_type': return r.angle_type ?? 'unlabeled';
        case 'hook_type': return r.hook_type ?? 'unlabeled';
        case 'format': return r.format ?? 'unknown';
        case 'creator_vs_non_creator': return r.is_partnership ? 'Creator ads' : 'Other ads';
        case 'start_month': return r.start_date ? r.start_date.slice(0, 7) : 'unknown';
        default: return 'all';
    }
}
const groupName = (by: string, k: string) =>
    by === 'offer_type' ? (k === 'none' ? 'no offer' : OFFER_NAME[k] ?? k)
        : by === 'angle_type' || by === 'hook_type' ? nice(k)
            : by === 'start_month' && /^\d{4}-\d{2}$/.test(k) ? `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` : k;

function statLines(metric: string, values: number[], wanted: string[]): string {
    const s = stats(values);
    if (!s) return `no ${METRIC_LABEL[metric]} values`;
    const show = wanted.length ? wanted : ['average'];
    return show.map((w) => `${STAT_LABEL[w]} ${METRIC_LABEL[metric]} ${fmt(s[w as keyof typeof s] as number)}`).join(', ');
}

// Names asked for that match no brand/creator at all: say so instead of guessing.
function unknownNames(all: Row[], conds: Condition[]): string[] {
    const out: string[] = [];
    for (const c of conds) {
        if ((c.field === 'brand' || c.field === 'creator') && c.op === 'any_of') {
            for (const v of c.values) {
                const col = c.field === 'brand' ? 'brand_name' : 'creator_name';
                if (!all.some((r) => nameMatches(r[col], v))) out.push(v);
            }
        }
    }
    return out;
}

export function runPlan(plan: Plan, all: Row[]): EngineResult {
    const total = all.length;
    const understood = plan.supported ? describePlan(plan) : 'Not something the ad data can answer';
    if (!plan.supported) {
        return { understood, text: UNSUPPORTED_TEXT[plan.unsupportedKind ?? 'other_data'], shown: [], matching: 0, total };
    }

    const allConds = [...plan.conditions, ...plan.subsetConditions, ...plan.compareGroups.flatMap((g) => g.conditions)];
    const missing = unknownNames(all, allConds);
    const missingNote = missing.length ? `No brand or creator called ${missing.map((m) => `"${m}"`).join(' or ')} is in these ${total} ads.` : '';

    const base = filterRows(all, plan.conditions);
    const n = base.length;
    const metric = plan.metric;
    const wanted = plan.stats.filter((s) => s !== 'count');

    if (plan.task === 'compare') {
        const groups = plan.compareGroups.length
            ? plan.compareGroups.map((g) => ({ label: g.label, rows: filterRows(base, g.conditions) }))
            : [
                  { label: 'Creator ads', rows: base.filter((r) => r.is_partnership) },
                  { label: 'Other ads', rows: base.filter((r) => !r.is_partnership) },
              ];
        const shown: Row[] = [];
        const lines = groups.map((g) => {
            const best = sortRows(g.rows, plan.sortBy ?? metric ?? 'winner_score', plan.sortDirection).slice(0, 2);
            const cites = best.map((r) => (shown.push(r), `[${shown.length}]`)).join('');
            const head = `- ${g.label}: ${plural(g.rows.length, 'ad')}${g.rows.length ? ` (${pct(g.rows.length, total)} of all ${total})` : ''}`;
            const m = metric && g.rows.length ? `, ${statLines(metric, g.rows.map((r) => numberOf(r, metric)).filter((x): x is number => x !== null), wanted)}` : '';
            return `${head}${m}. ${cites}`.trim();
        });
        return { understood, text: [missingNote, ...lines].filter(Boolean).join('\n'), shown, matching: n, total };
    }

    if (n === 0) {
        return { understood, text: [missingNote, `None of the ${total} ads match.`].filter(Boolean).join(' '), shown: [], matching: 0, total };
    }

    if (plan.task === 'count') {
        const top = sortRows(base, plan.sortBy, plan.sortDirection).slice(0, Math.min(plan.limit, 5));
        return {
            understood,
            text: [missingNote, `${n} of the ${total} ads (${pct(n, total)}) match.`, top.length < n ? `Examples:` : `The ads:`, ...top.map((a, i) => adLine(a, i + 1))].filter(Boolean).join('\n'),
            shown: top, matching: n, total,
        };
    }

    if (plan.task === 'distinct_count') {
        const field = plan.distinctField ?? 'brand';
        const by = field === 'creator' ? 'creator' : field;
        const counts = new Map<string, number>();
        for (const r of base) {
            const k = by === 'creator' ? r.creator_name : groupKey(r, by);
            if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
        const label = `${GROUP_LABEL[by] ?? by}${counts.size === 1 ? '' : 's'}`;
        return {
            understood,
            text: [missingNote, `${counts.size} different ${label} among ${n === total ? `all ${total} ads` : `${n} matching ads (of ${total})`}.`,
                `Most ads: ${top.map(([k, c]) => `${groupName(by, k)} (${c})`).join(', ')}.`].filter(Boolean).join('\n'),
            shown: [], matching: n, total,
        };
    }

    if (plan.task === 'percentage') {
        const part = filterRows(base, plan.subsetConditions);
        const top = sortRows(part, plan.sortBy, plan.sortDirection).slice(0, Math.min(plan.limit, 5));
        const baseText = plan.conditions.length ? `${scopeText(plan.conditions)} (${n} of the ${total} ads)` : `all ${total} ads`;
        return {
            understood,
            text: [missingNote, `${pct(part.length, n)} (${part.length} of ${n}).`, `Out of: ${baseText}.`, `Counted: ${scopeText(plan.subsetConditions)}.`,
                ...(top.length ? ['Examples:', ...top.map((a, i) => adLine(a, i + 1))] : [])].filter(Boolean).join('\n'),
            shown: top, matching: part.length, total,
        };
    }

    if (plan.task === 'stats') {
        const m = metric!;
        const withValue = base.filter((r) => numberOf(r, m) !== null);
        const s = stats(withValue.map((r) => numberOf(r, m)!));
        if (!s) return { understood, text: `None of the matching ads have a ${METRIC_LABEL[m]} value.`, shown: [], matching: n, total };
        const want = wanted.length ? wanted : ['average', 'median', 'min', 'max'];
        const shown: Row[] = [];
        const lines = want.map((w) => {
            const v = s[w as keyof typeof s] as number;
            if (w === 'min' || w === 'max') {
                const hits = sortRows(withValue.filter((r) => numberOf(r, m) === v), 'winner_score', 'desc');
                const cites = hits.slice(0, 3).map((r) => (shown.push(r), `[${shown.length}]`)).join('');
                return `${STAT_LABEL[w][0].toUpperCase()}${STAT_LABEL[w].slice(1)} ${METRIC_LABEL[m]}: ${fmt(v)} (${plural(hits.length, 'ad')}) ${cites}`.trim();
            }
            return `${STAT_LABEL[w][0].toUpperCase()}${STAT_LABEL[w].slice(1)} ${METRIC_LABEL[m]}: ${fmt(v)}`;
        });
        const scope = `Across ${s.count} ad${s.count === 1 ? '' : 's'}${s.count < total ? ` (of ${total})` : ''}${s.count < n ? `; ${n - s.count} matching ads have no ${METRIC_LABEL[m]} value` : ''}.`;
        return { understood, text: [missingNote, ...lines, scope].filter(Boolean).join('\n'), shown, matching: n, total };
    }

    if (plan.task === 'group') {
        const by = plan.groupBy!;
        const groups = new Map<string, Row[]>();
        for (const r of base) {
            const k = groupKey(r, by);
            groups.set(k, [...(groups.get(k) ?? []), r]);
        }
        const metricValue = (rows: Row[]) => {
            if (!metric) return rows.length;
            const s = stats(rows.map((r) => numberOf(r, metric)).filter((x): x is number => x !== null));
            const w = wanted[0] ?? 'average';
            return s ? (s[w as keyof typeof s] as number) : -Infinity;
        };
        const sorted = [...groups.entries()].sort((a, b) => {
            const d = metricValue(b[1]) - metricValue(a[1]);
            return (plan.sortDirection === 'asc' ? -d : d) || b[1].length - a[1].length || a[0].localeCompare(b[0]);
        });
        const show = sorted.slice(0, Math.max(plan.limit, 5));
        const shown: Row[] = [];
        const lines = show.map(([k, rows], i) => {
            const best = sortRows(rows, 'winner_score', 'desc')[0];
            shown.push(best);
            const m = metric ? `, ${statLines(metric, rows.map((r) => numberOf(r, metric)).filter((x): x is number => x !== null), wanted)}` : '';
            return `${i + 1}. ${groupName(by, k)}: ${plural(rows.length, 'ad')} (${pct(rows.length, n)})${m} [${shown.length}]`;
        });
        const extra: string[] = [];
        if (!metric && plan.sortDirection === 'desc' && by === 'offer_type' && sorted[0]?.[0] === 'none') {
            const real = sorted.find(([k]) => k !== 'none');
            if (real) extra.push(`Most common actual offer: ${groupName(by, real[0])} (${plural(real[1].length, 'ad')}).`);
        }
        return {
            understood,
            text: [missingNote, `${n} of the ${total} ads, in ${plural(groups.size, 'group')} by ${GROUP_LABEL[by]}:`, ...lines,
                ...(sorted.length > show.length ? [`…and ${sorted.length - show.length} more.`] : []), ...extra].filter(Boolean).join('\n'),
            shown, matching: n, total,
        };
    }

    // list
    const ordered = sortRows(base, plan.sortBy ?? 'winner_score', plan.sortDirection);
    const shown = ordered.slice(0, plan.limit);
    const dir = plan.sortDirection === 'asc' ? 'lowest first' : 'highest first';
    const head = n < total ? `${n} of the ${total} ads match.` : `All ${total} ads.`;
    const showing = shown.length < n ? `Showing ${shown.length} of ${n}, sorted by ${METRIC_LABEL[plan.sortBy ?? 'winner_score']} (${dir}):` : `Sorted by ${METRIC_LABEL[plan.sortBy ?? 'winner_score']} (${dir}):`;
    return { understood, text: [missingNote, head, showing, ...shown.map((a, i) => adLine(a, i + 1))].filter(Boolean).join('\n'), shown, matching: n, total };
}

export const COLLECTED_LABEL = `${Number(COLLECTED_ON.slice(8, 10))} ${MONTHS[Number(COLLECTED_ON.slice(5, 7)) - 1].slice(0, 3)} ${COLLECTED_ON.slice(0, 4)}`;
