# Ad Spy Q&A

Browse 300 real skincare ads from the Meta Ad Library, with AI labels (hook, angle, offer), and ask questions that are answered from the ads themselves, with links to every ad used.

**Stack:** Next.js (App Router) · Supabase Postgres (full-text search) · Groq `openai/gpt-oss-20b` · Vercel.
Data comes from the Meta Ads Spy Apify actor.

## How a question is answered (1 AI request at most)
1. **Rules, not AI**, turn the question into a search plan: sort order, days running, offers, angle, creator ads, video length, brand (matched against brand names in the database) and keywords (with a few synonyms, e.g. acne → breakout, pimple).
2. The server runs the plan as **SQL filters + Postgres full-text search** (falls back to a looser match, then says so if nothing matches).
3. **One** AI request writes a short answer using only the ads found, citing them as [1], [2]… Citations link to the ad pages; citations to ads it wasn't given are removed.
4. If the AI is out of requests, the app answers with a plain list built from the data instead of failing.
5. AI answers are **saved**, so the same question never costs a second request (and doesn't count toward the visitor's limit).

Groq free plan: 100 requests/day, 10/minute, 8,000 tokens/minute, shared by everything using the same key. Labeling 300 ads takes about 30 requests (10 ads per request); the site is capped at 40 new questions a day by default.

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
| `npm run build` then `npm run check-keys` | Build, then check no secret is in the browser files |
| `npm run test-questions -- <url>` | Run the 15 test questions and check answers against the database |
