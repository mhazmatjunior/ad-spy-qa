// Adds AI labels (hook, angle, offer, audience, why it works) to ads that don't have them yet.
// Run: npm run label-ads                                  (all unlabeled ads, best ads first)
//      npm run label-ads -- 60                            (only the next 60)
//      npm run label-ads -- --relabel "Shippsy,GloMelanin" (label these brands' ads again)
//      npm run label-ads -- --check-hooks                 (find hooks not taken from the ad's own text, relabel them)
//
// Built for Groq's free limits (100 requests/day, 10/minute, 8,000 tokens/minute, shared with your other projects):
// - 10 ads per request, so all 300 ads take about 30 requests.
// - Every batch is saved right away, and only unlabeled ads are picked, so nothing is labeled twice.
// - On a 429 it waits as long as Groq says. If the DAILY limit is used up, it stops and tells you when to run it again.
import { createClient } from '@supabase/supabase-js';

const HOOK_TYPES = ['question', 'bold_claim', 'problem', 'story', 'social_proof', 'offer', 'curiosity', 'other'];
const ANGLE_TYPES = ['problem_solution', 'testimonial', 'founder_story', 'ingredient_science', 'before_after', 'offer_led', 'contrarian', 'lifestyle', 'education', 'other'];
const OFFER_TYPES = ['discount', 'bogo', 'free_gift', 'free_shipping', 'trial', 'bundle', 'guarantee', 'none'];

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GROQ_API_KEY } = process.env;
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const BATCH = Math.min(15, Math.max(1, Number(process.env.LABEL_BATCH) || 10));
const TOKENS_PER_MINUTE = 8000;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !GROQ_API_KEY) {
    console.error('Missing SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or GROQ_API_KEY in .env.local');
    process.exit(1);
}
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const args = process.argv.slice(2);
const relabelArg = args.includes('--relabel') ? args[args.indexOf('--relabel') + 1] ?? '' : '';
const checkHooks = args.includes('--check-hooks');
const max = Number(args.find((a) => /^\d+$/.test(a))) || 100000;

const SYSTEM = `You label Facebook/Instagram ads for a marketing research tool.
For EACH ad, return labels using ONLY these allowed values:
- hook_type: ${HOOK_TYPES.join(', ')}
- angle_type: ${ANGLE_TYPES.join(', ')}
- offer_type: ${OFFER_TYPES.join(', ')} ("none" if the ad has no deal, freebie, trial, bundle or guarantee)
Also write (short!):
- hook: the opening words that grab attention, COPIED from THAT ad's own headline or text (max 12 words). Never use words from another ad.
- angle: the main persuasion angle (max 12 words)
- offer: the exact offer in a few words, or null if offer_type is "none"
- audience: who it targets (max 8 words)
- why_it_works: one sentence (max 20 words)
Only use what is in the ad. Don't invent offers.
An offer is a deal on the product: a price cut, a free product or gift with purchase, free shipping, a trial, a bundle or a guarantee.
A free account, free sign-up, free app, free download, free quiz or free consultation is NOT an offer ("none").
Return ONLY JSON: {"labels":[{"id":"<ad id>","hook_type":"","hook":"","angle_type":"","angle":"","offer_type":"","offer":null,"audience":"","why_it_works":""}]}`;

const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

// Groq durations look like "7.66s", "2m59.56s" or "1h2m3s".
function seconds(v) {
    if (!v) return null;
    if (/^\d+(\.\d+)?$/.test(v)) return Number(v);
    let total = 0;
    for (const [, n, unit] of v.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
        total += Number(n) * (unit === 'h' ? 3600 : unit === 'm' ? 60 : unit === 's' ? 1 : 0.001);
    }
    return total || null;
}

const estimateTokens = (text, maxOut) => Math.ceil(text.length / 3.5) + maxOut;
let tokensLeft = TOKENS_PER_MINUTE;
let tokensResetAt = 0;

