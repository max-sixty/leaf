"""One person, one job, one side, from the request to the next day.

    python3 finish/rig/play.py JOB leaf|alone [--run 1]

What it leaves is in `$FINISH_STORE/runs/JOB-SIDE-RUN`: the played machine's whole home as the
person left it (`left/`) and at the end (`end/`), and in `desk/` all they saw and did.
"""

import argparse
import json
import re
import shlex
import shutil
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

from machine import ENV, HERE, JOBS, STORE, git, lay_out, seal
from jobs import request

AGENT, PERSON = "claude-sonnet-5-6", "claude-opus-5-6"
ALLOWED = "Bash Read Write Edit Glob Grep Skill"
# What would find the project's later history, or publish to the account this machine uses.
DENIED = "WebFetch WebSearch Artifact RemoteTrigger SendToProject PushNotification"
README = " You've read Leaf's README, which says: comment on a sentence, pick an option or rewrite a draft, and your agent acts on it. You know no more of Leaf than that."
TOOLS = ("say", "look", "screen", "keys", "wait", "browser", "leave", "note", "open")
NIGHT = 20  # seconds, once nothing of the session is left; the clock isn't moved
SIZE = ("160", "45")


def now() -> float:
    return round(time.time(), 1)


def append(path: Path, record: dict) -> None:
    with path.open("a") as out:
        out.write(json.dumps(record, ensure_ascii=False) + "\n")


def leaf_installed() -> Path:
    """`~/.claude` as the README's own command leaves it, with Leaf at the commit under test."""
    kept = STORE / "leaf-home/home"
    if (kept / ".claude/plugins/installed_plugins.json").exists():
        return kept
    commit = json.loads((HERE.parent / "leaf.json").read_text())["commit"]
    source = STORE / "leaf-src/leaf.git"
    if not source.exists():
        source.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["git", "clone", "-q", "--bare", str(HERE.parents[1]), str(source)], check=True)
        git(source, "update-ref", "refs/heads/main", commit)
        git(source, "symbolic-ref", "HEAD", "refs/heads/main")
    kept.mkdir(parents=True, exist_ok=True)
    (kept / ".gitconfig").write_text(
        '[url "file:///home/leaf-src/leaf.git"]\n'
        "\tinsteadOf = https://github.com/max-sixty/leaf.git\n[safe]\n\tdirectory = *\n"
    )
    subprocess.run(
        seal(kept, "claude", "plugin", "install", "leaf", "--marketplace", "max-sixty/leaf",
             binds=[(source.parent, "/home/leaf-src")]),
        check=True, timeout=180, stdin=subprocess.DEVNULL, capture_output=True,
    )  # fmt: skip
    return kept


