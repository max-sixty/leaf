"""Each run's figures and ratios, and each version's means, from a kept set's files.

    uv run --frozen python dev/real-job/ranges.py dev/real-job/results-11-compare-options [REQUEST]

A run is named for its version (`compare-options-leaf-plain-bun1`). Each Leaf side is
divided by its own run's plain side, and by the mean of every plain side in the set.
`strays.json`, where the set has one, holds the seconds to take out of a side
(`{RUN: {"leaf" or "plain": [{"seconds", "of", "what"}]}}`, `of` naming the figures the
delay fell in), and the ratios are then printed without them too.
"""

import json
import re
import sys
from pathlib import Path

FIGURES = ("agent working, min", "person waiting, min", "readable, min",
           "holds the address, min", "dollars")  # fmt: skip


def mean(values: list[float]) -> float:
    return sum(values) / len(values)


def figures(run: Path, timed: list[dict]) -> dict[str, dict[str, float]]:
    costs = {
        c["kind"]: c for c in json.loads((run / "costs.json").read_text()).values()
    }
    waited = {s["side"]: s for s in timed}
    return {
        kind: dict(zip(FIGURES, (
            costs[kind]["agent_minutes"], costs[kind]["minutes_waiting"],
            waited[kind]["readable"], waited[kind]["finished"], costs[kind]["dollars"],
        ), strict=True))
        for kind in ("leaf", "plain")
    }  # fmt: skip


def show(got: dict[str, dict]) -> None:
    versions = sorted({version(name) for name in got})
    plain = {f: mean([g["plain"][f] for g in got.values()]) for f in FIGURES}
    print("| run | " + " | ".join(FIGURES) + " |\n|" + " --- |" * (len(FIGURES) + 1))
    for name, g in sorted(got.items(), key=lambda item: (version(item[0]), item[0])):
        cells = [
            f"{g['leaf'][f]:.2f} / {g['plain'][f]:.2f}, {g['leaf'][f] / g['plain'][f]:.2f}, "
            f"{g['leaf'][f] / plain[f]:.2f}"
            for f in FIGURES
        ]
        print(
            f"| {name.removeprefix('compare-options-')} | " + " | ".join(cells) + " |"
        )
    for each in versions:
        runs = [g for name, g in got.items() if version(name) == each]
        print(f"\n{each}, {len(runs)} runs")
        for f in FIGURES:
            ours, own = (mean([g[k][f] for g in runs]) for k in ("leaf", "plain"))
            single = sorted(g["leaf"][f] / g["plain"][f] for g in runs)
            pooled = sorted(g["leaf"][f] / plain[f] for g in runs)
            print(
                f"  {f}: {ours:.2f} / {own:.2f} | own plain {ours / own:.2f} "
                f"({single[0]:.2f} to {single[-1]:.2f}) | all plain {ours / plain[f]:.2f} "
                f"({pooled[0]:.2f} to {pooled[-1]:.2f})"
            )
    print("\nmean of all plain sides:", {f: round(v, 2) for f, v in plain.items()})


def version(name: str) -> str:
    return re.sub(r"\d+$", "", name.rsplit("-", 1)[1])


if __name__ == "__main__":
    place = Path(sys.argv[1])
    waits = json.loads((place / "waits.json").read_text())
    job = sys.argv[2] if len(sys.argv) > 2 else ""
    got = {
        run: figures(place / run, timed)
        for run, timed in waits.items() if run.startswith(job)
    }  # fmt: skip
    show(got)
    if (place / "strays.json").exists():
        for run, sides in json.loads((place / "strays.json").read_text()).items():
            for kind, strays in sides.items():
                for stray in strays:
                    for f in stray["of"]:
                        got[run][kind][f] -= stray["seconds"] / 60
        print("\n# Without the stray delays\n")
        show(got)
