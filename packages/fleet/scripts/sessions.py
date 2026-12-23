# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""List the agent sessions running on this machine for Fleet's sidebar, which names the
sessions holding its pages by them and shows those holding none, and send one of them a
message.

Run through `leaf package run fleet sessions.py COMMAND`:

- `list` prints `{"sessions": [{"harness", "session", "name", "cwd"}]}`, where `session`
  is the session's id in its harness. It leaves out the session running the script:
  Fleet's agent runs it, and Fleet shows no row of its own page.
- `watch PAGE` writes that list as PAGE's `fleet-sessions` data whenever it changes,
  until a later `watch PAGE` takes over. It exits with the error where a harness or Leaf
  fails.
- `send HARNESS SESSION` sends the message on standard input into a running session. It
  prints `{"ok", "harness", "session_id"}` with `sent`, saying how, or with `error`,
  exiting 1.

The list comes from each harness rather than from Leaf, since Leaf knows only sessions
that hold a page, and can't read the records of a Leaf whose record shape differs. The
list includes sessions whose page Fleet shows; `<lf-fleet>` leaves those out by each
page's `claim_session`.

For Codex and Antigravity, a running session is any chat their app keeps unarchived. A
harness that isn't on the machine has none, and nor does Antigravity while its app is
closed.

`sent` doesn't mean the session took the message. Claude Code may hold a message from
another process unless the user's settings accept it (`crossSessionInbound`), and
doesn't tell the sender.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import socket
import sys
import time
import urllib.error
from pathlib import Path

import launch
from launch import (
    CodexAppServer,
    HarnessError,
    antigravity_call,
    antigravity_endpoint,
    antigravity_folders,
    claude_agents,
    failure,
    launch_environment,
    own_sessions,
    run,
)

# How many seconds `watch` waits between readings. Each reading starts `claude` and the
# Codex App Server, which costs processor time.
POLL = 60
# A Codex chat without a name is listed by the first line of its first message.
NAME_LIMIT = 120


def claude_code_config() -> Path:
    return Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")


def claude_code_sessions(env: dict[str, str]) -> list[dict]:
    if not shutil.which("claude", path=env.get("PATH")):
        return []
    return [
        {
            "harness": "claude-code",
            "session": entry["sessionId"],
            "name": entry.get("name") or "",
            "cwd": entry.get("cwd"),
        }
        for entry in claude_agents(env)
        if entry.get("sessionId")
    ]


def codex_sessions(env: dict[str, str]) -> list[dict]:
    if not launch.CODEX_BINARY.is_file():
        return []
    server = CodexAppServer(Path.home(), env)
    chats: list[dict] = []
    try:
        server.initialize()
        cursor = None
        while True:
            page = server.request(
                "thread/list", {"cursor": cursor, "useStateDbOnly": True}
            )
            chats += page["data"]
            cursor = page.get("nextCursor")
            if not cursor:
                break
    finally:
        server.close()
    return [
        {
            "harness": "codex",
            "session": chat["id"],
            "name": chat.get("name")
            or (chat.get("preview") or "").strip().split("\n")[0][:NAME_LIMIT],
            "cwd": chat.get("cwd"),
        }
        for chat in chats
    ]


def antigravity_sessions() -> list[dict]:
    try:
        endpoint = antigravity_endpoint()
    except HarnessError:
        return []
    conversations: list[dict] = []
    token = None
    try:
        while True:
            page = antigravity_call(
                endpoint,
                "ListConversations",
                {"pageSize": 100, **({"pageToken": token} if token else {})},
            )
            conversations += page.get("conversations") or []
            token = page.get("nextPageToken")
            if not token:
                break
    except (urllib.error.URLError, OSError, ValueError) as error:
        raise HarnessError(
            f"Antigravity's ListConversations failed: {error}"
        ) from error
    folders = antigravity_folders()
    sessions = []
    for conversation in conversations:
        metadata = conversation.get("metadata") or {}
        places = (
            folders.get(metadata.get("environmentId", ""))
            or folders.get(metadata.get("projectId", ""))
            or []
        )
        folder = places[0] if places else None
        sessions.append(
            {
                "harness": "antigravity",
                "session": conversation["id"],
                "name": (conversation.get("annotations") or {}).get("title") or "",
                "cwd": str(folder) if folder else None,
            }
        )
    return sessions


def running_sessions() -> list[dict]:
    """Every running session but the one running this script, in the harnesses' order
    and then by name."""
    env = launch_environment(dict(os.environ))
    own = own_sessions()
    sessions = [
        session
        for session in [
            *claude_code_sessions(env),
            *codex_sessions(env),
            *antigravity_sessions(),
        ]
        if session["session"] not in own
    ]
    return sorted(
        sessions,
        key=lambda s: (s["harness"], s["name"].lower(), s["session"]),
    )


def watcher_file(page: Path) -> Path:
    """Where `watch PAGE` notes the process that keeps PAGE's list, in the state home."""
    home = os.environ.get("XDG_STATE_HOME") or str(Path.home() / ".local" / "state")
    name = hashlib.sha256(str(page).encode()).hexdigest()[:16]
    return Path(home) / "leaf" / "fleet-sessions" / f"{name}.pid"


