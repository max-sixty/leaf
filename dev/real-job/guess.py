"""Guesses which row of `costs.py` each tool call of a review belongs to, and lists what the
session read of Leaf, so that a reader has only to correct them.

    uv run --frozen python dev/real-job/guess.py RUN_DIRECTORY LEAF_PAYLOAD

It cuts each command at its statements, a heredoc staying with the one that opened it, and
each result at its lines. A line of a result is a guide's when that guide holds it word for
word. Writes `rows.json` and `reads.json` beside the run; `fix.json` there, if any, replaces
a guessed rule or names the call of the person's request to mend.
"""

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

from costs import PICTURE, read_session
from reads import outputs, told
from score import lines

GUIDE = re.compile(
    r"page reference|package list|package show|--help|plugin/(skills|packages)|"
    r"references/|SKILL\.md|SOUL\.md|author\.md|registry\.json"
)
LEAF = re.compile(
    r"(?:bin/leaf|\$\{?(?:L|LEAF|leaf)\}?|\bleaf)[\"']?\s+(?:--\S+\s+)*"
    r"(page|server|task|thread|data|file|package|delivery|guide|status)\b"
)
PAGE = re.compile(r"index\.html|styles\.css|\.leaf/|leaf/pages|\$\{?(P|PAGE|page)\}?\b")
WRITES = re.compile(r"cat\s*>|>\s*\S*index\.html|tee |write_text|open\([^)]*[\"']w|\.write\(|sed -i|\bcp\b|mkdir|perl -[\w]*i")  # fmt: skip


# What only names a place, and what of the project's can take long.
SETS_UP = re.compile(
    r"\s*(cd|export|[A-Za-z_]\w*=\S*|D=\$\(mktemp.*|rm|mkdir)\b[^|]{0,120}$"
)
RUNS = re.compile(r"\b(go (test|build|vet|run)|golangci|pytest|python|uv |make|ruff|mypy|git (diff|log|show|commit|archive))")  # fmt: skip


def statements(command: str) -> list[str]:
    found, until = [""], None
    for line in command.split("\n"):
        if until:
            found[-1] += line + "\n"
            if line.strip() == until:
                until = None
                found.append("")
            continue
        opened = re.search(r"<<-?\s*[\"']?(\w+)[\"']?", line)
        parts = [line] if opened else re.split(r"(?<=;)\s|(?<=&&)\s", line)
        for part in parts:
            found.append(part + "\n")
        if opened:
            until = opened[1]
    return [each for each in found if each.strip()]


def row_of(statement: str, work: int, made: dict[str, int]) -> int:
    """`made` remembers the scripts and files a session wrote, by name: a script that
    builds the page is the page's, and a copy of the page reference is a guide."""
    head = statement.split("\n")[0]
    file = re.search(r">\s*[\"']?\S*?([\w-]+\.(?:py|json|js|html|txt|md))\b", head)
    markup = re.search(r"</(h1|h2|p|section|lf-[\w-]+)>|<lf-|<h1", statement)
    writes = PAGE.search(statement) and WRITES.search(statement)
    if "<<" in head and (markup or writes):
        row = 3
    elif GUIDE.search(head) and not (writes and not LEAF.search(head)):
        row = 1
    elif LEAF.search(head):
        row = 4
    elif writes:
        row = 3
    else:
        row = next((r for name, r in made.items() if name in head), work)
    if file and row in (1, 3) and "index.html" not in file[0]:
        made[file[1]] = row
    return row


def guides(payload: Path) -> dict[str, str]:
    held = {}
    for path in [*payload.glob("skills/leaf/**/*.md"), *payload.glob("packages/*/instructions/*.md")]:  # fmt: skip
        name = path.name
        if path.parent.name == "instructions":
            name = f"{path.parents[1].name} package's instructions"
        for line in path.read_text().splitlines():
            if len(line.strip()) > 12:
                held.setdefault(line.strip(), name)
    return held


def parts_of(
    text: str, command: str, held: dict, work: int, guide: bool
) -> dict[str, float]:
    """A result's characters by what each line is, named; `work` for the project's."""
    sizes: dict[str, float] = defaultdict(float)
    reads, runs = GUIDE.search(command), LEAF.search(command)
    last = None
    for line in text.split("\n"):
        bare = re.sub(r"^\s*\d+[\t:-]\s?", "", line).strip()
        if bare in held:
            last = f"guide: {held[bare]}"
        elif len(bare) < 13 and last:
            pass
        elif reads and re.match(r'\{"(description|packages|schema|name)"', bare):
            last = "guide: entries of the page reference or package list"
        elif reads and "package list" in command and re.match(r"[\w-]+: [A-Z]", bare):
            last = "guide: entries of the page reference or package list"
        elif runs and re.match(r'[\[{}\]"]|/tmp/.*pages|\w+ checked|leaf ', bare):
            last = "leaf: what its commands printed"
        elif guide:
            last = "guide: entries of the page reference or package list"
        else:
            last = f"work: {work}"
        sizes[last] += len(line) + 1
    return sizes


