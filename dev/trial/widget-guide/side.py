"""One real Claude Code session, alive in its terminal until told to stop.

`play.py` starts it as `python side.py ROOT EVIDENCE PLUGIN`. Copied as it was from
`dev/trial/tune/side.py` on `claude/task-zgf6ea`, unused parts included. It types each
message left in ROOT/desk/in, and writes to ROOT/desk the agent's words (`chat.jsonl`) and
whether it works, waits or shows a menu (`status.json`). A permission prompt is answered
Yes, as the `claude-code` journey does.
"""

import json
import os
import shutil
import signal
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

from leaf_dev.arms import MODELS

# The journey's session is what a real one is, and moving it out of its command would be
# a change to Leaf's tooling, which this experiment makes none of.
from leaf_dev.commands.journey._claude_code import (  # noqa: TID251
    ClaudeCode,
    asked,
    claude_code_environment,
)
from leaf_dev.commands.journey._journey import Isolation  # noqa: TID251
from leaf_dev.serving import STOP_SIGNALS, terminated

# Rows of the terminal: 50 where the person looks at pictures of it.
ROWS = os.environ.get("REAL_JOB_ROWS", "400")
BROWSERS = os.environ.get("REAL_JOB_BROWSERS", "/opt/pw-browsers")
# What would publish to, or message, the account this machine is signed in to.
DENIED = ["Artifact", "RemoteTrigger", "SendToProject", "PushNotification"]


def now() -> str:
    return datetime.now(UTC).isoformat()


def append(path: Path, record: dict) -> None:
    with path.open("a") as out:
        out.write(json.dumps(record, ensure_ascii=False) + "\n")


class Desk(ClaudeCode):
    def tmux(self, *args: str) -> str:
        """A tmux server of its own: one shared by several runs ends with the first of
        them, and takes every other run's sessions with it."""
        return super().tmux("-L", self.pane, *args)

    def gone(self) -> bool:
        return self.exited.exists() or self.pane not in self.tmux("list-sessions")

    def plan_dialog(self) -> bool:
        """Whether plan mode's dialog is open, which takes words of its own."""
        return "3. Tell Claude what to change" in self.screen()

    def type(self, text: str, *, send: str = "Enter") -> None:
        """Type `text` as a person does, Ctrl+J between its lines, and send it. A plan's
        dialog takes it under "Tell Claude what to change"."""
        if self.plan_dialog():
            self.tmux("send-keys", "-t", self.pane, "3")
            time.sleep(0.5)
        for number, line in enumerate(text.split("\n")):
            if number:
                self.tmux("send-keys", "-t", self.pane, "C-j")
            for start in range(0, len(line), 120):
                piece = line[start : start + 120]
                # tmux reads a last `;` as its own separator.
                if piece.endswith(";"):
                    piece = piece[:-1] + "\\;"
                self.tmux("send-keys", "-t", self.pane, "-l", "--", piece)
                time.sleep(0.05)
        time.sleep(0.7)
        self.tmux("send-keys", "-t", self.pane, send)

    def click(self, column: int, row: int) -> None:
        """Press the left button at a cell, as a terminal that reports the mouse does."""
        at = f"0;{column};{row}"
        report = f"\x1b[<{at}M\x1b[<{at}m".encode()
        self.tmux("send-keys", "-t", self.pane, "-H", *(f"{b:02x}" for b in report))

    def transcript(self) -> Path | None:
        found = self.home.glob(f".claude/projects/*/{self.session}.jsonl")
        return next(found, None)


def keep_state(root: Path, desk: Path) -> None:
    """What stands as the agent stops: its plan or page, and the project's changes."""
    at = desk / "stood" / f"{time.time():.1f}"
    at.mkdir(parents=True)
    pages = root / "home/.local/state/leaf/pages"
    for found in (
        *(root / "home/.claude/plans").glob("*.md"),
        *pages.glob("*/index.html"),
    ):
        name = "~".join(found.relative_to(root / "home").parts[1:])
        shutil.copy(found, at / name)
    if (root / "work/.git").exists():
        # New files too, and never written to the project's own index.
        index = {**os.environ, "GIT_INDEX_FILE": str(desk / "index")}
        git = ["git", "-C", str(root / "work")]
        for args in (["read-tree", "HEAD"], ["add", "-A"]):
            subprocess.run([*git, *args], env=index, check=False, capture_output=True)
        changed = subprocess.run(
            [*git, "diff", "--cached", "HEAD"], env=index, capture_output=True, text=True
        ).stdout  # fmt: skip
        for path in (at / "changed.diff", desk / "changed.diff"):
            path.write_text(changed)