def cmd_watch(page: Path) -> int:
    # A later watcher takes over rather than exiting, since this one may run an older
    # copy of this script.
    mine = watcher_file(page)
    mine.parent.mkdir(parents=True, exist_ok=True)
    mine.write_text(str(os.getpid()), encoding="utf-8")
    written = None
    while mine.read_text(encoding="utf-8") == str(os.getpid()):
        try:
            value = {"sessions": running_sessions()}
        except HarnessError as error:
            print(f"Couldn't list the sessions: {error}", file=sys.stderr)
            return 1
        if value != written:
            stored = run(
                [
                    os.environ["LEAF_BIN"],
                    *("data", "set", str(page), "fleet-sessions"),
                    *("--text", json.dumps(value)),
                ],
                dict(os.environ),
            )
            if stored.returncode:
                print(failure("leaf data set", stored), file=sys.stderr)
                return 1
            written = value
        time.sleep(POLL)
    print("A later `sessions.py watch` keeps this page's list now.")
    return 0


def send_claude_code(session: str, text: str, env: dict[str, str]) -> str:
    entry = next(
        (item for item in claude_agents(env) if item.get("sessionId") == session),
        None,
    )
    if entry is None:
        raise HarnessError(f"`claude agents` lists no running session {session}")
    pid = entry.get("pid")
    if not isinstance(pid, int):
        if entry.get("kind") != "background":
            raise HarnessError(
                f"`claude agents` names no process for session {session}"
            )
        resumed = run(["claude", "--bg", "--resume", session, "--", text], env)
        if resumed.returncode:
            raise failure("claude --bg --resume", resumed)
        return "Woke the background job, whose worker had retired, with the message."
    # Each session's record in Claude Code's registry names its socket, and the key
    # beside it the token the socket takes. The frame names the session, so a socket
    # that has passed to another one drops it.
    registry = claude_code_config() / "sessions"
    try:
        record = json.loads((registry / f"{pid}.json").read_text(encoding="utf-8"))
        key = next(registry.glob(f"{pid}.*.key"))
        token = json.loads(key.read_text(encoding="utf-8"))["peerToken"]
        frames = [
            {"type": "auth", "token": token},
            {
                "type": "user",
                "session_id": session,
                "message": {"role": "user", "content": text},
            },
        ]
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as peer:
            peer.settimeout(5)
            peer.connect(record["messagingSocketPath"])
            peer.sendall("".join(json.dumps(frame) + "\n" for frame in frames).encode())
    except (OSError, ValueError, KeyError, StopIteration) as error:
        raise HarnessError(
            f"Claude Code's messaging socket for session {session} didn't take the "
            f"message: {error!r}"
        ) from error
    return "Put the message into the session's messaging socket."


def send_codex(session: str, text: str, env: dict[str, str]) -> str:
    if not launch.CODEX_BINARY.is_file():
        raise HarnessError(f"Codex sessions need the Codex app at {launch.CODEX_APP}")
    queued = run(
        [str(launch.CODEX_BINARY), "queue", "--thread", session, f"--message={text}"],
        env,
    )
    if queued.returncode:
        raise failure("codex queue", queued)
    return "Queued the message, which the chat takes once its current turn ends."


def send_antigravity(session: str, text: str, env: dict[str, str]) -> str:
    endpoint = antigravity_endpoint()
    # `send-message` succeeds for a conversation the app doesn't have.
    try:
        antigravity_call(endpoint, "GetConversation", {"conversationId": session})
    except (urllib.error.URLError, OSError, ValueError) as error:
        raise HarnessError(
            f"Antigravity has no conversation {session} to send to: {error}"
        ) from error
    address, token = endpoint
    sent = run(
        ["agy", "agentapi", "send-message", "--title=Fleet", "--", session, text],
        {**env, "ANTIGRAVITY_LS_ADDRESS": address, "ANTIGRAVITY_CSRF_TOKEN": token},
    )
    if sent.returncode:
        raise failure("agy agentapi send-message", sent)
    return "Sent the message into the conversation."


SENDERS = {
    "claude-code": send_claude_code,
    "codex": send_codex,
    "antigravity": send_antigravity,
}


def cmd_send(harness: str, session: str) -> int:
    text = sys.stdin.read().strip()
    try:
        if not text:
            raise HarnessError("the message on standard input is empty")
        if harness not in SENDERS:
            raise HarnessError(f"Fleet can't message a session of {harness}")
        sent = SENDERS[harness](session, text, launch_environment(dict(os.environ)))
        result = {"ok": True, "sent": sent}
    except HarnessError as error:
        result = {"ok": False, "error": str(error)}
    held = {"harness": harness, "session_id": session}
    print(json.dumps({"ok": result["ok"], **held, **result}))
    return 0 if result["ok"] else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="leaf package run fleet sessions.py",
        description="List the machine's running agent sessions for Fleet, or message one.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("list", help="print the running sessions as JSON")
    watch = commands.add_parser("watch", help="keep a Fleet page's list of sessions")
    watch.add_argument("page", type=Path, help="the Fleet page's directory")
    send = commands.add_parser("send", help="send standard input into a session")
    send.add_argument("harness", help="claude-code, codex or antigravity")
    send.add_argument("session", help="the session's id in its harness")
    args = parser.parse_args(argv)
    if args.command == "list":
        try:
            print(json.dumps({"sessions": running_sessions()}, indent=2))
        except HarnessError as error:
            sys.exit(f"Couldn't list the sessions: {error}")
        return 0
    if args.command == "watch":
        return cmd_watch(args.page.expanduser().resolve())
    return cmd_send(args.harness, args.session)


if __name__ == "__main__":
    raise SystemExit(main())
