"""Every number in the report: split.py [FOLDER], into split.md or split-FOLDER.md. Leaf minus plain throughout, a request at a time (the mean of its two pages a side)."""
import json
import random
import statistics as st
import sys
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).parents[1]
sys.path.insert(0, str(HERE))
import price  # noqa: E402
from pick import ALL, CHECK, SEARCH  # noqa: E402

FOLDER = sys.argv[1] if len(sys.argv) > 1 else "visits"
tag = "" if FOLDER == "visits" else f"-{FOLDER}"
visits = price.load(FOLDER)
have = {name for name in ALL if all(any(v["request"] == name and v["side"] == s for v in visits) for s in ("leaf", "plain"))}
kinds_path = HERE / f"kinds{tag}.json"
kinds = json.loads(kinds_path.read_text()) if kinds_path.exists() else {}
KINDS = ["reading to find an answer", "scrolling or searching", "opening something closed", "working the page's controls", "choosing or sending", "writing to the agent", "dealing with Leaf", "waiting for the page"]


def total(visit, part, account, word=None, cause=None, kind=None):
    prices = {**price.PRICES, "word": word or price.PRICES["word"]}
    slug = f"{visit['request']}-{visit['side']}-{visit['run']}"
    seconds = 0
    for i, step in enumerate(visit["steps"]):
        if part == 1 and step["part"] == 2 or part == 2 and step["part"] == 1:
            continue
        if kind and (i == 0 or kinds.get(slug, [None] * 999)[i - 1] != kind):
            continue
        if account == "machine":
            seconds += step["machine"]
        else:
            spent = price.person(step, prices)
            seconds += sum(spent.values()) if cause is None else spent[cause]
    return seconds


def gaps(names, f, drop=()):
    """The gap in `f` for each request that has pages on both sides."""
    out = {}
    for name in names:
        sides = [[f(v) for v in visits if v["request"] == name and v["side"] == side and id(v) not in drop] for side in ("leaf", "plain")]
        if all(sides):
            out[name] = st.mean(sides[0]) - st.mean(sides[1])
    return out


def chance(names, f, times=4000):
    """How far from nothing the mean gap would stray, nineteen times in twenty, if a request's pages were dealt to the sides at random."""
    rng, drawn = random.Random(1), []
    pools = [([f(v) for v in visits if v["request"] == n and v["side"] == "leaf"], [f(v) for v in visits if v["request"] == n and v["side"] == "plain"]) for n in names]
    pools = [p for p in pools if p[0] and p[1]]
    for _ in range(times):
        each = []
        for a, b in pools:
            both = a + b
            rng.shuffle(both)
            each.append(st.mean(both[: len(a)]) - st.mean(both[len(a) :]))
        drawn.append(abs(st.mean(each)))
    return sorted(drawn)[int(times * 0.95)]


def slowest(f):
    return {id(v) for side in ("leaf", "plain") for v in sorted((v for v in visits if v["side"] == side), key=f)[-3:]}


out = []
say = lambda *cells: out.append("| " + " | ".join(str(c) for c in cells) + " |")
r = lambda x: f"{x:.1f}"
names = [n for n in ALL if n in have]
out.append(f"# The split\n\n{len(visits)} visits, {len(names)} requests with both sides. Leaf minus plain, in seconds.\n\n## The gap\n")
say("Account", "Up to", "Leaf, mean", "Plain, mean", "Leaf, median", "Plain, median", "Gap, mean", "Gap, median request", "Without the 3 slowest a side", "Chance alone, 19 in 20 within", "Requests where Leaf is slower")
say(*["---"] * 11)
for account in ("machine", "person"):
    for part, upto in ((1, "the last answer"), (0, "the end")):
        f = lambda v: total(v, part, account)
        side = {s: [f(v) for v in visits if v["side"] == s] for s in ("leaf", "plain")}
        g = gaps(names, f)
        cut = gaps(names, f, slowest(f))
        say(account, upto, r(st.mean(side["leaf"])), r(st.mean(side["plain"])), r(st.median(side["leaf"])), r(st.median(side["plain"])), r(st.mean(g.values())), r(st.median(g.values())), r(st.mean(cut.values())), "±" + r(chance(names, f)), f"{sum(x > 0 for x in g.values())} of {len(g)}")
out.append("\nThe person's account at other reading speeds:\n")
say("Seconds a word", "Gap to the last answer", "Gap to the end")
say(*["---"] * 3)
for word in (0.1875, 0.25, 0.3125):
    say(word, *(r(st.mean(gaps(names, lambda v: total(v, part, "person", word)).values())) for part in (1, 0)))

out.append("\n## By cause, in the person's account\n")
for part, title in ((1, "Up to the last answer"), (2, "After it")):
    out.append(f"\n{title}:\n")
    say("Cause", "Leaf", "Plain", "Gap", "Chance", "Gap, search eight", "Gap, check eight")
    say(*["---"] * 7)
    for cause in price.CAUSES:
        f = lambda v: total(v, part, "person", cause=cause)
        say(cause, *(r(st.mean(f(v) for v in visits if v["side"] == s)) for s in ("leaf", "plain")), r(st.mean(gaps(names, f).values())), "±" + r(chance(names, f)), *(r(st.mean(gaps([n for n in half if n in have], f).values())) for half in (SEARCH, CHECK)))
