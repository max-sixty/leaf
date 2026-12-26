"""One history's machine: a page and a state home of its own, the `leaf` commands run on
them, and the page's server spoken to over HTTP.

A command runs in a fork of this process, which has imported Leaf and read no page, so
it starts as `leaf` does without paying for the imports. The server is the one `leaf
server start` starts.

On Bun (`BUN`) a command is `bin/leaf` itself, `bun/faults.c` ends it where `faults.py`
ends a Python one, and `bun/fresh_read.ts` reads the page as a server started now would."""

import atexit
import http.client
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
from pathlib import Path
from typing import Any

import faults

HERE = Path(__file__).parent
TREE = HERE.parents[1]
WAIT = 90
# Whether the tree's `leaf` runs on Bun.
BUN = (TREE / "server/serving/page-server.ts").exists()
# What a command on Bun spends starting before it reads its page, where a forked Python
# command has already started: a moment counted from the start is counted from after it.
START = 0.35 if BUN else 0.0
SHARED = Path(os.environ.get("HISTORY_FUZZ_SHARED", "/tmp/history-fuzz-bun"))
# Where `bun` and `uv` stand, which a history's own HOME hides.
BINS = ":".join(
    str(Path(shutil.which(name) or Path(f"~/{at}/{name}").expanduser()).parent)
    for name, at in (("bun", ".bun/bin"), ("uv", ".local/bin"))
)
# The copies of Leaf a history moves between (`races.step_upgrade`), whose first it starts
# on, and whether it stays once it has left that one.
COPIES = [Path(p) for p in os.environ.get("HISTORY_FUZZ_COPIES", str(TREE)).split(",")]
PYTHON = os.environ.get("HISTORY_FUZZ_PYTHON", sys.executable)
ONE_WAY = "HISTORY_FUZZ_ONE_WAY" in os.environ
# The measure of what the histories reach, where the driver takes one.
COVERAGE: Any = None


def preload():
    if BUN:
        SHARED.mkdir(parents=True, exist_ok=True)
        built = SHARED / f"faults-{os.getpid()}.so"
        source = HERE / "bun/faults.c"
        flags = ["-O1", "-shared", "-fPIC", "-Wl,-z,now"]
        subprocess.run(["gcc", *flags, "-o", built, source], check=True)
        built.replace(SHARED / "faults.so")
        prove_faults()
        return
    import importlib
    import pkgutil

    import leaf

    for module in pkgutil.walk_packages(leaf.__path__, "leaf."):
        if module.name.endswith("__main__") or "bridge" in module.name:
            continue
        importlib.import_module(module.name)


def prove_faults():
    """A fault armed at a command's first file operation ends it. `bun/faults.c` knows
    Leaf by the name it runs under, and with a stale one no kill is ever played."""
    root = Path(tempfile.mkdtemp(prefix="lp", dir="/dev/shm"))
    w = World(root / "w")
    try:
        ran = w.leaf("page", "init", w.page, kill=(1, "before"))
        assert ran.killed and w.played(), f"no fault is played: {ran!r}"
    finally:
        w.close()
        shutil.rmtree(root, ignore_errors=True)


class Ran:
    def __init__(self, args, code, out, err):
        self.args, self.code, self.out, self.err = args, code, out, err

    @property
    def killed(self):
        return self.code == -signal.SIGKILL

    @property
    def json(self):
        return json.loads(self.out)

    def __repr__(self):
        return f"{' '.join(self.args)} -> {self.code}\n{self.out[-1500:]}\n{self.err[-3000:]}"


