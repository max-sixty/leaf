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
import re
import shlex
import signal
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

from leaf_dev import ROOT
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

REAL_HOME = Path.home()
BROWSERS = os.environ.get("REAL_JOB_BROWSERS", "/opt/pw-browsers")
# What would publish to, or message, the account this machine is signed in to.
DENIED = ["Artifact", "RemoteTrigger", "SendToProject", "PushNotification"]
# Where a project's later history could be fetched from; `sealed` sends each to this machine.
REFUSED = """\
github.com www.github.com api.github.com raw.githubusercontent.com codeload.github.com
objects.githubusercontent.com release-assets.githubusercontent.com gist.github.com
gitlab.com www.gitlab.com registry.npmjs.org registry.yarnpkg.com unpkg.com cdn.jsdelivr.net
pypi.org files.pythonhosted.org proxy.golang.org sum.golang.org gohugo.io svelte.dev hono.dev
networkx.org pylint.readthedocs.io mikefarah.gitbook.io"""


def now() -> str:
    return datetime.now(UTC).isoformat()


def append(path: Path, record: dict) -> None:
    with path.open("a") as out:
        out.write(json.dumps(record, ensure_ascii=False) + "\n")


# What a review's session is given of this machine's environment, the same on both sides.
# A cloud machine's proxy stays out: Claude Code reaches its model without it, no command
# can fetch the project's later history, and a project's own tests can hang on it, as
# glab's `mr/view` does for ten minutes.
KEPT = re.compile(
    r"HOME|PATH|TERM|SHELL|USER|LANG|LC_\w+|XDG_\w+|UV_\w+|LEAF\w*|PLAYWRIGHT_BROWSERS_PATH|"
    r"\w*(CERT|CA_BUNDLE|CACERTS|CAINFO|CA_CERTS)\w*|"
    r"CLAUDE_CODE_DISABLE_\w+|DISABLE_AUTOUPDATER|(GO|CARGO_|RUSTUP_)\w*"
)


class Desk(ClaudeCode):
    """The session. `sealed` is the Bubblewrap prefix a review's runs behind, so that
    neither side finds this checkout, the other side or this machine's own sessions."""

    size = (200, 50)
    sealed: tuple[str, ...] = ()

    @property
    def pane(self) -> str:
        return self._pane

    @pane.setter
    def pane(self, name: str) -> None:
        self._pane = name.replace("leaf-journey-claude-code", "desk")

    def tmux(self, *args: str) -> str:
        """A tmux server of its own: one shared by several runs ends with the first of
        them, and takes every other run's sessions with it."""
        if args[0] == "new-session":
            wide, high = self.size
            args = (*args[:-1], shlex.join([*self.sealed, *shlex.split(args[-1])]))
            args = tuple(
                {"200": str(wide), "50": str(high)}.get(a, a)
                if args[n - 1] in ("-x", "-y")
                else a
                for n, a in enumerate(args)
            )
        return super().tmux("-L", self.pane, *args)

    def drawn(self) -> str:
        """The screen with its colours."""
        return self.tmux("capture-pane", "-p", "-e", "-t", self.pane)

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


def sealed(root: Path) -> list[str]:
    """`root` alone under an empty `/tmp`, without this checkout or this machine's own
    Claude Code sessions, which hold what is known of the change."""
    hidden = [Path("/tmp"), ROOT.parent, *REAL_HOME.glob(".claude/projects")]
    own = root / "var-tmp"
    own.mkdir(exist_ok=True)
    hosts = root / "hosts"
    hosts.write_text(
        Path("/etc/hosts").read_text()
        + "".join(f"127.0.0.1 {host}\n" for host in REFUSED.split())
    )
    return [
        "bwrap", "--die-with-parent", "--dev-bind", "/", "/",
        # Two sides' sessions ran `pkill` by name at once, and each ended the other's lint.
        "--unshare-pid", "--proc", "/proc",
        *(arg for path in hidden for arg in ("--tmpfs", str(path))),
        # The machine's own `/var/tmp` outlives a session, and the next would find its work.
        "--bind", str(own), "/var/tmp",
        "--bind", str(root), str(root),
        "--ro-bind", str(hosts), "/etc/hosts", "--",
        # `run.py` keeps its evidence private, and a developer's files aren't.
        "bash", "-c", 'umask 022; exec "$@"', "--",
    ]  # fmt: skip


def main(kind: str, root: Path, evidence: Path, plugin: Path, review: str = "") -> None:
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
    place.work.mkdir(exist_ok=True)
    env = claude_code_environment(place)
    env["PLAYWRIGHT_BROWSERS_PATH"] = BROWSERS
    # A trial must never publish a page to the account it runs on.
    env["CLAUDE_CODE_DISABLE_ARTIFACT"] = "1"
    # An eval's pin on Leaf's own check, which no install has.
    env.pop("LEAF_RENDER_VIEWPORT", None)
    if kind == "plain":
        env["PATH"] = ":".join(p for p in env["PATH"].split(":") if "leaf" not in p)
        env = {k: v for k, v in env.items() if "leaf" not in f"{k}={v}".lower()}
    if review:
        env = {k: v for k, v in env.items() if KEPT.fullmatch(k)}
        Desk.size, Desk.sealed = (160, 45), tuple(sealed(root))
        for name, value in json.loads(review).items():
            env[name] = value.replace("{work}", str(place.work)).replace(
                "{home}", str(place.root / "home")
            ).replace("{was}", env.get(name, ""))  # fmt: skip
        (evidence / "environment.json").write_text(json.dumps(sorted(env)))
        if kind == "plain" and (
            named := [k for k in env if "leaf" in f"{k}={env[k]}".lower()]
        ):
            raise SystemExit(f"the plain side's environment names Leaf: {named}")
    # The claim and Claude Code's record of its turns are read in this process.
    os.environ.clear()
    os.environ.update(env)
    for stop in STOP_SIGNALS:
        signal.signal(stop, terminated)
    session = Desk(
        place,
        env,
        model=MODELS["claude-code"],
        settings={
            "permissions": {"deny": [*DENIED, *(["WebFetch", "WebSearch"] if review else [])]}
        },
    )
    read, last, pictured, looked = 0, None, "", 0.0
    if review:
        (evidence / "screen-size").write_text("x".join(map(str, Desk.size)))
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
                elif "screen" in asked_for:
                    if turn := {"up": "PageUp", "down": "PageDown"}.get(
                        asked_for["screen"]
                    ):
                        session.tmux("send-keys", "-t", session.pane, turn)
                        time.sleep(0.5)
                    (desk / "screen.txt").write_text(session.screen())
                    request.unlink()
                    continue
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
            if review and time.monotonic() - looked >= 1:
                looked = time.monotonic()
                if (screen := session.drawn()) != pictured:
                    append(evidence / "screens.jsonl", {"at": now(), "screen": screen})
                    pictured = screen
            draft = desk / "status.draft"
            draft.write_text(json.dumps({"state": state, "menu": menu}))
            draft.rename(desk / "status.json")
            time.sleep(0.4)
    finally:
        session.keep("end")
        session.close()


if __name__ == "__main__":
    main(sys.argv[1], *map(Path, sys.argv[2:5]), *sys.argv[5:6])
