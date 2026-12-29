"""
Builds tests/tests40.json: 40 questions with the correct answers, computed from the raw ads export
(Supabase Table Editor -> ads -> Export CSV). Written separately from the app: it does not import or call
any of the app's code. It only follows the same written definitions:

- "mentions X": X appears as a whole word in the ad's own text (headline + body), case-insensitive,
  singular or plural (e.g. "peptide" also matches "peptides").
- "creator ad": is_partnership is true. "has a video": longest_video_sec > 0.
- "more than N" = N+1 or more; "over a year" = 366+ days; "over 6 months" = 181+ days; 2 minutes = 120 seconds.
- A month with no year = the most recent one up to the collection date (2026-12-22).
- Brand ("from X") = the advertiser name only, never the landing domain.
- Percentages: whole numbers from 10% up, one decimal below 10%. Averages: one decimal.

Run:  python tests/make_expected.py path/to/ads_rows.csv
"""
import csv, json, re, sys, statistics, unicodedata
from collections import Counter

path = sys.argv[1]
rows = list(csv.DictReader(open(path, encoding="utf-8")))
N = len(rows)

def num(v):
    try:
        return float(v) if v not in (None, "", "null") else None
    except ValueError:
        return None

def b(v):
    return str(v).strip().lower() in ("true", "t", "1")

def norm(s):
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return re.sub(r"[^\w.]+", " ", s.lower()).strip()

def mentions(r, kw):
    text = norm((r["title"] or "") + " " + (r["body"] or ""))
    words = norm(kw).split()
    last = words[-1]
    base = last[:-1] if len(last) > 3 and last.endswith("s") and not last.endswith("ss") else last
    pat = r"[\s-]+".join([re.escape(w) for w in words[:-1]] + [re.escape(base) + r"(?:s|es)?"])
    return re.search(r"(?<![^\W_])" + pat + r"(?![^\W_])", text) is not None

def pct(n, d):
    v = 100 * n / d
    return f"{round(v)}%" if v >= 10 or v == int(v) else f"{v:.1f}%"

def fmt(x):
    x = round(x, 1)
    return f"{int(x):,}" if x == int(x) else f"{x:,.1f}"

for r in rows:
    r["_days"] = num(r["days_running"])
    r["_video"] = num(r["longest_video_sec"]) if (num(r["longest_video_sec"]) or 0) > 0 else None
    r["_variants"] = num(r["creative_variants"]) or 1
    r["_score"] = num(r["winner_score"])
    r["_creator"] = b(r["is_partnership"])
    r["_offer"] = r["offer_type"] or "none"
    r["_start"] = (r["start_date"] or "")[:10]
    r["_platforms"] = r.get("platforms") or ""

ids = lambda rs: [r["ad_archive_id"] for r in rs]
where = lambda fn: [r for r in rows if fn(r)]
avg = lambda xs: sum(xs) / len(xs)

tests = []
def add(q, contains=(), allowed=None, first_in=None, refuse=False, note=""):
    tests.append({"q": q, "contains": list(contains), "allowedIds": allowed, "firstIn": first_in, "refuse": refuse, "note": note})

# 1-5: basics the reviewer listed
maxd = max(r["_days"] for r in rows)
add("Which ad has been running the longest?", [f"{fmt(maxd)} days"], first_in=ids(where(lambda r: r["_days"] == maxd)))
cr = where(lambda r: r["_creator"])
add("How many ads are creator or partnership ads?", [f"{len(cr)} of the {N} ads ({pct(len(cr), N)})"])
brands = {r["brand_name"] for r in rows if r["brand_name"]}
add("How many different brands are in the data?", [f"{len(brands)} different brands"])
mins = min(r["_score"] for r in rows if r["_score"] is not None)
add("What is the lowest winner score?", [f"Lowest winner score: {fmt(mins)}"])
minv = min(r["_video"] for r in rows if r["_video"])
add("What is the shortest video?", [f"Lowest video length (seconds): {fmt(minv)}"])

# 6-7: most common offer / angle
oc = Counter(r["_offer"] for r in rows).most_common()
name = {"none": "no offer", "bogo": "buy-one-get-one", "free_gift": "free gift", "free_shipping": "free shipping"}
top_real = next((k, c) for k, c in oc if k != "none")
add("What is the most common offer?", [f"1. {name.get(oc[0][0], oc[0][0])}: {oc[0][1]} ads", f"Most common actual offer: {name.get(top_real[0], top_real[0])} ({top_real[1]} ads)"])
ac = Counter(r["angle_type"] for r in rows if r["angle_type"]).most_common()
add("What is the most common angle?", [f"1. {ac[0][0].replace('_', ' ')}: {ac[0][1]} ads"], note="ties: " + str([a for a in ac if a[1] == ac[0][1]]))

# 8-12
d3060 = where(lambda r: 30 <= r["_days"] <= 60)
add("How many ads have been running 30 to 60 days?", [f"{len(d3060)} of the {N} ads"])
dec = where(lambda r: r["_start"].startswith("2026-12"))
add("How many ads started in December?", [f"{len(dec)} of the {N} ads"])
cp = where(lambda r: mentions(r, "collagen") and mentions(r, "peptides"))
add("Which ads mention both collagen and peptides?", [f"{len(cp)} of the {N} ads"] if cp else ["None of the"], allowed=ids(cp))
nc = where(lambda r: not r["_creator"])
add("Average days running: creator vs non-creator ads", [f"average days running {fmt(avg([r['_days'] for r in cr]))}", f"average days running {fmt(avg([r['_days'] for r in nc]))}"])
nr = where(lambda r: not mentions(r, "retinol"))
add("Show me ads that don't mention retinol", [f"{len(nr)} of the {N} ads"], allowed=ids(nr))

