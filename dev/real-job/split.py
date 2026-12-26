"""Splits a lone session's money and time as `costs.py` does, with the rows worked out.

    uv run --frozen python dev/real-job/split.py RUN_DIRECTORY...

`costs.py` is given each tool call's row by hand. Here a command goes to rows by its parts,
and what came back by its lines: a line that stands in Leaf's own guides or registry goes to
the guides, one that stands in the page's source to the page, and the rest to the command's
own row. The rows are `costs.py`'s, with the build in "work". It writes `split.json` in the
run, with each guide read, when, and how many tokens of Leaf came before the first save.
"""

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

import costs
from score import leaf_calls, lines

from leaf_dev.arms import price_usage

NAMES = {
    0: "opening", 1: "guides", 2: "work", 3: "page", 4: "leaf commands",
    5: "pictures", 6: "chat", 9: "carrying guides and saves",
}  # fmt: skip
GUIDE = re.compile(
    r"page reference|package list|/skills/leaf|/packages/|references/|SKILL\.md|ref\w*\.json|SOUL\.md|"
    r"\b(authoring|page|serving|picture|extending|conversation)-\w+\.md|"
    r"\b(handoff|threads|harnesses)\.md|"
    r"(leaf|\$\w+)[\w ]* (--help|help)"
)
PAGE = re.compile(r"index\.html|/pages/|\$\{?P\b|\.leaf/")
SHOT = re.compile(r"playwright|screenshot|\.png|--render")
# A session often keeps the launcher's path in a variable, as in `$L page check`.
LEAF = re.compile(
    r"(^|[\s;&|(/\"])(leaf|\$\{?\w+\}?)\"? (page|server|task|thread|data|package|inbox|wait)"
)


def parts(command: str) -> list[str]:
    """The command's statements, a heredoc whole with the line that opens it."""
    found, rest = [], command
    while rest:
        opened = re.search(r"^(.*)<<-?\s*['\"]?(\w+)['\"]?.*$", rest, re.M)
        if not opened:
            break
        ends = re.search(rf"^\s*{opened[2]}\s*$", rest[opened.end() :], re.M)
        end = opened.end() + ends.end() if ends else len(rest)
        found += statements(rest[: opened.start()])
        found.append(rest[opened.start() : end])
        rest = rest[end:]
    return [each for each in [*found, *statements(rest)] if each.strip()]


def statements(text: str) -> list[str]:
    """Split where the shell would, leaving what is quoted whole."""
    return re.findall(r"""(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\n;&"']|&(?!&))+""", text)


def row_of(text: str, builders: set[str] = frozenset()) -> int | None:
    """The row of one statement, or None for one that only sets the scene. `builders`
    grows with each script that writes the page."""
    if re.fullmatch(
        r"\s*(cd .*|\w+=\S*|echo.*|ls.*|sleep .*|which .*|true|date)\s*", text
    ):
        return None
    if "PIL" in text or "Image" in text:
        return 5
    if "<<" in text:
        head = text.split("\n")[0]
        if (
            PAGE.search(head)
            or ("python" in head and PAGE.search(text))
            or len(re.findall(r"<(?:h[1-6]|section|p|li|td|lf-\w+)\b", text)) > 2
            or any(name in text for name in builders)
        ):
            if named := re.search(r">\s*(\S+\.(?:py|js|mjs|sh))\b", head):
                builders.add(Path(named[1]).name)
            return 3
        return 5 if SHOT.search(text) else 2
    if any(name in text for name in builders):
        return 3
    if LEAF.search(text) and not GUIDE.search(text):
        return 5 if "--render" in text else 4
    if GUIDE.search(text):
        return 1
    if "index.html" in text:
        return 3
    if SHOT.search(text):
        return 5
    return 2


def shipped_text(payload: Path) -> str:
    """Everything a session can read of Leaf in the version it ran, as one text."""
    kept = []
    for path in payload.rglob("*"):
        if path.suffix in (".md", ".json") and path.is_file():
            try:
                kept.append(path.read_text())
            except (OSError, UnicodeDecodeError):
                continue
    return "\n".join(kept)


class Reader:
    def __init__(self, own: str, pages: str) -> None:
        self.own, self.pages = own, pages

    def back(self, text: str, asked: set[int], own_row: int) -> dict[int, float]:
        """The rows of what came back, by characters."""
        shares: dict[int, float] = defaultdict(float)
        for line in text.split("\n"):
            bare = re.sub(r"^\s*\d+\t", "", line).strip()
            if not bare:
                continue
            if 1 in asked:
                # A minified entry is one long line, so look at a few places in it.
                spots = [
                    bare[n : n + 30] for n in range(0, max(1, len(bare) - 30), 211)
                ]
                hit = sum(spot in self.own for spot in spots) / len(spots)
                if len(bare) > 12 and hit > 0.3:
                    shares[1] += len(line)
                    continue
            if 3 in asked and len(bare) > 12 and bare[:60] in self.pages:
                shares[3] += len(line)
                continue
            shares[own_row] += len(line)
        whole = sum(shares.values())
        return {k: v / whole for k, v in shares.items()} if whole else {own_row: 1}


