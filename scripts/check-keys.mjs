// Key safety check. Run after `npm run build`:  npm run check-keys
// 1) Makes sure no secret ends up in the files sent to browsers (.next/static).
// 2) Makes sure .env.local is not tracked by git.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';

let problems = 0;
const secrets = ['SUPABASE_SERVICE_ROLE_KEY', 'GROQ_API_KEY', 'TEST_TOKEN', 'IP_HASH_SALT']
    .map((name) => [name, process.env[name]])
    .filter(([, v]) => v && v.length >= 12);

function walk(dir) {
    if (!existsSync(dir)) return [];
    return readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? walk(p) : [p];
    });
}

const files = walk(join(process.cwd(), '.next', 'static'));
if (files.length === 0) {
    console.log('No build found. Run `npm run build` first.');
    process.exit(1);
}
for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const [name, value] of secrets) {
        if (text.includes(value)) {
            console.log(`❌ ${name} found in browser file ${file}`);
            problems++;
        }
    }
    if (/gsk_[A-Za-z0-9]{20,}/.test(text)) {
        console.log(`❌ Something that looks like a Groq key is in ${file}`);
        problems++;
    }
}
console.log(`Checked ${files.length} browser files for ${secrets.length} secrets.`);

try {
    const tracked = execSync('git ls-files', { encoding: 'utf8' }).split('\n');
    const leaked = tracked.filter((f) => /(^|\/)\.env(\..*)?$/.test(f) && !f.endsWith('.env.example'));
    if (leaked.length) {
        console.log(`❌ These env files are tracked by git: ${leaked.join(', ')}. Run: git rm --cached ${leaked.join(' ')}`);
        problems++;
    } else {
        console.log('git: no .env files are tracked.');
    }
} catch {
    console.log('git: not a git repo yet (fine).');
}

if (problems) {
    console.log(`\n${problems} problem(s). Fix them before deploying.`);
    process.exit(1);
}
console.log('\n✅ No secrets in the browser bundle.');