class World:
    def __init__(self, root: Path, session: str | None = None, pi=False):
        self.root = root
        for name in ("state", "config", "claude", "codex", "out", "tmp"):
            (root / name).mkdir(parents=True)
        self.page = root / "page"
        self.trigger = root / "arm"
        self.session, self.pi = session, pi
        self.copy = 0
        # The folder of the background job the session runs as.
        self.job: Path | None = None
        self.holder: Any = None
        self.ran = 0
        self.url: Any = None
        if session:
            self.hold()

    def hold(self):
        """A process for the session to be, ended by `end_session`."""
        self.holder = os.fork()
        if not self.holder:
            signal.signal(signal.SIGTERM, signal.SIG_DFL)
            while os.getppid() != 1:
                time.sleep(1)
            os._exit(0)

    def pid_alive(self, pid):
        return (
            Path(f"/proc/{pid}/stat").exists()
            and " Z " not in Path(f"/proc/{pid}/stat").read_text()
        )

    def end_session(self):
        if self.holder:
            os.kill(self.holder, signal.SIGTERM)
            os.waitpid(self.holder, 0)
            self.holder = None

    def environment(self):
        env = {
            "HOME": str(self.root),
            "PATH": f"{Path(sys.executable).parent}:{BINS}:/usr/bin:/bin",
            "XDG_STATE_HOME": str(self.root / "state"),
            "XDG_CONFIG_HOME": str(self.root / "config"),
            "CLAUDE_CONFIG_DIR": str(self.root / "claude"),
            "CODEX_HOME": str(self.root / "codex"),
            "TMPDIR": str(self.root / "tmp"),
            "LEAF_RENDER_PASS": "off",
            "NO_COLOR": "1",
            "PYTHONPATH": os.pathsep.join(
                [
                    str(HERE / "server_faults"),
                    *filter(None, [os.environ.get("PYTHONPATH")]),
                ]
            ),
            "HISTORY_FUZZ_ARM": str(self.trigger) + ".server",
            "HISTORY_FUZZ_HERE": str(HERE),
        }
        if BUN:
            env |= {
                "PATH": f"{BINS}:/usr/bin:/bin",
                "BUN_RUNTIME_TRANSPILER_CACHE_PATH": str(SHARED / "transpiled"),
                "HISTORY_FUZZ_ROOT": str(self.root),
                "LD_PRELOAD": str(SHARED / "faults.so"),
            }
            del env["PYTHONPATH"], env["HISTORY_FUZZ_HERE"]
            if "HISTORY_FUZZ_BARE" in os.environ:  # No kills amid a write, to time it.
                del env["LD_PRELOAD"]
        for name in ("COVERAGE_PROCESS_START", "HISTORY_FUZZ_COVERAGE"):
            if name in os.environ:
                env[name] = os.environ[name]
        if self.session and self.pi:
            env |= {
                "PI_SESSION_ID": self.session,
                "LEAF_PI_PID": str(self.holder),
                "LEAF_PI_WATCH": "1",
            }
        elif self.session:
            env |= {
                **({"CLAUDE_JOB_DIR": str(self.job)} if self.job else {}),
                "CLAUDE_CODE_SESSION_ID": self.session,
                "CLAUDE_PID": str(self.holder),
                "LEAF_DELIVERS": str(self.holder),
            }
        return env

    # Commands

    def begin(self, *args, stdin="", kill=None):
        """Start a command; `kill` arms it as `faults.arm` takes `(n, how)`."""
        args = [str(arg) for arg in args]
        self.ran += 1
        base = self.root / "out" / str(self.ran)
        env = self.environment()
        trigger = self.root / f"arm{self.ran}"
        if kill:
            faults.arm(trigger, *kill)
        for name in (".in", ".out", ".err"):
            Path(f"{base}{name}").touch()
        sys.stdout.flush()
        sys.stderr.flush()
        pid = os.fork()
        if not pid:
            self._child(args, base, env, trigger if kill else None, stdin)
        return pid, args, base, trigger

    def _child(self, args, base, env, trigger, stdin):
        code = 70
        try:
            os.setsid()
            for name, fd in ((".in", 0), (".out", 1), (".err", 2)):
                path = str(base) + name
                if fd == 0:
                    Path(path).write_text(stdin)
                f = os.open(path, os.O_RDONLY if fd == 0 else os.O_CREAT | os.O_WRONLY)
                os.dup2(f, fd)
                os.close(f)
            sys.stdin = open(0, closefd=False)
            sys.stdout = open(1, "w", closefd=False)
            sys.stderr = open(2, "w", closefd=False)
            os.chdir(self.root)
            os.environ.clear()
            os.environ.update(env)
            signal.signal(signal.SIGTERM, signal.SIG_DFL)
            signal.signal(signal.SIGINT, signal.default_int_handler)
            copy = COPIES[self.copy]
            if BUN or copy != TREE or args[:2] == ["page", "events"]:
                if trigger:
                    env = {**env, "HISTORY_FUZZ_CMD": str(trigger)}
                env = {**env, "HISTORY_FUZZ_BY": str(os.getppid())}
                command = [str(copy / "bin/leaf"), *args]
                if args[:2] == ["page", "events"]:
                    # On Bun from its launcher on either side.
                    env["PATH"] = f"{BINS}:/usr/bin:/bin"
                elif not (copy / "server/serving/page-server.ts").exists():
                    env["PATH"] = f"{BINS}:{env['PATH']}"
                    env = {**env, "PYTHONPATH": str(copy / "src")}
                    command = [PYTHON, "-P"]
                    command += (
                        [str(HERE / "fresh_read.py"), args[1]]
                        if args[0] == "(read)"
                        else ["-m", "leaf", *args]
                    )
                elif args[0] == "(read)":
                    config = copy / "server/vendor/tsconfig.json"
                    reader = str(copy / "dev/history_fuzz/bun/fresh_read.ts")
                    command = ["bun", "--no-install", "--no-env-file"]
                    command += [f"--tsconfig-override={config}", reader, args[1]]
                os.execvpe(command[0], command, env)
            sys.argv = ["leaf", *args]
            if trigger:
                faults.install(trigger)
            if args[0] == "(read)":
                from leaf.serving.served_state.service import LivePage, PageStateService

                page = Path(args[1])

                def main():
                    print(
                        json.dumps(
                            PageStateService(page, source=LivePage(page)).page_state()
                        )
                    )
            else:
                from leaf.__main__ import main

            try:
                main()
                code = 0
            except SystemExit as stop:
                code = stop.code if isinstance(stop.code, int) else int(bool(stop.code))
        except BaseException:
            import traceback

            traceback.print_exc()
            code = 71
        finally:
            try:
                threading._shutdown()  # ty: ignore[missing-attribute]
                atexit._run_exitfuncs()
                sys.stdout.flush()
                sys.stderr.flush()
                if COVERAGE:
                    COVERAGE.save()
            finally:
                os._exit(code)

    def finish(self, started, timeout=WAIT, kill_after=None) -> Ran:
        pid, args, base, trigger = started
        deadline = time.monotonic() + timeout
        stop = kill_after is not None and time.monotonic() + kill_after + START
        while True:
            done, status = os.waitpid(pid, os.WNOHANG)
            if done:
                break
            now = time.monotonic()
            if stop and now >= stop:
                os.kill(pid, signal.SIGKILL)
                stop = None
            if now > deadline:
                os.kill(pid, signal.SIGABRT)
                os.waitpid(pid, 0)
                raise AssertionError(f"command never returned: {args}")
            time.sleep(0.002)
        faults.disarm(trigger)
        out, err = (Path(f"{base}{name}").read_text() for name in (".out", ".err"))
        for name in (".in", ".out", ".err"):
            Path(f"{base}{name}").unlink()
        code = os.waitstatus_to_exitcode(status)
        if BUN and re.search(r"^\s+at .*(:\d+:\d+|\(native|\(unknown)|panic\(|^Bun v", err, re.M):
            # Said as Python says it, which is what the players look for.
            err += "\nTraceback (a stack printed by Bun)"
        return Ran(args, code, out, err)

    def leaf(self, *args, stdin="", kill=None, kill_after=None, timeout=WAIT) -> Ran:
        return self.finish(
            self.begin(*args, stdin=stdin, kill=kill), timeout, kill_after
        )

    def leaf_read(self, page):
        """The page's state as a server started now would read it."""
        started = self.begin("(read)", page)
        ran = self.finish(started)
        if ran.code:
            raise AssertionError(repr(ran))
        return ran.json

    # The server

    def request(self, method, path, body=None, headers=None, raw=False):
        """(status, answer), or None where the server went before it answered."""
        split = urllib.parse.urlsplit(self.url)
        connection = http.client.HTTPConnection(
            split.hostname, split.port, timeout=WAIT
        )
        try:
            headers = {"Cookie": self.cookie(split), **(headers or {})}
            data = body if isinstance(body, bytes | None) else json.dumps(body).encode()
            if data is not None:
                headers.setdefault("Content-Type", "application/json")
            join = "&" if "?" in path else "?"
            connection.request(method, f"{path}{join}{split.query}", data, headers)
            answer = connection.getresponse()
            content = answer.read()
        except (ConnectionError, http.client.HTTPException, EOFError) as gone:
            self.unanswered = f"{method} {path}: {gone!r}"
            return None
        finally:
            connection.close()
        return answer.status, content if raw else json.loads(content or b"null")

    def state_of(self, pid):
        return Path(f"/proc/{pid}/stat").read_text().rpartition(")")[2].split()[0]

    def stopped(self, started):
        """Whether the command came to its `pause`, rather than to its end."""
        while True:
            state = self.state_of(started[0])
            if state in "TZ":
                return state == "T"
            time.sleep(0.002)

    def begin_posts(self, commands, layer):
        """Each command posted from a process of its own."""
        begun = []
        for command in commands:
            read, write = os.pipe()
            pid = os.fork()
            if not pid:
                try:
                    said = self.request("POST", "/api/event", command, layer)
                    said = said and {
                        "ok": bool(said[1].get("ok")),
                        "error": said[1].get("error"),
                        "id": (said[1].get("event") or {}).get("id"),
                    }
                    os.write(write, json.dumps(said).encode())
                finally:
                    os._exit(0)
            os.close(write)
            begun.append((pid, read))
        return begun

    def finish_posts(self, begun):
        """What each was answered."""
        answers = []
        for pid, read in begun:
            with open(read) as f:
                answers.append(json.loads(f.read() or "null"))
            os.waitpid(pid, 0)
        return answers

    def cookie(self, split):
        return ""

    def processes(self):
        """Every process this history left, by what its command line names."""
        found = []
        for entry in Path("/proc").iterdir():
            if not entry.name.isdigit() or int(entry.name) in (
                os.getpid(),
                self.holder,
            ):
                continue
            try:
                command = (entry / "cmdline").read_bytes().replace(b"\0", b" ").decode()
                env = (entry / "environ").read_bytes().decode(errors="replace")
                state = (entry / "stat").read_text().rpartition(")")[2].split()[0]
            except OSError:
                continue
            if state != "Z" and (
                str(self.root) + "/" in command or f"XDG_STATE_HOME={self.root}/" in env
            ):
                found.append((int(entry.name), command))
        return found

    def played(self):
        """How each fault that was armed and reached ended its process."""
        try:
            return [how[0] for how in (self.root / "arm.played").read_text().split()]
        except FileNotFoundError:
            return []

    def server_pid(self):
        return next((pid for pid, line in self.processes() if " _serve " in line), None)

    def close(self):
        for pid, _ in self.processes():
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        self.end_session()
        shutil.rmtree(self.root, ignore_errors=True)


def staged(root: Path):
    return [
        str(p.relative_to(root))
        for p in root.rglob("*")
        if re.search(r"\.tmp$|^\.leaf-", p.name)
    ]