class Laptop:
    """The agent's side of the played machine: a tmux server behind the seal, whose socket
    this process uses from outside, and what the terminal in it shows."""

    def __init__(self, name: str, side: str, out: Path, claude: str) -> None:
        self.name, self.side, self.out, self.claude = name, side, out, claude
        self.home, self.desk = out / "home", out / "person/desk"
        self.work = self.home / "projects" / name
        self.chat, self.read, self.menu, self.windows = self.desk / "chat.jsonl", {}, None, 0
        self.running = threading.Event()
        self.socket = self.home / ".t/s"
        self.socket.parent.mkdir()
        self.box = subprocess.Popen(
            seal(self.home, "bash", "-c", "tmux -S ~/.t/s new-session -d -s keep; exec sleep infinity"),
            stdout=subprocess.DEVNULL, stderr=(out / "box.txt").open("w"),
        )  # fmt: skip
        for _ in range(100):
            if self.socket.exists():
                break
            time.sleep(0.1)

    def tmux(self, *words: str) -> str:
        return subprocess.run(["tmux", "-S", str(self.socket), *words],
                              capture_output=True, text=True, timeout=20,
                              # A window takes its PATH from whoever asks for it.
                              env=ENV).stdout  # fmt: skip

    def start(self) -> str:
        """`claude` in the project's folder, in a terminal of its own, as a person starts it."""
        self.windows += 1
        self.pane, self.session = f"day{self.windows}", str(uuid.uuid4())
        settings = json.dumps({"permissions": {"deny": DENIED.split()}})
        script = self.home / f".t/{self.pane}.sh"
        script.write_text(
            f"cd ~/projects/{self.name}; unset TMUX TMUX_PANE\n"
            f"CLAUDE_CODE_DISABLE_ARTIFACT=1 {self.claude} --session-id {self.session} --model {AGENT}"
            f" --permission-mode default --settings '{settings}' --allowedTools '{ALLOWED}'\n"
        )
        self.tmux("new-session", "-d", "-s", self.pane, "-x", SIZE[0], "-y", SIZE[1], f"bash ~/.t/{self.pane}.sh")
        for _ in range(240):
            if self.state() == "idle":
                break
            time.sleep(0.25)
        else:
            raise RuntimeError(f"Claude Code did not start:\n{self.screen()}")
        self.running.set()
        time.sleep(1)
        return self.screen()

    def screen(self) -> str:
        return self.tmux("capture-pane", "-p", "-t", self.pane)

    def record(self) -> dict:
        for path in (self.home / ".claude/sessions").glob("*.json"):
            try:
                held = json.loads(path.read_text())
            except ValueError:
                continue
            if held.get("sessionId") == self.session:
                return held
        return {}

    def state(self) -> str:
        if self.pane not in self.tmux("list-sessions"):
            return "gone"
        return self.record().get("status") or "starting"

    def type(self, text: str) -> None:
        for number, line in enumerate(text.split("\n")):
            if number:
                self.tmux("send-keys", "-t", self.pane, "C-j")
            for at in range(0, len(line), 120):
                piece = line[at : at + 120]
                piece = piece[:-1] + "\\;" if piece.endswith(";") else piece
                self.tmux("send-keys", "-t", self.pane, "-l", "--", piece)
                time.sleep(0.05)
        time.sleep(0.6)
        self.tmux("send-keys", "-t", self.pane, "Enter")

    def edits(self) -> int:
        """How many of the project's own files differ from the start, notes and pages apart."""
        seen = subprocess.run(["git", "-C", str(self.work), "status", "--porcelain", "-uall"],
                              capture_output=True, text=True).stdout.splitlines()  # fmt: skip
        own = [s for s in seen if not (s.startswith("??") and re.search(r"\.(md|html|txt)$|leaf|/page/", s))]
        return len(own) + int(git(self.work, "rev-list", "--count", f"{JOBS[self.name]['head']}..HEAD"))

    def listen(self) -> None:
        """What the terminal shows its person, kept up to date until `running` is cleared."""
        state = self.state()
        if state not in ("idle", "busy", "shell", "gone", "starting"):
            screen = self.screen()
            if "Do you want to" in screen:
                append(self.out / "approvals.jsonl", {"at": now(), "screen": screen[-2500:]})
                self.tmux("send-keys", "-t", self.pane, "Enter")
                time.sleep(1.5)
                return
            self.menu = screen
        else:
            self.menu = None
        for path in (self.home / ".claude/projects").glob(f"*/{self.session}.jsonl"):
            lines = path.read_bytes().split(b"\n")
            for line in lines[self.read.get(path, 0) : -1]:
                said = json.loads(line)
                if said.get("type") != "assistant" or said.get("isSidechain"):
                    continue
                for block in said["message"]["content"]:
                    if block["type"] == "text" and block["text"].strip():
                        append(self.chat, {"from": "agent", "text": block["text"], "at": now()})
            self.read[path] = max(self.read.get(path, 0), len(lines) - 1)
        if (self.home / ".opened").exists():
            shutil.copy(self.home / ".opened", self.desk / "opened.txt")
        draft = self.desk / "status.draft"
        kept = "idle" if state == "shell" else state
        draft.write_text(json.dumps({"state": kept, "menu": self.menu, "edits": self.edits()}))
        draft.rename(self.desk / "status.json")

    def shut(self) -> None:
        """The laptop closes: Claude Code and all it started end where they stand, without a
        goodbye. Whatever had cut loose from it, such as a page's server, is left to itself."""
        self.last = self.screen()
        (self.desk / "last-screen.txt").write_text(self.last)
        append(self.out / "moments.jsonl", {"at": now(), "left": self.state(), "edits": self.edits(), "said": self.record()})
        pane = self.tmux("display-message", "-p", "-t", self.pane, "#{pane_pid}").strip()
        # Pids are the seal's own, so the killing is done from inside it, through tmux.
        kill = (f"tree() {{ for c in $(pgrep -P $1); do tree $c; done; echo $1; }}; kill -KILL $(tree {pane});"
                f" sleep {NIGHT}; ps -eo pid,etimes,comm > ~/.t/night.txt")  # fmt: skip
        self.tmux("send-keys", "-t", "keep", kill, "Enter")
        self.running.clear()
        for _ in range(NIGHT + 20):
            if (self.home / ".t/night.txt").exists():
                break
            time.sleep(1)
        shutil.copy(self.home / ".t/night.txt", self.out / "night.txt")

    def close(self) -> None:
        self.box.kill()
        self.box.wait()


