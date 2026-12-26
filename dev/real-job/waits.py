"""What each side's waits were made of, from a finished run's own records.

    uv run --frozen python dev/real-job/waits.py RUN_DIRECTORY --pages DIRECTORY

Writes `waits.json` beside the run. For each of the person's messages it gives seconds
until the page or the chat said something back, until the changed part was right, and
until the turn that took it ended. `right` is when the page (or the reply that answers a
question) first held what the message asked for, by the patterns in `RIGHT`; `on_screen`
is when the person's window showed it, which for the HTML side is their next reload.
`--pages` holds the HTML files a session wrote, copied as they changed, since the HTML
side keeps no versions. `went` splits the seconds of the first page, and of each message, by
what the session was doing, and `sat` is those the person spent watching the chat.
"""

import argparse
import html
import json
import re
from collections import Counter
from pathlib import Path

from score import at, leaf_pages, lines, page_log, spans

RIGHT = {
    "compare-options": {
        "decisions": [r"\$420", r"month[- ]to[- ]month|12[- ]month"],
        "question": [r"\$479"],
        "change": [r"Whitlock", r"ruled out|not an option|out of the running"],
    },
    "plan-meals": {
        "decisions": [r"curry", r"omelette", r"pesto"],
        "question": [r"Monday|Mon\b"],
        "change": [r"fajita", r"\bfive\b|\b5\b|for 5"],
    },
    # Each step has a word that the request lacks, since the page quotes most of it.
    "patch-review": {
        "decisions": [r"freeze", r"\bMonday\b", r"\btest\b"],
        "question": [r"19\.5"],
        "change": [r"security", r"tenant"],
    },
}
QUESTION = {
    "compare-options": r"500",
    "plan-meals": r"Monday|Mon\b|night before",
    "patch-review": r"\b(6|six)\b",
}
# What a patch-review's change of mind names. Its people also answer the agent's own
# questions after theirs, which is "other", as `results-5` counts it.
CHANGE = {"patch-review": r"tenant"}


def words_of(source: str) -> str:
    source = re.sub(r"<!--.*?-->", " ", source, flags=re.S)
    source = re.sub(r"<style.*?</style>", " ", source, flags=re.S | re.I)
    return html.unescape(source)


def seen_words(source: str) -> list[str]:
    source = re.sub(r"<script.*?</script>", " ", words_of(source), flags=re.S | re.I)
    source = re.sub(
        r"</?(p|div|li|tr|td|th|h\d|section|br|label|button|summary|dt|dd)\b[^>]*>",
        "\n",
        source,
    )
    text = re.sub(r"<[^>]+>", "", source)
    return [" ".join(x.split()) for x in text.split("\n") if x.strip()]


def versions(run: Path, label: str, log: list[dict], pages: Path | None):
    """(time, source) of each version of the page, oldest first."""
    side = run / label
    if kept_pages := leaf_pages(side):
        found = []
        ids = {e["id"] for e in log}
        for page in kept_pages:
            events = lines(page / "events.jsonl")
            if not ids & {e["id"] for e in events}:
                continue
            # The log leaves out the first version, so its file says when it was saved.
            went_live = {
                e["revision"]: at(e["ts"]) for e in events if e["kind"] == "activation"
            }
            # Later versions of Leaf keep a revision as a record that names its HTML by
            # its digest. Some log the first one and some don't.
            for record in page.glob("revisions/*.json"):
                live = [at(e["ts"]) for e in events if e["kind"] == "activation"
                        and e.get("activation", "").endswith(record.stem)]  # fmt: skip
                digest = json.loads(record.read_text())["html"].split(":")[1]
                kept = page / f"revisions/{digest}.html"
                found += [(when, kept) for when in live or [record.stat().st_mtime]]
            for kept in page.glob("revisions/r*.html"):
                number = int(kept.name[1:].split("-")[0])
                found.append((went_live.get(number, kept.stat().st_mtime), kept))
        return [(t, kept.read_text()) for t, kept in sorted(found)]
    if pages is None:
        raise SystemExit("--pages is needed for the HTML side's versions")
    found = []
    for kept in pages.glob(f"*__{label}__work~*.html"):
        found.append((float(kept.name.split("__")[0]), kept.read_text()))
    return sorted(found)


