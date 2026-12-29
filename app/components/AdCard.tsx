import type { Ad } from '@/lib/supabase';
import { pretty } from '@/lib/labels';

export default function AdCard({ ad }: { ad: Ad }) {
    return (
        <article className="card" id={`ad-${ad.ad_archive_id}`}>
            <div className="card-top">
                <div>
                    <div className="brand">{ad.brand_name ?? 'Unknown brand'}</div>
                    {ad.creator_name && <div className="creator">Creator ad via {ad.creator_name}</div>}
                </div>
                <div className="score" title="Winner score: how long it has run + how many variants the brand runs">
                    {ad.winner_score ?? '–'}
                    <small>score</small>
                </div>
            </div>

            <div className="stats">
                <span>⏱ {ad.days_running ?? '?'} days</span>
                <span>🧬 {ad.creative_variants ?? 1} variant{ad.creative_variants === 1 ? '' : 's'}</span>
                {ad.format && <span>{ad.format}</span>}
                {ad.longest_video_sec ? <span>🎬 {ad.longest_video_sec}s</span> : null}
            </div>

            {ad.title && <div className="title">{ad.title}</div>}
            {ad.body && <div className="body">{ad.body}</div>}

            {ad.labeled_at ? (
                <>
                    <div className="labels">
                        {ad.hook_type && <span className="label hook">Hook: {pretty(ad.hook_type)}</span>}
                        {ad.angle_type && <span className="label angle">Angle: {pretty(ad.angle_type)}</span>}
                        {ad.offer_type && ad.offer_type !== 'none' && <span className="label offer">Offer: {pretty(ad.offer_type)}</span>}
                    </div>
                    {ad.hook && <div className="hookline">“{ad.hook}”</div>}
                </>
            ) : (
                <div className="labels">
                    <span className="label">Not labeled yet</span>
                </div>
            )}

            <div className="card-links">
                <a href={`/ads/${ad.ad_archive_id}`}>Details</a>
                <a href={ad.ad_library_url} target="_blank" rel="noreferrer">
                    View on Facebook ↗
                </a>
            </div>
        </article>
    );
}
