"""Tables of what `run.py` left in `/home/runs/`.

    python3 dev/trial/first-page/tabulate.py             averages, each run on its own line, then what a
                                        reader of each review met after the link
    python3 dev/trial/first-page/tabulate.py --list first   each approval before the link, in full

A dialog is matched to the tool call it asked about, in the transcript, by the words both
hold. Its kind is the first that fits of KINDS. An approval is "hard" when it is a shell
command that sets a variable, holds an inline script or chains more than five commands.
Dialogs that offered something other than "Yes" first aren't Leaf's and aren't counted.
"""

import json
import re
import sys
from collections import defaultdict
from datetime import datetime
from itertools import pairwise
from pathlib import Path

RUNS = Path("/home/runs")
KINDS = ["Skill", "Leaf's files", "Writing the page", "Picture", "Leaf's commands", "Project's commands and reading"]  # fmt: skip


def lines(path: Path) -> list[dict]:
    found = []
    for line in path.read_text(errors="replace").splitlines():
        try:
            found.append(json.loads(line))
        except ValueError:
            pass
    return found


def calls_of(run: Path) -> list[dict]:
    calls = {}
    for path in run.glob("transcript-*.jsonl"):
        for record in lines(path):
            content = (record.get("message") or {}).get("content")
            if record.get("type") != "assistant" or not isinstance(content, list):
                continue
            for block in content:
                if block.get("type") == "tool_use":
                    calls.setdefault(block["id"], {**block, "sent": record.get("timestamp", "")})  # fmt: skip
    return list(calls.values())


def clock(stamp: str) -> float:
    return (
        datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp() if stamp else 0
    )


