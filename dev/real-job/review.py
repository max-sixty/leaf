"""What each side of a review cost the person, and pictures of its terminal.

    uv run --frozen python dev/real-job/review.py count RUN_DIRECTORY
    uv run --frozen python dev/real-job/review.py terminal RUN_DIRECTORY A SECONDS OUT.png

`count` writes `counts.json` beside the run. A side's clock starts when its request is sent
and stops when the person last does anything with it. Words put in front of the person are
the agent's words in the chat, and the words of each page as their window held it: those
shown without opening anything, and all of them. A word already counted on that page isn't
counted again when the page changes, so a revision adds what is new in it.

Waiting is worked out for a reader rather than taken from the model that plays the person,
which reads and writes at its own speed: words arrive in the chat and in the page's
versions, a person reads them at 230 a minute, and any second in which the agent works and
nothing is left to read is waiting. A person who sends a message has read what there was.

`terminal` draws the terminal as it stood that many seconds after the request, 1280 by 800.
"""

import io
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path

from score import (
    PRESSES,
    TYPING,
    at,
    leaf_calls,
    leaf_pages,
    lines,
    model_calls,
    page_log,
    spent,
    turns,
    words,
)
from waits import seen_words

READ, TYPED = 230, 40  # words a minute


def began(run: Path, label: str) -> float:
    """When the request was sent. Words sent by a slip before it aren't the request."""
    return next(
        at(entry["at"])
        for entry in lines(run / label / "desk/chat.jsonl")
        if entry["from"] == "person" and not entry["text"].startswith("--")
    )


def clock(run: Path, label: str) -> tuple[float, float]:
    used = [use for use in lines(run / "used.jsonl") if use["label"] == label]
    left = min((use["at"] for use in used if use["tool"] == "away"), default=math.inf)
    # A bare `./chat` only glances at a session, such as at the one already done with.
    return began(run, label), max(
        use["until"]
        for use in used
        # Leaving, and the look after it, come once they are done.
        if (use["args"] or use["tool"] != "chat") and use["until"] <= left
    )


def spoken(run: Path, label: str) -> list[dict]:
    """The chat, with each thing the agent said at the time the terminal showed it. Claude
    Code writes words it says before a slow tool to its transcript only when the tool ends,
    so `chat.jsonl`, and the person's `./chat` and `./wait`, have them up to 30 s late."""
    shown = {
        block["text"]: record["timestamp"]
        for path in (run / label / "claude").glob("*.jsonl")
        for record in lines(path)
        if record.get("type") == "assistant"
        for block in record["message"]["content"]
        if block["type"] == "text"
    }
    return [
        entry | {"at": shown.get(entry["text"], entry["at"])}
        for entry in lines(run / label / "desk/chat.jsonl")
    ]


def revisions(run: Path, label: str) -> list[tuple[float, str]]:
    """The pages' versions as they were saved, oldest first."""
    return sorted(
        (file.stat().st_mtime, file.read_text())
        for page in leaf_pages(run / label)
        for file in page.glob("revisions/*.html")
    )


def arrivals(run: Path, label: str) -> list[tuple[float, int]]:
    """When words came in the chat or on the page, and how many were new there."""
    came = [
        (at(entry["at"]), words(entry["text"]))
        for entry in spoken(run, label)
        if entry["from"] == "agent"
    ]
    seen: Counter = Counter()
    for when, source in revisions(run, label):
        has = Counter(" ".join(seen_words(source)).split())
        came.append((when, (has - seen).total()))
        seen |= has
    replies = {}
    for event in page_log(run, label):
        if event["author"] == "agent" and event["kind"] in ("comment", "reply"):
            text = event.get("text") or event.get("body") or ""
            replies[event["id"]] = (at(event["ts"]), words(str(text)))
    return sorted([*came, *replies.values()])


def working(run: Path, label: str, end: float) -> list[tuple[float, float]]:
    """When the agent's turns ran."""
    spans, since = [], None
    for state in lines(run / label / "desk/states.jsonl"):
        busy = state["state"] not in ("idle", None, "exited")
        if busy and since is None:
            since = at(state["at"])
        elif not busy and since is not None:
            spans.append((since, min(end, at(state["at"]))))
            since = None
    if since is not None:
        spans.append((since, end))
    return [(a, b) for a, b in spans if b > a]