def kind_of(name: str, given: dict) -> str:
    said = json.dumps(given)
    command = given.get("command", "")
    if name == "Skill" or (name == "Read" and re.search(r"skills/leaf|/plugin/", said)):
        return "reading instructions"
    if name == "Bash":
        # Some sessions keep the launcher in a variable, or call it by its path.
        command = re.sub(r"\$\{?(L|LEAF|leaf)\}?(?= )", "leaf", command)
        # A call that runs several commands counts under its slowest.
        if re.search(r"leaf page check", command):
            return "`leaf page check`"
        if re.search(r"leaf page export", command):
            return "`leaf page export`"
        if re.search(r"playwright|chromium|puppeteer|google-chrome", command):
            return "browser scripts it wrote"
        if re.search(
            r"leaf (page reference|guide|--help)|plugin/(skills|packages)|--help",
            command,
        ):
            return "reading instructions"
        if found := re.search(
            r"\bleaf ((?:page|server|data|package|thread|task)\s+[\w-]+|[\w-]+)",
            command,
        ):
            return f"`leaf {' '.join(found[1].split())}`"
    return "other tools"


def walk(records: list[dict]):
    """Each step of a session's turns as (record, its content, since, now). A step that opens
    a turn took no time, so its two times are the same."""
    last, running = None, False
    for record in records:
        if "timestamp" not in record:
            continue
        now, kind = at(record["timestamp"]), record.get("type")
        if kind == "system" and record.get("subtype") == "turn_duration":
            running, last = False, now
            continue
        hook = kind == "system" and record.get("subtype") == "stop_hook_summary"
        if not hook and kind not in ("user", "assistant", "attachment"):
            continue
        # Claude Code 2.1.358 writes this beside the message it made, not before it, so
        # the seconds up to it are the model's.
        if (record.get("attachment") or {}).get("type") == "deferred_tools_record":
            continue
        content = (record.get("message") or {}).get("content") or []
        if isinstance(content, str):
            content = [{"type": "text", "text": content}]
        yield record, content, last if running and last else now, now
        running, last = running or not hook, now


def went(side: Path, start: float, until: float) -> dict:
    """Seconds between `start` and `until` by what the main session was doing."""
    spent = Counter()

    def add(name, since, now):
        spent[name] += max(0, min(now, until) - max(since, start))

    for path in (side / "claude").glob("*.jsonl"):
        calls = {}
        own = [r for r in lines(path) if not r.get("isSidechain")]
        for record, content, since, now in walk(own):
            for block in content:
                if block["type"] == "tool_use":
                    calls[block["id"]] = kind_of(block["name"], block["input"])
            results = [b for b in content if b["type"] == "tool_result"]
            if record["type"] == "assistant":
                add("the model writing", since, now)
            elif results:
                add(calls.get(results[0]["tool_use_id"], "other tools"), since, now)
            else:
                add("hooks", since, now)
    spent["waiting for the turn to start or be seen to end"] = max(
        0, until - start - sum(spent.values())
    )
    return {k: round(v, 1) for k, v in spent.most_common() if v >= 0.05}


