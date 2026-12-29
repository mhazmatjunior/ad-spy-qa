// Turns a question into a plan with plain rules (no AI call).
// Handles: sort words, days running, video length, creator ads, offers, angles, hooks,
// "not / without / except", several brands, counts, percentages, averages, and questions
// the data can't answer.
import { EMPTY_PLAN, type Metric, type Plan } from './plan';
import { pretty } from './labels';

const OFFER_NAME: Record<string, string> = {
    bogo: 'buy-one-get-one', free_shipping: 'free shipping', free_gift: 'free gift', trial: 'trial', bundle: 'bundle', guarantee: 'guarantee', discount: 'discount', none: 'no',
};

const NUMBER_WORDS: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, a: 1, an: 1,
};

// Words that describe the question, not the ads. They never become search keywords.
const STOP = new Set(
    `a an the and or of to in on for with without by from at as is are was were be been do does did done have has had
    i me my we our you your it its this that these those there here which what who whom whose when where why how
    show list give find tell get see any some all most more less many much few top best worst than then very just
    only also about into over under above below up down out ad ads advert adverts advertisement advertisements
    campaign campaigns brand brands company companies advertiser advertisers running run runs ran live active long longest
    longer oldest old newest new latest recent recently launched started start day days week weeks month months year years
    use uses using used mention mentions mentioning mentioned talk talks talking say says said feature features featuring
    include includes including contain contains containing hook hooks angle angles offer offers deal deals cta ctas
    video videos image images photo photos static creative creatives variant variants version versions tested testing test
    score scores winner winners winning work works working performing perform successful popular biggest big largest share
    percent percentage number count people customer customers creator creators influencer influencers partnership
    partnerships ugc collab collaboration collaborations seconds second secs sec minutes minute mins min times
    send sends sending link links linking landing page pages go goes going like likes kind type types style styles
    can could would should will may might please let s t don doesn isn aren something anything everything other others
    them they their what's which's skincare skin care product products buy buying get getting bought sell sells selling
    advertising advertise advertises advertised promote promotes promoting promoted market marketing push pushes pushing
    longest-running long-running best-performing top-performing high-performing well-performing ever currently right now today
    not no except excluding exclude excludes never non compare comparison compared versus vs between both each per
    average mean median typical overall total whole dataset database data much fraction proportion ratio rate
    lengths length duration durations whose do`
        .split(/\s+/)
        .filter(Boolean),
);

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

const NEG = /\b(not|no|without|except|excluding|exclude|other than|don't|dont|do not|doesn't|doesnt|does not|aren't|arent|are not|isn't|isnt|is not|never|non|lack|lacking|free of)\b/;

function num(token: string): number | null {
    if (/^\d+(\.\d+)?$/.test(token)) return Number(token);
    return NUMBER_WORDS[token] ?? null;
}

const SECONDS: Record<string, number> = { second: 1, seconds: 1, sec: 1, secs: 1, s: 1, minute: 60, minutes: 60, min: 60, mins: 60 };
const DAYS: Record<string, number> = { day: 1, days: 1, week: 7, weeks: 7, month: 30, months: 30, year: 365, years: 365 };

