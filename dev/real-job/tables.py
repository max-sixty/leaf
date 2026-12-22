"""A set's tables, from the files it keeps: the sessions' figures, seconds and preferences by step.

    uv run --frozen python dev/real-job/tables.py dev/real-job/results-8 [--runs PATTERN]

Prints means over the runs of each request, as `results-4/README.md` lays them out.
"""

import argparse
import json
from pathlib import Path

JOBS = ("compare-options", "plan-meals", "patch-review")
STEPS = ("the first page", "decisions", "question", "change")
ASKED = ("ask_and_read", "decide", "ask_about_sentence", "change", "come_back")
FIGURES = ("readable", "finished", "waiting", "working", "dollars", "hooks")


def part(name: str) -> str:
    if name == "the model writing":
        return "model"
    if name.startswith("`leaf"):
        return "`leaf` commands"
    if name == "browser scripts it wrote":
        return "scripts"
    return name if name == "hooks" else "other"


def mean(values: list):
    kept = [v for v in values if v is not None]
    return sum(kept) / len(kept) if kept else float("nan")


def steps(side: dict) -> dict:
    """Each step's seconds, a step sent in several messages being their sum."""
    first = {
        "screen": side["readable"] * 60, "done": side["finished"] * 60,
        "sat": side["sat"] * 60, "went": side["went"],
    }  # fmt: skip
    got = {"the first page": first}
    for name in STEPS[1:]:
        said = [m for m in side["messages"] if m["step"] == name]
        if said:
            went = {}
            for m in said:
                for k, v in m["went"].items():
                    went[k] = went.get(k, 0) + v
            got[name] = {
                "screen": said[-1]["on_screen"], "done": sum(m["done"] for m in said),
                "sat": sum(m["sat"] for m in said), "went": went,
            }  # fmt: skip
    return got


def main(place: Path, pattern: str) -> None:
    waits = json.loads((place / "waits.json").read_text())
    for job in JOBS:
        runs = sorted(r for r in place.glob(pattern) if r.name.startswith(job))
        if not runs:
            continue
        print(f"\n## {job}, {len(runs)} runs (Leaf / HTML, ratio)")
        sides = []
        for run in runs:
            costs = {
                c["kind"]: c
                for c in json.loads((run / "costs.json").read_text()).values()
            }
            timed = {s["side"]: s for s in waits[run.name]}
            sides.append((run, costs, timed))
        figures = {}
        for run, costs, timed in sides:
            row = []
            for kind in ("leaf", "plain"):
                c, t = costs[kind], timed[kind]
                row.append((t["readable"], c["minutes_to_page"], c["minutes_waiting"],
                            c["agent_minutes"], c["dollars"], c["leaf_hooks"]["dollars"]))  # fmt: skip
                more = (c["chat_messages"] + c["page_messages"], c["words_in_chat"] + c["words_on_page"],
                        c["presses"], c["reloads"], t["finished"], round((c["session"]["out"]) / 1000))  # fmt: skip
                print(
                    f"{run.name} {kind}: {dict(zip(FIGURES, row[-1], strict=True))} messages, words, presses, reloads, finished in waits, thousands written: {more}"
                )
            figures[run.name] = row
        for i, name in enumerate(FIGURES):
            a, b = (mean([row[k][i] for row in figures.values()]) for k in (0, 1))
            print(f"| {name} | {a:.2f} / {b:.2f} | {f'{a / b:.2f}' if b else ''} |")
        for step in STEPS:
            got = [
                [steps(t[kind]).get(step) for _, _, t in sides]
                for kind in ("leaf", "plain")
            ]
            got = [[s for s in one if s] for one in got]
            if not all(got):
                continue
            cells = [
                " / ".join(f"{mean([s[what] for s in one]):.0f}" for one in got)
                for what in ("screen", "done", "sat")
            ]
            spent = []
            for one in got:
                parts = dict.fromkeys(
                    ("model", "`leaf` commands", "scripts", "hooks", "other"), 0
                )
                for s in one:
                    for k, v in s["went"].items():
                        parts[part(k)] += v / len(one)
                spent.append(parts)
            more = {k: round(spent[0][k] - spent[1][k]) for k in spent[0]}
            done = [mean([s["done"] for s in one]) for one in got]
            print(
                f"| {step} | on screen {cells[0]} | done {cells[1]} | {done[0] / done[1]:.1f} | sat {cells[2]} | extra {done[0] - done[1]:.0f}: {more}"
            )
        for step in (*ASKED, "overall"):
            votes = {"leaf": 0, "plain": 0, "tie": 0}
            for run, _, _ in sides:
                said = json.loads((run / "verdict.json").read_text())["verdict"]
                order = run.name.rsplit("-", 1)[0].split("-")[-2:]
                pick = said["rather"] if step == "overall" else said[step]["better"]
                votes["tie" if pick == "tie" else order["AB".index(pick)]] += 1
            print(f"| {step} | {votes['leaf']} | {votes['plain']} | {votes['tie']} |")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("set", type=Path)
    parser.add_argument("--runs", default="*/")
    args = parser.parse_args()
    main(args.set, args.runs)
