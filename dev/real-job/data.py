"""Times, steps and dollars of a run whose job is a question about a data file.

    uv run --frozen python dev/real-job/data.py story RUN_DIRECTORY
    uv run --frozen python dev/real-job/data.py steps RUN_DIRECTORY...
    uv run --frozen python dev/real-job/data.py keep RUN_DIRECTORY...
    uv run --frozen python dev/real-job/data.py counts RUN_DIRECTORY...
    uv run --frozen python dev/real-job/data.py spent

`story` puts everything that happened to the person in one list, in seconds after each
side's request: what they did, what the agent said when the terminal showed it, and each
time a page's own words changed. `steps` writes `<side>-steps.md`, every step each session
took with its seconds and dollars (`steps.py` names them). `keep` copies a run's evidence
to `data/<job>/`, with a page's source as it stood when the first turn ended and at the end,
and pictures of the page and the terminal at both. `counts` prints each side's words and
dollars: `arrived` is what the first turn put in front of the person, in the chat and shown
on the page as they opened it. `spent` adds up every session of every
run here at list prices: the agents, Leaf's own calls, the person, and the readers that
`claims.py` starts.
"""

import json
import shutil
import sys
from collections import Counter
from pathlib import Path

from keep import clean
from keep import keep as copy
from review import began, revisions, spoken, terminal
from run import HERE, SCRATCH
from score import at, leaf_calls, lines, model_calls, spent, words
from steps import main_steps, own_calls
from waits import seen_words

from leaf_dev.arms import price_usage


def sides(run: Path) -> dict[str, str]:
    """Which label had which side: `unasked` is one session with Leaf installed."""
    order = [w for w in run.name.rsplit("-", 1)[0].split("-")[1:]]
    return dict(zip("AB", order, strict=False))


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


def first_turn(run: Path, label: str) -> float:
    """When the turn that took the request ended."""
    busy = False
    for state in lines(run / label / "desk/states.jsonl"):
        if at(state["at"]) < began(run, label) - 3:
            continue
        if busy and state["state"] == "idle":
            return at(state["at"])
        busy = busy or state["state"] not in ("idle", None)
    return float((run / label / "quiz-at.txt").read_text())


def keep(run: Path) -> None:
    results = HERE / "data" / run.name.split("-")[0]
    steps(run)
    counts(run)
    if (run / "used.jsonl").exists():
        copy(run, results)
    out = results / run.name
    out.mkdir(parents=True, exist_ok=True)
    # With nobody there, what `handoff.py measure` found is the run's whole account.
    for name in ("leaf.txt", "handoff.json", "drawn.txt"):
        if (run / name).exists():
            (out / name).write_text(clean((run / name).read_text()))
    pictures = out / "pictures"
    pictures.mkdir(exist_ok=True)
    for label, kind in sides(run).items():
        side, ended = run / label, first_turn(run, label)
        shutil.copy(run / f"{kind}-steps.md", out)
        start = began(run, label)
        said = [
            f"### {e['from'].capitalize()}, {at(e['at']) - start:.0f} s after the request"
            f"\n\n{e['text']}\n"
            for e in spoken(run, label)
        ]
        (out / f"{kind}-chat.md").write_text(clean("\n".join(said)))
        for name, when in (("first", ended), ("end", float("inf"))):
            sources = {}
            for each in lines(side / "page-files.jsonl"):
                path = Path(each["path"])
                if each["at"] <= when and "/revisions/" not in each["path"]:
                    if path.suffix in (".html", ".css", ".js"):
                        sources[path.name] = side / "page-files" / each["kept"]
            for file, source in sources.items():
                words = clean(source.read_text())
                (out / f"{kind}-{name}-{file}.txt").write_text(words)
        last = float((side / "quiz-at.txt").read_text()) - start
        terminal(run, label, ended - start + 1, pictures / f"{kind}-first-terminal.png")
        terminal(run, label, last, pictures / f"{kind}-end-terminal.png")
        windows = [
            w["picture"]
            for w in lines(run / "windows.jsonl")
            if w["label"] == label and "picture" in w
        ]
        if windows:
            for name, picture in (("first", windows[0]), ("end", windows[-1])):
                shutil.copy(
                    run / "windows" / picture, pictures / f"{kind}-{name}-page.png"
                )
        elif (side / "page.png").exists():
            shutil.copy(side / "page.png", pictures / f"{kind}-first-page.png")
    # `keep.py` names the first page saved, which a turn may go on to change.
    (out / "leaf-first-page.html.txt").unlink(missing_ok=True)
    for left in out.glob("*-page-*.txt"):
        if not left.read_text().strip():
            left.unlink()
    print(out)


def counts(run: Path) -> None:
    found = {}
    for label, kind in sides(run).items():
        ended, until = first_turn(run, label), float("inf")
        said = [e for e in spoken(run, label) if e["from"] == "agent"]
        windows = [w for w in lines(run / "windows.jsonl") if w["label"] == label]
        held, shown = Counter(), Counter()
        for window in windows:
            held |= Counter(window["all"].split())
            shown |= Counter(window["shown"].split())
        opened = windows[0] if windows else {"shown": "", "all": ""}
        chat = [words(e["text"]) for e in said if at(e["at"]) <= ended + 1]
        in_chat = sum(words(e["text"]) for e in said)
        found[kind] = {
            "first_turn_seconds": round(ended - began(run, label), 1),
            "arrived_chat": sum(chat),
            "arrived_page_shown": words(opened["shown"]),
            "arrived_page_held": words(opened["all"]),
            "all_chat": in_chat,
            "all_page_shown": shown.total(),
            "all_page_held": held.total(),
            "approvals": len(lines(run / label / "desk/approved.jsonl")),
            "dollars": round(
                sum(
                    spent(calls(run / label, until))["dollars"]
                    for calls in (model_calls, leaf_calls)
                ),
                2,
            ),
        }
    (run / "counts.json").write_text(json.dumps(found, indent=1))
    print(run.name, json.dumps(found, indent=1))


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
            {"story": story, "steps": steps, "keep": keep, "counts": counts}[
                sys.argv[1]
            ](Path(each).resolve())