def waits(run: Path, label: str, pages: Path | None) -> dict:
    side = run / label
    job = next(j for j in RIGHT if run.name.startswith(j))
    leaf = bool(leaf_pages(side))
    until = float((side / "quiz-at.txt").read_text())
    log = page_log(run, label)
    made = versions(run, label, log, pages)
    chat = [(at(c["at"]), c) for c in lines(side / "desk/chat.jsonl")]
    states = [(at(s["at"]), s["state"]) for s in lines(side / "desk/states.jsonl")]
    used = [u for u in lines(run / "used.jsonl") if u["label"] == label]
    looked = [
        u["until"] for u in used
        if u["tool"] == "browser" and u["args"][:1] in (["reload"], ["goto"])
    ]  # fmt: skip
    first = next(t for t, c in chat if c["from"] == "person")
    said = [
        (t, "chat", c["text"])
        for t, c in chat
        if c["from"] == "person" and first < t < until - 1
    ]
    for e in log:
        if (
            e["author"] == "user"
            and at(e["ts"]) < until
            and (
                e["kind"] in ("comment", "reply")
                or (e["kind"] == "action" and e["verb"] not in ("tune",))
            )
        ):
            # A pick in a question the agent asked in a thread is none of the job's steps.
            pick = e["kind"] == "action" and e["meaning"]["scope"] != "page"
            said.append(
                (at(e["ts"]), "pick" if pick else "page",
                 e.get("text") or json.dumps(e.get("detail", "")))
            )  # fmt: skip
    said.sort()

    def state_at(t):
        return next((s for w, s in reversed(states) if w <= t), "idle")

    def idle_after(t):
        """When the turn that took what was sent at `t` ended, or the one already going."""
        before = state_at(t)
        began = t if before != "idle" else None
        began = began or next((w for w, s in states if s != "idle" and w > t - 1), t)
        return next((w for w, s in states if s == "idle" and w > began), until)

    def sat(start, end):
        """The seconds of it the person spent watching the chat."""
        return sum(
            max(0, min(until, end) - max(since, start))
            for since, until in spans(used, "wait")
        )

    def seen_working(start, end):
        """Whether the terminal was seen at work: one answered within a second or two isn't."""
        before = state_at(start)
        return before != "idle" or any(
            s != "idle" and start - 1 < w < end for w, s in states
        )

    asked_question, rows = False, []
    for number, (sent, where, words) in enumerate(said):
        if where == "pick":
            step = "follow-up"
        elif (
            not asked_question
            and re.search(QUESTION[job], words)
            and len(words) < 420
            and rows
        ):
            step, asked_question = "question", True
        else:
            step = "change" if asked_question else "decisions"
            if step == "change" and not re.search(CHANGE.get(job, ""), words, re.I):
                step = "other"
        done = idle_after(sent)
        replies = [
            (t, c["text"]) for t, c in chat if c["from"] == "agent" and t > sent
        ] + [
            (at(e["ts"]), e.get("text") or "") for e in log
            if e["author"] == "agent" and e["kind"] in ("reply", "comment", "status", "task") and at(e["ts"]) > sent
        ]  # fmt: skip
        after = [(t, s) for t, s in made if t > sent]
        heard = min([t for t, _ in replies] + [t for t, _ in after], default=None)
        following = said[number + 1][0] if number + 1 < len(said) else until
        if heard and not seen_working(sent, following):
            done = heard
        picked = next(
            (
                at(e["ts"])
                for e in log
                if where != "chat" and e["kind"] == "pickup" and at(e["ts"]) > sent
            ),
            None,
        )
        answers = [
            (t, c["text"]) for t, c in chat if c["from"] == "agent" and t > sent
        ] + [
            (at(e["ts"]), e.get("text") or "") for e in log
            if e["author"] == "agent" and e["kind"] == "reply"
            and not e.get("ephemeral") and at(e["ts"]) > sent
        ]  # fmt: skip
        where_right = answers if step == "question" else after
        right = min(
            (
                t
                for t, s in where_right
                if step in RIGHT[job]
                and all(re.search(p, words_of(s), re.I) for p in RIGHT[job][step])
            ),
            default=None,
        )
        screen = right
        if right and not leaf and step != "question":
            screen = min((t for t in looked if t > right), default=None)

        def since(t, sent=sent):
            return round(t - sent, 1) if t else None

        rows.append({
            "step": step, "where": where, "sent": sent, "words": words[:160].rsplit(" ", 1)[0], "picked_up": since(picked),
            "heard": since(heard), "right": since(right), "on_screen": since(screen), "done": since(done),
            "sat": round(sat(sent, done), 1), "went": went(side, sent, done),
        })  # fmt: skip
    ready = idle_after(first)
    early = [s for t, s in made if first < t <= ready + 1]
    change = {}
    if len(early) > 1:
        a, b = seen_words(early[0]), seen_words(early[-1])
        change = {
            "gone": [x[:200] for x in a if x not in b],
            "new": [x[:200] for x in b if x not in a],
        }
    opened = next((u["until"] for u in used if u["args"][:1] == ["goto"]), None)
    return {
        "side": "leaf" if leaf else "plain",
        "readable": round(
            (min((t for t, _ in made if t > first), default=ready) - first) / 60, 2
        ),
        "opened": round((opened - first) / 60, 2) if opened else None,
        "finished": round((ready - first) / 60, 2),
        "versions_before_finished": len(early),
        "changed_between": change,
        "messages": rows,
        "sat": round(sat(first, ready) / 60, 2),
        "went": went(side, first, ready),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("--pages", type=Path)
    args = parser.parse_args()
    got = [waits(args.run, label, args.pages) for label in "AB"]
    (args.run / "waits.json").write_text(json.dumps(got, indent=1, ensure_ascii=False))
    print(args.run.name)
    for one in got:
        print(
            f"  {one['side']:5} readable {one['readable']} opened {one['opened']} finished {one['finished']} ({one['versions_before_finished']} versions)"
        )
        for m in one["messages"]:
            print(
                f"    {m['step']:9} {m['where']} picked {m['picked_up']} heard {m['heard']} right {m['right']} screen {m['on_screen']} done {m['done']}  {m['words'][:70]!r}"
            )
        print("    first page sat", one["sat"], one["went"])