async function groq(user, maxTokens) {
    // Wait before sending if this request wouldn't fit in what's left of this minute's tokens.
    const need = estimateTokens(SYSTEM + user, maxTokens);
    if (need > tokensLeft && Date.now() < tokensResetAt) {
        const wait = Math.ceil((tokensResetAt - Date.now()) / 1000) + 1;
        console.log(`  Waiting ${wait}s for the per-minute token limit...`);
        await sleep(wait);
    }

    for (let attempt = 1; attempt <= 6; attempt++) {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: MODEL,
                temperature: 0.1,
                max_tokens: maxTokens,
                reasoning_effort: 'low',
                response_format: { type: 'json_object' },
                messages: [
                    { role: 'system', content: SYSTEM },
                    { role: 'user', content: user },
                ],
            }),
        });

        const remTokens = Number(res.headers.get('x-ratelimit-remaining-tokens'));
        const resetTokens = seconds(res.headers.get('x-ratelimit-reset-tokens'));
        if (Number.isFinite(remTokens)) tokensLeft = remTokens;
        if (resetTokens) tokensResetAt = Date.now() + resetTokens * 1000;

        if (res.status === 429) {
            const wait = Number(res.headers.get('retry-after')) || 15 * attempt;
            const remRequests = Number(res.headers.get('x-ratelimit-remaining-requests'));
            if (remRequests === 0 || wait > 120) {
                const reset = seconds(res.headers.get('x-ratelimit-reset-requests'));
                const when = reset ? `in about ${Math.ceil(reset / 60)} minutes` : 'later (daily limit)';
                console.log(`\nGroq's daily request limit is used up. Everything so far is saved. Run this again ${when}.`);
                return 'DAILY_LIMIT';
            }
            console.log(`  Groq rate limit, waiting ${wait}s...`);
            await sleep(wait);
            continue;
        }
        if (res.status >= 500) {
            await sleep(3 * attempt);
            continue;
        }
        if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 300)}`);
        const data = await res.json();
        const text = data.choices?.[0]?.message?.content ?? '';
        const m = text.match(/\{[\s\S]*\}/);
        if (!m) return null;
        try {
            return JSON.parse(m[0]);
        } catch {
            return null;
        }
    }
    throw new Error('Groq kept rate limiting. Wait a few minutes and run the script again.');
}

const pick = (list, v, fallback) => (list.includes(v) ? v : fallback);

// A hook is valid only if (almost) all of its words appear in THIS ad's own text.
const words = (t) => (t ?? '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length >= 3);
function hookIsFromAd(hook, ad) {
    if (!hook) return true;
    const own = new Set(words(`${ad.title ?? ''} ${ad.body ?? ''} ${ad.cta_text ?? ''}`));
    const hw = words(hook);
    if (!hw.length) return true;
    return hw.filter((w) => own.has(w)).length / hw.length >= 0.8;
}
const short = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

if (relabelArg) {
    const names = relabelArg.split(',').map((n) => n.trim()).filter(Boolean);
    for (const name of names) {
        const { data, error } = await db
            .from('ads')
            .update({ labeled_at: null })
            .ilike('brand_name', name.replace(/[%_]/g, ' '))
            .select('ad_archive_id');
        if (error) throw new Error(error.message);
        console.log(`${name}: ${data.length} ad(s) will be labeled again`);
    }
}
if (checkHooks) {
    const { data, error } = await db.from('ads').select('ad_archive_id, brand_name, title, body, cta_text, hook').not('hook', 'is', null).limit(10000);
    if (error) throw new Error(error.message);
    const bad = data.filter((a) => !hookIsFromAd(a.hook, a));
    for (const a of bad) {
        console.log(`  hook not in its own ad: ${a.brand_name}: "${a.hook}"`);
        await db.from('ads').update({ labeled_at: null }).eq('ad_archive_id', a.ad_archive_id);
    }
    console.log(`${bad.length} ad(s) with a hook that isn't in their own text will be labeled again`);
}

let done = 0;
let defaults = 0;
let hooksDropped = 0;
const singleRetry = new Set(); // ads whose hook failed in a batch: retried alone once
let skipRetry = new Set(); // ads the AI skipped once: retry them alone at the end of this run
while (done < max) {
    const { data: ads, error } = await db
        .from('ads')
        .select('ad_archive_id, brand_name, creator_name, title, body, cta_text, link_domain, format, longest_video_sec')
        .is('labeled_at', null)
        .order('winner_score', { ascending: false, nullsFirst: false })
        .order('ad_archive_id')
        .limit(Math.min(BATCH, max - done));
    if (error) throw new Error(error.message);
    if (!ads || ads.length === 0) break;
    // An ad whose hook failed the check goes alone, so other ads' text can't mix into it.
    const retryOne = ads.find((a) => singleRetry.has(a.ad_archive_id));
    if (retryOne) ads.splice(0, ads.length, retryOne);

    const user = ads
        .map(
            (a) =>
                `AD id=${a.ad_archive_id} | brand: ${a.brand_name ?? '-'}${a.creator_name ? ` (via creator ${a.creator_name})` : ''} | ` +
                `${a.format ?? '-'}${a.longest_video_sec ? ` ${a.longest_video_sec}s video` : ''}\n` +
                `headline: ${a.title ?? '-'}\ntext: ${(a.body ?? '-').replace(/\s+/g, ' ').slice(0, 600)}\nCTA: ${a.cta_text ?? '-'} | landing: ${a.link_domain ?? '-'}`,
        )
        .join('\n\n');

    const out = await groq(user, 220 * ads.length + 300);
    if (out === 'DAILY_LIMIT') break;
    const labels = Array.isArray(out?.labels) ? out.labels : [];
    const byId = new Map(labels.map((l) => [String(l.id), l]));

    for (const a of ads) {
        const l = byId.get(String(a.ad_archive_id));
        if (!l && !skipRetry.has(a.ad_archive_id)) {
            // Skipped by the AI: leave it unlabeled once, so the next batch tries it again.
            skipRetry.add(a.ad_archive_id);
            continue;
        }
        let hook = short(l?.hook, 160);
        if (hook && !hookIsFromAd(hook, a)) {
            if (!singleRetry.has(a.ad_archive_id)) {
                singleRetry.add(a.ad_archive_id); // try this ad again on its own
                continue;
            }
            hook = null; // still not from its own text: keep the other labels, drop the hook
            hooksDropped++;
        }
        const offerType = pick(OFFER_TYPES, l?.offer_type, 'none');
        const row = {
            hook_type: pick(HOOK_TYPES, l?.hook_type, 'other'),
            hook,
            angle_type: pick(ANGLE_TYPES, l?.angle_type, 'other'),
            angle: short(l?.angle, 160),
            offer_type: offerType,
            offer: offerType === 'none' ? null : short(l?.offer, 120),
            audience: short(l?.audience, 120),
            why_it_works: short(l?.why_it_works, 240),
            labeled_at: new Date().toISOString(),
        };
        if (!l) defaults++;
        const { error: upErr } = await db.from('ads').update(row).eq('ad_archive_id', a.ad_archive_id);
        if (upErr) throw new Error(upErr.message);
        done++;
    }
    console.log(`Labeled ${done} ads${defaults ? ` (${defaults} got default labels)` : ''}${hooksDropped ? ` (${hooksDropped} hooks dropped: not in the ad's text)` : ''}`);
    await sleep(6.5); // stay under 10 requests a minute
}

const { count } = await db.from('ads').select('ad_archive_id', { count: 'exact', head: true }).is('labeled_at', null);
console.log(`Done. ${count ?? 0} ads still unlabeled.`);
