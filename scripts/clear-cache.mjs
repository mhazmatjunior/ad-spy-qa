// Deletes all saved answers (run after changing labels or the answer code).
// Run: npm run clear-cache
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
    process.exit(1);
}
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data, error } = await db.from('answer_cache').delete().neq('question_norm', '').select('question_norm');
if (error) {
    console.error('Failed:', error.message);
    process.exit(1);
}
console.log(`Deleted ${data.length} saved answer(s).`);
