"""A machine of its own for page-server experiments: its state home, config, temp dir,
plugin copies and fake Claude Code sessions, none shared with the real ones."""

import contextlib
import io
import json
import os
import shutil
import signal
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request
from pathlib import Path

import psutil

REPO = Path(__file__).resolve().parents[2]
LABS = REPO / ".tmp" / "labs"

PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>{title}</title></head>
<body><main><h1>{title}</h1>
<section id="intro"><h2>Intro</h2><p>The {title} page says something plain here.</p></section>
<section id="more"><h2>More</h2><p>Further words about {title} for a comment to hold.</p></section>
{extra}
</main></body></html>
"""


class Lab:
    def __init__(self, name: str):
        self.root = LABS / f"{name}-{os.getpid()}"
        self.root.mkdir(parents=True)
        for sub in ("state", "config", "claude", "tmp", "bin", "pages", "plugins"):
            (self.root / sub).mkdir()
        for tool in ("uv", "git"):
            (self.root / "bin" / tool).symlink_to(shutil.which(tool))
        self.sessions: dict[str, subprocess.Popen] = {}
        # Run this worktree's own leaf rather than a copy's launcher.
        self.direct = False
        self.env = {
            "HOME": os.environ["HOME"],
            "PATH": f"{self.root}/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            "XDG_STATE_HOME": str(self.root / "state"),
            "XDG_CONFIG_HOME": str(self.root / "config"),
            "CLAUDE_CONFIG_DIR": str(self.root / "claude"),
            "TMPDIR": str(self.root / "tmp"),
            "LANG": "en_US.UTF-8",
        }

    # -- copies -------------------------------------------------------------------
    def copy(self, name: str, ref: str = os.environ.get("LAB_REF", "HEAD")) -> Path:
        """An install of the tracked tree at `ref`, without .git, as Claude Code,
        Antigravity and an extracted archive leave one."""
        target = self.root / "plugins" / name
        data = subprocess.run(
            ["git", "archive", ref], cwd=REPO, capture_output=True, check=True
        ).stdout
        target.mkdir()
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            archive.extractall(target, filter="tar")
        for directory in ("tests", "notes"):
            shutil.rmtree(target / directory, ignore_errors=True)
        return target

    # -- sessions -----------------------------------------------------------------
    def session(self, sid: str) -> subprocess.Popen:
        """A stand-in for the Claude Code process the session runs in."""
        process = subprocess.Popen(["sleep", "86400"], start_new_session=True)
        self.sessions[sid] = process
        return process

    def session_env(self, sid: str | None) -> dict:
        if sid is None:
            return dict(self.env)
        return {
            **self.env,
            "CLAUDE_CODE_SESSION_ID": sid,
            "CLAUDE_PID": str(self.sessions[sid].pid),
        }

    def launch(self, copy):
        if self.direct:
            return [sys.executable, "-P", "-m", "leaf"]
        return [str(copy / "bin" / "leaf")]

    def leaf(self, copy: Path, *args, sid: str | None = None, timeout=180, **extra):
        env = {**self.session_env(sid), **extra}
        return subprocess.run(
            [*self.launch(copy), *map(str, args)],
            env=env,
            cwd=self.root,
            capture_output=True,
            text=True,
            timeout=timeout,
        )

    def hook(self, copy: Path, sid: str, event: str, **payload):
        return subprocess.run(
            [*self.launch(copy), "hook", "--harness", "claude-code", "--if-claimed"],
            env=self.session_env(sid),
            cwd=self.root,
            input=json.dumps(
                {
                    "session_id": sid,
                    "hook_event_name": event,
                    "cwd": str(self.root),
                    **payload,
                }
            ),
            capture_output=True,
            text=True,
            timeout=180,
        )

    def session_end(self, copy: Path, sid: str, reason="exit"):
        return subprocess.run(
            [*self.launch(copy), "session-end"],
            env=self.session_env(sid),
            cwd=self.root,
            input=json.dumps(
                {"session_id": sid, "hook_event_name": "SessionEnd", "reason": reason}
            ),
            capture_output=True,
            text=True,
            timeout=180,
        )

    # -- pages --------------------------------------------------------------------
    def page(self, copy: Path, name: str, extra: str = "", packages=("reading",)):
        page = self.root / "pages" / name
        args = ["page", "init", page]
        for package in packages:
            args += ["--package", package]
        made = self.leaf(copy, *args)
        assert made.returncode == 0, made.stderr + made.stdout
        (page / "index.html").write_text(PAGE.format(title=name, extra=extra))
        return page

    def serve(self, copy: Path, page: Path, *args, sid=None, **extra) -> dict:
        started = self.leaf(copy, "server", "start", page, *args, sid=sid, **extra)
        assert started.returncode == 0, started.stderr + started.stdout
        return json.loads(started.stdout.strip().splitlines()[-1])

    def service(self, page: Path) -> dict | None:
        for path in page.glob("service@*.json"):
            return json.loads(path.read_text())
        return None

    def servers(self, page: Path | None = None) -> list[psutil.Process]:
        found = []
        for process in psutil.process_iter(["cmdline"]):
            words = process.info["cmdline"] or []
            if (
                any(str(self.root) in word for word in words)
                and "_serve" in words
                and (page is None or str(page) in words)
            ):
                found.append(process)
        return found

    def mine(self) -> list[psutil.Process]:
        """Every process of this lab, by its paths or its environment."""
        found = []
        for process in psutil.process_iter(["cmdline", "pid"]):
            if process.pid == os.getpid():
                continue
            words = process.info["cmdline"] or []
            if any(str(self.root) in word for word in words):
                found.append(process)
        return found

    def alive(self, page: Path) -> bool:
        return bool(self.servers(page))

    def events(self, page: Path) -> list[dict]:
        return [
            json.loads(line)
            for line in (page / "events.jsonl").read_text().splitlines()
            if line.strip()
        ]

    def close(self, keep=False):
        for process in self.sessions.values():
            if process.poll() is None:
                process.kill()
                process.wait()
        for process in self.mine():
            with contextlib.suppress(psutil.Error):
                process.kill()
        if not keep:
            shutil.rmtree(self.root, ignore_errors=True)


def get(url: str, *, timeout=10, headers=None, data=None):
    request = urllib.request.Request(url, headers=headers or {}, data=data)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as answer:
            return answer.status, answer.headers, answer.read()
    except urllib.error.HTTPError as error:
        return error.code, error.headers, error.read()
    except OSError as error:
        return None, {}, str(error).encode()


def wait(predicate, seconds=60, every=0.2):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if value := predicate():
            return value
        time.sleep(every)
    return None


def sig(process, number=signal.SIGKILL):
    os.kill(process.pid, number)
