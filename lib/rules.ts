// Turns a question into a search plan with plain rules (no AI call), so each question costs
// only ONE AI request (for the written answer). Brand names come from the database.
import { EMPTY_PLAN, type Plan } from './plan';

const NUMBER_WORDS: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, a: 1, an: 1,
};

// Words that describe the question, not the ads. They never become search keywords.
const STOP = new Set(
    `a an the and or of to in on for with without by from at as is are was were be been do does did done have has had
    i me my we our you your it its this that these those there here which what who whom whose when where why how
    show list give find tell get see any some all most more less many much few top best worst than then very just
    only also about into over under above below up down out ad ads advert adverts adverting advertisement advertisements
    campaign campaigns brand brands company companies advertiser advertisers running run runs ran live active long longest
    longer oldest old newest new latest recent recently launched started start day days week weeks month months year years
    use uses using used mention mentions mentioning mentioned talk talks talking say says said feature features featuring
    include includes including contain contains containing hook hooks angle angles offer offers deal deals cta ctas
    video videos image images photo photos static creative creatives variant variants version versions tested testing test
    score winner winners winning work works working performing perform successful popular biggest big largest share
    percent percentage number count how-many people customer customers creator creators influencer influencers partnership
    partnerships ugc collab collaboration collaborations seconds second secs sec minutes minute mins min times
    send sends sending link links linking landing page pages go goes going like likes kind type types style styles
    can could would should will may might please let s t don doesn isn aren something anything everything other others
    them they their what's which's skincare skin care product products buy buying get getting bought sell sells selling
    advertising advertise advertises advertised promote promotes promoting promoted market marketing push pushes pushing
    longest-running long-running best-performing top-performing high-performing well-performing ever currently right now today`
        .split(/\s+/)
        .filter(Boolean),
);

// Small synonym lists for common skincare words, so "acne" also finds "breakouts".
const SYNONYMS: Record<string, string[]> = {
    acne: ['acne', 'breakout', 'pimple', 'blemish'],
    pimples: ['acne', 'breakout', 'pimple', 'blemish'],
    breakouts: ['acne', 'breakout', 'pimple', 'blemish'],
    wrinkles: ['wrinkle', 'fine lines', 'anti-aging'],
    aging: ['anti-aging', 'wrinkle', 'aging'],
    'anti-aging': ['anti-aging', 'wrinkle', 'aging'],
    spf: ['spf', 'sunscreen'],
    sunscreen: ['sunscreen', 'spf'],
};

function num(token: string): number | null {
    if (/^\d+(\.\d+)?$/.test(token)) return Number(token);
    return NUMBER_WORDS[token] ?? null;
}

const SECONDS: Record<string, number> = { second: 1, seconds: 1, sec: 1, secs: 1, s: 1, minute: 60, minutes: 60, min: 60, mins: 60 };
const DAYS: Record<string, number> = { day: 1, days: 1, week: 7, weeks: 7, month: 30, months: 30, year: 365, years: 365 };

