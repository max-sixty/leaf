"""A page of its own with its server, run through the shipped `leaf` commands in state
directories of its own, and the agent that writes to it."""

import json
import os
import re
import shutil
import signal
import socket
import subprocess
import time
from pathlib import Path

ROOT = Path(
    os.environ.get("LEAF_ROOT") or Path(__file__).resolve().parents[2]
).resolve()
PYTHON = ROOT / ".venv/bin/python"
# The Leaf under test: this checkout, or a frozen copy of one (freeze.sh).
TREE = Path(os.environ["LEAF_TREE"]).resolve() if os.environ.get("LEAF_TREE") else ROOT

BODY = """
<h1 id="t">Bird feeders</h1>
<p id="p1">The mounts came down in January, and the replacement brackets hold twice the weight.</p>
<p id="p2">The bird bath froze eleven mornings last winter, so a heated perch would pay for itself.</p>
<p id="p3">The camera is still in its box, waiting on a decision about where the cable runs.</p>
<lf-group id="bracket-q" label="Which bracket?"><h2 id="bracket-h">Which bracket should we use?</h2>
<lf-options id="bracket">
  <lf-option id="br-steel" label="Steel"><strong>Steel</strong> Galvanised, drop-in.</lf-option>
  <lf-option id="br-cedar" label="Cedar"><strong>Cedar</strong> Cheap; needs sealing.</lf-option>
  <lf-option id="br-oak" label="Oak"><strong>Oak</strong> Heavy; lasts.</lf-option>
</lf-options></lf-group>
<lf-group id="tools-q" label="Which tools?"><h2 id="tools-h">Which tools should we bring?</h2>
<lf-options id="tools" multiple>
  <lf-option id="tl-clamp" label="Bar clamp"><strong>Bar clamp</strong> Holds the rail.</lf-option>
  <lf-option id="tl-torque" label="Torque wrench"><strong>Torque wrench</strong> The mounts are rated.</lf-option>
</lf-options></lf-group>
<h2 id="board-h">Sprint</h2>
<lf-board id="sprint">
  <lf-column id="col-todo" label="Todo">
    <lf-card id="card-heater" label="Heated perch"><strong>Heated perch</strong></lf-card>
    <lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>
  </lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
<h2 id="draft-h">Note to the club</h2>
<lf-draft id="note"><pre>The feeders come down on Friday.</pre></lf-draft>
<p id="p4">Seed goes in the shed until the mounts are up, away from the squirrels.</p>
"""

PAGE = """<!doctype html>
<html lang="en">
<head>
<title>Bird feeders</title>
</head>
<body>
<main class="layout-column">{body}</main>
</body>
</html>
"""


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


class LeafPage:
    def __init__(self, home: Path, body=BODY, port=None):
        self.home = home
        self.dir = home / "page"
        self.body = body
        for name in ("state", "config", "codex", "claude"):
            (home / name).mkdir(parents=True, exist_ok=True)
        self.env = {
            key: value
            for key, value in os.environ.items()
            if not key.startswith(("CLAUDE", "CODEX", "LEAF", "GEMINI", "ANTIGRAVITY"))
        } | {
            "XDG_STATE_HOME": str(home / "state"),
            "XDG_CONFIG_HOME": str(home / "config"),
            "CODEX_HOME": str(home / "codex"),
            "CLAUDE_CONFIG_DIR": str(home / "claude"),
            "CLAUDE_CODE_SESSION_ID": f"fuzz-{os.getpid()}",
            "CLAUDE_PID": str(os.getpid()),
            "LEAF_RENDER_PASS": "off",
            "PYTHONPATH": str(TREE / "src"),
        }
        self.port = port or free_port()
        self.process = None
        self.leaf("page", "init", self.dir, "--package", "reading")
        (self.dir / "index.html").write_text(PAGE.format(body=body))
        self.leaf("page", "stamp", self.dir, "--text", "first")

    command = (str(PYTHON), "-m", "leaf")

    def update(self):
        """Another Leaf from here on: a copy of this checkout whose browser runtime and
        default package differ by a comment, as an updated plugin's do."""
        copy = self.home / "updated-leaf"
        copy.mkdir()
        for name in (
            "src",
            "browser",
            "packages",
            "skills",
            "pyproject.toml",
            "bin",
            "hooks",
            "package.json",
        ):
            source = TREE / name
            if source.is_dir():
                shutil.copytree(source, copy / name, symlinks=True)
            else:
                shutil.copy2(source, copy / name)
        for name in ("browser/runtime/base/ids.js", "packages/default/defaults.css"):
            path = copy / name
            path.write_text(path.read_text() + "\n/* a newer Leaf */\n")
        self.env["PYTHONPATH"] = str(copy / "src")

    def leaf(self, *args, check=True, input=None):
        done = subprocess.run(
            [*self.command, *map(str, args)],
            env=self.env,
            cwd=self.home,
            capture_output=True,
            text=True,
            input=input,
            timeout=120,
        )
        if check and done.returncode:
            raise RuntimeError(f"leaf {args}: {done.stdout}\n{done.stderr}")
        return done

    def start(self):
        self.out = open(self.home / "server.log", "a")
        self.process = subprocess.Popen(
            [
                *self.command,
                "server",
                "run",
                str(self.dir),
                "--lifetime",
                "persistent",
                "--port",
                str(self.port),
            ],
            env=self.env,
            cwd=self.home,
            stdout=subprocess.PIPE,
            stderr=self.out,
            text=True,
        )
        text = ""
        while True:
            line = self.process.stdout.readline()
            if not line:
                raise RuntimeError(f"server ended: {text}")
            text += line
            if match := re.search(r"http://[^\s\"]+", text):
                self.url = match[0]
                break
        self.token = re.search(r"[?&]t=([^&\s\"]+)", self.url)[1]
        return self.url

    def stop(self, sig=signal.SIGTERM):
        if self.process and self.process.poll() is None:
            self.process.send_signal(sig)
            try:
                self.process.wait(20)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
        self.process = None

    def events(self):
        out = []
        for line in (self.dir / "events.jsonl").read_text().split("\n"):
            if line.strip():
                try:
                    out.append(json.loads(line))
                except ValueError:
                    out.append({"kind": "TORN", "line": line})
        return out

    def revise(self, body, note="revised"):
        """Save new source and stamp it, as the agent does."""
        (self.dir / "index.html").write_text(PAGE.format(body=body))
        self.body = body
        return self.leaf("page", "stamp", self.dir, "--text", note, check=False)

    def reply(self, message, text):
        return self.leaf(
            "thread", "reply", self.dir, message, "--text", text, check=False
        )

    def wait_up(self, seconds=30):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            with socket.socket() as probe:
                if probe.connect_ex(("127.0.0.1", self.port)) == 0:
                    return
            time.sleep(0.05)
        raise RuntimeError("server never listened")