// "CeraVe Skincare" can be asked about as "cerave". Longest names first, so the most specific wins.
const GENERIC_SUFFIX = /\s+(skincare|skin care|skin|beauty|cosmetics|official|shop|store|usa|us|inc|co|llc|ltd|brand|labs?)\.?$/;
function brandAliases(brands: string[]): { alias: string; name: string }[] {
    const out = new Map<string, string>();
    for (const b of brands) {
        const full = b.toLowerCase().replace(/[^\p{L}\p{N}&' -]/gu, ' ').replace(/\s+/g, ' ').trim();
        if (full.length >= 3 && !STOP.has(full)) out.set(full, b);
        let short = full;
        while (GENERIC_SUFFIX.test(short)) short = short.replace(GENERIC_SUFFIX, '');
        if (short.length >= 4 && !STOP.has(short)) out.set(short, b);
    }
    return [...out.entries()].map(([alias, name]) => ({ alias, name })).sort((a, b) => b.alias.length - a.alias.length);
}

// Is the match at `index` negated by a "not / without / except" word up to 5 words before it?
function negatedAt(q: string, index: number): boolean {
    const before = q.slice(0, index).trim().split(' ').slice(-5).join(' ');
    return NEG.test(` ${before} `);
}

// Find a pattern; return 'yes', 'no' (negated) or null (not mentioned).
function mention(q: string, re: RegExp): 'yes' | 'no' | null {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    let found: 'yes' | 'no' | null = null;
    for (const m of q.matchAll(g)) {
        const neg = negatedAt(q, m.index ?? 0);
        if (!neg) return 'yes';
        found = 'no';
    }
    return found;
}

const OFFER_PATTERNS: [string, RegExp][] = [
    ['bogo', /\bbogo\b|\bbuy (one|1) get (one|1)\b|\bb1g1\b|\b2 for 1\b|\btwo for one\b/],
    ['free_shipping', /\bfree shipping\b/],
    ['free_gift', /\bfree (gift|gifts|bottle|sample|samples|mini|minis|full[- ]size)\b|\bfreebies?\b|\bgift with purchase\b/],
    ['trial', /\bfree trials?\b|\btrials?\b|\btry (it )?(for )?free\b|\brisk[- ]free\b/],
    ['bundle', /\bbundles?\b/],
    ['guarantee', /\bguarantee[sd]?\b|\bmoney[- ]back\b/],
    ['discount', /\bdiscount(s|ed)?\b|% off\b|\bpercent off\b|\bcoupons?\b|\bpromo codes?\b|\bon sale\b|\bsale\b|\d+% ?off/],
];

const ANGLE_PATTERNS: [string, RegExp][] = [
    ['testimonial', /\btestimonials?\b|\b(customer|real|user) (reviews?|stories|story|results)\b|\breviews?\b|\bsocial proof\b/],
    ['founder_story', /\bfounders?\b/],
    ['before_after', /\bbefore (and|&) after\b|\bbefore[- ]after\b/],
    ['ingredient_science', /\b(science|scientific|clinical|clinically|studies|ingredient[- ]led)\b/],
    ['contrarian', /\bcontrarian\b|\bmyths?\b/],
    ['education', /\b(educational|education|tips|how[- ]to)\b/],
    ['problem_solution', /\bproblem[- ]solution\b/],
    ['lifestyle', /\blifestyle\b/],
];

// Things the Meta Ad Library does not publish for these ads.
const UNSUPPORTED: [RegExp, string][] = [
    [/\b(spend|spent|spending|budgets?|how much (money|did|do|does)|cost per|cpm|cpc|cpa)\b/, "Meta doesn't publish how much brands spend on these ads, so I can't answer that."],
    [/\b(impressions?|reach|views|viewed|seen by|audience size)\b/, "Meta doesn't publish impressions or reach for these ads (only for political ads and ads shown in the EU), so I can't answer that."],
    [/\b(ctr|click[- ]?through|clicks|conversions?|convert|roas|revenue|sales numbers|profit|profitable|orders)\b/, "The Ad Library has no clicks, conversions or sales data, so I can't say how well an ad converts. The winner score (days running + variants) is the closest signal here."],
    [/\b(engagement|comments|shares|likes on (the|this|these) ads?|reactions)\b/, "The Ad Library doesn't show likes, comments or shares on ads. I only have each brand's page likes."],
    [/\b(age|ages|gender|men|women|demographics?|targeting|targeted at|interests)\b.*\b(target|targeted|targeting|audience|shown)\b|\bwho (is|are) (it|they|these ads) (shown|targeted)\b/, "Meta doesn't publish targeting or demographics for these ads. (The 'audience' label on each ad is an AI guess from the ad's text.)"],
    [/\b(countries|country|uk|europe|canada|australia|germany|india|pakistan)\b/, 'All ads here come from one search in the US Ad Library, so I can\'t compare countries.'],
    [/\b(over time|per month|by month|month by month|year over year|growth|historical|trends? over)\b/, 'This is one snapshot of ads that were live on Dec 22, 2026, so I can\'t show trends over time.'],
];

const METRIC_WORDS: [Metric, RegExp][] = [
    ['longest_video_sec', /\bvideo (length|lengths|duration|durations)\b|\b(length|duration) of (the )?videos?\b|\bhow long are the videos\b|\bseconds\b/],
    ['creative_variants', /\bvariants?\b|\bversions\b|\bvariations\b/],
    ['winner_score', /\bwinner score\b|\bscores?\b/],
    ['page_like_count', /\bpage likes\b|\bfollowers\b|\blikes\b/],
    ['days_running', /\bdays?\b|\brunning\b|\bhow long\b|\bage of\b|\bold\b|\brun time\b|\bruntime\b/],
];

export function ruleBasedPlan(question: string, knownBrands: string[]): Plan {
    const q = ` ${question.toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}%+'\s-]/gu, ' ').replace(/\s+/g, ' ')} `;
    const plan: Plan = { ...EMPTY_PLAN, keywords: [], brands: [], excludeBrands: [], offerTypes: [], excludeOfferTypes: [] };
    const has = (re: RegExp) => re.test(q);
    const parts: string[] = [];

    // Questions the data can't answer
    for (const [re, reason] of UNSUPPORTED) {
        if (has(re)) {
            plan.intent = 'unsupported';
            plan.unsupportedReason = reason;
            return plan;
        }
    }

    // Brands (several allowed; "except X" excludes)
    const aliases = brandAliases(knownBrands);
    const taken: [number, number][] = [];
    for (const { alias, name } of aliases) {
        const re = new RegExp(`(?<=\\s)${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:'s|s)?(?=\\s)`, 'g');
        for (const m of q.matchAll(re)) {
            const start = m.index ?? 0;
            const end = start + m[0].length;
            if (taken.some(([s, e]) => start < e && end > s)) continue; // part of a longer brand already found
            taken.push([start, end]);
            const list = negatedAt(q, start) ? plan.excludeBrands : plan.brands;
            if (!list.includes(name)) list.push(name);
        }
    }
    const shop = q.match(/\b(amazon|walmart|target|ulta|sephora|tiktok shop|shopify)\b/);
    if (shop && !plan.brands.length) {
        (negatedAt(q, shop.index ?? 0) ? plan.excludeBrands : plan.brands).push(shop[1]);
    }

    // What kind of answer
    const metricAsked = has(/\b(average|mean|median|typical)\b/);
    if (metricAsked) {
        plan.intent = 'average';
        plan.metric = (METRIC_WORDS.find(([, re]) => re.test(q))?.[0] as Metric) ?? 'days_running';
    } else if (plan.brands.length >= 2 || (plan.brands.length >= 1 && has(/\b(compare|comparison|versus|vs)\b/))) {
        plan.intent = 'compare';
    } else if (has(/\bwhat (share|percent|percentage|fraction|proportion)\b|\b(percent|percentage|share|proportion) of\b|%\s*of\b|\bhow much of\b/)) {
        plan.intent = 'percent';
    } else if (has(/\b(which|what|top|most active|biggest) (brands?|companies|advertisers)\b|\bbrands? (run|have|has|with|running) (the )?most\b|\bmost ads\b|\bwhich brand\b/)) {
        plan.intent = 'brands';
    } else if (has(/\bhow many\b|\bnumber of\b|\bcount\b|\bare there any\b/)) {
        plan.intent = 'count';
    }

    // Sort order
    const setSort = (s: Plan['sort']) => {
        plan.sort = s;
        plan.sortExplicit = true;
    };
    if (has(/\blongest videos?\b|\blongest video ads?\b/)) setSort('longest_video');
    else if (has(/\blongest[- ]running\b|\brunning (the )?longest\b|\boldest\b|\blongest\b/)) setSort('days_running');
    else if (has(/\b(newest|latest|most recent|recently launched|new ads|just launched|launched recently)\b/)) setSort('newest');
    else if (has(/\b(most|many|more) (creative )?(variants|versions|variations)\b|\btest(ing|ed|s)? the most\b|\bmost tested\b/)) setSort('creative_variants');
    else if (has(/\b(biggest|largest|most followed|most liked|most popular) (brands?|pages?|companies)\b|\bmost (page )?likes\b/)) setSort('page_like_count');

    // Days running
    const over = q.match(/\b(more than|over|at least|longer than|for over|older than|past|beyond)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|a|an)\s+(days?|weeks?|months?|years?)\b/);
    if (over) plan.minDays = Math.round((num(over[2]) ?? 1) * DAYS[over[3]]) + (/(more than|over|longer than|older than|beyond)/.test(over[1]) ? 1 : 0);
    else {
        const plus = q.match(/\b(\d+)\+ (days|weeks|months|years)\b/);
        if (plus) plan.minDays = Number(plus[1]) * DAYS[plus[2]];
        else if (has(/\b(year|years)[- ]long\b|\bfor a year\b/)) plan.minDays = 365;
    }
    const under = q.match(/\b(less than|under|within|in the last|last|fewer than|younger than)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|a|an)\s+(days?|weeks?|months?)\b/);
    if (under) plan.maxDays = Math.round((num(under[2]) ?? 1) * DAYS[under[3]]) - (/(less than|under|fewer than|younger than)/.test(under[1]) ? 1 : 0);
    if (plan.minDays !== null) parts.push(over ? `running ${over[1]} ${over[2]} ${over[3]}` : `running ${plan.minDays}+ days`);
    if (plan.maxDays !== null) parts.push(under ? `running ${under[1]} ${under[2]} ${under[3]}` : `running ${plan.maxDays} days or less`);
    // Asked about long-running ads? Show the longest first unless another order was asked for.
    if (plan.minDays !== null && !plan.sortExplicit) plan.sort = 'days_running';
    if (plan.maxDays !== null && !plan.sortExplicit) plan.sort = 'newest';

    // Video
    const vOver = q.match(/\b(longer than|more than|over|at least|above)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an)\s+(seconds?|secs?|minutes?|mins?)\b/);
    if (vOver) plan.minVideoSec = Math.round((num(vOver[2]) ?? 1) * SECONDS[vOver[3]]) + (/(longer than|more than|over|above)/.test(vOver[1]) ? 1 : 0);
    const vUnder = q.match(/\b(shorter than|less than|under|below|at most)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an)\s+(seconds?|secs?|minutes?|mins?)\b/);
    if (vUnder) plan.maxVideoSec = Math.round((num(vUnder[2]) ?? 1) * SECONDS[vUnder[3]]) - (/(shorter than|less than|under|below)/.test(vUnder[1]) ? 1 : 0);
    if (plan.minVideoSec !== null) parts.push(vOver ? `with a video ${vOver[1]} ${vOver[2]} ${vOver[3]}` : `with a video of ${plan.minVideoSec}+ seconds`);
    if (plan.maxVideoSec !== null) parts.push(vUnder ? `with a video ${vUnder[1]} ${vUnder[2]} ${vUnder[3]}` : `with a video of ${plan.maxVideoSec} seconds or less`);
    if (plan.minVideoSec === null && plan.maxVideoSec === null && plan.metric !== 'longest_video_sec') {
        const v = mention(q, /\bvideos?\b/);
        if (v) {
            plan.hasVideo = v === 'yes';
            parts.push(v === 'yes' ? 'with a video' : 'without a video');
        }
    }
    if (plan.metric === 'longest_video_sec') plan.hasVideo = true;
    if (has(/\b(image|static|photo) ads?\b/)) {
        plan.format = 'IMAGE';
        parts.push('image ads');
    }
    if (has(/\bcarousels?\b/)) {
        plan.format = 'CAROUSEL';
        parts.push('carousel ads');
    }

    // Creator / partnership ads
    const creator = mention(q, /\b(creator|creators|influencer|influencers|partnership|partnerships|ugc|collab|collabs|collaboration)\b/);
    if (creator) {
        plan.isPartnership = creator === 'yes';
        parts.push(creator === 'yes' ? 'creator (partnership) ads' : 'non-creator ads');
    }

    // Offers
    for (const [type, re] of OFFER_PATTERNS) {
        const m = mention(q, re);
        if (m === 'yes' && !plan.offerTypes.includes(type)) plan.offerTypes.push(type);
        if (m === 'no' && !plan.excludeOfferTypes.includes(type)) plan.excludeOfferTypes.push(type);
    }
    if (!plan.offerTypes.length && !plan.excludeOfferTypes.length) {
        const any = mention(q, /\b(offers?|deals?|promotions?|promos?)\b/);
        if (any) plan.hasOffer = any === 'yes';
    }
    if (plan.offerTypes.length) parts.push(`with a ${plan.offerTypes.map((o) => OFFER_NAME[o]).join(' or ')} offer`);
    if (plan.excludeOfferTypes.length) parts.push(`without a ${plan.excludeOfferTypes.map((o) => OFFER_NAME[o]).join(' or ')} offer`);
    if (plan.hasOffer === true) parts.push('with an offer');
    if (plan.hasOffer === false) parts.push('with no offer');

    // Angle and hook type
    for (const [type, re] of ANGLE_PATTERNS) {
        const m = mention(q, re);
        if (m === 'yes') {
            plan.angleType = type;
            parts.push(`using a ${pretty(type).toLowerCase()} angle`);
            break;
        }
        if (m === 'no') {
            plan.excludeAngleType = type;
            parts.push(`not using a ${pretty(type).toLowerCase()} angle`);
            break;
        }
    }
    if (has(/\bquestion hooks?\b|\bhooks? (that are|as|with) (a )?questions?\b|\bstart with a question\b/)) plan.hookType = 'question';
    else if (has(/\bcuriosity\b/)) plan.hookType = 'curiosity';
    else if (has(/\bbold claims?\b/)) plan.hookType = 'bold_claim';
    else if (has(/\bstory(telling)? hooks?\b/)) plan.hookType = 'story';
    if (plan.hookType) parts.push(`with a ${pretty(plan.hookType).toLowerCase()} hook`);

    // How many to show
    const lim = q.match(/\btop (\d+)\b|\b(\d+) (ads|examples)\b/);
    if (lim) plan.limit = Math.min(15, Math.max(1, Number(lim[1] ?? lim[2])));

    // Keywords: what's left that isn't a question word, number, brand or something used above
    const used = new Set<string>(
        [...plan.brands, ...plan.excludeBrands].flatMap((b) => b.toLowerCase().split(/\s+/)).concat(shop ? [shop[1]] : []),
    );
    const consumed =
        /^(testimonials?|reviews?|founders?|science|scientific|clinical|clinically|studies|contrarian|myths?|educational|education|tips|lifestyle|curiosity|bogo|discounts?|discounted|coupons?|bundles?|guarantees?|guaranteed|trials?|free|shipping|gift|gifts|freebies?|sale|promo|promos|promotion|promotions|amazon|walmart|target|ulta|sephora|shopify|tiktok|real|user|social|proof|question|questions|bold|claim|claims|story|stories|storytelling|before|after|problem|solution|money|back|off|code|codes|sample|samples|bottle|full|size|mini|minis|carousel|carousels|lack|lacking|cerave)$/;
    const keywords: string[] = [];
    for (const raw of q.split(' ')) {
        const w = raw.replace(/^'+|'+$/g, '').replace(/'s$/, '');
        if (w.length < 3 || STOP.has(w) || used.has(w) || /^\d/.test(w) || NUMBER_WORDS[w] || consumed.test(w)) continue;
        for (const k of SYNONYMS[w] ?? [w]) if (!keywords.includes(k)) keywords.push(k);
    }
    plan.keywords = keywords.slice(0, 5);
    if (plan.keywords.length) parts.unshift(`mentioning ${plan.keywords.map((k) => `"${k}"`).join(' or ')}`);
    const shopNames = shop ? [shop[1]] : [];
    const realBrands = plan.brands.filter((b) => !shopNames.includes(b));
    if (shop && plan.brands.includes(shop[1])) parts.unshift(`linking to ${shop[1]}`);
    if (realBrands.length) parts.unshift(`from ${realBrands.join(' or ')}`);
    if (plan.excludeBrands.length) parts.push(`not from ${plan.excludeBrands.join(' or ')}`);

    // Pattern questions get a short AI note (it may not state any numbers)
    plan.wantsAiNote = has(/\bhooks?\b|\bangles?\b|\bwhy\b|\bpatterns?\b|\bwhat do\b|\bcommon\b|\bthemes?\b|\bstrateg(y|ies)\b|\bsimilar\b|\bdifferen(t|ce|ces)\b|\bcompare\b|\badvertis(e|ing)\b|\bselling\b|\bpromot(e|ing)\b|\bmessag(e|es|ing)\b|\bclaims?\b/);
    plan.describes = parts.join(', ');
    return plan;
}