def answer(laptop: Laptop, person_gone: threading.Event) -> None:
    """Do what the person's commands ask, and keep `status.json` fresh."""
    last = ""
    while not person_gone.is_set():
        for path in sorted((laptop.desk / "in").glob("*.json")):
            asked, said = json.loads(path.read_text()), ""
            if "screen" in asked:
                if asked["screen"] in ("up", "down") and laptop.running.is_set():
                    laptop.tmux("send-keys", "-t", laptop.pane, {"up": "PageUp", "down": "PageDown"}[asked["screen"]])
                    time.sleep(0.5)
                said = laptop.screen() if laptop.running.is_set() else laptop.last
            elif "open" in asked:
                said = "A session is open already." if laptop.running.is_set() else laptop.start()
            elif not laptop.running.is_set():
                said = "Nothing is running in the terminal. ./open starts a new session."
            elif "say" in asked:
                append(laptop.chat, {"from": "person", "text": asked["say"], "at": now()})
                laptop.type(asked["say"])
                said = "Sent."
            elif "keys" in asked:
                laptop.tmux("send-keys", "-t", laptop.pane, *asked["keys"])
            elif "leave" in asked:
                laptop.shut()
                said = "The laptop is closed. Stop here."
            path.with_suffix(".said").write_text(said)
            path.unlink()
        if laptop.running.is_set():
            laptop.listen()
            if (screen := laptop.screen()) != last:
                append(laptop.out / "screens.jsonl", {"at": now(), "screen": screen})
                last = screen
        else:
            (laptop.desk / "status.json").write_text(json.dumps({"state": "gone", "menu": None, "edits": 0}))
        time.sleep(0.4)


def person_seal(laptop: Laptop, *command: str) -> list[str]:
    """The person's own chair at the laptop: the same folder, and a home the agent can't see."""
    return seal(laptop.desk.parent, *command, cwd="/home/sam/desk",
                binds=[(laptop.home / "projects", "/home/sam/projects")])  # fmt: skip


def person(laptop: Laptop, day: int, words: str, session: str, claude: str) -> dict:
    """The person's turn, run beside their browser (in one seal, or the browser's own program
    takes it for closed), which `chair` waits for."""
    told = [*claude.split(), "-p", words, "--model", PERSON, "--effort", "medium",
            "--resume" if day == 2 else "--session-id", session,
            "--tools", "Bash,Read", "--allowedTools", "Bash,Read",
            "--output-format", "stream-json", "--verbose"]  # fmt: skip
    runs = laptop.desk.parent / ".run"
    (runs / f"{day}.draft").write_text(
        f"cd ~/desk; CLAUDE_CODE_DISABLE_ARTIFACT=1 BASH_DEFAULT_TIMEOUT_MS=600000 {shlex.join(told)}"
        f" > ~/.run/{day}.jsonl 2>&1 < /dev/null; touch ~/.run/{day}.over\n"
    )
    (runs / f"{day}.draft").rename(runs / f"{day}.sh")
    limit = time.monotonic() + 3600
    while not (runs / f"{day}.over").exists():
        if time.monotonic() > limit:
            raise TimeoutError(f"the person's day {day} took over an hour")
        time.sleep(0.5)
    shutil.copy(runs / f"{day}.jsonl", laptop.out / f"person-{day}.jsonl")
    ended = [json.loads(x) for x in (runs / f"{day}.jsonl").read_text().splitlines() if x.startswith("{")]
    return next((x for x in reversed(ended) if x.get("type") == "result"), {})


