"""One real Claude Code session, alive in its terminal until told to stop.

`run.py` starts one of these for each side, as `python side.py KIND ROOT EVIDENCE PLUGIN`.
The session is the `claude-code` journey's own (`_claude_code.ClaudeCode`): an interactive
session in a tmux pane, under a home of its own, with PLUGIN as its plugin. For the side
without Leaf, PLUGIN is an empty plugin and nothing in the environment names Leaf.

This process is the terminal's two ends. It types each message left in ROOT/desk/in, and
writes what the terminal shows its user to ROOT/desk: `chat.jsonl`, the agent's words, and
`status.json`, whether it works, waits or shows a menu. A permission prompt is answered Yes
and counted, as the journey does. Any other menu is left to the person.
"""

import json
import os
import signal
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
        if args[0] == "new-session":
            # Artifacts off, on the line that starts `claude`, since `environment` keeps
            # none of this process's own CLAUDE variables.
            script = self.home.parent / "claude.sh"
            before = script.read_text()
            after = before.replace(
                "\nclaude ", "\nCLAUDE_CODE_DISABLE_ARTIFACT=1 claude ", 1
            )
            if after == before:
                raise RuntimeError(
                    "claude.sh no longer starts `claude` on its own line"
                )
            script.write_text(after)
        return super().tmux("-L", self.pane, *args)

    def gone(self) -> bool:
        return self.exited.exists() or self.pane not in self.tmux("list-sessions")

    def type(self, text: str) -> None:
        """Type `text` as a person does, Ctrl+J between its lines, and send it."""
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
        self.tmux("send-keys", "-t", self.pane, "Enter")

    def transcript(self) -> Path | None:
        found = self.home.glob(f".claude/projects/*/{self.session}.jsonl")
        return next(found, None)


def main(kind: str, root: Path, evidence: Path, plugin: Path) -> None:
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
    place.work.mkdir()
    env = claude_code_environment(place)
    env["PLAYWRIGHT_BROWSERS_PATH"] = BROWSERS
    # An eval's pin on Leaf's own check, which no install has.
    env.pop("LEAF_RENDER_VIEWPORT", None)
    if kind != "leaf":
        env["PATH"] = ":".join(p for p in env["PATH"].split(":") if "leaf" not in p)
        env = {k: v for k, v in env.items() if "leaf" not in f"{k}={v}".lower()}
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
    read, last = 0, None
    try:
        while not (desk / "stop").exists():
            for request in sorted((desk / "in").glob("*.json")):
                asked_for = json.loads(request.read_text())
                if "say" in asked_for:
                    session.type(asked_for["say"])
                    append(
                        desk / "chat.jsonl",
                        {"from": "person", "text": asked_for["say"], "at": now()},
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
                if asked(screen) != "a dialog":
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
            if (state, menu) != last:
                append(desk / "states.jsonl", {"at": now(), "state": state})
                last = (state, menu)
            draft = desk / "status.draft"
            draft.write_text(json.dumps({"state": state, "menu": menu}))
            draft.rename(desk / "status.json")
            time.sleep(0.4)
    finally:
        session.keep("end")
        session.close()


if __name__ == "__main__":
    main(sys.argv[1], *map(Path, sys.argv[2:5]))
