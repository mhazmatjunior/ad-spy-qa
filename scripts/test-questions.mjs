// Runs 15 test questions against the app and checks each answer against the database.
// Run against your PC:      npm run test-questions -- http://localhost:3000
// Run against the live app:  npm run test-questions -- https://your-app.vercel.app
// Needs TEST_TOKEN in .env.local to be the same as on the server (it skips the per-visitor limit and saved answers).
// Uses 15 of Groq's 100 requests per day. Add question numbers to run only some: ... -- <url> 3 7 12
import { createClient } from '@supabase/supabase-js';

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, TEST_TOKEN } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error('Missing Supabase settings in .env.local');
    process.exit(1);
}
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

// The truth, straight from the database.
const { data: all, error } = await db
    .from('ads')
    .select('ad_archive_id, brand_name, creator_name, is_partnership, days_running, creative_variants, winner_score, title, body, link_domain, longest_video_sec, offer_type, angle_type, hook_type, hook, format')
    .limit(5000);
if (error) throw new Error(error.message);
const byId = new Map(all.map((a) => [a.ad_archive_id, a]));
const text = (a) => `${a.title ?? ''} ${a.body ?? ''} ${a.hook ?? ''}`.toLowerCase();
const maxOf = (k) => Math.max(...all.map((a) => a[k] ?? 0));
const minOf = (k) => Math.min(...all.filter((a) => a[k] !== null).map((a) => a[k]));
const countWhere = (fn) => all.filter(fn).length;
const hasNumber = (answer, n) => new RegExp(`(^|[^\\d,])${n.toLocaleString('en-US').replace(',', ',?')}([^\\d]|$)`).test(answer);
const brandCounts = Object.entries(all.reduce((m, a) => ((m[a.brand_name] = (m[a.brand_name] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);

const cited = (r) => (r.ads ?? []).map((a) => byId.get(a.id)).filter(Boolean);
const every = (r, fn) => cited(r).length > 0 && cited(r).every(fn);

const TESTS = [
    {
        q: 'Which ad has been running the longest?',
        check: (r) => cited(r)[0]?.days_running === maxOf('days_running') || `first ad should run ${maxOf('days_running')} days`,
    },
    {
        q: 'How many ads are creator or partnership ads?',
        check: (r) => hasNumber(r.answer, countWhere((a) => a.is_partnership)) || `answer should say ${countWhere((a) => a.is_partnership)}`,
    },
    {
        q: 'Which brands run the most ads?',
        check: (r) => {
            const top = brandCounts.filter(([, n]) => n === brandCounts[0][1]).map(([b]) => b);
            return top.some((b) => r.answer.includes(b)) || `should name ${top.join(' or ')} (${brandCounts[0][1]} ads)`;
        },
    },
    {
        q: 'Show me ads with a buy one get one free offer',
        check: (r) =>
            countWhere((a) => a.offer_type === 'bogo') === 0
                ? r.total === 0 || 'no BOGO ads exist, should say none'
                : every(r, (a) => a.offer_type === 'bogo') || 'every ad shown should be a BOGO offer',
    },
    {
        q: 'How many ads mention retinol?',
        check: (r) => {
            const n = countWhere((a) => /retinol/.test(text(a)));
            return Math.abs((r.total ?? -1) - n) <= 2 || `database has about ${n} retinol ads, app said total ${r.total}`;
        },
    },
    {
        q: 'Which ads have been running for more than a year?',
        check: (r) => (every(r, (a) => a.days_running >= 365) && r.total === countWhere((a) => a.days_running >= 365)) || 'all ads 365+ days and the right total',
    },
    {
        q: 'What are the newest ads?',
        check: (r) => cited(r)[0]?.days_running === minOf('days_running') || `first ad should run ${minOf('days_running')} days`,
    },
    {
        q: 'Which ads use customer testimonials?',
        check: (r) => every(r, (a) => a.angle_type === 'testimonial' || a.hook_type === 'social_proof') || 'every ad should be testimonial / social proof',
    },
    {
        q: 'Which ads have the most creative variants?',
        check: (r) => cited(r)[0]?.creative_variants === maxOf('creative_variants') || `first ad should have ${maxOf('creative_variants')} variants`,
    },
    {
        q: 'Show me video ads longer than 2 minutes',
        check: (r) => every(r, (a) => (a.longest_video_sec ?? 0) >= 120) || 'every ad should have a video of 120s+',
    },
    {
        q: 'What hooks do the longest-running ads use?',
        check: (r) => (cited(r).length >= 3 && /\[\d+\]/.test(r.answer)) || 'should cite several ads',
    },
    {
        q: 'Do any ads send people to Amazon?',
        check: (r) => every(r, (a) => (a.link_domain ?? '').includes('amazon')) || 'every ad shown should link to amazon',
    },
    {
        q: 'What is CeraVe advertising?',
        check: (r) => every(r, (a) => /cerave/i.test(`${a.brand_name} ${a.creator_name}`)) || 'every ad shown should be CeraVe',
    },
    {
        q: 'Show me ads about acne',
        check: (r) => every(r, (a) => /acne|breakout|pimple|blemish/.test(text(a))) || 'every ad shown should be about acne',
    },
    {
        q: 'Do any ads mention bitcoin?',
        check: (r) => (r.total === 0 && (r.ads ?? []).length === 0) || 'should say no ads mention bitcoin',
    },
];

const only = process.argv.slice(3).map(Number).filter(Boolean);
let passed = 0;
let ran = 0;
for (const [i, t] of TESTS.entries()) {
    if (only.length && !only.includes(i + 1)) continue;
    ran++;
    const started = Date.now();
    let r;
    try {
        const res = await fetch(`${BASE}/api/ask`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(TEST_TOKEN ? { 'x-test-token': TEST_TOKEN } : {}) },
            body: JSON.stringify({ question: t.q }),
        });
        r = await res.json();
        if (!res.ok) throw new Error(r.error ?? `HTTP ${res.status}`);
    } catch (e) {
        console.log(`\n${i + 1}. ❌ ${t.q}\n   request failed: ${e.message}`);
        continue;
    }
    const verdict = t.check(r);
    const ok = verdict === true;
    if (ok) passed++;
    console.log(`\n${i + 1}. ${ok ? '✅' : '❌'} ${t.q}  (${((Date.now() - started) / 1000).toFixed(1)}s, total ${r.total})`);
    console.log(`   ${r.answer.replace(/\s+/g, ' ').slice(0, 300)}${r.aiUsed === false ? '   (plain answer: AI limit reached)' : ''}`);
    if (!ok) console.log(`   expected: ${verdict}`);
}
console.log(`\n${passed} / ${ran} passed.`);
