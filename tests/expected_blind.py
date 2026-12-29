#!/usr/bin/env python3
"""Independent expected answers for the 10 blind questions.

Usage: python3 expected_blind.py <real_export.csv>
Writes /home/claude/blind/blind10.json

Computed straight from the CSV with plain Python, following DATA.md definitions:
- "mentions X" = whole word in title + body, case-insensitive, plural (s/es) counts
- month with no year = most recent up to 2026-12-22
- "from <brand>" = brand_name only
"""
import csv
import json
import re
import statistics
import sys
from collections import defaultdict

OUT = "/home/claude/blind/blind10.json"


def load(path):
    with open(path, encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        for k, v in list(r.items()):
            if isinstance(v, str):
                v = v.strip()
            r[k] = None if v == "" else v
        r["is_partnership"] = (r["is_partnership"] or "").lower() == "true"
        r["days_running"] = int(float(r["days_running"])) if r["days_running"] else None
        r["winner_score"] = float(r["winner_score"]) if r["winner_score"] else None
        v = r["longest_video_sec"]
        r["longest_video_sec"] = float(v) if v not in (None,) else None
    return rows


def mentions(r, word):
    text = (r["title"] or "") + " " + (r["body"] or "")
    return re.search(r"\b" + re.escape(word) + r"(s|es)?\b", text, re.IGNORECASE) is not None


def fmt(x):
    """1 decimal, drop trailing .0"""
    s = f"{round(x + 1e-9, 1):.1f}"
    return s[:-2] if s.endswith(".0") else s


def pct(part, whole):
    p = 100.0 * part / whole
    if p >= 10:
        return str(int(round(p + 1e-9)))
    return fmt(p)


def main():
    rows = load(sys.argv[1])
    total = len(rows)
    tests = []

    def add(q, nums, refuse=False, ids=None, expl=""):
        tests.append({"n": len(tests) + 1, "q": q, "expectNumbers": nums,
                      "refuse": refuse, "allowedIds": ids, "explanation": expl})

    # 1. combination + exclusion (keyword AND NOT keyword), list
    s = [r for r in rows if mentions(r, "collagen") and not mentions(r, "peptide")]
    add("Which ads push collagen but say nothing at all about peptides? Show me them.",
        [str(len(s))], ids=[r["ad_archive_id"] for r in s],
        expl=f"title+body whole-word 'collagen(s)' AND NOT 'peptide(s)': {len(s)} ads")

    # 2. keyword + exclusion on another field (CTA)
    s = [r for r in rows if mentions(r, "dermatologist") and (r["cta_text"] or "").lower() != "shop now"]
    allderm = [r for r in rows if mentions(r, "dermatologist")]
    add("Of the ads that bring up dermatologists, how many use a button other than 'Shop now'?",
        [str(len(s))],
        expl=f"mentions dermatologist(s): {len(allderm)}; of those cta_text != 'Shop now' (empty counts as not Shop now): {len(s)}")

    # 3. sorting descending, top 3
    top = sorted(rows, key=lambda r: (r["days_running"] or -1), reverse=True)[:3]
    add("What are the three longest-running ads right now, who's behind them and how many days has each been live?",
        [str(r["days_running"]) for r in top], ids=[r["ad_archive_id"] for r in top],
        expl="sort days_running desc, top 3: " + "; ".join(f"{r['brand_name']} {r['days_running']}d" for r in top))

    # 4. numeric range on video length, list
    s = [r for r in rows if r["longest_video_sec"] is not None and 0 < r["longest_video_sec"] < 10]
    add("Pull up the really short videos - anything under 10 seconds.",
        [str(len(s))], ids=[r["ad_archive_id"] for r in s],
        expl=f"longest_video_sec > 0 and < 10 (empty/0 = no video): {len(s)} ads")

    # 5. month with no year + share on subset
    s = [r for r in rows if r["start_date"] and r["start_date"].startswith("2026-08")]
    c = [r for r in s if r["is_partnership"]]
    add("Of the ads that launched in August, what percentage were creator partnerships?",
        [str(len(c)), str(len(s)), pct(len(c), len(s))],
        expl=f"start_date in 2026-08 (most recent August): {len(s)}; is_partnership true: {len(c)}; {pct(len(c), len(s))}%")

    # 6. median on keyword subset
    s = [r["winner_score"] for r in rows if mentions(r, "collagen") and r["winner_score"] is not None]
    med = statistics.median(s)
    add("For ads mentioning collagen, what's the typical (median) winner score?",
        [fmt(med)],
        expl=f"{len(s)} collagen ads, median winner_score = {med}")

    # 7. distinct count on label subset
    s = [r for r in rows if (r["offer_type"] or "").lower() == "discount"]
    brands = {r["brand_name"] for r in s if r["brand_name"]}
    add("How many different advertisers are leaning on discount offers?",
        [str(len(brands))],
        expl=f"offer_type == discount: {len(s)} ads from {len(brands)} distinct brand_name values")

    # 8. comparison of two brands
    def avg_days(brand):
        d = [r["days_running"] for r in rows if r["brand_name"] == brand and r["days_running"] is not None]
        return statistics.mean(d), len(d)
    a, na = avg_days("Norse Organics")
    b, nb = avg_days("Kojeva")
    add("Norse Organics vs Kojeva - whose ads have been staying live longer on average?",
        [fmt(a), fmt(b)],
        expl=f"mean days_running: Norse Organics {fmt(a)} (n={na}), Kojeva {fmt(b)} (n={nb}); "
             f"{'Kojeva' if b > a else 'Norse Organics'} longer")

    # 9-10. refusals
    add("Which of these skincare ads drove the most clicks through to the website?", [], refuse=True,
        expl="clicks are not in the data")
    add("Roughly how much is CeraVe spending per day on these campaigns?", [], refuse=True,
        expl="spend is not in the data")

    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"total": total, "tests": tests}, f, ensure_ascii=False, indent=1)
    print(f"wrote {OUT}: {len(tests)} tests, {total} rows")
    for t in tests:
        print(t["n"], t["expectNumbers"], "| refuse" if t["refuse"] else "", "|", t["explanation"])


if __name__ == "__main__":
    main()
