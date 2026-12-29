import { NextResponse, type NextRequest } from 'next/server';
import { answerQuestion } from '@/lib/ask';
import { getCachedAnswer, saveAnswer } from '@/lib/cache';
import { checkLimits, hashIp, logQuestion, markUsedAi } from '@/lib/ratelimit';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_QUESTION_LENGTH = 300;

export async function POST(req: NextRequest) {
    let body: { question?: unknown };
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: 'Bad request.' }, { status: 400 });
    }

    const question = typeof body.question === 'string' ? body.question.replace(/\s+/g, ' ').trim() : '';
    if (question.length < 3) return NextResponse.json({ error: 'Please type a question.' }, { status: 400 });
    if (question.length > MAX_QUESTION_LENGTH) {
        return NextResponse.json({ error: `Please keep questions under ${MAX_QUESTION_LENGTH} characters.` }, { status: 400 });
    }

    // Visitor = a random id in a cookie, plus a hash of the IP (we never store the IP itself).
    const existing = req.cookies.get('vid')?.value;
    const visitorId = existing && /^[a-f0-9-]{36}$/.test(existing) ? existing : crypto.randomUUID();
    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('x-real-ip') || 'unknown';
    const ipHash = hashIp(ip);

    // The test script can skip the per-visitor limit and the saved answers with a secret token.
    const testToken = process.env.TEST_TOKEN;
    const isTest = Boolean(testToken && testToken.length >= 20 && req.headers.get('x-test-token') === testToken);

    const send = (data: Record<string, unknown>, status = 200) => {
        const res = NextResponse.json(data, { status });
        if (!existing) {
            res.cookies.set('vid', visitorId, { httpOnly: true, sameSite: 'lax', secure: true, path: '/', maxAge: 60 * 60 * 24 * 365 });
        }
        return res;
    };

    try {
        // 1) Saved answer? Free: no AI request and it doesn't count toward the visitor's limit.
        if (!isTest) {
            const cached = await getCachedAnswer(question);
            if (cached) return send({ ...cached, cached: true });
        }

        // 2) Limits
        const limit = await checkLimits(isTest ? `test-${visitorId}` : visitorId, isTest ? 'test' : ipHash, isTest);
        if (!limit.ok) return send({ error: limit.reason, remaining: 0 }, 429);

        // Log before answering, so failed or slow questions still count toward the visitor's limit.
        const logId = await logQuestion(isTest ? 'test' : visitorId, isTest ? 'test' : ipHash, question);

        // 3) Answer. Numbers come from code; the AI note (one request at most) only if today's AI cap allows.
        const result = await answerQuestion(question, limit.aiAllowed);
        if (result.aiUsed) await markUsedAi(logId);
        const payload = {
            answer: result.answer,
            total: result.total,
            allAds: result.allAds,
            aiUsed: result.aiUsed,
            ads: result.ads.map((a) => ({
                id: a.ad_archive_id,
                brand: a.brand_name,
                creator: a.creator_name,
                title: a.title,
                daysRunning: a.days_running,
                variants: a.creative_variants,
                winnerScore: a.winner_score,
                format: a.format,
                angleType: a.angle_type,
                offerType: a.offer_type,
                adLibraryUrl: a.ad_library_url,
            })),
        };
        // Save the answer, unless it needed the AI note and didn't get it (so it can be retried later).
        if (result.aiUsed || !result.plan.wantsAiNote) await saveAnswer(question, payload);
        return send({ ...payload, remaining: limit.remaining });
    } catch (err) {
        console.error('ask failed', err);
        return send({ error: 'Something went wrong answering that. Please try again.' }, 500);
    }
}
