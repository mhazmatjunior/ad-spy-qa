// Runs the 31 test questions (scripts/test-cases.mjs) against the app and checks each WRITTEN ANSWER
// against the truth calculated from the database.
// Run against the live app:  npm run test-questions -- https://ad-spy-qa.vercel.app
// Run only some:             npm run test-questions -- https://ad-spy-qa.vercel.app 16 17 18
// Needs TEST_TOKEN in .env.local to match the one on Vercel (it skips the per-visitor limit and saved answers).
// Only pattern questions use the AI (a few Groq requests per full run).
import { createClient } from '@supabase/supabase-js';
import { TESTS, makeTruth } from './test-cases.mjs';

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const only = process.argv.slice(3).map(Number).filter(Boolean);
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, TEST_TOKEN } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error('Missing Supabase settings in .env.local');
    process.exit(1);
}
if (!TEST_TOKEN) console.log('Warning: no TEST_TOKEN in .env.local, so the per-visitor limit (10) applies.');

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data: all, error } = await db.from('ads').select('*').limit(10000);
if (error) throw new Error(error.message);
const T = makeTruth(all);

let passed = 0;
let ran = 0;
const failures = [];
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
        failures.push(i + 1);
        continue;
    }
    let verdict;
    try {
        verdict = t.check(r, T);
    } catch (e) {
        verdict = `check crashed: ${e.message}`;
    }
    const ok = verdict === true;
    if (ok) passed++;
    else failures.push(i + 1);
    console.log(`\n${i + 1}. ${ok ? '✅' : '❌'} ${t.q}  (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    console.log(r.answer.split('\n').map((l) => `   ${l}`).join('\n'));
    if (!ok) console.log(`   ⚠ expected: ${verdict}`);
}
console.log(`\n${passed} / ${ran} passed.${failures.length ? ` Failed: ${failures.join(', ')}` : ''}`);
