import 'server-only';
import { db } from './supabase';

// Saved answers, so the same question never uses the AI twice (example buttons get clicked a lot).
const MAX_AGE_DAYS = 7;

export function normalizeQuestion(q: string): string {
    return q
        .toLowerCase()
        .replace(/[’']/g, "'")
        .replace(/[^\p{L}\p{N}%'\s-]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 300);
}

export async function getCachedAnswer(q: string): Promise<Record<string, unknown> | null> {
    const since = new Date(Date.now() - MAX_AGE_DAYS * 86_400_000).toISOString();
    const { data } = await db()
        .from('answer_cache')
        .select('response')
        .eq('question_norm', normalizeQuestion(q))
        .gte('created_at', since)
        .maybeSingle();
    return (data?.response as Record<string, unknown> | undefined) ?? null;
}

export async function saveAnswer(q: string, response: Record<string, unknown>): Promise<void> {
    await db()
        .from('answer_cache')
        .upsert({ question_norm: normalizeQuestion(q), response, created_at: new Date().toISOString() }, { onConflict: 'question_norm' });
}
