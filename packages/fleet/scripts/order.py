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
- `set PAGE` reads `{"order": [{"row": N, "why": "..."}]}` from standard input,
  numbered as `rows` listed the rows, and writes the order as the page's `fleet-order`
  data, which `<lf-fleet source="fleet-order">` draws.
- `watch PAGE` waits until what waits on the user changes in a row since the agent last
  ordered or kept the order (`waiting_changed`), prints what changed in each such row,
  and exits. Rows of pages the session holding Fleet holds don't count, since it
  changed them, and neither do rows of pages no session holds (`changed_rows`).
- `keep PAGE` records that the agent read the change `watch` woke it for and the order
  stands, so `watch` waits for the next one.

The rows are those Fleet's sidebar lists, the other live pages the Fleet server's news
stream sends (`pages_listings`), and the last order is the one its `/api/state`
publishes. The listing `set` numbers by and what the
agent last read stay in the state home's `fleet-order/` (`state_file`), apart from the
page Leaf keeps. A row whose waiting changed shows Fleet's own second line until the
next order, since its reason was written for what waited before.
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ORDER_INSTRUCTIONS = """\
You order the rows of a sidebar listing a user's live agent sessions, so the row most
worth their attention comes first. Each row is an agent's page: its title, the agent,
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

For each row write "why": at most 32 characters, which the sidebar shows on one line, to
the user, saying what it waits on or what answering unblocks, for example "merge #10230
is one click" or "FYI only; nothing to decide". Don't restate the title, and leave out whether its
agent is working now, which the row shows and which changes without a new order.

Return every row exactly once."""

MAX_LISTED = 4


def waiting_on(row: dict) -> dict:
    """What waits on the user in a row, sorted: the ids of its On Me items, and of the
    newest unread message of each thread holding messages they haven't read
    (`waitingOn` in `widgets/model.ts`)."""
    return {
        "on_user": sorted(item["id"] for item in row["on_user_items"]),
        "unread": sorted(thread["last_unread"] for thread in row["unread_threads"]),
    }


NOTHING_WAITING = {"on_user": [], "unread": []}


def waiting_changed(before: dict | None, after: dict | None) -> bool:
    """Whether what waits on the user in a row changed between two readings: a question
    asked or answered, or a message the user hasn't read arriving in a thread, whether
    they had read the thread or not. Reading, all of a thread or its earlier messages,
    is no change. A row missing from a reading has nothing waiting. `waitingChanged` in
    `widgets/model.ts` keeps the same rule, which hides a row's reason."""
    before = before or NOTHING_WAITING
    after = after or NOTHING_WAITING
    new_unread = set(after["unread"]) - set(before["unread"])
    return before["on_user"] != after["on_user"] or bool(new_unread)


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
    path.write_text(json.dumps(state), encoding="utf-8")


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
    """The serving Fleet page's own entry in `leaf page list`, and every listed page."""
    pages = json.loads(leaf("page", "list"))["pages"]
    own = page.resolve()
    entry = next((e for e in pages if Path(e["page"]).resolve() == own), None)
    if entry is None or not entry["url"]:
        sys.exit(
            f"{page} isn't serving; start it with `leaf package run fleet start.py`"
        )
    return entry, pages


def fetch(url: str, path: str):
    """`path` on the Fleet server at `url`, read with the key its URL carries."""
    parsed = urllib.parse.urlsplit(url)
    address = urllib.parse.urlunsplit(parsed._replace(path=path, fragment=""))
    with urllib.request.urlopen(address) as response:
        return json.load(response)


def pages_listings(url: str):
    """The other live pages the Fleet server at `url` lists, each `{"reading", "pages"}`:
    the list as it stands, then the list again each time it changes, as the `pages`
    events of the news stream the server holds open for a tab bring them."""
    parsed = urllib.parse.urlsplit(url)
    params = urllib.parse.parse_qsl(parsed.query) + [("pages", "1")]
    address = urllib.parse.urlunsplit(
        parsed._replace(
            path="/api/news", query=urllib.parse.urlencode(params), fragment=""
        )
    )
    with urllib.request.urlopen(address) as response:
        name, data = None, []
        for raw in response:
            line = raw.decode().rstrip("\r\n")
            if line.startswith("event:"):
                name = line.removeprefix("event:").strip()
            elif line.startswith("data:"):
                data.append(line.removeprefix("data:").removeprefix(" "))
            elif not line:
                if name == "pages" and data:
                    yield json.loads("\n".join(data))
                name, data = None, []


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
        doing = "no session holds its page"
    elif activity["intervention"] == "terminal":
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
    url = fleet_listing(page)[0]["url"]
    source = fetch(url, "/api/state")["data"]["sources"].get("fleet-order", {})
    previous = source.get("value", {}).get("order")
    rank = {entry["page_key"]: index for index, entry in enumerate(previous or [])}
    rows = sorted(
        next(pages_listings(url))["pages"],
        key=lambda row: rank.get(row["page_key"], len(rank)),
    )
    print(order_request(rows, previous, datetime.datetime.now(datetime.UTC)))
    state = read_state(page)
    state["listed"] = [
        {"page_key": row["page_key"], "title": row["title"], "waiting": waiting_on(row)}
        for row in rows
    ]
    write_state(page, state)


