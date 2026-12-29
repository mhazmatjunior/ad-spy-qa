// Runs test questions against the app. The correct answers come from tests/*.json, which are built from the
// raw ads export by tests/make_expected.py (Python, separate from the app's code).
// Run:   npm run test-questions -- https://ad-spy-qa.vercel.app                 (all 40 in tests/tests40.json)
//        npm run test-questions -- https://ad-spy-qa.vercel.app 1-15            (a batch)
//        npm run test-questions -- https://ad-spy-qa.vercel.app 1-10 tests/blind10.json
// Each NEW question uses 1 Groq request (100/day on the free plan). Repeats use the saved plan (free).
// Groq's free plan also allows only 8,000 tokens a minute (about 2 questions), so the runner waits
// WAIT_SECONDS (default 30) after each new question, and if the AI is busy it waits 60s and tries once more.
import { readFileSync } from 'node:fs';

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const range = process.argv[3] && /^\d+(-\d+)?$/.test(process.argv[3]) ? process.argv[3] : null;
const file = process.argv.find((a) => a.endsWith('.json')) || 'tests/tests40.json';
const { TEST_TOKEN } = process.env;
const WAIT = Number(process.env.WAIT_SECONDS ?? 30) * 1000;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function ask(q) {
    const res = await fetch(`${BASE}/api/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(TEST_TOKEN ? { 'x-test-token': TEST_TOKEN } : {}) },
        body: JSON.stringify({ question: q }),
    });
    const r = await res.json();
    if (!res.ok) throw Object.assign(new Error(r.error ?? `HTTP ${res.status}`), { busy: res.status === 503 && /unavailable/i.test(r.error ?? '') });
    return r;
}
if (!TEST_TOKEN) console.log('Warning: no TEST_TOKEN in .env.local, so normal limits apply.');

const { tests, total } = JSON.parse(readFileSync(file, 'utf8'));
const [from, to] = range ? range.split('-').map(Number) : [1, tests.length];
const todo = tests.filter((t) => t.n >= from && t.n <= (to ?? from));

function check(t, r) {
    const ids = (r.ads ?? []).map((a) => a.id);
    const problems = [];
    if (t.refuse) {
        if (ids.length) problems.push('should refuse, but showed ads');
        if (new RegExp(`\\d+ of the ${total} ads`).test(r.answer)) problems.push('should refuse, but gave a count');
        return problems;
    }
    for (const s of t.contains ?? []) if (!r.answer.includes(s)) problems.push(`answer should contain "${s}"`);
    // blind tests: key numbers that must appear (commas ignored, not part of a longer number)
    // ignore list numbers ("5. Brand") and citations ("[5]"), so a small expected number can't match them by accident
    const plain = r.answer.replace(/(\d),(\d{3})/g, '$1$2').replace(/^\s*\d+\.\s/gm, '').replace(/\[\d+\]/g, '');
    for (const num of t.expectNumbers ?? []) {
        const re = new RegExp(`(?<![\\d.])${String(num).replace('.', '\\.')}(?![\\d]|\\.\\d)`);
        if (!re.test(plain)) problems.push(`answer should contain the number ${num}`);
    }
    if (t.allowedIds) {
        const allowed = new Set(t.allowedIds);
        const bad = ids.filter((id) => !allowed.has(id));
        if (bad.length) problems.push(`${bad.length} ad(s) shown that don't match (e.g. ${bad[0]})`);
    }
    if (t.firstIn && !t.firstIn.includes(ids[0])) problems.push(`the first ad shown should be one of: ${t.firstIn.slice(0, 3).join(', ')}`);
    return problems;
}

let passed = 0;
const failed = [];
for (const t of todo) {
    const started = Date.now();
    let r;
    try {
        try {
            r = await ask(t.q);
        } catch (e) {
            if (!e.busy) throw e;
            console.log(`\n${t.n}. (AI busy, waiting 60s and trying once more)`);
            await sleep(60_000);
            r = await ask(t.q);
        }
    } catch (e) {
        console.log(`\n${t.n}. ❌ ${t.q}\n   request failed: ${e.message}`);
        failed.push(t.n);
        if (t !== todo.at(-1)) await sleep(WAIT);
        continue;
    }
    const problems = check(t, r);
    if (!problems.length) passed++;
    else failed.push(t.n);
    console.log(`\n${t.n}. ${problems.length ? '❌' : '✅'} ${t.q}  (${((Date.now() - started) / 1000).toFixed(1)}s${r.savedPlan ? ', saved plan' : ''})`);
    if (r.understood === undefined) console.log('   ⚠ This answer has no "Understood as" line: the live site is still running the OLD code.');
    else console.log(`   Understood as: ${r.understood}`);
    console.log(r.answer.split('\n').map((l) => `   ${l}`).join('\n'));
    for (const p of problems) console.log(`   ⚠ ${p}`);
    if (problems.length && r.plan) console.log(`   plan: ${JSON.stringify(r.plan)}`);
    if (!r.savedPlan && t !== todo.at(-1)) await sleep(WAIT);
}
console.log(`\n${passed} / ${todo.length} passed.${failed.length ? ` Failed: ${failed.join(', ')}` : ''}`);