def rules(run: Path, label: str, reader: Reader) -> tuple[dict, list[dict]]:
    """`costs.py`'s rows for each tool call, and each of Leaf's guides as it was read."""
    path = next((run / label / "claude").glob("*.jsonl"))
    outputs = {}
    for record in lines(path):
        content = (record.get("message") or {}).get("content")
        for part in content if isinstance(content, list) else []:
            if part.get("type") == "tool_result":
                said = part["content"]
                outputs[part["tool_use_id"]] = (
                    said
                    if isinstance(said, str)
                    else "".join(x.get("text", "") for x in said)
                )
    found, read, order, tool = {}, [], [], 0
    builders: set[str] = set()
    for record in lines(path):
        said = record.get("message") or {}
        if record.get("type") != "assistant" or not said.get("usage"):
            continue
        if said["id"] not in order:
            order.append(said["id"])
            tool = 0
        number = len(order) - 1
        for part in said["content"]:
            if part["type"] != "tool_use":
                continue
            given, name = part["input"], part["name"]
            target = str(given.get("file_path") or given.get("path") or "")
            text = outputs.get(part["id"], "")
            if name == "Bash":
                each = [
                    (piece, row)
                    for piece in parts(given["command"])
                    if (row := row_of(piece, builders)) is not None
                ]
                sizes = defaultdict(float)
                for piece, row in each:
                    sizes[row] += len(piece)
                whole = sum(sizes.values()) or 1
                asked = set(sizes)
                ran = next(
                    (r for r in (5, 2, 4, 3, 1) if r in asked and (r != 2 or sizes[2] > 60)),
                    2,
                )  # fmt: skip
                rest = 4 if 4 in asked and 2 not in asked else ran if ran != 1 else 2
                if asked == {1}:
                    rest = 1
                found[f"{number}.{tool}"] = {
                    "mix": {row: n / whole for row, n in sizes.items()} or {2: 1.0},
                    "ran": ran,
                    "back": reader.back(text, asked, rest),
                }
                named = re.findall(r"[\w-]+\.md\b", given["command"])
                if 1 in asked:
                    read.append(
                        (number, record["timestamp"], given["command"], text, named)
                    )
            else:
                if name == "Skill" or "/plugin/" in target:
                    row = 1
                    read.append(
                        (
                            number,
                            record["timestamp"],
                            target or "SKILL.md",
                            text,
                            [Path(target).name or "SKILL.md"],
                        )
                    )
                elif target.endswith(".png"):
                    row = 5
                elif PAGE.search(target):
                    row = 3
                else:
                    row = 2
                found[f"{number}.{tool}"] = row
            tool += 1
    return found, read


def mixed(rule, command: str) -> dict:
    return {rule: 1} if isinstance(rule, int) else rule["mix"]


def first_save(run: Path, label: str) -> float:
    """When the first version of a page a person could open was saved."""
    kept = [
        file.stat().st_mtime
        for place in ("pages", "work/.leaf")
        for file in (run / label).glob(f"{place}/*/revisions/*.html")
    ]
    return min(kept, default=0)


def main(run: Path, label: str = "A") -> dict:
    payload = costs.ROOT / ".tmp/real-job/payloads" / (run / "leaf.txt").read_text()
    if not payload.exists():
        payload = run.parents[1] / "payloads" / (run / "leaf.txt").read_text()
    pages = "\n".join(
        file.read_text()
        for place in ("pages", "work/.leaf")
        for file in (run / label).glob(f"{place}/*/revisions/*.html")
    )
    reader = Reader(shipped_text(payload), pages)
    rows, read = rules(run, label, reader)
    costs.shares = mixed
    got = costs.main(run, label, rows)
    calls, *_ = costs.read_session(run / label)
    saved = first_save(run, label)
    before = 0.0
    total = 0.0
    for number, call in enumerate(calls[1:], 1):
        wrote = call["usage"]["cache_creation_input_tokens"]
        own = calls[number - 1]["usage"]["output_tokens"]
        came = defaultdict(float)
        tools = [p for _, p in calls[number - 1]["parts"] if p["type"] == "tool_use"]
        for tool, part in enumerate(tools):
            rule = rows[f"{number - 1}.{tool}"]
            back = {rule: 1} if isinstance(rule, int) else rule["back"]
            size = RESULTS[run][part["id"]]
            if part["name"] == "Skill":
                size += SKILL[run]
            for row, share in back.items():
                came[row] += share * size
        whole = sum(came.values())
        if whole:
            tokens = max(0, wrote - own) * came[1] / whole
            total += tokens
            if calls[number - 1]["parts"][0][0] < saved:
                before += tokens
    hooks = leaf_calls(run / label, 1e12)
    checks = [
        {
            "tokens": {
                "read": c["usage"]["cache_read_input_tokens"],
                "written": c["usage"]["cache_creation_input_tokens"],
                "output": c["usage"]["output_tokens"],
            },
            "dollars": round(price_usage(c["usage"], c["model"]) or 0, 4),
            "model": c["model"],
        }
        for c in hooks
    ]
    out = {
        "dollars": {NAMES[k]: v for k, v in got["dollars"].items()},
        "carrying": got["carry_dollars"],
        "session_dollars": got["session_dollars"],
        "after_turn_dollars": got["leaf_started_dollars"],
        "seconds": {NAMES[k]: v for k, v in got["seconds"].items()},
        "agent_seconds": got["agent_seconds"],
        "leaf_tokens_before_first_page": round(before),
        "leaf_tokens_in_all": round(total),
        "leaf_calls": checks,
        "guides": [
            {"call": n, "at": when[11:19], "asked": asked[:400], "names": sorted(set(names)), "characters": len(text)}
            for n, when, asked, text, names in read
        ],
    }  # fmt: skip
    (run / "split.json").write_text(json.dumps(out, indent=1))
    return out


RESULTS, SKILL = {}, {}

if __name__ == "__main__":
    for name in sys.argv[1:]:
        run = Path(name)
        _, results, _, skill = costs.read_session(run / "A")
        RESULTS[run], SKILL[run] = {k: v[1] for k, v in results.items()}, skill
        print(json.dumps(main(run), indent=1))
