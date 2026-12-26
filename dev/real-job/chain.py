"""The steps `steps.py` found, put in order and summed over the runs of each version.

    uv run --frozen python dev/real-job/chain.py dev/real-job/results-11-compare-options

For the first page and for each later message, prints each step in the order it happens,
as the median and the mean over a version's runs of its seconds and dollars in one run (a
step a run didn't take counts 0). Means add up to the span, and the last lines set them
beside the seconds `waits.json` timed and, over the whole session, the dollars in
`costs.json`. Leaf's own calls run beside the session, so they have dollars and no seconds.
"""

import json
import re
import statistics
import sys
from pathlib import Path

CHECKS = ("leaf page check", "leaf page check --render")
READS = "read instructions"


def slot(step: dict, seen: set[str], span: str) -> str:
    """The step's place in the chain, given those before it."""
    who, name = step["who"], step["name"]
    if who == "Leaf's call":
        return f"Leaf's call: {name}"
    if who == "hook":
        return "hook: before the first model turn, or a wait between turns"
    if who == "command":
        if name in CHECKS:
            return "command: leaf page check"
        if name in ("leaf server start", "leaf page stamp", "leaf page export"):
            return "command: leaf page stamp, server start or page export"
        if name == "leaf page init":
            return "command: leaf page init and page reference"
        if name in ("look at pictures", "other command", "write files"):
            return "command: read pictures, small edits"
        return f"command: {name}"
    asks = step["asks"]
    if not asks:
        return "model: closing message"
    if "load the skill" in asks:
        return "model: ask for the skill"
    drew = any(
        a in CHECKS or a in ("write files", "its own browser script") for a in asks
    )
    if span == "first":
        if "model: write the page" in seen:
            return "model: look, fix, check and serve"
        if drew:
            return "model: write the page"
        if "leaf page init" in asks:
            return "model: plan, and ask for page init and more guides"
        return "model: ask for guides"
    if "leaf thread reply" in asks and not drew:
        return "model: write the reply"
    if "model: change the page" in seen:
        return "model: look and fix"
    return (
        "model: change the page"
        if drew
        else "model: ask for guides or the page's state"
    )


ORDER = (
    "hook: before", "Leaf's call: title", "Leaf's call: say", "model: ask for the skill",
    "command: load", "model: ask for guides", "command: read instructions", "model: plan",
    "command: leaf page init", "model: write the reply", "command: leaf thread reply",
    "model: write the page", "model: change the page", "command: leaf page check",
    "command: its own", "model: look", "command: leaf page stamp", "command: read pictures",
    "command:", "model: closing", "Leaf's call: check", "Leaf's call: write",
)  # fmt: skip


def rank(name: str) -> int:
    return next(i for i, start in enumerate(ORDER) if name.startswith(start))


def chains(side: dict) -> dict[str, dict[str, list[float]]]:
    """For each span of a session, each step's [seconds, dollars]."""
    got = {}
    for number, span in enumerate(side["spans"]):
        name = "decisions" if "decisions" in span["name"] else span["name"]
        total, seen = got.setdefault(name, {}), set()
        for step in side["steps"]:
            if step.get("span") != number:
                continue
            place = slot(step, seen, span["name"])
            seen.add(place)
            one = total.setdefault(place, [0.0, 0.0])
            one[0] += step["seconds"]
            one[1] += step["dollars"]
        one = total.setdefault("(measured)", [0.0, 0.0])
        one[0] += span["seconds"]
    return got


def version(name: str) -> str:
    return re.sub(r"\d+$", "", name.rsplit("-", 1)[1])


def table(title: str, runs: list[dict]) -> float:
    print(f"\n### {title}, {len(runs)} sessions\n")
    print("| step | median s | mean s | median $ | mean $ | in runs |")
    print("| --- | --- | --- | --- | --- | --- |")
    names = sorted({n for r in runs for n in r if n != "(measured)"}, key=rank)
    whole = [0.0, 0.0]
    for name in names:
        seconds, dollars = ([r.get(name, (0, 0))[i] for r in runs] for i in (0, 1))
        took, paid = statistics.mean(seconds), statistics.mean(dollars)
        whole[0] += took
        whole[1] += paid
        print(
            f"| {name} | {statistics.median(seconds):.1f} | {took:.1f} | "
            f"{statistics.median(dollars):.3f} | {paid:.3f} | "
            f"{sum(name in r for r in runs)} |"
        )
    timed = statistics.mean([r["(measured)"][0] for r in runs])
    print(f"| sum of means | | {whole[0]:.1f} | | {whole[1]:.3f} | |")
    print(f"| timed by waits.py | | {timed:.1f} | | | |")
    return whole[1]


if __name__ == "__main__":
    place = Path(sys.argv[1])
    kept = json.loads((place / "steps.json").read_text())
    groups = {
        f"Leaf, {v}": [] for v in sorted({version(r) for r in kept}, reverse=True)
    }
    groups["plain"] = []
    for run, sides in kept.items():
        costs = {
            c["kind"]: c["dollars"]
            for c in json.loads((place / run / "costs.json").read_text()).values()
        }
        groups[f"Leaf, {version(run)}"].append((chains(sides["leaf"]), costs["leaf"]))
        groups["plain"].append((chains(sides["plain"]), costs["plain"]))
    for group, sessions in groups.items():
        paid = 0.0
        for span in ("first", "decisions", "question", "change", "other", "follow-up"):
            runs = [s[span] for s, _ in sessions if span in s]
            if runs:
                paid += table(f"{group}: {span}", runs) * len(runs) / len(sessions)
        measured = statistics.mean([cost for _, cost in sessions])
        print(f"\n{group}: steps ${paid:.3f} a session, costs.json ${measured:.3f}")
