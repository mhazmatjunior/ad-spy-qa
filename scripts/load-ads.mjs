// Loads ads from data/*.json (Meta Ads Spy output) into Supabase.
// Run: npm run load-ads
// Safe to run again: it updates existing ads and never deletes AI labels.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
    process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

const dataDir = join(process.cwd(), 'data');
const files = readdirSync(dataDir).filter((f) => f.endsWith('.json'));
if (files.length === 0) {
    console.error('No .json files in the data folder.');
    process.exit(1);
}

const rows = [];
for (const file of files) {
    const parsed = JSON.parse(readFileSync(join(dataDir, file), 'utf8'));
    const ads = Array.isArray(parsed) ? parsed : [parsed];
    for (const a of ads) {
        if (!a || !a.adArchiveId) continue;
        rows.push({
            ad_archive_id: String(a.adArchiveId),
            ad_library_url: a.adLibraryUrl ?? `https://www.facebook.com/ads/library/?id=${a.adArchiveId}`,
            search_term: a.searchTerm ?? null,
            brand_name: a.brandName ?? null,
            creator_name: a.creatorName ?? null,
            is_partnership: Boolean(a.isPartnershipAd),
            page_like_count: a.pageLikeCount ?? null,
            is_active: a.isActive ?? null,
            start_date: a.startDate ? String(a.startDate).slice(0, 10) : null,
            days_running: a.daysRunning ?? null,
            creative_variants: a.creativeVariants ?? 1,
            winner_score: a.winnerScore ?? null,
            platforms: Array.isArray(a.platforms) ? a.platforms : null,
            format: a.format ?? null,
            is_dynamic: Boolean(a.isDynamicAd),
            title: a.title ?? null,
            body: a.body ?? null,
            cta_text: a.ctaText ?? null,
            link_domain: a.linkDomain ?? null,
            video_count: a.videoCount ?? 0,
            longest_video_sec: a.longestVideoSec ?? null,
            scraped_at: a.scrapedAt ?? null,
        });
    }
}

// Same ad in two files: keep the last one.
const unique = [...new Map(rows.map((r) => [r.ad_archive_id, r])).values()];
console.log(`Loading ${unique.length} ads from ${files.length} file(s)...`);

for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const { error } = await db.from('ads').upsert(chunk, { onConflict: 'ad_archive_id' });
    if (error) {
        console.error('Upload failed:', error.message);
        process.exit(1);
    }
    console.log(`  ${Math.min(i + 100, unique.length)} / ${unique.length}`);
}

const { count } = await db.from('ads').select('ad_archive_id', { count: 'exact', head: true });
console.log(`Done. The ads table now has ${count} ads.`);