def cmd_set(page: Path) -> None:
    state = read_state(page)
    rows = state.get("listed")
    if rows is None:
        sys.exit(
            "No rows listed yet: run `order.py rows` first and number the answer by it"
        )
    order: list[dict] = []
    placed: set[str] = set()
    for item in json.load(sys.stdin)["order"]:
        number = item.get("row")
        if not isinstance(number, int) or not 1 <= number <= len(rows):
            continue
        row = rows[number - 1]
        if row["page_key"] in placed:
            continue
        placed.add(row["page_key"])
        order.append({**row, "why": " ".join(str(item.get("why", "")).split())})
    leaf("data", "set", str(page), "fleet-order", stdin=json.dumps({"order": order}))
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


def unheld(row: dict) -> bool:
    """Whether no session holds the row's page."""
    return row["activity"]["presence"] == "gone"


def changed_rows(read: dict, rows: list[dict], own: set[str]) -> list[str]:
    """The page keys of listed rows whose waiting changed since `read`, apart from
    `own` and from pages no session holds. Fleet's rail puts those in a band of their
    own, below every held page with something waiting or running (`urgencyRank` in
    `widgets/model.ts`), so a change there moves no row above them, and agents'
    previews and test copies come and go there, each with its questions. What changed
    on such a page stays unread (`unheld`) until a session holds it again. A row that
    leaves the listing moves no other row, since the order names each by its page,
    and its server's restart, such as each in-place Leaf update brings, takes it out
    only until the restarted server lists it again."""
    return [
        row["page_key"]
        for row in sorted(rows, key=lambda row: row["page_key"])
        if row["page_key"] not in own
        and not unheld(row)
        and waiting_changed(read.get(row["page_key"]), waiting_on(row))
    ]


def what_changed(before: dict | None, row: dict) -> str:
    """What changed in a row since `before`, what the agent last read there, in words
    that let it judge whether the order still stands."""
    before = before or NOTHING_WAITING
    after = waiting_on(row)
    changes = [
        f'a question asked, "{clip(item["title"] or "untitled", 90)}"'
        for item in row["on_user_items"]
        if item["id"] not in before["on_user"]
    ]
    if answered := len(set(before["on_user"]) - set(after["on_user"])):
        changes.append(f"{answered} question{'s' if answered > 1 else ''} answered")
    changes += [
        f'new messages in "{clip(thread["title"] or "an untitled thread", 90)}"'
        for thread in row["unread_threads"]
        if thread["last_unread"] not in before["unread"]
    ]
    return "; ".join(changes)


def cmd_watch(page: Path) -> None:
    entry, pages = fleet_listing(page)
    holder = entry["claim_session"]
    own = {p["page_key"] for p in pages if holder and p["claim_session"] == holder}
    read = read_state(page).get("read", {})
    for listing in pages_listings(entry["url"]):
        rows = listing["pages"]
        if changed := changed_rows(read, rows, own):
            state = read_state(page)
            state["woke"] = {
                row["page_key"]: waiting_on(row) for row in rows if not unheld(row)
            }
            write_state(page, state)
            by_key = {row["page_key"]: row for row in rows}
            print("What waits on the user changed since your last order:")
            for key in changed:
                row = by_key[key]
                print(f"- {row['title']}: {what_changed(read.get(key), row)}")
            return
    sys.exit("Fleet's server stopped before anything changed: run `watch` again")


def cmd_keep(page: Path) -> None:
    state = read_state(page)
    if "woke" not in state:
        sys.exit("Nothing to keep: `order.py watch` hasn't woken since the last order")
    # A row out of the listing while its server restarts keeps what was read there.
    state["read"] = {**state.get("read", {}), **state.pop("woke")}
    write_state(page, state)


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        prog="leaf package run fleet order.py",
        description="Keep a Fleet page's sidebar in order, for the agent holding it.",
    )
    parser.add_argument("command", choices=["rows", "set", "watch", "keep"])
    parser.add_argument("page", type=Path, help="the Fleet page's directory")
    args = parser.parse_args(argv)
    command = {"rows": cmd_rows, "set": cmd_set, "watch": cmd_watch, "keep": cmd_keep}
    command[args.command](args.page.expanduser())


if __name__ == "__main__":
    main()
