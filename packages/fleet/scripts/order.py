# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Keep a Fleet page's sidebar in order, for the agent session holding the page.

Fleet's sidebar lists sessions, each with the pages it holds, and the agent ranks the
sessions (`sessions_of`, as `railEntries` in `widgets/model.ts` groups them). Run
through `leaf package run fleet order.py COMMAND PAGE`, where PAGE is the Fleet page's
directory:

- `rows PAGE` prints how to order Fleet's sessions, then the numbered sessions in the
  last order, each with its pages, marking new and changed ones.
- `set PAGE` reads `{"order": [{"row": N, "why": "..."}]}` from standard input and writes
  the order as the page's `fleet-order` data, which `<lf-fleet source="fleet-order">`
  draws. N is a session's number in the last listing `rows` printed.
- `watch PAGE` waits for a change in what a page needs from the user since the agent's
  last `set` or `keep`, prints what changed under each session's name, and exits.
  `changed_rows` says which pages don't count, and why.
- `keep PAGE` records that the agent read the change `watch` printed and the order
  stands.

A page no session holds has no session to rank, and keeps Fleet's own order. The listing
`set` numbers by and what the agent last read stay in the state home (`state_file`), not
in the page.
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
You order the sessions of a sidebar listing a user's live agent sessions, so the
session most worth their attention comes first. Each session is listed by its name, its
agent and where it works, then each page it holds: its title, what the agent is doing
there, and what waits on the user (questions on their On Me list, and threads with
messages they haven't read). The sidebar shows a session's pages beneath it in an order
of its own, so you rank sessions, not pages.

Put first what the user's answers unblock most: a question other sessions' work depends
on, a session that can't go on without it, a decision that takes one click. Put later
what can wait: threads that only report, and sessions with nothing waiting on the user.
Fleet itself lifts sessions that sit idle until the user answers above those whose agent
is working, the moment either changes, so rank each session by what answering it is
worth, not by whether its agent is working right now. Weigh how long something has
waited. Infer loosely from names, titles and questions which sessions work on related
things, and say so where one blocks another.

For each session write "why": at most 32 characters, which the sidebar shows on one line
under the session's name, to the user, saying what waits across its pages or what
answering unblocks, for example "merge #10230 is one click" or "FYI only; nothing to
decide". Don't restate the name or a page's title, and leave out whether its agent is
working now, which the row shows and which changes without a new order.

Return every session exactly once."""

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


def held(row: dict) -> bool:
    """Whether a session holds the row's page."""
    return row["activity"]["presence"] != "gone" and bool(row["claim_session"])


def repo_location(cwd: str | None) -> str | None:
    """Where a session works, as Fleet's sidebar says it: its repository and worktree
    (`parseRepoWorktree` and `repoLocation` in `widgets/model.ts`)."""
    if not cwd:
        return None
    parts = [part for part in cwd.split("/") if part]
    if "worktrees" in parts and parts.index("worktrees") + 1 < len(parts):
        at = parts.index("worktrees")
        if at > 0 and parts[at - 1] == ".codex" and len(parts) > at + 2:
            repo, worktree = parts[at + 2], parts[at + 1]
        else:
            repo = parts[at + 1]
            worktree = parts[at + 2] if len(parts) > at + 2 else ""
    elif len(parts) > 1 and parts[-2] == "workspace" and "." in parts[-1]:
        repo, _, worktree = parts[-1].partition(".")
    else:
        repo, worktree = parts[-1], ""
    return f"{repo} · {worktree}" if worktree else repo


def sessions_of(rows: list[dict]) -> list[dict]:
    """The sessions holding `rows`' pages, in the order their first pages come, each
    `{"session", "title", "pages"}`: its id in its harness, its title, and its pages,
    titled as Fleet's sidebar titles them (`railEntries` in `widgets/model.ts`): a
    one-page session by its page's title, and another by what its harness calls it, or
    else where it works. A page no session holds has no session."""
    sessions: dict[str, dict] = {}
    for row in rows:
        if held(row):
            sessions.setdefault(
                row["claim_session"], {"session": row["claim_session"], "pages": []}
            )["pages"].append(row)
    for session in sessions.values():
        pages = session["pages"]
        first = pages[0]
        session["title"] = (
            first["title"]
            if len(pages) == 1
            else first["session_name"]
            or repo_location(first["session_cwd"])
            or "Untitled session"
        )
    return list(sessions.values())


def session_waiting(pages: list[dict]) -> dict:
    """What waits on the user across a session's pages, as one reading: each id after
    its page's key and a colon, since two pages may hold items of the same id
    (`entryWaiting` in `widgets/model.ts`)."""
    readings = [(page["page_key"], waiting_on(page)) for page in pages]
    return {
        kind: sorted(f"{key}:{id}" for key, waiting in readings for id in waiting[kind])
        for kind in ("on_user", "unread")
    }


def waiting_changed(before: dict | None, after: dict | None) -> bool:
    """Whether what waits on the user in a row changed between two readings: a question
    asked or answered, or a new message in a thread. Reading messages is no change. A
    row missing from a reading has nothing waiting. `waitingChanged` in
    `widgets/model.ts` keeps the same rule, and Fleet hides a row's reason by it."""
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
    if activity["intervention"] == "terminal":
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
    sessions: list[dict], previous: list[dict] | None, now: datetime.datetime
) -> str:
    """The request for one order: the instructions, then `sessions` (`sessions_of`) as
    numbered. `previous` is the last order written, or None to order from scratch."""
    last = {entry["session"]: entry for entry in previous or []}
    lines = [ORDER_INSTRUCTIONS, ""]
    if previous is None:
        lines.append(
            "Sessions are listed in the order they arrived, which says nothing about "
            "importance. Order them from scratch."
        )
    else:
        lines.append(
            "Sessions are listed in your last order, each with the reason you gave. "
            "Sessions marked (new) or (changed) are what changed since. Return the "
            "whole order as it should stand now, with a reason for every session."
        )
        here = {session["session"] for session in sessions}
        gone = [
            f'"{entry["title"]}" (your last reason: {entry["why"]})'
            for entry in previous
            if entry["session"] not in here
        ]
        if gone:
            lines.append(
                f"Gone since your last order (answered, quiet or ended): {'; '.join(gone)}."
            )
    lines += [
        f"There are {len(sessions)} sessions; return all {len(sessions)}.",
        "",
    ]
    for number, session in enumerate(sessions, start=1):
        pages = session["pages"]
        before = last.get(session["session"])
        mark = ""
        if previous is not None and before is None:
            mark = " (new)"
        elif before is not None and waiting_changed(
            before["waiting"], session_waiting(pages)
        ):
            mark = " (changed)"
        first = pages[0]
        lines.append(f"[{number}]{mark} {clip(session['title'], 90)}")
        lines.append(
            f"    {first['agent'] or 'Agent'} · "
            f"{first['session_cwd'] or 'no working directory'}"
        )
        for row in pages:
            lines.append(f'    page "{clip(row["title"], 90)}"')
            lines.append(f"      agent: {agent_doing(row['activity'], now)}")
            asked = [
                ("message: " if item["kind"] == "message" else "")
                + (item["title"] or "untitled")
                for item in row["on_user_items"]
            ]
            for line in (
                listed("waiting on the user", asked),
                listed(
                    "unread threads",
                    [t["title"] or t["id"] for t in row["unread_threads"]],
                ),
            ):
                if line:
                    lines.append(f"  {line}")
        if before is not None:
            lines.append(f"    your last reason: {before['why']}")
    return "\n".join(lines)


