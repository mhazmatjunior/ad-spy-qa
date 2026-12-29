import AdCard from './components/AdCard';
import AskBox from './components/AskBox';
import { AD_COLUMNS, db, type Ad } from '@/lib/supabase';
import { ANGLE_TYPES, HOOK_TYPES, OFFER_TYPES, pretty } from '@/lib/labels';

export const dynamic = 'force-dynamic';

const toWebSearch = (words: string[]) => words.join(' or ');

const PAGE_SIZE = 30;
const SORT_OPTIONS = {
    winner_score: 'Winner score',
    days_running: 'Longest running',
    creative_variants: 'Most variants',
    page_like_count: 'Biggest pages',
    newest: 'Newest',
} as const;

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export default async function Home({ searchParams }: { searchParams: Promise<SP> }) {
    const sp = await searchParams;
    const q = one(sp.q).slice(0, 80);
    const angle = (ANGLE_TYPES as readonly string[]).includes(one(sp.angle)) ? one(sp.angle) : '';
    const offer = (OFFER_TYPES as readonly string[]).includes(one(sp.offer)) ? one(sp.offer) : '';
    const hook = (HOOK_TYPES as readonly string[]).includes(one(sp.hook)) ? one(sp.hook) : '';
    const creator = one(sp.creator) === '1';
    const sort = (one(sp.sort) in SORT_OPTIONS ? one(sp.sort) : 'winner_score') as keyof typeof SORT_OPTIONS;
    const page = Math.max(1, Number(one(sp.page)) || 1);

    let query = db().from('ads').select(AD_COLUMNS, { count: 'exact' });
    const words = q
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 2)
        .slice(0, 5);
    if (words.length) query = query.textSearch('fts', toWebSearch(words), { type: 'websearch', config: 'english' });
    if (angle) query = query.eq('angle_type', angle);
    if (offer) query = query.eq('offer_type', offer);
    if (hook) query = query.eq('hook_type', hook);
    if (creator) query = query.eq('is_partnership', true);
    query =
        sort === 'newest'
            ? query.order('days_running', { ascending: true, nullsFirst: false })
            : query.order(sort, { ascending: false, nullsFirst: false });
    query = query.order('ad_archive_id').range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

    const { data, count, error } = await query;
    const ads = (data ?? []) as unknown as Ad[];
    const total = count ?? 0;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

    const link = (p: number) => {
        const params = new URLSearchParams();
        if (q) params.set('q', q);
        if (angle) params.set('angle', angle);
        if (offer) params.set('offer', offer);
        if (hook) params.set('hook', hook);
        if (creator) params.set('creator', '1');
        if (sort !== 'winner_score') params.set('sort', sort);
        if (p > 1) params.set('page', String(p));
        const s = params.toString();
        return s ? `/?${s}` : '/';
    };

    return (
        <>
            <AskBox />

            <form className="filters" method="get" action="/">
                <input name="q" defaultValue={q} placeholder="Search words (e.g. retinol)" />
                <select name="angle" defaultValue={angle}>
                    <option value="">Any angle</option>
                    {ANGLE_TYPES.map((a) => (
                        <option key={a} value={a}>{pretty(a)}</option>
                    ))}
                </select>
                <select name="offer" defaultValue={offer}>
                    <option value="">Any offer</option>
                    {OFFER_TYPES.map((o) => (
                        <option key={o} value={o}>{pretty(o)}</option>
                    ))}
                </select>
                <select name="hook" defaultValue={hook}>
                    <option value="">Any hook</option>
                    {HOOK_TYPES.map((h) => (
                        <option key={h} value={h}>{pretty(h)}</option>
                    ))}
                </select>
                <select name="sort" defaultValue={sort}>
                    {Object.entries(SORT_OPTIONS).map(([k, v]) => (
                        <option key={k} value={k}>{v}</option>
                    ))}
                </select>
                <label>
                    <input type="checkbox" name="creator" value="1" defaultChecked={creator} /> Creator ads only
                </label>
                <button className="btn" type="submit">Filter</button>
                {(q || angle || offer || hook || creator || sort !== 'winner_score') && <a href="/">Clear</a>}
            </form>

            {error ? (
                <p className="error">Could not load ads: {error.message}</p>
            ) : (
                <div className="count">
                    {total} ads · page {page} of {pages}
                </div>
            )}

            <div className="grid">
                {ads.map((ad) => (
                    <AdCard key={ad.ad_archive_id} ad={ad} />
                ))}
            </div>

            {pages > 1 && (
                <nav className="pager">
                    {page > 1 && <a href={link(page - 1)}>← Previous</a>}
                    {page < pages && <a href={link(page + 1)}>Next →</a>}
                </nav>
            )}
        </>
    );
}
