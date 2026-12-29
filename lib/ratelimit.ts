import 'server-only';
import { createHash } from 'node:crypto';
import { db } from './supabase';

const PER_VISITOR = Number(process.env.ASK_LIMIT_PER_VISITOR_PER_DAY ?? 10);
const TOTAL_PER_DAY = Number(process.env.ASK_LIMIT_TOTAL_PER_DAY ?? 40);

export function hashIp(ip: string): string {
    const salt = process.env.IP_HASH_SALT ?? 'ads-qa';
    return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
}

export interface LimitCheck {
    ok: boolean;
    reason?: string;
    remaining: number;
}

// A visitor is limited by their cookie AND their IP (so clearing cookies doesn't reset the limit).
// There is also one limit for the whole site per day, to cap the AI bill.
export async function checkLimits(visitorId: string, ipHash: string, skipVisitorLimit = false): Promise<LimitCheck> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const count = async (col?: 'visitor_id' | 'ip_hash', value?: string) => {
        let q = db().from('ask_log').select('id', { count: 'exact', head: true }).gte('created_at', since);
        if (col && value) q = q.eq(col, value);
        const { count: c, error } = await q;
        if (error) throw new Error(`Limit check failed: ${error.message}`);
        return c ?? 0;
    };

    const [byVisitor, byIp, total] = await Promise.all([count('visitor_id', visitorId), count('ip_hash', ipHash), count()]);
    if (total >= TOTAL_PER_DAY) {
        return { ok: false, reason: 'The demo has reached its question limit for today. Please come back tomorrow.', remaining: 0 };
    }
    const used = Math.max(byVisitor, byIp);
    if (!skipVisitorLimit && used >= PER_VISITOR) {
        return { ok: false, reason: `You've used your ${PER_VISITOR} questions for today. Please come back tomorrow.`, remaining: 0 };
    }
    return { ok: true, remaining: PER_VISITOR - used - 1 };
}

export async function logQuestion(visitorId: string, ipHash: string, question: string): Promise<void> {
    await db().from('ask_log').insert({ visitor_id: visitorId, ip_hash: ipHash, question: question.slice(0, 500) });
}