if kinds:
    out.append("\n## By kind of step\n")
    for account in ("machine", "person"):
        out.append(f"\nThe {account}'s account, whole visit:\n")
        say("Kind", "Leaf", "Plain", "Gap", "Gap to the last answer", "Gap after it", "Chance", "Gap, search eight", "Gap, check eight")
        say(*["---"] * 9)
        for kind in KINDS:
            f = lambda v, part=0: total(v, part, account, kind=kind)
            say(kind, *(r(st.mean(f(v) for v in visits if v["side"] == s)) for s in ("leaf", "plain")), r(st.mean(gaps(names, f).values())), r(st.mean(gaps(names, lambda v: f(v, 1)).values())), r(st.mean(gaps(names, lambda v: f(v, 2)).values())), "±" + r(chance(names, f)), *(r(st.mean(gaps([n for n in half if n in have], f).values())) for half in (SEARCH, CHECK)))

out.append("\n## What the machine's seconds were\n")
say("", "Leaf", "Plain", "Gap", "Chance")
say(*["---"] * 5)
count = {
    "thinking and writing": lambda v: sum(s["think"] for s in v["steps"]),
    "the page and the tool": lambda v: sum(s["tool"] for s in v["steps"]),
    "steps": lambda v: len(v["steps"]) - 1,
    "steps to the last answer": lambda v: sum(s["part"] == 1 for s in v["steps"]) - 1,
    "seconds of thinking a step": lambda v: sum(s["think"] for s in v["steps"]) / (len(v["steps"]) - 1),
    "tokens the player wrote, report included": lambda v: v["player"]["output_tokens"],
    "words typed or sent": lambda v: sum(len(" ".join(s["args"]).split()) for s in v["steps"] if s["do"] in ("type", "say")),
    "words of the page read, to the last answer": lambda v: sum(s["new"]["page_n"] for s in v["steps"] if s["part"] == 1),
    "words of the page read, in all": lambda v: sum(s["new"]["page_n"] for s in v["steps"]),
    "Leaf's own words read": lambda v: sum(s["new"]["leaf_n"] for s in v["steps"]),
    "windows scrolled, to the last answer": lambda v: sum(s["windows"] for s in v["steps"] if s["part"] == 1),
    "windows scrolled, in all": lambda v: sum(s["windows"] for s in v["steps"]),
    "things sent to the assistant": lambda v: sum(s["do"] == "say" for s in v["steps"]) + sum(e["kind"] != "seen" for e in v["events"]),
    "presses": lambda v: sum(s["do"] in ("click", "choose") for s in v["steps"]),
}
for label, f in count.items():
    say(label, *(r(st.mean(f(v) for v in visits if v["side"] == s)) for s in ("leaf", "plain")), r(st.mean(gaps(names, f).values())), "±" + r(chance(names, f)))

out.append("\n## By request\n")
say("Request", "Half", "Machine, to the last answer", "Machine, to the end", "Person, to the last answer", "Person, to the end")
say(*["---"] * 6)
for name in names:
    say(name, "search" if name in SEARCH else "check", *(r(gaps([name], lambda v: total(v, part, account))[name]) for account in ("machine", "person") for part in (1, 0)))

if (HERE / "places.json").exists():
    places = {row["page"]: row for row in json.loads((HERE / "places.json").read_text())}
    out.append("\n## Where the answers stood\n")
    say("", "Leaf", "Plain")
    say(*["---"] * 3)
    rows = {s: [row for slug, row in places.items() if f"-{s}-" in slug] for s in ("leaf", "plain")}
    if all(rows.values()):
        q = {s: [a for row in rows[s] for a in row["answers"]] for s in rows}
        say("windows of page, mean", *(r(st.mean(x["windows"] for x in rows[s])) for s in rows))
        say("words on the page as it opens, mean", *(r(st.mean(x["words"] for x in rows[s])) for s in rows))
        say("words folded away, mean", *(r(st.mean(x["words_folded"] for x in rows[s])) for s in rows))
        say("windows down to an answer, mean", *(r(st.mean(a["windows_down"] for a in q[s] if a["windows_down"] is not None)) for s in rows))
        say("windows down to the lowest of the three, mean", *(r(st.mean(max((a["windows_down"] or 0) for a in row["answers"]) for row in rows[s])) for s in rows))
        say("words above an answer, mean", *(r(st.mean(a["words_above"] for a in q[s] if a["words_above"] is not None)) for s in rows))
        for k, label in (("at_top", "answers in the first window"), ("folded", "answers only in something folded"), ("nowhere", "answers no line gives outright")):
            say(label, *(f"{sum(a[k] for a in q[s])} of {len(q[s])}" for s in rows))
wrong = [f"{v['request']}-{v['side']}-{v['run']} {v['answers']}" for v in visits if not all(v["right"])]
out.append(f"\nRight: {sum(sum(v['right']) for v in visits)} of {3 * len(visits)}. Wrong on: {wrong or 'none'}. Visits cost ${sum(v['dollars'] or 0 for v in visits):.2f}.")
(HERE / f"split{tag}.md").write_text("\n".join(out) + "\n")
print("\n".join(out))
