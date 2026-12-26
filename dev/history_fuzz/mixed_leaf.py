"""One history's Leaf: a page and a state home of its own, the `leaf` commands run on them,
and the page's server, killed, stopped, frozen and started again. It uses `ps` and signals
alone, so it runs the same on Linux and a Mac, with whichever Leaf `COPIES` names."""

import json
import os
import shutil
import signal
import subprocess
import tempfile
import time
from contextlib import suppress
from pathlib import Path

# The folders of Leaf a history moves between; it starts on the first.
COPIES = [Path(p) for p in os.environ.get("MIXED_LEAF", str(Path(__file__).parents[2])).split(",")]
BUN = str(Path(shutil.which("bun") or Path("~/.bun/bin/bun").expanduser()).parent)
# Bun keeps what it made of each source file here by its content, which halves a command's time.
CACHE = str(Path(tempfile.gettempdir()) / "leaf-mixed-bun")
WAIT = 90


class Command:
    """A `leaf` command on its way."""

    def __init__(self, leaf, args, stdin):
        self.args = [str(a) for a in args]
        leaf.ran += 1
        base = leaf.root / "out" / str(leaf.ran)
        self.files = [base.with_suffix(x) for x in (".in", ".out", ".err")]
        self.files[0].write_text(stdin)
        with open(self.files[0]) as i, open(self.files[1], "w") as o, open(self.files[2], "w") as e:
            self.process = subprocess.Popen(
                [leaf.copy / "bin/leaf", *self.args], stdin=i, stdout=o, stderr=e, env=leaf.environment(), cwd=leaf.root, start_new_session=True
            )
        self.until = time.monotonic() + WAIT

    @property
    def ended(self):
        return self.process.poll() is not None

    @property
    def code(self):
        return self.process.returncode

    @property
    def out(self):
        return self.files[1].read_text()

    @property
    def err(self):
        return self.files[2].read_text()

    def stop(self):
        with suppress(ProcessLookupError):
            os.killpg(self.process.pid, signal.SIGKILL)
        self.process.wait()

    def __repr__(self):
        return f"{' '.join(self.args)[:200]} -> {self.code}\n{self.out[-800:]}\n{self.err[-2000:]}"


class Leaf:
    def __init__(self, root: Path):
        self.root, self.copy, self.ran = root, COPIES[0], 0
        self.page, self.url, self.frozen = root / "page", "", None
        for name in ("state", "config", "claude", "codex", "out", "tmp"):
            (root / name).mkdir(parents=True)
        # What stands for the agent's session, which `leaf wait` answers to.
        self.session = subprocess.Popen(["sleep", "3600"], start_new_session=True)

    def environment(self):
        holder = str(self.session.pid)
        return {
            "HOME": str(self.root), "PATH": f"{BUN}:/usr/bin:/bin:/usr/sbin:/sbin", "TMPDIR": str(self.root / "tmp"),
            "XDG_STATE_HOME": str(self.root / "state"), "XDG_CONFIG_HOME": str(self.root / "config"),
            "CLAUDE_CONFIG_DIR": str(self.root / "claude"), "CODEX_HOME": str(self.root / "codex"),
            "LEAF_RENDER_PASS": "off", "NO_COLOR": "1", "BUN_RUNTIME_TRANSPILER_CACHE_PATH": CACHE,
            "CLAUDE_CODE_SESSION_ID": "5e55105e-0000-4000-8000-000000000001", "CLAUDE_PID": holder, "LEAF_DELIVERS": holder,
        }

    def begin(self, *args, stdin=""):
        return Command(self, args, stdin)

    def run(self, *args, stdin=""):
        command = self.begin(*args, stdin=stdin)
        try:
            command.process.wait(WAIT)
        except subprocess.TimeoutExpired:
            command.stop()
        return command

    def start(self):
        """The page's server, which comes back at its address."""
        ran = None
        for _ in range(20):
            ran = self.run("server", "start", self.page)
            if "already in use" not in ran.out + ran.err:
                break
            time.sleep(0.3)
        assert ran and ran.code == 0, f"the server starts: {ran!r}"
        said = json.loads(ran.out)
        assert not said.get("source_error"), f"the page is taken: {ran!r}"
        self.url = said["url"]

    def processes(self):
        found = []
        for line in subprocess.run(["ps", "-axww", "-o", "pid=,stat=,command="], capture_output=True, text=True).stdout.splitlines():
            pid, stat, command = (line.split(None, 2) + ["", ""])[:3]
            if not stat.startswith("Z") and str(self.root) + "/" in command and int(pid) != os.getpid():
                found.append((int(pid), command))
        return found

    def server(self):
        return next((pid for pid, line in self.processes() if f" _serve {self.page} " in line), None)

    def signal(self, how):
        pid = self.server()
        if pid:
            with suppress(ProcessLookupError):
                os.kill(pid, how)
        return pid

    def freeze(self):
        self.frozen = self.signal(signal.SIGSTOP)

    def thaw(self):
        if self.frozen:
            with suppress(ProcessLookupError):
                os.kill(self.frozen, signal.SIGCONT)
        self.frozen = None

    def events(self):
        path = self.page / "events.jsonl"
        raw = path.read_bytes() if path.exists() else b""
        return [{**json.loads(x), "seq": n} for n, x in enumerate(raw.split(b"\n")[:-1], 1) if x]

    def close(self):
        self.thaw()
        with suppress(ProcessLookupError):
            os.killpg(self.session.pid, signal.SIGKILL)
        self.session.wait()
        for _ in range(3):
            for pid, _line in self.processes():
                with suppress(ProcessLookupError):
                    os.kill(pid, signal.SIGKILL)
        shutil.rmtree(self.root, ignore_errors=True)