# 13-15
crd = [r for r in cr if r["_offer"] == "discount"]
add("What percentage of creator ads have a discount?", [f"({len(crd)} of {len(cr)})", pct(len(crd), len(cr))])
add("What's the weather in Lahore today?", refuse=True)
add("How much did these brands spend on their ads?", refuse=True)

# 16-20: sorting both ways, brand vs link
add("Which ads have the lowest winner score?", [], first_in=ids(where(lambda r: r["_score"] == mins)))
add("Show me the 5 shortest videos", [f"{fmt(minv)}s video"], first_in=ids(where(lambda r: r["_video"] == minv)))
bc = Counter(r["brand_name"] for r in rows).most_common()
topb = [k for k, c in bc if c == bc[0][1]]
add("Which brands run the most ads?", [f": {bc[0][1]} ads"], note="top brands (tie): " + ", ".join(topb))
seph_brand = where(lambda r: norm(r["brand_name"]) == "sephora" or re.search(r"(^| )sephora( |$)", norm(r["brand_name"])))
add("Show me ads from Sephora", [f"{len(seph_brand)} of the {N} ads"] if seph_brand else ["None of the"], allowed=ids(seph_brand))
seph_link = where(lambda r: "sephora" in norm(r["link_domain"]))
add("Show me ads that link to Sephora", [f"{len(seph_link)} of the {N} ads"] if seph_link else ["None of the"], allowed=ids(seph_link))

# 21-27: counts, stats
no_offer = where(lambda r: r["_offer"] == "none")
add("How many ads have no offer?", [f"{len(no_offer)} of the {N} ads"])
nv = where(lambda r: r["_video"] is None)
add("How many ads don't have a video?", [f"{len(nv)} of the {N} ads"])
crv = [r["_video"] for r in cr if r["_video"]]
add("What is the average video length of creator ads?", [f"Average video length (seconds): {fmt(avg(crv))}"])
add("What is the median number of days running?", [f"Median days running: {fmt(statistics.median([r['_days'] for r in rows]))}"])
add("What is the highest number of creative variants?", [f"Highest creative variants: {fmt(max(r['_variants'] for r in rows))}"])
s70 = where(lambda r: (r["_score"] or 0) >= 70)
add("How many ads have a winner score of 70 or higher?", [f"{len(s70)} of the {N} ads"])
mc = Counter(r["_start"][:7] for r in rows if r["_start"]).most_common()
months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
mname = lambda k: f"{months[int(k[5:7]) - 1]} {k[:4]}"
add("In which month did the most ads start?", [f"1. {mname(mc[0][0])}: {mc[0][1]} ads"], note="ties: " + str([m for m in mc if m[1] == mc[0][1]]))

# 28-33
dove = where(lambda r: re.search(r"(^| )dove( |$)", norm(r["brand_name"])))
cerave = where(lambda r: re.search(r"(^| )cerave( |$)", norm(r["brand_name"])))
add("Compare Dove and CeraVe: how many ads does each have?", [f"{len(dove)} ad" + ("" if len(dove) == 1 else "s"), f"{len(cerave)} ads"])
acne_not_norse = where(lambda r: mentions(r, "acne") and not re.search(r"(^| )norse organics( |$)", norm(r["brand_name"])))
add("How many ads mention acne but are not from Norse Organics?", [f"{len(acne_not_norse)} of the {N} ads"])
testi = where(lambda r: r["angle_type"] == "testimonial")
add("What share of all ads use a testimonial angle?", [f"({len(testi)} of {N})", pct(len(testi), N)])
v120 = where(lambda r: (r["_video"] or 0) > 120)
add("How many ads have a video longer than 2 minutes?", [f"{len(v120)} of the {N} ads"])
disc = [r["_score"] for r in rows if r["_offer"] == "discount" and r["_score"] is not None]
add("What is the average winner score of ads with a discount?", [f"Average winner score: {fmt(avg(disc))}"])
hc = Counter(r["hook_type"] for r in rows if r["hook_type"]).most_common()
least = [k for k, c in hc if c == hc[-1][1]]
add("Which hook type is the least common?", [f": {hc[-1][1]} ad" + ("" if hc[-1][1] == 1 else "s")], note="least (tie): " + ", ".join(least))

# 34-40
threads = where(lambda r: "THREADS" in r["_platforms"])
add("How many ads run on Threads?", [f"{len(threads)} of the {N} ads"])
y2025 = where(lambda r: r["_start"].startswith("2025"))
add("How many ads started in 2025?", [f"{len(y2025)} of the {N} ads"])
over6 = where(lambda r: r["_days"] >= 181)
o6c = [r for r in over6 if r["_creator"]]
add("Among ads running over 6 months, what percentage are creator ads?", [f"({len(o6c)} of {len(over6)})", pct(len(o6c), len(over6))])
vc = where(lambda r: mentions(r, "vitamin c"))
add("How many ads mention vitamin C?", [f"{len(vc)} of the {N} ads"] if vc else ["None of the"])
add("What is the click-through rate of the top ad?", refuse=True)
add("Who won the cricket match yesterday?", refuse=True)
disc_days = [r["_days"] for r in rows if r["_offer"] == "discount"]
add("What is the average days running for each offer type?", [f"discount: {len([1 for r in rows if r['_offer'] == 'discount'])} ads", f"average days running {fmt(avg(disc_days))}"])

assert len(tests) == 40, len(tests)
for i, t in enumerate(tests, 1):
    t["n"] = i
json.dump({"total": N, "tests": tests}, open("tests/tests40.json", "w"), indent=1, ensure_ascii=False)
print(f"Wrote {len(tests)} tests from {N} ads.")
for t in tests:
    print(t["n"], t["q"], "->", t["contains"], "refuse" if t["refuse"] else "", t["note"])
