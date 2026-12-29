// Deletes all saved question plans (and old saved answers). Next time each question is asked, the AI plans it again.
// Run: npm run clear-cache
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
    process.exit(1);
}
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
for (const table of ['plan_cache', 'answer_cache']) {
    const { data, error } = await db.from(table).delete().neq('question_norm', '').select('question_norm');
    if (error) {
        console.error(`${table}: ${error.message}`);
        continue;
    }
    console.log(`${table}: deleted ${data.length} row(s).`);
}