def main(run: Path, payload: Path) -> None:
    side = run / "A"
    held, found = guides(payload), outputs(side)
    calls, results, _, skill = read_session(side)
    fix = run / "fix.json"
    fix = json.loads(fix.read_text()) if fix.exists() else {}
    mend, saved = fix.get("mend", 10**6), None
    first = [
        each["at"]
        for each in lines(side / "page-files.jsonl")
        if each["path"].endswith("index.html")
    ]
    rules, came, made = {}, [], {}
    for number, call in enumerate(calls):
        work = 8 if number >= mend else 2
        tools = [part for _, part in call["parts"] if part["type"] == "tool_use"]
        held_back = []
        for tool, part in enumerate(tools):
            key, name = f"{number}.{tool}", part["name"]
            command = part["input"].get("command") or json.dumps(part["input"])
            back = found.get(part["id"], "")
            if name == "Skill":
                rules[key] = 1
                held_back.append({"guide: SKILL.md": skill})
                continue
            if isinstance(back, list) and any(p["type"] == "image" for p in back):
                rules[key] = 5
                held_back.append({"picture": PICTURE * 3})
                continue
            text = back if isinstance(back, str) else "".join(p.get("text", "") for p in back)  # fmt: skip
            shares: dict[int, float] = defaultdict(float)
            runs = name != "Bash"
            if name == "Bash":
                for each in statements(command):
                    row = row_of(each, work, made)
                    if not SETS_UP.match(each):
                        shares[row] += len(each)
                        runs |= row == work and bool(RUNS.search(each))
            else:
                shares[row_of(command, work, made)] = 1
            total = sum(shares.values()) or shares.update({work: 1}) or 1
            sizes = parts_of(text, command, held, work, shares[1] > 0.8 * total)
            held_back.append(sizes)
            back_rows: dict[int, float] = defaultdict(float)
            for what, n in sizes.items():
                row = {"guide": 1, "leaf": 4}.get(what.split(":")[0]) or work
                back_rows[row] += n
            whole = sum(back_rows.values()) or 1
            # What ran longest: the project's own commands, then Leaf's.
            order = [work, 4, 3, 1] if runs else [4, 3, 1, work]
            ran = next(row for row in order if row in shares)
            rules[key] = fix.get(key) or {
                "shares": {str(r): round(n / total, 3) for r, n in shares.items()},
                "ran": ran,
                "back": {str(r): round(n / whole, 3) for r, n in back_rows.items()},
            }
        came.append((tools, held_back))
    hooks, rows = told(side), []
    for number, (tools, held_back) in enumerate(came[:-1]):
        hook, message = hooks.get(number + 1) or (0, 0)
        if not tools and not hook:
            continue
        usage = calls[number + 1]["usage"]
        room = max(0, usage["cache_creation_input_tokens"]
                   - (calls[number]["usage"]["output_tokens"] if tools else 0))  # fmt: skip
        sizes: dict[str, float] = defaultdict(float)
        for each in held_back:
            for what, n in each.items():
                sizes[what] += n
        whole = sum(sizes.values()) + hook + (0 if tools else message)
        if saved is None and first and calls[number]["parts"]:
            done = max((results[t["id"]][0] for t in tools if t["id"] in results), default=0)  # fmt: skip
            if done >= min(first):
                saved = number
        for what, n in [*sizes.items(), *([("leaf: its hook's message", hook)] if hook else [])]:  # fmt: skip
            if not what.startswith("work"):
                rows.append({
                    "call": number, "what": what, "characters": round(n),
                    "tokens": round(n * room / whole) if whole else 0,
                    "before_first_page": saved is None,
                })  # fmt: skip
    (run / "rows.json").write_text(json.dumps({"A": rules}, indent=1))
    before = [r for r in rows if r["before_first_page"]]
    summary = {
        "first_page_saved_in_call": saved,
        "tokens_before_first_page": sum(r["tokens"] for r in before),
        "tokens_in_all": sum(r["tokens"] for r in rows),
        "guides_before_first_page": sum(r["tokens"] for r in before if r["what"][:5] == "guide"),
        "guides_in_all": sum(r["tokens"] for r in rows if r["what"][:5] == "guide"),
        "reads": rows,
    }  # fmt: skip
    (run / "reads.json").write_text(json.dumps(summary, indent=1))
    for r in rows:
        print(r["call"], r["tokens"], "before" if r["before_first_page"] else "after", r["what"])  # fmt: skip
    print({k: v for k, v in summary.items() if k != "reads"})


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
