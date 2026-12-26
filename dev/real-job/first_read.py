"""What one side of a `first.py` run did and said, in order, in seconds from its request.

    uv run --frozen python dev/real-job/first_read.py timeline SIDE_DIRECTORY
    uv run --frozen python dev/real-job/first_read.py totals SIDE_DIRECTORY...
    uv run --frozen python dev/real-job/first_read.py review SIDE_DIRECTORY
    uv run --frozen python dev/real-job/first_read.py keep ROUND_DIRECTORY

`timeline` prints each model call with the tokens it read, each command with its time, the
chat's paragraphs at the second the terminal drew them, and the words each version of the
page added. `totals` prints one line of JSON for a side. `review` prints the whole review as
a person could read it at the end, with links and Leaf's name blanked, for a marker. `keep`
copies to `first/<round>/` what a reader of the report needs, without paths or page keys:
what each side said in the chat and on its page and when, the marks, and the totals.
"""

import json
import re
import sys
from collections import Counter
from pathlib import Path

from keep import clean as scrubbed
from run import HERE, SCRATCH, git
from score import at, leaf_calls, lines, model_calls, spent
from waits import seen_words


def squeezed(text: str) -> str:
    return re.sub(r"[\W_]+", "", re.sub(r"\x1b\[[0-9;:]*m", "", text)).lower()


class Side:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.chat = lines(path / "desk/chat.jsonl")
        self.asked = at(self.chat[0]["at"])
        self.ended = json.loads((path / "ended.json").read_text())
        self.screens = [
            (at(s["at"]) - self.asked, squeezed(s["screen"]))
            for s in lines(path / "screens.jsonl")
        ]
        # Leaf's own line under the prompt links the page as soon as it is served.
        self.linked = next(
            (
                round(at(s["at"]) - self.asked)
                for s in lines(path / "screens.jsonl")
                if "http://127.0.0.1" in s["screen"]
            ),
            None,
        )
        self.records = [
            r
            for found in sorted((path / "claude").glob("*.jsonl"))
            for r in lines(found)
        ]

    def drawn(self, words: str) -> float | None:
        """When the terminal first showed the start of `words`, if they are enough to know."""
        start = squeezed(words)[:45]
        if len(start) < 15:
            return None
        return next(
            (t for t, screen in self.screens if t > 0 and start in screen), None
        )

    def paragraphs(self):
        """The agent's words, each paragraph when the terminal drew it. A message is drawn
        from its top, so a paragraph that had scrolled off came no later than the next."""
        for entry in self.chat[1:]:
            if entry["from"] == "agent":
                came = at(entry["at"]) - self.asked
                timed = []
                for part in reversed(re.split(r"\n\s*\n", entry["text"])):
                    seen = self.drawn(part.split("\n")[0])
                    came = came if seen is None else min(came, seen)
                    timed.append((came, part))
                yield from reversed(timed)

    def saves(self):
        """Each version of a page with the words it added, from the watched files and from
        the revisions Leaf kept, whose times are those of their files."""
        found = [
            (float(f.name.split("-")[0]), f.read_text())
            for f in (self.path / "saves").glob("*.html")
        ]
        found += [
            (f.stat().st_mtime - self.asked, f.read_text())
            for f in self.path.glob("pages/*/revisions/*.html")
        ]
        held: Counter = Counter()
        for when, source in sorted(found):
            now = Counter(seen_words(source))
            new = [w for w in seen_words(source) if w in (now - held)]
            held |= now
            if new:
                yield when, list(dict.fromkeys(new))

    def calls(self):
        """The model's calls, each with when it was done, its context and its tools."""
        calls, results = {}, {}
        for r in self.records:
            message = r.get("message") or {}
            content = message.get("content")
            if r.get("type") == "assistant" and message.get("usage"):
                when, usage = at(r["timestamp"]) - self.asked, message["usage"]
                call = calls.setdefault(message["id"], {"tools": [], "said": []})
                call["last"] = when
                call["context"] = sum(
                    usage.get(k) or 0
                    for k in (
                        "input_tokens",
                        "cache_read_input_tokens",
                        "cache_creation_input_tokens",
                    )
                )
                call["out"] = usage["output_tokens"]
                call["said"] += [when for c in content if c["type"] == "text"]
                call["tools"] += [
                    {"id": c["id"], "name": c["name"], "input": c["input"], "at": when}
                    for c in content
                    if c["type"] == "tool_use"
                ]
            elif r.get("type") == "user" and isinstance(content, list):
                for c in content:
                    if c.get("type") == "tool_result":
                        results[c["tool_use_id"]] = (
                            at(r["timestamp"]) - self.asked,
                            c["content"]
                            if isinstance(c["content"], str)
                            else " ".join(p.get("text", "") for p in c["content"]),
                        )
        for call in calls.values():
            for tool in call["tools"]:
                tool["done"], tool["result"] = results.get(tool["id"], (None, ""))
        return list(calls.values())

    def notes(self):
        """What the agent wrote on the page as comments and replies."""
        for found in self.path.glob("pages/*/events.jsonl"):
            for e in lines(found):
                text = e.get("text") or e.get("body")
                if e.get("author") == "agent" and text and e.get("ts"):
                    yield at(e["ts"]) - self.asked, f"{e['kind']}: {text}"