def plain(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", text.lower())


def call_for(
    dialog: str, calls: list[dict], used: set[str], when: float
) -> dict | None:
    """The unused call that holds most of the dialog's lines, the shortest of
    equals, then the one sent nearest to `when`."""
    if "Use skill" in dialog:
        found = [(1, 0, 0, call) for call in calls if call["name"] == "Skill"]
    else:
        shown = [
            plain(re.sub(r"^[\s│]*(Read\()?(\d+\s*[+-]?)?", "", line))
            for line in dialog.split("Do you want to")[0].splitlines()
        ]
        found = []
        for call in calls:
            held = plain(" ".join(str(v) for v in call["input"].values()))
            score = sum(len(line) for line in shown if len(line) > 5 and line in held)
            found.append((score, -len(held), -abs(clock(call["sent"]) - when), call))
    found = [f for f in found if f[0] > 0 and f[3]["id"] not in used]
    if not found:
        return None
    call = max(found, key=lambda f: f[:3])[3]
    used.add(call["id"])
    return call


def kind_of(dialog: str, call: dict | None) -> str:
    text = json.dumps(call["input"], ensure_ascii=False) if call else dialog
    name = call["name"] if call else ""
    if name == "Skill" or "Use skill" in dialog:
        return "Skill"
    if re.search(r"skills/leaf/(SOUL|SKILL|references)|plugins/\w+/(packages|src|browser)", text):  # fmt: skip
        return "Leaf's files"
    if name in ("Write", "Edit") and "leaf/pages/" in text:
        return "Writing the page"
    if "leaf/screens/" in text and name != "Bash":
        return "Picture"
    if name == "Bash" and "index.html" in text and re.search(r"<!doctype|write_text|\.write\(|> ?\S*index\.html|sed -i|cp ", text, re.IGNORECASE):  # fmt: skip
        return "Writing the page"
    if re.search(r"((^|[\s;&|(\"/])leaf|\$[A-Z]\w*) (page|server|data|package|task|thread|wait|file|delivery)\b", text):  # fmt: skip
        return "Leaf's commands"
    return "Project's commands and reading"


def hard(call: dict | None) -> bool:
    if not call or call["name"] != "Bash":
        return False
    command = call["input"]["command"]
    bare = re.sub(r"'[^']*'|\"[^\"]*\"", "''", re.sub(r"<<.*", "", command, flags=re.S))
    return bool(
        re.search(r"(^|[\s;&(])[A-Za-z_]\w*=\S", bare)
        or re.search(r"<<|\b(python3?|node|bash|sh|perl) (-\w+ )*-c\b", command)
        or len(re.findall(r"&&|\|\||[;|\n]", bare)) > 4
    )


def read(run: Path) -> dict:
    events = lines(run / "events.jsonl")
    start = events[0]
    link = next((e for e in events if e["kind"] == "link"), None)
    at = float("inf")
    if link:
        at = clock(link["sent"]) - start["clock"]
    calls, used, asked = calls_of(run), set(), []
    for event in events:
        if event["kind"] == "dialog" and event["yes"]:
            call = call_for(event["dialog"], calls, used, start["clock"] + event["at"])
            asked.append(
                {
                    "at": event["at"],
                    "before": event["at"] < at,
                    "kind": kind_of(event["dialog"], call),
                    "hard": hard(call),
                    "call": call,
                    "dialog": event["dialog"],
                }
            )
    return {
        **start,
        "asked": asked,
        "calls": calls,
        "link": at,
        "whole": link and link["whole"],
        "ended": next((e["at"] for e in events if e["kind"] in ("idle", "cut")), None),
        "cut": any(e["kind"] == "cut" for e in events),
        "events": events,
    }


def finished() -> list[dict]:
    order = {
        "today": 0,
        "soon": 1,
        "soon-2": 2,
        "soon-3": 3,
        "ships": 4,
        "walk": 0,
        "sonnet": 0,
        "opus": 1,
    }
    runs = [read(p) for p in sorted(RUNS.glob("[0-9]*")) if (p / "terminal.txt").exists()]  # fmt: skip
    return sorted(runs, key=lambda r: (order[r["request"]], order[r["model"]], order[r["arm"]], int(r["run"])))  # fmt: skip


def mean(values) -> str:
    values = list(values)
    return f"{sum(values) / len(values):.1f}"


def tables(runs: list[dict]) -> None:
    groups = defaultdict(list)
    for run in runs:
        run["n"] = [a for a in run["asked"] if a["before"]]
        groups[run["request"], run["model"], run["arm"]].append(run)
    print("| Request | Model | Arm | Runs | Approvals to link | Hard | Minutes to link | Approvals, whole turn | Minutes, whole turn |")  # fmt: skip
    print("|---|---|---|---|---|---|---|---|---|")
    for (request, model, arm), found in groups.items():
        print(
            f"| {request} | {model} | {arm} | {len(found)} "
            f"| {mean(len(r['n']) for r in found)} ({', '.join(str(len(r['n'])) for r in found)}) "
            f"| {mean(sum(a['hard'] for a in r['n']) for r in found)} "
            f"| {mean(r['link'] / 60 for r in found)} ({', '.join(f'{r["link"] / 60:.1f}' for r in found)}) "
            f"| {mean(len(r['asked']) for r in found)} ({', '.join(str(len(r['asked'])) for r in found)}) "
            f"| {mean(r['ended'] / 60 for r in found)} |"
        )
    print("\n| Run | Request | Model | Arm | Approvals | " + " | ".join(KINDS) + " | Hard | Minutes to link | Turn | Minutes, turn |")  # fmt: skip
    print("|" + "---|" * (9 + len(KINDS)))
    for run in runs:
        counts = [str(sum(a["kind"] == kind for a in run["n"])) for kind in KINDS]
        print(
            f"| {run['run']} | {run['request']} | {run['model']} | {run['arm']} | {len(run['n'])} | "
            + " | ".join(counts)
            + f" | {sum(a['hard'] for a in run['n'])} | {run['link'] / 60:.1f} | {len(run['asked'])} | {run['ended'] / 60:.1f}{' (cut)' if run['cut'] else ''} |"
        )


def revisions(run: dict) -> list[tuple[float, str]]:
    """When each saved source went live in the reader's tab, in seconds from the request,
    with its HTML. The bar's words change far more often than the page."""
    [page] = (RUNS / run["run"] / "pages").glob("*/events.jsonl")
    found = []
    for e in lines(page):
        if e["kind"] == "activation":
            named = e["activation"].split("-")[1]
            record = (page.parent / "revisions" / f"{named}.json").read_text()
            html = re.search(r'"html":"sha256:([0-9a-f]+)"', record).group(1)
            found.append((clock(e["ts"]) - run["clock"], (page.parent / "revisions" / f"{html}.html").read_text()))  # fmt: skip
    return found


def choices(html: str) -> int:
    """How many things a page lets the user pick: ticks, radios, options and named buttons."""
    return len(re.findall(r"""<input[^>]*type=["']?(?:checkbox|radio)|<option\b|<button[^>]*\bname=|<lf-option\b""", html))  # fmt: skip


def threads(run: dict) -> list[float]:
    """When the agent, or Leaf's check as its turn closed, asked a question in a thread
    rather than on the page."""
    [page] = (RUNS / run["run"] / "pages").glob("*/events.jsonl")
    return [
        clock(e["ts"]) - run["clock"]
        for e in lines(page)
        if e["kind"] in ("comment", "reply") and "<lf-option" in e.get("text", "")
    ]


def waits(runs: list[dict]) -> None:
    print("\n| Run | Model | Arm | Link | First change after the link | Last change | Changes | \"Claude awaits\" before the first change | Before the last | Approvals after the link | Hard | Turn ends | Task | Choices at each revision | Asked in threads |")  # fmt: skip
    print("|" + "---|" * 15)
    for run in runs:
        bars = []
        for event in run["events"]:
            if event["kind"] in ("page", "end"):
                words = [line for line in event["words"].splitlines() if line.strip()]
                bars.append((event["at"], any(line.startswith("Claude awaits") for line in words)))  # fmt: skip
        spans = [(a, b) for (a, on), (b, _) in pairwise(bars) if on]
        live = revisions(run)
        changes = [at for at, _ in live if at > run["link"]] or [run["ended"]]

        def awaited(until: float, spans=spans) -> float:
            return sum(max(0, min(b, until) - a) for a, b in spans)

        later = [a for a in run["asked"] if not a["before"]]
        cells = [run["link"], changes[0] - run["link"], changes[-1] - run["link"]]
        held = [awaited(changes[0]), awaited(changes[-1])]
        task = any("task create" in json.dumps(a["input"]) for a in run["calls"])  # fmt: skip
        print(
            f"| {run['run']} | {run['model']} | {run['arm']} | "
            + " | ".join(f"{c / 60:.1f}" for c in cells)
            + f" | {len(changes)} | "
            + " | ".join(f"{c / 60:.1f}" for c in held)
            + f" | {len(later)} | {sum(a['hard'] for a in later)} | {run['ended'] / 60:.1f} | {'yes' if task else 'no'} | {', '.join(str(choices(html)) for _, html in live)} | {', '.join(f'{(at - run["link"]) / 60:.1f}' for at in threads(run)) or 'none'} |"
        )


def listing(runs: list[dict], arm: str) -> None:
    for run in runs:
        if run["arm"] != arm:
            continue
        print(f"\n### Run {run['run']}: {run['request']}, {run['model']}\n")
        for n, a in enumerate([a for a in run["asked"] if a["before"]], 1):
            given = a["call"]["input"] if a["call"] else {"unmatched": a["dialog"]}
            text = given.get("command") or given.get("file_path") or json.dumps(given)
            print(f"{n}. **{a['kind']}**{' (hard)' if a['hard'] else ''}, at {a['at']:.0f} s: {given.get('description', '')}\n")  # fmt: skip
            print("   ```\n   " + text.replace("\n", "\n   ") + "\n   ```\n")


if __name__ == "__main__":
    found = finished()
    if sys.argv[1:2] == ["--list"]:
        listing(found, sys.argv[2])
    else:
        tables(found)
        waits([r for r in found if r["request"] == "walk"])
        print(f"\nLinks shown whole: {sum(r['whole'] for r in found)} of {len(found)}")
