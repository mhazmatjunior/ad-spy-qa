# Ad Spy Q&A

Browse 300 real ads found by searching 'skincare' in the Meta Ad Library (US, active ads, collected Dec 22, 2026), with AI labels (hook, angle, offer), and ask questions answered from the ads themselves, with links to every ad used.

**Stack:** Next.js (App Router) · Supabase Postgres · Groq `openai/gpt-oss-120b` (set by `GROQ_MODEL`; the live site uses the same value) · Vercel.
Data comes from the Meta Ads Spy Apify actor.

## How a question is answered (1 AI request per new question)
1. **The AI reads the question, nothing else.** One Groq request (`openai/gpt-oss-120b`, strict JSON schema) turns the question into a plan: conditions to include or exclude on any field (keywords with AND/OR, brand, creator, landing domain, offer, angle, hook, format, creator ads, video, ranges of days/seconds/variants/score/likes, start dates), sorting either way, grouping, and what to calculate (list, count, distinct count, percentage of a subset, average/median/min/max/sum, groups, comparisons), or "unsupported" with a reason. The AI never writes numbers in answers and never writes SQL.
2. **Zod checks the plan** (lib/plan.ts): allowed fields and values, ranges, required parts. An invalid plan is never run; the visitor is asked to rephrase.
3. **Code runs the plan** over all ads (lib/engine.ts) and writes the answer from templates. Every count, percentage, average and ranking is calculated in code, and the total of 300 is always shown.
4. **"Understood as"** above each answer is written by code from the plan, so it shows exactly what was calculated.
5. If the AI is unavailable or the plan is invalid, the app says so. It never falls back to listing all ads.
6. **Plans are saved by question** (`plan_cache` table), so a repeated question costs no AI request. `npm run clear-cache` deletes saved plans.

Definitions: "mentions X" = whole word in the ad's headline + body (plural counts). "From X" = the advertiser's name, never the landing domain. "More than N" = N+1 or more. A month without a year = the latest one up to the collection date (22 Dec 2026). Days running are counted to the collection date.

Groq free plan: 100 requests/day, 10/minute, 8,000 tokens/minute, shared by everything on the same Groq account. The site-wide daily cap (`ASK_LIMIT_TOTAL_PER_DAY`) counts only new questions that needed the AI.

## Tests
- `tests/make_expected.py <export.csv>` builds `tests/tests40.json`: 40 questions whose correct answers are computed in Python from the raw export, separately from the app's code.
- `npm run test-questions -- <url> 1-15` runs a batch (each new question = 1 Groq request).

## Safety
- All keys are server-only (no `NEXT_PUBLIC_`), and `lib/*` imports `server-only`, so the build fails if a key file ever reaches the browser.
- Row Level Security is on for every table with no public policies: the public anon key can't read anything.
- Question limits: per visitor (cookie + hashed IP) and per day for the whole site. IPs are never stored, only salted hashes.
- `npm run check-keys` scans the browser bundle for your secrets.

## Commands
| Command | What it does |
|---|---|
| `npm run dev` | Run locally at http://localhost:3000 |
| `npm run load-ads` | Load `data/*.json` into Supabase |
| `npm run label-ads` | Add AI labels to unlabeled ads (resumable) |
| `npm run label-ads -- --relabel "Brand A,Brand B"` | Label those brands' ads again |
| `npm run label-ads -- --check-hooks` | Relabel ads whose hook quote isn't from their own text |
| `npm run clear-cache` | Delete all saved question plans |
| `npm run build` then `npm run check-keys` | Build, then check no secret is in the browser files |
| `npm run test-questions -- <url> 1-15` | Run test questions 1-15 from tests/tests40.json |
