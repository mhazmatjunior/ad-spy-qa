import 'server-only';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
// openai/gpt-oss-120b and gpt-oss-20b have the same free limits (10/min, 100/day, 8K tokens/min).
export const CHAT_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

export class GroqLimitError extends Error {}

// Ask Groq for a JSON object. One request; on a short per-minute limit it waits once and retries.
// On the daily limit (or a long wait) it throws GroqLimitError so the caller can answer without AI.
export async function chatJson(system: string, user: string, maxTokens = 900): Promise<Record<string, unknown> | null> {
    const key = process.env.GROQ_API_KEY;
    if (!key) throw new Error('GROQ_API_KEY is missing.');

    for (let attempt = 1; attempt <= 2; attempt++) {
        const res = await fetch(GROQ_URL, {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: CHAT_MODEL,
                temperature: 0.1,
                max_tokens: maxTokens,
                reasoning_effort: 'low',
                response_format: { type: 'json_object' },
                messages: [
                    { role: 'system', content: system },
                    { role: 'user', content: user },
                ],
            }),
            signal: AbortSignal.timeout(40_000),
        });
        if (res.status === 429) {
            const wait = Number(res.headers.get('retry-after')) || 0;
            // A short wait (per-minute limit) is worth it once. Anything longer means the daily quota is gone.
            if (attempt === 1 && wait > 0 && wait <= 15) {
                await new Promise((r) => setTimeout(r, wait * 1000));
                continue;
            }
            throw new GroqLimitError('AI limit reached');
        }
        if (res.status >= 500 && attempt === 1) {
            await new Promise((r) => setTimeout(r, 1500));
            continue;
        }
        if (!res.ok) throw new Error(`Groq error ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        const content = data.choices?.[0]?.message?.content ?? '';
        const match = content.match(/\{[\s\S]*\}/);
        if (!match) return null;
        try {
            return JSON.parse(match[0]) as Record<string, unknown>;
        } catch {
            return null;
        }
    }
    throw new GroqLimitError('AI limit reached');
}