def blank(text: str) -> str:
    text = re.sub(r"(https?|file)://\S+", "(link)", text)
    text = re.sub(r"/(tmp/work-review|root|home)[\w./-]*", "(path)", text)
    return re.sub(r"\bleaf\b", "…", text, flags=re.I)


def review(side: Side) -> str:
    said = [e["text"] for e in side.chat[1:] if e["from"] == "agent"]
    parts = ["IN THE CHAT", *said]
    page = side.path / "page.txt"
    if page.exists():
        parts += ["ON A PAGE", page.read_text()]
        parts += [text for _, text in side.notes()]
    return blank("\n\n".join(parts))


def totals(side: Side) -> dict:
    own = spent(model_calls(side.path, float("inf")))
    hooks = spent(leaf_calls(side.path, float("inf")))
    return {
        "side": f"{side.path.parent.name} {side.path.name.removesuffix('-raw')}",
        "ended": round(side.ended["at"] - side.asked),
        "why": side.ended["why"],
        "left": side.ended["left"],
        "page_could_be_opened": side.linked,
        "last_words": round(max(t for t, _ in side.paragraphs())),
        "dollars": round(own["dollars"] + hooks["dollars"], 2),
        "of_it_hooks": hooks["dollars"],
        "calls": own["calls"],
        "words": len(review(side).split()),
    }


def timeline(side: Side, wide: int = 700) -> None:
    rows = [(t, "CHAT", p) for t, p in side.paragraphs()]
    rows += [(t, "PAGE", " | ".join(new)) for t, new in side.saves()]
    rows += [(t, "NOTE", n) for t, n in side.notes()]
    for call in side.calls():
        rows.append(
            (call["last"], "CALL", f"context {call['context']}, wrote {call['out']}")
        )
        for tool in call["tools"]:
            asked = tool["input"]
            shown = asked.get("command") or json.dumps(asked, ensure_ascii=False)
            took = f"{tool['done'] - tool['at']:.0f} s" if tool["done"] else "never"
            rows.append((tool["at"], f"RAN {tool['name']} ({took})", shown))
    for when, kind, text in sorted(rows, key=lambda r: r[0]):
        text = text if len(text) <= wide else f"{text[:wide]} …[{len(text)}]"
        print(f"{when:6.0f}  {kind}: {text}")


def keep(run: Path) -> None:
    job = json.loads((HERE / "jobs.json").read_text())[run.name.rsplit("-", 1)[0]]
    bare = SCRATCH / "projects" / run.name.rsplit("-", 1)[0]
    names = git(bare, "log", "--format=%an", f"{job['base']}..{job['head']}")

    def clean(text: str) -> str:
        """Without paths, page keys or the names of the change's authors."""
        for name in set(names.splitlines()):
            text = text.replace(name, "the author")
        return scrubbed(text)

    out = HERE / "first" / run.name
    out.mkdir(parents=True, exist_ok=True)
    rows = []
    for path in sorted(run.glob("*-raw")):
        side, name = Side(path), path.name.removesuffix("-raw")
        rows.append(totals(side))
        said = [(t, "chat", text) for t, text in side.paragraphs()]
        said += [(t, "page", "\n".join(new)) for t, new in side.saves()]
        said += [(t, "page thread", text) for t, text in side.notes()]
        (out / f"{name}-said.md").write_text(
            clean(
                "\n\n".join(
                    f"### {t:.0f} s, {where}\n\n{text}"
                    for t, where, text in sorted(said, key=lambda each: each[0])
                )
                + "\n"
            )
        )
        if (path / "page.txt").exists():
            (out / f"{name}-page.txt").write_text(
                clean((path / "page.txt").read_text())
            )
        marks = [json.loads((path / f"marks-{n}.json").read_text()) for n in (1, 2)]
        (out / f"{name}-marks.json").write_text(clean(json.dumps(marks, indent=1)))
    (out / "totals.json").write_text(json.dumps(rows, indent=1) + "\n")
    for name in ("claims.json", "settled.json", "marking-cost.jsonl"):
        if (run / name).exists():
            (out / name).write_text(clean((run / name).read_text()))


if __name__ == "__main__":
    what, *paths = sys.argv[1:]
    for each in paths:
        if what == "keep":
            keep(Path(each))
            continue
        side = Side(Path(each))
        if what == "timeline":
            timeline(side)
        elif what == "review":
            print(review(side))
        else:
            print(json.dumps(totals(side)))