// "CeraVe Skincare" can be asked about as "cerave". Longest names first, so the most specific wins.
const GENERIC_SUFFIX = /\s+(skincare|skin care|skin|beauty|cosmetics|official|shop|store|usa|us|inc|co|llc|ltd|brand|labs?)\.?$/;
// Only full names and names without a generic ending ("CeraVe Skincare" -> "cerave") count as a brand.
// A first word alone ("collagen" from "Collagen Co") is too risky; it stays a normal keyword.
function brandAliases(brands: string[]): string[] {
    const out = new Set<string>();
    for (const b of brands) {
        const full = b.toLowerCase().replace(/[^\p{L}\p{N}&' -]/gu, ' ').replace(/\s+/g, ' ').trim();
        if (full.length >= 3) out.add(full);
        let short = full;
        while (GENERIC_SUFFIX.test(short)) short = short.replace(GENERIC_SUFFIX, '');
        if (short.length >= 4) out.add(short);
    }
    return [...out].sort((a, b) => b.length - a.length);
}

export function ruleBasedPlan(question: string, knownBrands: string[]): Plan {
    const q = ` ${question.toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}%+'\s-]/gu, ' ').replace(/\s+/g, ' ')} `;
    const plan: Plan = { ...EMPTY_PLAN, keywords: [] };
    const has = (re: RegExp) => re.test(q);

    // What kind of answer
    if (has(/\b(which|what|top|most active|biggest) (brands?|companies|advertisers)\b|\bbrands? (run|have|has|with|running) (the )?most\b|\bmost ads\b/)) {
        plan.intent = 'brands';
    } else if (has(/\bhow many\b|\bnumber of\b|\bwhat (share|percent|percentage|fraction|proportion)\b|\bcount\b/)) {
        plan.intent = 'count';
    }

    // Sort order
    if (has(/\blongest[- ]running\b|\brunning (the )?longest\b|\boldest\b|\blongest\b(?! videos?)/)) plan.sort = 'days_running';
    else if (has(/\b(newest|latest|most recent|recently launched|new ads|just launched|launched recently)\b/)) plan.sort = 'newest';
    else if (has(/\b(most|many|more) (creative )?(variants|versions|variations)\b|\btest(ing|ed)? the most\b|\bmost tested\b/)) plan.sort = 'creative_variants';
    else if (has(/\blongest videos?\b|\blongest video ads?\b/)) plan.sort = 'longest_video';
    else if (has(/\b(biggest|largest|most followed|most liked|most popular) (brands?|pages?|companies)\b|\bmost (page )?likes\b/)) plan.sort = 'page_like_count';
    if (plan.sort === 'days_running' && has(/\blongest videos?\b/)) plan.sort = 'longest_video';

    // How long the ad has been running
    const over = q.match(/\b(more than|over|at least|longer than|for over|older than|past|beyond)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|a|an)\s+(days?|weeks?|months?|years?)\b/);
    if (over) plan.minDays = Math.round((num(over[2]) ?? 1) * DAYS[over[3]]);
    else if (has(/\b(\d+)\+ (days|weeks|months|years)\b/)) {
        const m = q.match(/\b(\d+)\+ (days|weeks|months|years)\b/)!;
        plan.minDays = Number(m[1]) * DAYS[m[2]];
    } else if (has(/\b(year|years)[- ]long\b|\bfor a year\b/)) plan.minDays = 365;
    const under = q.match(/\b(less than|under|within|in the last|last|fewer than|younger than)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|a|an)\s+(days?|weeks?|months?)\b/);
    if (under && !/\b(video|seconds?|minutes?)\b/.test(under[0])) plan.maxDays = Math.round((num(under[2]) ?? 1) * DAYS[under[3]]);

    // Video length
    const vOver = q.match(/\b(longer than|more than|over|at least|above)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an)\s+(seconds?|secs?|minutes?|mins?)\b/);
    if (vOver) plan.minVideoSec = Math.round((num(vOver[2]) ?? 1) * SECONDS[vOver[3]]);
    const vUnder = q.match(/\b(shorter than|less than|under|below|at most)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an)\s+(seconds?|secs?|minutes?|mins?)\b/);
    if (vUnder) plan.maxVideoSec = Math.round((num(vUnder[2]) ?? 1) * SECONDS[vUnder[3]]);
    if (plan.minVideoSec === null && plan.maxVideoSec === null && has(/\bvideo ads?\b|\bvideos\b/) && !has(/\bimage\b/)) {
        plan.minVideoSec = 1; // "video ads" = ads that have a video (includes dynamic ads with video)
    }
    if (has(/\b(image|static|photo) ads?\b/)) plan.format = 'IMAGE';
    if (has(/\bcarousels?\b/)) plan.format = 'CAROUSEL';

    // Creator / partnership ads
    if (has(/\b(creator|creators|influencer|influencers|partnership|partnerships|ugc|collab|collabs|collaboration)\b/)) {
        plan.isPartnership = !has(/\b(not|non|without|no) (creator|influencer|partnership)/);
    }

    // Offers (several can be asked at once: "discount or BOGO")
    const offers: string[] = [];
    if (has(/\bbogo\b|\bbuy (one|1) get (one|1)\b|\bb1g1\b|\b2 for 1\b|\btwo for one\b/)) offers.push('bogo');
    if (has(/\bfree shipping\b/)) offers.push('free_shipping');
    if (has(/\bfree (gift|gifts|bottle|sample|samples|mini|minis|full[- ]size)\b|\bfreebies?\b|\bgift with purchase\b/)) offers.push('free_gift');
    if (has(/\b(free trial|trial|trials|try (it )?(for )?free|risk[- ]free)\b/)) offers.push('trial');
    if (has(/\bbundles?\b/)) offers.push('bundle');
    if (has(/\b(guarantee|guarantees|guaranteed|money[- ]back)\b/)) offers.push('guarantee');
    if (has(/\b(discount|discounts|discounted|% off|percent off|coupon|coupons|promo code|promo codes|sale|sales price)\b/) || /\d+% ?off/.test(q)) {
        offers.push('discount');
    }
    plan.offerTypes = offers;
    if (plan.offerTypes.length === 0) {
        if (has(/\b(no|without|any) (offer|offers|deal|deals|discount|promotion)s?\b/) && has(/\b(no|without)\b/)) plan.hasOffer = false;
        else if (has(/\b(offer|offers|deal|deals|promotion|promotions|promo)\b/)) plan.hasOffer = true;
    }

    // Persuasion angle and hook type
    if (has(/\btestimonials?\b|\b(customer|real|user) (reviews?|stories|story|results)\b|\breviews?\b|\bsocial proof\b/)) plan.angleType = 'testimonial';
    else if (has(/\bfounders?\b/)) plan.angleType = 'founder_story';
    else if (has(/\bbefore (and|&) after\b|\bbefore[- ]after\b/)) plan.angleType = 'before_after';
    else if (has(/\b(science|scientific|clinical|clinically|studies|ingredient[- ]led|ingredients angle)\b/)) plan.angleType = 'ingredient_science';
    else if (has(/\bcontrarian\b|\bmyths?\b/)) plan.angleType = 'contrarian';
    else if (has(/\b(educational|education|tips|how[- ]to)\b/)) plan.angleType = 'education';
    else if (has(/\bproblem[- ]solution\b/)) plan.angleType = 'problem_solution';
    else if (has(/\blifestyle\b/)) plan.angleType = 'lifestyle';
    if (has(/\bquestion hooks?\b|\bhooks? (that are|as|with) (a )?questions?\b|\bstart with a question\b/)) plan.hookType = 'question';
    else if (has(/\bcuriosity\b/)) plan.hookType = 'curiosity';
    else if (has(/\bbold claims?\b/)) plan.hookType = 'bold_claim';
    else if (has(/\bstory(telling)? hooks?\b/)) plan.hookType = 'story';

    // Brand: any brand from the database named in the question. Shops/marketplaces match the landing domain.
    const brand = brandAliases(knownBrands).find(
        (alias) => q.includes(` ${alias} `) || q.includes(` ${alias}'s `) || q.includes(` ${alias}s `),
    );
    if (brand) plan.brand = brand;
    else {
        const shop = q.match(/\b(amazon|walmart|target|ulta|sephora|tiktok shop|shopify)\b/);
        if (shop) plan.brand = shop[1];
    }

    // How many to show
    const lim = q.match(/\btop (\d+)\b|\b(\d+) (ads|examples)\b/);
    if (lim) plan.limit = Math.min(15, Math.max(1, Number(lim[1] ?? lim[2])));

    // Keywords: whatever is left that isn't a question word, number or something used above.
    const used = new Set<string>([...(plan.brand ? plan.brand.toLowerCase().split(/\s+/) : [])]);
    const words = q
        .split(' ')
        .map((w) => w.replace(/^'+|'+$/g, '').replace(/'s$/, ''))
        .filter((w) => w.length >= 3 && !STOP.has(w) && !used.has(w) && !/^\d/.test(w) && !NUMBER_WORDS[w]);
    const consumed = /^(testimonials?|reviews?|founders?|science|scientific|clinical|clinically|studies|contrarian|myths?|educational|education|tips|lifestyle|curiosity|bogo|discounts?|coupons?|bundles?|guarantee|guaranteed|trial|free|shipping|gift|gifts|freebies?|sale|promo|promotion|promotions|amazon|walmart|target|ulta|sephora|shopify|tiktok|real|user|social|proof|question|questions|bold|claim|claims|story|stories|storytelling|before|after|problem|solution|money|back|percent|off|code|codes|sample|samples|bottle|full|size|mini|minis)$/;
    const keywords: string[] = [];
    for (const w of words) {
        if (consumed.test(w)) continue;
        for (const k of SYNONYMS[w] ?? [w]) if (!keywords.includes(k)) keywords.push(k);
    }
    plan.keywords = keywords.slice(0, 5);
    return plan;
}
