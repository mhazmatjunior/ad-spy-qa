import { notFound } from 'next/navigation';
import { AD_COLUMNS, db, type Ad } from '@/lib/supabase';
import { pretty } from '@/lib/labels';

export const dynamic = 'force-dynamic';

export default async function AdPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!/^\d{5,25}$/.test(id)) notFound();

    const { data } = await db().from('ads').select(AD_COLUMNS).eq('ad_archive_id', id).maybeSingle();
    if (!data) notFound();
    const ad = data as unknown as Ad;

    const rows: [string, React.ReactNode][] = [
        ['Brand', ad.brand_name],
        ['Creator (partnership)', ad.creator_name],
        ['Winner score', ad.winner_score],
        ['Days running', ad.days_running],
        ['Started', ad.start_date],
        ['Creative variants', ad.creative_variants],
        ['Format', ad.format],
        ['Longest video', ad.longest_video_sec ? `${ad.longest_video_sec} seconds` : null],
        ['Platforms', ad.platforms?.join(', ')],
        ['Call to action', ad.cta_text],
        ['Landing domain', ad.link_domain],
        ['Page likes', ad.page_like_count?.toLocaleString('en-US')],
        ['Hook type (AI)', pretty(ad.hook_type)],
        ['Hook (AI)', ad.hook],
        ['Angle (AI)', ad.angle_type ? `${pretty(ad.angle_type)}${ad.angle ? `: ${ad.angle}` : ''}` : null],
        ['Offer (AI)', ad.offer_type ? `${pretty(ad.offer_type)}${ad.offer ? `: ${ad.offer}` : ''}` : null],
        ['Audience (AI)', ad.audience],
        ['Why it works (AI)', ad.why_it_works],
    ];

    return (
        <div className="detail">
            <p>
                <a href="/">← All ads</a>
            </p>
            <h1>{ad.title || ad.brand_name || 'Ad'}</h1>
            <dl>
                {rows
                    .filter(([, v]) => v !== null && v !== undefined && v !== '')
                    .map(([k, v]) => (
                        <div key={k} style={{ display: 'contents' }}>
                            <dt>{k}</dt>
                            <dd>{v}</dd>
                        </div>
                    ))}
            </dl>
            {ad.body && (
                <>
                    <h3>Ad text</h3>
                    <div className="fullbody">{ad.body}</div>
                </>
            )}
            <p>
                <a className="btn" href={ad.ad_library_url} target="_blank" rel="noreferrer" style={{ color: '#fff' }}>
                    Open in Meta Ad Library ↗
                </a>
            </p>
        </div>
    );
}