def main(root: Path, evidence: Path, plugin: Path) -> None:
    place = Isolation(
        root,
        # Where Leaf keeps its pages under a home with nothing set.
        root / "home/.local/state",
        root / "work",
        root / "work/page",
        plugin,
        evidence,
    )
    desk = root / "desk"
    (desk / "in").mkdir(parents=True)
    # A job with a project has put it here.
    place.work.mkdir(exist_ok=True)
    env = claude_code_environment(place)
    env["PLAYWRIGHT_BROWSERS_PATH"] = BROWSERS
    # An eval's pin on Leaf's own check, which no install has.
    env.pop("LEAF_RENDER_VIEWPORT", None)
    if env.pop("REAL_JOB_ROWS", None):
        # The harness's own Python, which no install names, and the project needs another.
        env.pop("UV_PYTHON", None)
    # The claim and Claude Code's record of its turns are read in this process.
    os.environ.clear()
    os.environ.update(env)
    for stop in STOP_SIGNALS:
        signal.signal(stop, terminated)
    session = Desk(
        place,
        env,
        model=MODELS["claude-code"],
        settings={"permissions": {"deny": DENIED}},
    )
    # Tall enough to hold a whole exchange: Claude Code redraws what scrolls off, so a
    # person with a wheel sees rows that a pane of the usual height no longer holds.
    session.tmux("resize-window", "-t", session.pane, "-x", "200", "-y", ROWS)
    read, last = 0, None
    try:
        while not (desk / "stop").exists():
            for request in sorted((desk / "in").glob("*.json")):
                asked_for = json.loads(request.read_text())
                if "say" in asked_for:
                    answered = session.plan_dialog()
                    session.type(asked_for["say"], send=asked_for.get("send", "Enter"))
                    append(
                        desk / "chat.jsonl",
                        {"from": "person", "text": asked_for["say"], "at": now()},
                    )
                    if answered:
                        # So nobody who waits next reads the dialog just answered.
                        (desk / "status.json").write_text(
                            '{"state": "busy", "menu": null}'
                        )
                elif "click" in asked_for:
                    session.click(*asked_for["click"])
                elif "type" in asked_for:
                    session.tmux(
                        "send-keys", "-t", session.pane, "-l", "--", asked_for["type"]
                    )
                else:
                    session.tmux("send-keys", "-t", session.pane, *asked_for["keys"])
                time.sleep(1.5)
                request.unlink()
            state, menu = session.state(), None
            if state is None and session.gone():
                state = "exited"
            if state == "terminal":
                screen = session.screen()
                if not session.plan_dialog() and asked(screen) != "a dialog":
                    session.approve()
                    append(
                        desk / "approved.jsonl", {"at": now(), "screen": screen[-3000:]}
                    )
                    continue
                menu = screen
            if (path := session.transcript()) is not None:
                lines = path.read_bytes().split(b"\n")
                for line in lines[read:-1]:
                    record = json.loads(line)
                    if record.get("type") != "assistant" or record.get("isSidechain"):
                        continue
                    for block in record["message"]["content"]:
                        if block["type"] == "text" and block["text"].strip():
                            append(
                                desk / "chat.jsonl",
                                {"from": "agent", "text": block["text"], "at": now()},
                            )
                read = max(read, len(lines) - 1)
            if ("menu" if menu else state, menu) != last:
                stopped = "menu" if menu else state
                if last is None or stopped != last[0]:
                    append(desk / "states.jsonl", {"at": now(), "state": stopped})
                    if stopped in ("idle", "menu"):
                        keep_state(root, desk)
                if stopped in ("idle", "menu"):
                    # The terminal as its user sees it, colours and history included.
                    (desk / "screens").mkdir(exist_ok=True)
                    (desk / "screens" / f"{time.time():.1f}.ansi").write_text(
                        session.tmux("capture-pane", "-e", "-p", "-S", "-",
                                     "-t", session.pane)
                    )  # fmt: skip
                last = (stopped, menu)
            if state == "idle":
                (desk / "terminal.txt").write_text(session.screen())
            draft = desk / "status.draft"
            draft.write_text(json.dumps({"state": state, "menu": menu}))
            draft.rename(desk / "status.json")
            time.sleep(0.4)
    finally:
        session.keep("end")
        session.close()


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:4]))
