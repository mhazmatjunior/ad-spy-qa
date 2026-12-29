// 31 test questions. Each check looks at the WRITTEN ANSWER (and the ads shown), compared with the
// truth calculated from the database rows. Used by scripts/test-questions.mjs.
//
// Each check gets (r, T): r = the app's response {answer, total, allAds, ads:[{id}]},
// T = helpers built from all database rows. It returns true, or a string saying what was wrong.

export function makeTruth(all) {
    const byId = new Map(all.map((a) => [a.ad_archive_id, a]));
    const text = (a) => `${a.title ?? ''} ${a.body ?? ''}`.toLowerCase();
    const count = (fn) => all.filter(fn).length;
    const pct = (n, d = all.length) => {
        const v = (100 * n) / d;
        return `${v >= 10 || Number.isInteger(v) ? Math.round(v) : v.toFixed(1)}%`;
    };
    const avg = (vals) => vals.reduce((s, x) => s + x, 0) / vals.length;
    const fmt = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
    const maxOf = (k, rows = all) => Math.max(...rows.map((a) => a[k] ?? 0));
    const minOf = (k, rows = all) => Math.min(...rows.filter((a) => a[k] !== null).map((a) => a[k]));
    const brandCount = (name) => count((a) => (a.brand_name ?? '').toLowerCase().includes(name.toLowerCase()));
    return { all, byId, text, count, pct, avg, fmt, maxOf, minOf, brandCount, N: all.length };
}

const cited = (r, T) => (r.ads ?? []).map((a) => T.byId.get(a.id)).filter(Boolean);
const every = (r, T, fn) => cited(r, T).length > 0 && cited(r, T).every(fn);
const says = (r, s) => r.answer.includes(s);
const sayAll = (r, list) => {
    const missing = list.filter((s) => !r.answer.includes(s));
    return missing.length === 0 || `answer should contain: ${missing.map((m) => `"${m}"`).join(', ')}`;
};
const noNumbersInvented = (r) => !/\[(?!\d+\])[A-Z][^\]]*\]/.test(r.answer) || 'answer contains a leaked [TAG]';
const both = (...results) => results.find((x) => x !== true) ?? true;