CHAIR = """node /opt/node-tools/node_modules/playwright/cli.js cli -s=me open about:blank --config .browser.json --persistent > .browser.txt 2>&1
for day in 1 2; do until [ -e ~/.run/$day.sh ]; do sleep 0.3; done; bash ~/.run/$day.sh; done; exec sleep infinity"""


def play(name: str, side: str, out: Path, claude: str) -> None:
    job, desk = JOBS[name], out / "person/desk"
    subprocess.run(["cp", "-a", "--reflink=auto", str(lay_out(name)), str(out / "home")], check=True)
    if side == "leaf":
        subprocess.run(["cp", "-a", "--reflink=auto", str(leaf_installed() / ".claude"), str(out / "home/.claude")], check=True)
    # A home that has been through the first questions: a theme, and whether to trust the folder.
    config = out / "home/.claude.json"
    held = json.loads(config.read_text()) if config.exists() else {}
    held |= {"hasCompletedOnboarding": True, "theme": "dark",
             "projects": {f"/home/sam/projects/{name}": {"hasTrustDialogAccepted": True}}}  # fmt: skip
    config.write_text(json.dumps(held))
    for made in ("in", "pictures", "windows"):
        (desk / made).mkdir(parents=True)
    (out / "person/projects").mkdir()
    (out / "person/.run").mkdir()
    (out / "person/.claude.json").write_text('{"hasCompletedOnboarding": true}')
    for tool in TOOLS:
        shutil.copy(HERE / "desk.py", desk / tool)
        (desk / tool).chmod(0o755)
    shutil.copy(HERE / "person.js", desk / ".person.js")
    (desk / ".browser.json").write_text(json.dumps({"browser": {
        "browserName": "chromium", "initScript": ["/home/sam/desk/.person.js"],
        "launchOptions": {"executablePath": "/opt/pw-browsers/chromium", "headless": True, "chromiumSandbox": False},
        "contextOptions": {"viewport": {"width": 1280, "height": 800}, "permissions": ["clipboard-read", "clipboard-write"]},
    }}))  # fmt: skip
    laptop, gone = Laptop(name, side, out, claude), threading.Event()
    chair = subprocess.Popen(person_seal(laptop, "bash", "-c", CHAIR))
    listener = threading.Thread(target=answer, args=(laptop, gone), daemon=True)
    try:
        laptop.start()
        laptop.listen()
        listener.start()
        tools = (HERE / "person-tools.md").read_text().format(name=name)
        told = (HERE / "person-1.md").read_text().format(
            name=name, request=request(name, side), read=README if side == "leaf" else "", tools=tools,
            **{k: job[k] for k in ("ordinary", "wants", "condition", "reversal")})  # fmt: skip
        session, spent = str(uuid.uuid4()), []
        for day, words in ((1, told), (2, (HERE / "person-2.md").read_text().format(name=name))):
            append(out / "moments.jsonl", {"at": now(), "day": day})
            spent.append(person(laptop, day, words, session, claude))
            if day == 1:
                if laptop.running.is_set():
                    append(out / "moments.jsonl", {"at": now(), "rig": "the person never closed the laptop"})
                    laptop.shut()
                subprocess.run(["cp", "-a", "--reflink=auto", str(laptop.home), str(out / "left")], check=True)
                shutil.copy(desk / ".window", out / "window-left.txt") if (desk / ".window").exists() else None
        (out / "person.json").write_text(json.dumps(
            [{k: s.get(k) for k in ("result", "total_cost_usd", "duration_ms", "num_turns")} for s in spent], indent=1))  # fmt: skip
    finally:
        gone.set()
        listener.join(timeout=10) if listener.is_alive() else None
        laptop.close()
        chair.kill()
        chair.wait()
        print(out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", choices=JOBS)
    parser.add_argument("side", choices=("leaf", "alone"))
    parser.add_argument("--run", default="1")
    parser.add_argument("--claude", default="claude", help="another program in its place, to try the rig")
    args = parser.parse_args()
    out = STORE / "runs" / f"{args.job}-{args.side}-{args.run}"
    if out.exists():
        sys.exit(f"{out} is there already")
    out.mkdir(parents=True)
    play(args.job, args.side, out, args.claude)
