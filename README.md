# Ad Spy Q&A

Browse 300 real ads found by searching 'skincare' in the Meta Ad Library (US, active ads, collected Dec 22, 2026), with AI labels (hook, angle, offer), and ask questions answered from the ads themselves, with links to every ad used.

**Stack:** Next.js (App Router) · Supabase Postgres (full-text search) · Groq `openai/gpt-oss-120b` (set by `GROQ_MODEL`; the live site uses the same value) · Vercel.
Data comes from the Meta Ads Spy Apify actor.

## How a question is answered
1. **Rules, not AI**, turn the question into a plan: filters (days running, offers, angle, creator ads, video, brands), "not / without / except", several brands at once, and what to calculate (list, count, percentage, average, top brands, brand comparison).
2. One SQL function, `search_ads` (in `supabase/schema.sql`), returns **all** matching ads: Postgres full-text search plus the filters. Values go in as JSON parameters, never as SQL text.
3. **Every count, percentage, average, ranking and "showing X of Y" is calculated in code** (`lib/compose.ts`) and written from templates. The total number of ads is always given next to the matching total.
4. For pattern questions (hooks, angles, "what do they advertise"), the AI may add a short "Patterns (AI)" note citing ads as [1], [2]. Any AI sentence with a number, a quantity word or a leaked tag is removed.
5. Questions the data can't answer (spend, reach, clicks, conversions, demographics, other countries, trends over time) get a plain "can't answer" message. Never a guess.
6. Answers are saved, so the same question never costs a second AI request. After changing labels or answer code, run `npm run clear-cache`.

Groq free plan: 100 requests/day, 10/minute, 8,000 tokens/minute, shared by everything on the same Groq account. Only pattern questions use the AI.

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
| `npm run clear-cache` | Delete all saved answers |
| `npm run build` then `npm run check-keys` | Build, then check no secret is in the browser files |
| `npm run test-questions -- <url>` | Run the 31 test questions; each written answer is checked against the database |