def waited(run: Path, label: str) -> dict:
    start, end = clock(run, label)
    came = [(when, n) for when, n in arrivals(run, label) if start <= when <= end]
    spans = working(run, label, end)
    sent = [
        at(entry["at"])
        for entry in lines(run / label / "desk/chat.jsonl")
        if entry["from"] == "person"
    ] + [at(e["ts"]) for e in page_log(run, label) if e["author"] == "user"]
    left, waiting, longest, run_of = 0.0, 0, 0, 0
    for second in range(int(end - start)):
        now = start + second
        if any(now <= when < now + 1 for when in sent):
            left = 0.0
        left += sum(n for when, n in came if now <= when < now + 1)
        if left > 0:
            left, run_of = max(0.0, left - READ / 60), 0
        elif any(a <= now < b for a, b in spans):
            waiting, run_of = waiting + 1, run_of + 1
            longest = max(longest, run_of)
        else:
            run_of = 0
    return {"minutes": round(waiting / 60, 1), "longest_seconds": longest}


def count(run: Path, label: str) -> dict:
    side = run / label
    start, end = clock(run, label)
    used = [use for use in lines(run / "used.jsonl") if use["label"] == label]
    chat = [
        use["args"][0]
        for use in used
        if use["tool"] == "chat" and use["args"] and not use["args"][0].startswith("--")
    ]
    keys = [k for use in used if use["args"][:1] == ["--keys"] for k in use["args"][1:]]
    acts = [use["args"] for use in used if use["tool"] == "browser" and not use["code"]]
    typed = [
        args[TYPING[args[0]]]
        for args in acts
        if args[:1] and args[0] in TYPING and len(args) > TYPING[args[0]]
    ]
    shown, held = Counter(), Counter()
    for window in lines(run / "windows.jsonl"):
        if window["label"] == label:
            shown |= Counter(window["shown"].split())
            held |= Counter(window["all"].split())
    said = [
        entry["text"]
        for entry in lines(side / "desk/chat.jsonl")
        if entry["from"] == "agent" and start <= at(entry["at"]) <= end
    ]
    in_chat = sum(map(words, said))
    wrote = sum(map(words, chat)) + sum(map(words, typed))
    events = [e for e in page_log(run, label) if e["author"] == "user"]
    session, leaf = model_calls(side, end), leaf_calls(side, end)
    return {
        "minutes": round((end - start) / 60, 1),
        "agent_minutes": turns(side, end),
        "dollars": round(spent(session)["dollars"] + spent(leaf)["dollars"], 2),
        "dollars_of_leaf_hooks": spent(leaf)["dollars"],
        "model_calls": len(session),
        "messages_in_chat": len(chat),
        "messages_on_page": len(
            {
                e.get("attempt", e["id"])
                for e in events
                if e["kind"] in ("comment", "reply", "action")
            }
        ),
        "words_typed": wrote,
        "presses": sum(a[0] in PRESSES for a in acts if a) + len(keys),
        "approvals": sum(
            at(p["at"]) < end for p in lines(side / "desk/approved.jsonl")
        ),
        "words_in_chat": in_chat,
        "words_on_page_shown": shown.total(),
        "words_on_page_in_all": held.total(),
        "words_shown": in_chat + shown.total(),
        "words_in_all": in_chat + held.total(),
        "minutes_of_reading_and_typing": round(
            (in_chat + shown.total()) / READ + wrote / TYPED, 1
        ),
        "waiting": waited(run, label),
        "versions_of_page": len(revisions(run, label)),
    }


def terminal(run: Path, label: str, seconds: float, out: Path) -> None:
    from rich.console import Console
    from rich.terminal_theme import DIMMED_MONOKAI
    from rich.text import Text

    from leaf_dev.browser import headless_shell

    start = began(run, label)
    screens = lines(run / label / "screens.jsonl")
    screen = [s for s in screens if at(s["at"]) <= start + seconds][-1]["screen"]
    console = Console(record=True, width=160, file=io.StringIO())
    # Page keys, and the line that names the account's plan.
    screen = re.sub(r"(127\.0\.0\.1:\d+)/[0-9a-f]{16}[/\w?=-]*", r"\1/…", screen)
    screen = re.sub(r"[^\n]*Claude subscription[^\n]*", "", screen)
    console.print(Text.from_ansi(screen), soft_wrap=True)
    page = console.export_html(
        theme=DIMMED_MONOKAI,
        inline_styles=True,
        code_format="<body style='margin:0;background:#1e1e1e;color:#ddd'><pre style="
        "'font:13.2px/17.6px DejaVu Sans Mono,monospace;margin:4px'>{code}</pre></body>",
    )
    with headless_shell() as browser:
        tab = browser.new_page(viewport={"width": 1280, "height": 800})
        tab.set_content(page)
        tab.screenshot(path=str(out))


if __name__ == "__main__":
    what, run = sys.argv[1], Path(sys.argv[2])
    if what == "count":
        labels = [label for label in "AB" if (run / label / "desk").exists()]
        counts = {label: count(run, label) for label in labels}
        (run / "counts.json").write_text(json.dumps(counts, indent=1))
        print(json.dumps(counts, indent=1))
    else:
        terminal(run, sys.argv[3], float(sys.argv[4]), Path(sys.argv[5]))
