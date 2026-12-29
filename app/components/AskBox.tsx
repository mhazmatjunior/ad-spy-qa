'use client';

import { useState, type FormEvent } from 'react';

interface CitedAd {
    id: string;
    brand: string | null;
    creator: string | null;
    title: string | null;
    daysRunning: number | null;
    variants: number | null;
    winnerScore: number | null;
    format: string | null;
    angleType: string | null;
    offerType: string | null;
    adLibraryUrl: string;
}

interface AskResponse {
    answer?: string;
    total?: number;
    note?: string | null;
    remaining?: number;
    aiUsed?: boolean;
    cached?: boolean;
    ads?: CitedAd[];
    error?: string;
}

const EXAMPLES = [
    'Which ads have been running the longest?',
    'How many ads are creator / partnership ads?',
    'Show me ads that use a discount or BOGO offer',
    'Which brands test the most variants?',
    'What hooks do the retinol ads use?',
];

// Turns "text [1] more [2]" into text with links to the cited ads.
function renderAnswer(answer: string, ads: CitedAd[]) {
    const parts = answer.split(/(\[\d+\])/g);
    return parts.map((part, i) => {
        const m = part.match(/^\[(\d+)\]$/);
        if (!m) return <span key={i}>{part}</span>;
        const ad = ads[Number(m[1]) - 1];
        if (!ad) return null;
        return (
            <a key={i} className="cite" href={`/ads/${ad.id}`} title={`${ad.brand ?? ''} ${ad.title ?? ''}`}>
                [{m[1]}]
            </a>
        );
    });
}

export default function AskBox() {
    const [question, setQuestion] = useState('');
    const [loading, setLoading] = useState(false);
    const [res, setRes] = useState<AskResponse | null>(null);

    async function ask(q: string) {
        const text = q.trim();
        if (text.length < 3 || loading) return;
        setLoading(true);
        setRes(null);
        try {
            const r = await fetch('/api/ask', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ question: text }),
            });
            setRes((await r.json()) as AskResponse);
        } catch {
            setRes({ error: 'Network error. Please try again.' });
        } finally {
            setLoading(false);
        }
    }

    function onSubmit(e: FormEvent) {
        e.preventDefault();
        void ask(question);
    }

    const ads = res?.ads ?? [];

    return (
        <section className="ask">
            <h2>Ask about these ads</h2>
            <form onSubmit={onSubmit}>
                <input
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="e.g. Which offers do the longest-running ads use?"
                    maxLength={300}
                    aria-label="Your question"
                />
                <button type="submit" disabled={loading}>
                    {loading ? 'Thinking…' : 'Ask'}
                </button>
            </form>
            <div className="examples">
                {EXAMPLES.map((ex) => (
                    <button
                        key={ex}
                        type="button"
                        onClick={() => {
                            setQuestion(ex);
                            void ask(ex);
                        }}
                        disabled={loading}
                    >
                        {ex}
                    </button>
                ))}
            </div>

            {res?.error && <div className="error">{res.error}</div>}

            {res?.answer && (
                <>
                    <div className="answer">{renderAnswer(res.answer, ads)}</div>
                    <div className="answer-meta">
                        {typeof res.total === 'number' && `${res.total} matching ads in the database. `}
                        {typeof res.remaining === 'number' && `${res.remaining} questions left today. `}
                        {res.cached && 'Saved answer (free). '}
                        {res.aiUsed === false && 'The AI is busy, so this is a plain answer from the data.'}
                    </div>
                    {ads.length > 0 && (
                        <div className="cited">
                            {ads.map((ad, i) => (
                                <a key={ad.id} href={`/ads/${ad.id}`}>
                                    <span className="n">[{i + 1}]</span>
                                    <strong>{ad.brand ?? 'Unknown brand'}</strong>
                                    {ad.creator ? ` via ${ad.creator}` : ''}
                                    <br />
                                    {ad.daysRunning ?? '?'} days · {ad.variants ?? 1} variants · score {ad.winnerScore ?? '–'}
                                    {ad.title ? (
                                        <>
                                            <br />
                                            <em>{ad.title}</em>
                                        </>
                                    ) : null}
                                </a>
                            ))}
                        </div>
                    )}
                </>
            )}
        </section>
    );
}
