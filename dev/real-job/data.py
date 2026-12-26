"""Times, steps and dollars of a run whose job is a question about a data file.

    uv run --frozen python dev/real-job/data.py story RUN_DIRECTORY
    uv run --frozen python dev/real-job/data.py steps RUN_DIRECTORY...
    uv run --frozen python dev/real-job/data.py spent

`story` puts everything that happened to the person in one list, in seconds after each
side's request: what they did, what the agent said when the terminal showed it, and each
time a page's own words changed. `steps` writes `<side>-steps.md`, every step each session
took with its seconds and dollars (`steps.py` names them). `spent` adds up every session of
every run here at list prices: the agents, Leaf's own calls, the person, and the readers
that `claims.py` starts.
"""

import sys
from pathlib import Path

from review import revisions, spoken
from run import SCRATCH
from score import at, leaf_calls, lines, model_calls, spent
from steps import main_steps, own_calls
from waits import seen_words

from leaf_dev.arms import price_usage


def sides(run: Path) -> dict[str, str]:
    """Which label had which side: `unasked` is one session with Leaf installed."""
    order = [w for w in run.name.rsplit("-", 1)[0].split("-")[1:]]
    return dict(zip("AB", order, strict=False))


def began(run: Path, label: str) -> float:
    return next(
        at(entry["at"])
        for entry in lines(run / label / "desk/chat.jsonl")
        if entry["from"] == "person"
    )


def story(run: Path) -> None:
    for label, kind in sides(run).items():
        start = began(run, label)
        print(f"\n######## {run.name}: {label} = {kind}")
        found = [
            (at(e["at"]), f"{e['from'].upper()}: {e['text']}")
            for e in spoken(run, label)
        ]
        for use in lines(run / "used.jsonl"):
            if use["label"] == label:
                found.append(
                    (
                        use["at"],
                        f"  did: {use['tool']} {' '.join(use['args'])[:300]} "
                        f"({use['until'] - use['at']:.1f} s)",
                    )
                )
        for when, source in revisions(run, label):
            found.append(
                (when, f"  PAGE SAVED, {len(seen_words(source))} runs of words")
            )
        for when, text in sorted(found):
            print(f"[{when - start:7.1f}] {text}")


def steps(run: Path) -> None:
    for label, kind in sides(run).items():
        side, start = run / label, began(run, label)
        until = float((side / "quiz-at.txt").read_text())
        found = []
        for path in (side / "claude").glob("*.jsonl"):
            found += main_steps(path, until)
        found += own_calls(side, until)
        rows = [
            f"# {run.name}: each step of the {kind} session",
            "",
            "| from, s | seconds | dollars | who | what |",
            "| ---: | ---: | ---: | --- | --- |",
        ]
        for s in sorted(found, key=lambda s: s["from"]):
            took = s.get("own", s["seconds"])
            rows.append(
                f"| {s['from'] - start:.1f} | {took:.1f} | {s['dollars']:.3f} "
                f"| {s['who']} | {s['name'].replace('|', '/')[:90]} |"
            )
        (run / f"{kind}-steps.md").write_text("\n".join(rows) + "\n")
        print(run.name, kind, round(sum(s["dollars"] for s in found), 2))


def person(run: Path) -> float:
    calls = {}
    for record in lines(run / "person.jsonl"):
        message = record.get("message") or {}
        if record.get("type") == "assistant" and message.get("usage"):
            calls[message["id"]] = price_usage(message["usage"], message["model"]) or 0
    return sum(calls.values())


def total() -> None:
    whole = 0.0
    for run in sorted((SCRATCH / "runs").iterdir()):
        parts = {}
        for label, kind in sides(run).items():
            side = run / label
            if (side / "claude").exists():
                parts[kind] = sum(
                    spent(calls(side, float("inf")))["dollars"]
                    for calls in (model_calls, leaf_calls)
                )
        parts["person"] = person(run)
        parts["claims"] = sum(x["dollars"] for x in lines(run / "readers.jsonl"))
        whole += sum(parts.values())
        print(run.name, {k: round(v, 2) for k, v in parts.items()})
    print(f"${whole:.2f} in all")


if __name__ == "__main__":
    if sys.argv[1] == "spent":
        total()
    else:
        for each in sys.argv[2:]:
            {"story": story, "steps": steps}[sys.argv[1]](Path(each).resolve())
