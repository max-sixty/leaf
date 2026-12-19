# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Keep a Fleet page's sidebar in order, for the agent session holding the page.

Run through `leaf package run fleet order.py COMMAND PAGE`, where PAGE is the Fleet
page's directory:

- `rows PAGE` prints how to order Fleet's rows, then the rows: in the last order, each
  with its last reason, and new and changed rows marked. It keeps the listing it
  printed, by which `set` numbers an answer.
- `set PAGE ANSWER` reads `{"order": [{"row": N, "why": "..."}]}` from the file ANSWER,
  or `-` for standard input, numbered as `rows` listed the rows, and writes the order as
  the page's `fleet-order` data, which `<lf-fleet source="fleet-order">` draws.
- `watch PAGE` waits until what waits on the user changes in a row since the agent last
  ordered or kept the order (`waiting_changed`), prints the rows that changed, and exits.
  Rows of pages the session holding Fleet holds don't count, since it changed them.
- `keep PAGE` records that the agent read the change `watch` woke it for and the order
  stands, so `watch` waits for the next one.

The rows are those Fleet's sidebar lists: the Fleet server's `/api/pages`. What the
agent last read, the listing `set` numbers by and the order it wrote stay in the state
home's `fleet-order/` (`state_file`), apart from the page Leaf keeps. A row whose
waiting changed shows Fleet's own second line until the next order, since its reason
was written for what waited before.
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ORDER_INSTRUCTIONS = """\
You order the rows of a sidebar listing a user's live agent sessions, so the row most
worth their attention comes first. Each row is one session's page: its title, the agent,
where it works, what the agent is doing, and what waits on the user (questions on their
On Me list, and threads with messages they haven't read).

Put first what the user's answer unblocks most: a question other sessions' work depends
on, a session that can't go on without it, a decision that takes one click. Put later
what can wait: threads that only report, and sessions with nothing waiting on the user.
Fleet itself lifts sessions that sit idle until the user answers above those whose agent
is working, the moment either changes, so rank each row by what answering it is worth,
not by whether its agent is working right now. Weigh how long something has waited.
Infer loosely from titles and questions which sessions work on related things, and say
so where one blocks another.

For each row write "why": at most 48 characters, to the user, saying what it waits on or
what answering unblocks, for example "merge #10230 is one click; frees the Fleet push"
or "FYI only; nothing to decide". Don't restate the title, and leave out whether its
agent is working now, which the row shows and which changes without a new order.

Return every row exactly once."""

# How often `watch` reads the rows: Fleet's own tabs read them about as often.
POLL_SECONDS = 3
MAX_LISTED = 4


def waiting_on(row: dict) -> dict:
    """What waits on the user in a row, by id and sorted: its On Me items and its
    threads with messages they haven't read (`waitingOn` in `widgets/model.ts`)."""
    return {
        "on_user": sorted(item["id"] for item in row["on_user_items"]),
        "unread": sorted(thread["id"] for thread in row["unread_threads"]),
    }


NOTHING_WAITING = {"on_user": [], "unread": []}


def waiting_changed(before: dict | None, after: dict | None) -> bool:
    """Whether what waits on the user in a row changed between two readings: a question
    asked or answered, or a thread gaining messages they haven't read. Reading a thread
    is no change. A row missing from a reading has nothing waiting. `waitingChanged` in
    `widgets/model.ts` keeps the same rule, which hides a row's reason."""
    before = before or NOTHING_WAITING
    after = after or NOTHING_WAITING
    return before["on_user"] != after["on_user"] or not set(after["unread"]) <= set(
        before["unread"]
    )


def state_file(page: Path) -> Path:
    home = os.environ.get("XDG_STATE_HOME") or str(Path.home() / ".local" / "state")
    name = hashlib.sha256(str(page.resolve()).encode()).hexdigest()[:16]
    return Path(home) / "leaf" / "fleet-order" / f"{name}.json"


def read_state(page: Path) -> dict:
    path = state_file(page)
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def write_state(page: Path, state: dict) -> None:
    path = state_file(page)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(state), encoding="utf-8")
    temporary.replace(path)