def cmd_rows(page: Path) -> None:
    url = fleet_listing(page)[0]["url"]
    source = fetch(url, "/api/state")["data"]["sources"].get("fleet-order", {})
    previous = source.get("value", {}).get("order")
    rank = {entry["session"]: index for index, entry in enumerate(previous or [])}
    sessions = sorted(
        sessions_of(next(pages_listings(url))["pages"]),
        key=lambda session: rank.get(session["session"], len(rank)),
    )
    print(order_request(sessions, previous, datetime.datetime.now(datetime.UTC)))
    state = read_state(page)
    state["listed"] = [
        {
            "session": session["session"],
            "title": session["title"],
            "waiting": session_waiting(session["pages"]),
            "pages": {row["page_key"]: waiting_on(row) for row in session["pages"]},
        }
        for session in sessions
    ]
    write_state(page, state)


def cmd_set(page: Path) -> None:
    state = read_state(page)
    sessions = state.get("listed")
    if sessions is None:
        sys.exit(
            "No sessions listed yet: run `order.py rows` first and number the answer "
            "by it"
        )
    order: list[dict] = []
    placed: set[str] = set()
    for item in json.load(sys.stdin)["order"]:
        number = item.get("row")
        if not isinstance(number, int) or not 1 <= number <= len(sessions):
            continue
        session = sessions[number - 1]
        if session["session"] in placed:
            continue
        placed.add(session["session"])
        order.append(
            {
                "session": session["session"],
                "title": session["title"],
                "why": " ".join(str(item.get("why", "")).split()),
                "waiting": session["waiting"],
            }
        )
    leaf("data", "set", str(page), "fleet-order", stdin=json.dumps({"order": order}))
    state["read"] = {
        key: waiting
        for session in sessions
        for key, waiting in session["pages"].items()
    }
    state.pop("woke", None)
    write_state(page, state)
    for number, entry in enumerate(order, start=1):
        print(f"{number}. {entry['title']} | {entry['why']}")
    left_out = [s["title"] for s in sessions if s["session"] not in placed]
    if left_out:
        print(
            "Left out, so Fleet puts them after the ranked sessions: "
            f"{'; '.join(left_out)}"
        )


def changed_rows(read: dict, rows: list[dict], own: set[str]) -> list[str]:
    """The page keys of listed rows whose waiting changed since `read`, apart from
    `own`, which the agent changed itself.

    A change on a page no session holds (`held`) doesn't wake the agent. Fleet puts such
    pages below every session with something waiting or running (`urgencyRank` in
    `widgets/model.ts`), so a change there moves no row above them, and agents' previews
    and test copies come and go there with their questions. The change counts once a
    session holds the page again.

    Nor does a page leaving the listing. The order names each session, so no other row
    moves, and a restart of the page's server takes its row out only until the restarted
    server lists it again."""
    return [
        row["page_key"]
        for row in sorted(rows, key=lambda row: row["page_key"])
        if row["page_key"] not in own
        and held(row)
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
                row["page_key"]: waiting_on(row) for row in rows if held(row)
            }
            write_state(page, state)
            print("What waits on the user changed since your last order:")
            for session in sessions_of(rows):
                pages = session["pages"]
                said = [
                    # A session's one page goes by the session's title.
                    ("" if len(pages) == 1 else f'"{row["title"]}": ')
                    + what_changed(read.get(row["page_key"]), row)
                    for row in pages
                    if row["page_key"] in changed
                ]
                if said:
                    print(f"- {session['title']}: {'; '.join(said)}")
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
