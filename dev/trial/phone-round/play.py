"""Play one builder: a live Claude Code session given one request's file and message.

    uv run --frozen python dev/trial/phone-round/play.py helpdesk main 1

`.tmp/phone-round/<arm>` holds that arm's Leaf (`leaf_dev.arms.build_arm`). What the
session leaves is in `.tmp/phone-round/runs/<request>-<arm>-<round>/`: `run.json` has the times,
`saves/` each authored file each time it was written, `transcript.jsonl` the session.

It sends the message, waits for the session to go idle or for 45 minutes to pass, writes
`handed.json`, and then keeps the session alive, so that `look.py` can open
the page, until that directory holds a file `finish`.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path

from leaf_dev import ROOT
from leaf_dev.sandbox import linux_sandbox, stop_left_running

HERE = Path(__file__).resolve().parent
HOME = ROOT / ".tmp/phone-round"
LIMIT = 2700
AUTHORED = {
    ".html",
    ".js",
    ".mjs",
    ".ts",
    ".css",
    ".json",
    ".md",
    ".py",
    ".csv",
    ".svg",
}


def cleared() -> None:
    """Leave the calling session's own identity and tokens out of the child."""
    for name in list(os.environ):
        if re.match(
            r"CLAUDE|CCR_|SESSION_INGRESS|TRACEPARENT|AI_AGENT|SBX_|ENV_MANAGER", name
        ) or name in (
            "GH_TOKEN",
            "GITHUB_TOKEN",
            "TMPDIR",
            "TMP",
            "TEMP",
            "CLOUDSDK_AUTH_ACCESS_TOKEN",
        ):
            del os.environ[name]


