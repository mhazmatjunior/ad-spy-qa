import 'server-only';
import { createHash } from 'node:crypto';
import { db } from './supabase';

const PER_VISITOR = Number(process.env.ASK_LIMIT_PER_VISITOR_PER_DAY ?? 10);
// Daily cap on questions that USE THE AI (Groq's free plan is 100 requests/day for the whole account).
const AI_PER_DAY = Number(process.env.ASK_LIMIT_TOTAL_PER_DAY ?? 40);

export function hashIp(ip: string): string {
    const salt = process.env.IP_HASH_SALT ?? 'ads-qa';
    return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
}

export interface LimitCheck {
    ok: boolean;
    reason?: string;
    remaining: number;
    aiAllowed: boolean; // false when today's AI cap is used up: the answer is still given, without the AI note
}

const since = () => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

async function countRows(filter: (q: any) => any): Promise<number> {
    const { count, error } = await filter(db().from('ask_log').select('id', { count: 'exact', head: true }).gte('created_at', since()));
    if (error) throw new Error(`Limit check failed: ${error.message}`);
    return count ?? 0;
}

// A visitor is limited by their cookie AND their IP (so clearing cookies doesn't reset the limit).
// The test token skips both the visitor limit and the AI cap.
export async function checkLimits(visitorId: string, ipHash: string, isTest = false): Promise<LimitCheck> {
    if (isTest) return { ok: true, remaining: PER_VISITOR, aiAllowed: true };
    const [byVisitor, byIp, aiToday] = await Promise.all([
        countRows((q) => q.eq('visitor_id', visitorId)),
        countRows((q) => q.eq('ip_hash', ipHash)),
        countRows((q) => q.eq('used_ai', true)),
    ]);
    const used = Math.max(byVisitor, byIp);
    if (used >= PER_VISITOR) {
        return { ok: false, reason: `You've used your ${PER_VISITOR} questions for today. Please come back tomorrow.`, remaining: 0, aiAllowed: false };
    }
    return { ok: true, remaining: PER_VISITOR - used - 1, aiAllowed: aiToday < AI_PER_DAY };
}

export async function logQuestion(visitorId: string, ipHash: string, question: string): Promise<number | null> {
    const { data } = await db()
        .from('ask_log')
        .insert({ visitor_id: visitorId, ip_hash: ipHash, question: question.slice(0, 500) })
        .select('id')
        .single();
    return (data?.id as number | undefined) ?? null;
}

export async function markUsedAi(id: number | null): Promise<void> {
    if (id !== null) await db().from('ask_log').update({ used_ai: true }).eq('id', id);
}