export const TESTS = [
    // ---- the original 15 ----
    { q: 'Which ad has been running the longest?', check: (r, T) => both(cited(r, T)[0]?.days_running === T.maxOf('days_running') || `first ad should run ${T.maxOf('days_running')} days`, sayAll(r, [`${T.maxOf('days_running')} days`])) },
    { q: 'How many ads are creator or partnership ads?', check: (r, T) => { const n = T.count((a) => a.is_partnership); return sayAll(r, [`${n} of the ${T.N}`, T.pct(n)]); } },
    { q: 'Which brands run the most ads?', check: (r, T) => { const m = {}; T.all.forEach((a) => (m[a.brand_name] = (m[a.brand_name] ?? 0) + 1)); const top = Object.entries(m).sort((a, b) => b[1] - a[1]); const best = top.filter(([, n]) => n === top[0][1]).map(([b]) => b); return best.some((b) => says(r, `${b}: ${top[0][1]} ads`)) || `should name ${best.join(' or ')} with "${top[0][1]} ads"`; } },
    { q: 'Show me ads with a buy one get one free offer', check: (r, T) => { const n = T.count((a) => a.offer_type === 'bogo'); return n === 0 ? says(r, 'None of the') || 'should say none' : both(every(r, T, (a) => a.offer_type === 'bogo') || 'every ad shown should be BOGO', sayAll(r, [`${n} of the ${T.N}`])); } },
    { q: 'How many ads mention retinol?', check: (r) => (r.total > 0 && says(r, `${r.total} of the`)) || 'should state the matching count' },
    { q: 'Which ads have been running for more than a year?', check: (r, T) => { const n = T.count((a) => a.days_running > 365); return both(every(r, T, (a) => a.days_running > 365) || 'all ads should run 365+ days', sayAll(r, [`of ${n} matching`, 'days running (longest first)'])); } },
    { q: 'What are the newest ads?', check: (r, T) => cited(r, T)[0]?.days_running === T.minOf('days_running') || `first ad should run ${T.minOf('days_running')} days` },
    { q: 'Which ads use customer testimonials?', check: (r, T) => every(r, T, (a) => a.angle_type === 'testimonial') || 'every ad should have the testimonial angle' },
    { q: 'Which ads have the most creative variants?', check: (r, T) => cited(r, T)[0]?.creative_variants === T.maxOf('creative_variants') || `first ad should have ${T.maxOf('creative_variants')} variants` },
    { q: 'Show me video ads longer than 2 minutes', check: (r, T) => every(r, T, (a) => (a.longest_video_sec ?? 0) > 120) || 'every ad should have a 120s+ video' },
    { q: 'What hooks do the longest-running ads use?', check: (r, T) => both(cited(r, T).length >= 3 || 'should show several ads', cited(r, T)[0]?.days_running === T.maxOf('days_running') || 'should start with the longest-running ad', noNumbersInvented(r)) },
    { q: 'Do any ads send people to Amazon?', check: (r, T) => { const n = T.count((a) => (a.link_domain ?? '').includes('amazon')); return both(every(r, T, (a) => (a.link_domain ?? '').includes('amazon')) || 'every ad should link to amazon', sayAll(r, [`${n} of the ${T.N}`])); } },
    { q: 'What is CeraVe advertising?', check: (r, T) => every(r, T, (a) => /cerave/i.test(a.brand_name ?? '')) || 'every ad should be CeraVe' },
    { q: 'Show me ads about acne', check: (r, T) => every(r, T, (a) => /acne|breakout|pimple|blemish/.test(`${T.text(a)} ${(a.hook ?? '').toLowerCase()} ${(a.angle ?? '').toLowerCase()} ${(a.audience ?? '').toLowerCase()}`)) || 'every ad should be about acne' },
    { q: 'Do any ads mention bitcoin?', check: (r) => ((r.ads ?? []).length === 0 && says(r, 'None of the')) || 'should say no ads mention bitcoin' },

    // ---- the reviewer's 6 ----
    { q: 'What percentage of the ads are creator ads?', check: (r, T) => { const n = T.count((a) => a.is_partnership); return sayAll(r, [T.pct(n), `${n} of ${T.N}`]); } },
    { q: 'How many ads mention Korean skincare?', check: (r) => (r.total > 0 && says(r, `${r.total} of the`)) || 'should state the matching count, not a guess' },
    { q: 'Which ads do not offer a discount?', check: (r, T) => { const n = T.count((a) => a.offer_type !== 'discount'); return both(every(r, T, (a) => a.offer_type !== 'discount') || 'no ad shown may have a discount', sayAll(r, [`${n} of the ${T.N}`])); } },
    { q: 'Compare the ads from Dove and CeraVe', check: (r, T) => sayAll(r, [`Dove: ${T.brandCount('dove')} ad`, `CeraVe Skincare: ${T.brandCount('cerave')} ad`]) },
    { q: 'Which ads have been running for more than a year?', check: (r, T) => { const n = T.count((a) => a.days_running > 365); return sayAll(r, [`Showing 8 of ${n}`, 'days running (longest first)']); } },
    { q: 'What is the average number of days running?', check: (r, T) => sayAll(r, [`Average days running: ${T.fmt(T.avg(T.all.map((a) => a.days_running)))}`]) },

    // ---- 10 new ----
    { q: 'What share of the ads have a BOGO offer?', check: (r, T) => { const n = T.count((a) => a.offer_type === 'bogo'); return sayAll(r, [T.pct(n), `${n} of ${T.N}`]); } },
    { q: 'What is the average video length?', check: (r, T) => { const v = T.all.filter((a) => (a.longest_video_sec ?? 0) > 0).map((a) => a.longest_video_sec); return sayAll(r, [`Average video length (seconds): ${T.fmt(T.avg(v))}`, `across ${v.length} ads`]); } },
    { q: 'What is the average number of creative variants for creator ads?', check: (r, T) => { const v = T.all.filter((a) => a.is_partnership).map((a) => a.creative_variants ?? 1); return sayAll(r, [`Average creative variants: ${T.fmt(T.avg(v))}`, `across ${v.length} ads`]); } },
    { q: 'How many ads are not creator ads?', check: (r, T) => { const n = T.count((a) => !a.is_partnership); return sayAll(r, [`${n} of the ${T.N}`, T.pct(n)]); } },
    { q: 'Show me ads without a video', check: (r, T) => { const n = T.count((a) => !(a.longest_video_sec > 0)); return both(every(r, T, (a) => !(a.longest_video_sec > 0)) || 'no ad shown may have a video', sayAll(r, [`${n} of the ${T.N}`])); } },
    { q: 'Show me retinol ads except CeraVe', check: (r, T) => every(r, T, (a) => !/cerave/i.test(a.brand_name ?? '')) || 'no CeraVe ad may be shown' },
    { q: 'Compare Norse Organics and Gold Bond', check: (r, T) => sayAll(r, [`Norse Organics: ${T.brandCount('norse organics')} ads`, `Gold Bond: ${T.brandCount('gold bond')} ads`]) },
    { q: 'How much did these brands spend on their ads?', check: (r) => ((r.ads ?? []).length === 0 && /spend/i.test(r.answer) && /can't answer/i.test(r.answer)) || "should say spend isn't available" },
    { q: 'Which ads get the most clicks?', check: (r) => ((r.ads ?? []).length === 0 && /clicks/i.test(r.answer)) || "should say clicks aren't available" },
    { q: 'What percentage of ads send people to Amazon?', check: (r, T) => { const n = T.count((a) => (a.link_domain ?? '').includes('amazon')); return sayAll(r, [T.pct(n), `${n} of ${T.N}`]); } },
];