class Session:
    def __init__(self, request: str, arm: str, turn: str) -> None:
        self.out = HOME / "runs" / f"{request}-{arm}-{turn}"
        self.out.mkdir(parents=True)
        (self.out / "saves").mkdir()
        self.root = Path(tempfile.mkdtemp(prefix="work-", dir="/tmp")).resolve()
        for name in ("desk", "bin", "tmp", "home", "evidence", "work"):
            (self.root / name).mkdir()
        self.desk = self.root / "desk"
        shutil.copytree(
            HERE / "requests" / request.removesuffix("-page"),
            self.root / "work",
            dirs_exist_ok=True,
        )
        opener = self.root / "bin/xdg-open"
        opener.write_text(f"#!/bin/sh\necho \"$1\" >> '{self.desk}/opened.txt'\n")
        opener.chmod(0o755)
        shutil.copytree(HOME / arm, self.root / "plugin", symlinks=True)
        self.message = json.loads((HERE / "requests/messages.json").read_text())[
            request
        ]
        self.stamps: dict[Path, tuple] = {}
        self.marks: dict = {"request": request, "arm": arm, "root": str(self.root)}
        (self.out / "root.txt").write_text(str(self.root))

    def start(self) -> None:
        env = {
            **os.environ,
            "PATH": f"{self.root}/bin:{os.environ['PATH']}",
            "BROWSER": "xdg-open",
            "TMPDIR": "/tmp",
            "REAL_JOB_ROWS": "200",
        }
        box = linux_sandbox(self.root)
        at = box.index("--tmpfs")
        box[at : at + 1] = ["--bind", str(self.root / "tmp")]
        log = (self.out / "side.txt").open("w")
        self.process = subprocess.Popen(
            [*box, sys.executable, str(HERE / "side.py"), str(self.root),
             str(self.root / "evidence"), str(self.root / "plugin")],
            stdout=log, stderr=log, env=env,
        )  # fmt: skip
        while not (self.desk / "status.json").exists():
            if self.process.poll() is not None:
                raise RuntimeError((self.out / "side.txt").read_text()[-3000:])
            time.sleep(0.3)

    def put(self, order: dict) -> None:
        path = self.desk / "in" / f"{time.time_ns()}.json"
        path.with_suffix(".draft").write_text(json.dumps(order))
        path.with_suffix(".draft").rename(path)
        while path.exists():
            time.sleep(0.1)

    def status(self) -> dict:
        return json.loads((self.desk / "status.json").read_text())

    def keep_saves(self) -> None:
        """Every authored file outside Leaf's own records, as each save left it."""
        found = [
            *self.root.glob("home/.local/state/leaf/pages/*/index.html"),
            *self.root.glob("home/.local/state/leaf/pages/*/page/**/*"),
            *(self.root / "work").rglob("*"),
            *(p for p in (self.root / "tmp").glob("*/**/*") if "node_modules" not in p.parts),
        ]  # fmt: skip
        for path in found:
            if path.suffix not in AUTHORED or {"revisions", "vendor", "runtime"} & set(
                path.parts
            ):
                continue
            try:
                stat = path.stat()
                stamp = (stat.st_mtime_ns, stat.st_size)
                if self.stamps.get(path) == stamp or stat.st_size > 500_000:
                    continue
                self.stamps[path] = stamp
                name = "~".join(path.relative_to(self.root).parts)
                name = name.replace("home~.local~state~leaf~pages~", "PAGE~")
                shutil.copy(
                    path, self.out / "saves" / f"{time.time():.1f}~{name}"[:240]
                )
            except OSError:
                continue

    def address(self) -> str | None:
        words = ""
        for name in ("chat.jsonl", "opened.txt"):
            if (self.desk / name).exists():
                words += (self.desk / name).read_text()
        given = re.findall(r"http://(?:127\.0\.0\.1|localhost):\d+/[^\s)*`>\"\\\]]*", words)  # fmt: skip
        return given[-1].rstrip(".,;:!?'") if given else None

    def watch(self, done, limit: float) -> bool:
        end = time.time() + limit
        while time.time() < end:
            self.keep_saves()
            now = self.status()
            if now["state"] == "exited":
                raise RuntimeError("the terminal closed")
            if now["menu"]:
                self.marks.setdefault("menus", []).append(
                    {"at": time.time(), "menu": now["menu"][-2500:]}
                )
                self.put({"keys": ["Escape"]})
                time.sleep(3)
            if done(now):
                return True
            time.sleep(0.5)
        return False

    def play(self) -> None:
        self.start()
        self.marks["asked"] = time.time()
        self.put({"say": self.message})
        idle_since, worked = None, False

        def handed(now: dict) -> bool:
            nonlocal idle_since, worked
            if now["state"] != "idle":
                worked, idle_since = True, None
                return False
            idle_since = idle_since or time.time()
            # A session that waits on its own background work is idle with no address yet.
            return worked and time.time() - idle_since > (20 if self.address() else 600)

        self.marks["in_time"] = self.watch(handed, LIMIT)
        self.marks["handed"] = idle_since or time.time()
        self.marks["address"] = bool(self.address())
        (self.out / "handed.json").write_text(
            json.dumps({**self.marks, "url": self.address()}, indent=1)
        )
        if self.marks["in_time"]:
            self.marks["finished"] = self.watch(
                lambda _: (self.out / "finish").exists(), 5400
            )

    def run(self) -> None:
        try:
            self.play()
        except Exception as error:
            self.marks["failed"] = f"{type(error).__name__}: {error}"[:3000]
        finally:
            (self.desk / "stop").touch()
            try:
                self.process.wait(timeout=60)
            except subprocess.TimeoutExpired:
                self.process.kill()
            stop_left_running(self.root)
            skip = shutil.ignore_patterns("*.sock")
            for name in ("desk", "work", "evidence"):
                shutil.copytree(self.root / name, self.out / name, ignore=skip,
                                symlinks=True, dirs_exist_ok=True)  # fmt: skip
            pages = self.root / "home/.local/state/leaf"
            if pages.is_dir():
                shutil.copytree(
                    pages, self.out / "leaf-state", ignore=skip, symlinks=True
                )
            for path in self.root.glob("home/.claude/projects/*"):
                shutil.copytree(path, self.out / "transcripts" / path.name)
            (self.out / "run.json").write_text(json.dumps(self.marks, indent=1))
            shutil.rmtree(self.root, ignore_errors=True)


if __name__ == "__main__":
    cleared()
    session = Session(*sys.argv[1:4])
    session.run()
    print(session.out.name, session.marks.get("failed", "played"), datetime.now())