def leaf(*arguments: str, stdin: str | None = None) -> str:
    result = subprocess.run(
        [os.environ["LEAF_BIN"], *arguments],
        input=stdin,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        sys.exit(f"`leaf {' '.join(arguments)}` failed: {result.stderr.strip()}")
    return result.stdout


def fleet_listing(page: Path) -> tuple[dict, list[dict]]:
    """The Fleet page's own entry in `leaf page list`, and every listed page."""
    pages = json.loads(leaf("page", "list"))["pages"]
    own = page.resolve()
    for entry in pages:
        if Path(entry["page"]).resolve() == own:
            return entry, pages
    sys.exit(
        f"{page} is no page Leaf knows; start it with `leaf package run fleet start.py`"
    )


def fetch_rows(url: str) -> list[dict]:
    """The rows Fleet's sidebar lists: its server's `/api/pages`, read with the key its
    URL carries."""
    parsed = urllib.parse.urlsplit(url)
    api = urllib.parse.urlunsplit(parsed._replace(path="/api/pages", fragment=""))
    with urllib.request.urlopen(api) as response:
        return json.load(response)


def live_rows(page: Path) -> list[dict]:
    entry, _ = fleet_listing(page)
    if not entry["url"]:
        sys.exit(
            f"{page} isn't serving; start it with `leaf package run fleet start.py`"
        )
    return fetch_rows(entry["url"])


def clip(text: str | None, limit: int = 120) -> str:
    clean = " ".join((text or "").split())
    return clean if len(clean) <= limit else f"{clean[: limit - 1]}…"


def age(ts: str | None, now: datetime.datetime) -> str | None:
    if not ts:
        return None
    seconds = (now - datetime.datetime.fromisoformat(ts)).total_seconds()
    if seconds < 60:
        return "just now"
    for unit, size in (("d", 86400), ("h", 3600), ("m", 60)):
        if seconds >= size:
            return f"{int(seconds // size)}{unit} ago"
    return None


def agent_doing(activity: dict, now: datetime.datetime) -> str:
    """What the agent is doing: its state as Leaf reads it, its own status line, and
    when it last acted."""
    if activity["presence"] == "gone":
        doing = "its session has left the page"
    elif activity["reason"] == "terminal":
        doing = "stopped at a question in its terminal"
    elif activity["state"] == "stalled":
        doing = "owes work but has gone quiet"
    elif activity["state"] == "running":
        doing = "working"
    elif activity["state"] == "waiting":
        doing = "has open tasks, not running now"
    elif activity["presence"] == "away":
        doing = "away"
    else:
        doing = "idle"
    if activity["detail"]:
        doing += f"; status: {clip(activity['detail'])}"
    when = age(activity["ts"], now)
    return f"{doing} (last activity {when})" if when else doing


def listed(label: str, titles: list[str]) -> str | None:
    if not titles:
        return None
    shown = "; ".join(f'"{clip(title, 90)}"' for title in titles[:MAX_LISTED])
    more = f" and {len(titles) - MAX_LISTED} more" if len(titles) > MAX_LISTED else ""
    return f"    {label}: {shown}{more}"


def order_request(
    rows: list[dict], previous: list[dict] | None, now: datetime.datetime
) -> str:
    """The request for one order: the instructions, then `rows` as numbered. `previous`
    is the last order written, or None to order from scratch."""
    last = {entry["page_key"]: entry for entry in previous or []}
    lines = [ORDER_INSTRUCTIONS, ""]
    if previous is None:
        lines.append(
            "Rows are listed in the order they arrived, which says nothing about "
            "importance. Order them from scratch."
        )
    else:
        lines.append(
            "Rows are listed in your last order, each with the reason you gave. Rows "
            "marked (new) or (changed) are what changed since. Return the whole order "
            "as it should stand now, with a reason for every row."
        )
        here = {row["page_key"] for row in rows}
        gone = [
            f'"{entry["title"]}" (your last reason: {entry["why"]})'
            for entry in previous
            if entry["page_key"] not in here
        ]
        if gone:
            lines.append(
                f"Gone since your last order (answered, quiet or closed): {'; '.join(gone)}."
            )
    lines += [f"There are {len(rows)} rows; return all {len(rows)}.", ""]
    for number, row in enumerate(rows, start=1):
        before = last.get(row["page_key"])
        mark = ""
        if previous is not None and before is None:
            mark = " (new)"
        elif before is not None and waiting_changed(before["waiting"], waiting_on(row)):
            mark = " (changed)"
        activity = row["activity"]
        lines.append(f"[{number}]{mark} {clip(row['title'], 90)}")
        lines.append(
            f"    {row['agent'] or 'Agent'} · {row['session_cwd'] or 'no working directory'}"
        )
        lines.append(f"    agent: {agent_doing(activity, now)}")
        asked = [
            ("message: " if item["kind"] == "message" else "")
            + (item["title"] or "untitled")
            for item in row["on_user_items"]
        ]
        for line in (
            listed("waiting on the user", asked),
            listed(
                "unread threads", [t["title"] or t["id"] for t in row["unread_threads"]]
            ),
        ):
            if line:
                lines.append(line)
        if before is not None:
            lines.append(f"    your last reason: {before['why']}")
    return "\n".join(lines)


def cmd_rows(page: Path) -> None:
    state = read_state(page)
    previous = state.get("order")
    rank = {entry["page_key"]: index for index, entry in enumerate(previous or [])}
    rows = sorted(live_rows(page), key=lambda row: rank.get(row["page_key"], len(rank)))
    now = datetime.datetime.now(datetime.UTC)
    print(order_request(rows, previous, now))
    state["listed"] = [
        {"page_key": row["page_key"], "title": row["title"], "waiting": waiting_on(row)}
        for row in rows
    ]
    write_state(page, state)


def cmd_set(page: Path, answer_path: str) -> None:
    state = read_state(page)
    rows = state.get("listed")
    if rows is None:
        sys.exit(
            "No rows listed yet: run `order.py rows` first and number the answer by it"
        )
    text = sys.stdin.read() if answer_path == "-" else Path(answer_path).read_text()
    order: list[dict] = []
    placed: set[str] = set()
    for item in json.loads(text)["order"]:
        number = item.get("row")
        if not isinstance(number, int) or not 1 <= number <= len(rows):
            continue
        row = rows[number - 1]
        if row["page_key"] in placed:
            continue
        placed.add(row["page_key"])
        order.append({**row, "why": " ".join(str(item.get("why", "")).split())})
    leaf(
        "data",
        "set",
        str(page),
        "fleet-order",
        "--contract",
        "fleet-order",
        "--file",
        "-",
        stdin=json.dumps({"order": order}),
    )
    state["order"] = order
    state["read"] = {row["page_key"]: row["waiting"] for row in rows}
    state.pop("woke", None)
    write_state(page, state)
    for number, entry in enumerate(order, start=1):
        print(f"{number}. {entry['title']} | {entry['why']}")
    left_out = [row["title"] for row in rows if row["page_key"] not in placed]
    if left_out:
        print(
            f"Left out, so Fleet puts them after the ranked rows: {'; '.join(left_out)}"
        )


def changed_rows(read: dict, rows: list[dict], own: set[str]) -> list[str]:
    """The page keys of rows whose waiting changed since `read`, apart from `own`."""
    now = {row["page_key"]: waiting_on(row) for row in rows}
    return [
        key
        for key in sorted(read.keys() | now.keys())
        if key not in own and waiting_changed(read.get(key), now.get(key))
    ]


def cmd_watch(page: Path) -> None:
    entry, pages = fleet_listing(page)
    if not entry["url"]:
        sys.exit(
            f"{page} isn't serving; start it with `leaf package run fleet start.py`"
        )
    holder = entry["claim_session"]
    own_urls = {
        p["url"] for p in pages if holder and p["claim_session"] == holder and p["url"]
    }
    read = read_state(page).get("read", {})
    while True:
        rows = fetch_rows(entry["url"])
        own = {row["page_key"] for row in rows if row["url"] in own_urls}
        if changed := changed_rows(read, rows, own):
            state = read_state(page)
            state["woke"] = {row["page_key"]: waiting_on(row) for row in rows}
            write_state(page, state)
            titles = {row["page_key"]: row["title"] for row in rows}
            gone = {e["page_key"]: e["title"] for e in state.get("order", [])}
            named = [
                titles.get(key) or gone.get(key) or "a row gone since"
                for key in changed
            ]
            print(f"What waits on the user changed in: {'; '.join(named)}")
            return
        time.sleep(POLL_SECONDS)


def cmd_keep(page: Path) -> None:
    state = read_state(page)
    if "woke" not in state:
        sys.exit("Nothing to keep: `order.py watch` hasn't woken since the last order")
    state["read"] = state.pop("woke")
    write_state(page, state)


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        prog="leaf package run fleet order.py",
        description="Keep a Fleet page's sidebar in order, for the agent holding it.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("rows", "watch", "keep"):
        commands.add_parser(name).add_argument("page", type=Path)
    set_parser = commands.add_parser("set")
    set_parser.add_argument("page", type=Path)
    set_parser.add_argument("answer", help="the answer's JSON file, or - for stdin")
    args = parser.parse_args(argv)
    page = args.page.expanduser()
    if args.command == "rows":
        cmd_rows(page)
    elif args.command == "set":
        cmd_set(page, args.answer)
    elif args.command == "watch":
        cmd_watch(page)
    else:
        cmd_keep(page)


if __name__ == "__main__":
    main()
