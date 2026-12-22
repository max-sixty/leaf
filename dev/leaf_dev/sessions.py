"""Isolated Claude Code, Codex and Antigravity child sessions for the eval drivers.

`run_agent` runs one turn to completion and returns its normalized trace (`traces.py`).
`LiveChild` opens a multi-turn native session (`ClaudeSession`, `CodexChild` or
`AntigravityChild`) for automatic Leaf delivery, and `LiveSession` wraps one for
every live driver: it drains records on a background thread so page observation
never stalls the transport, sends chat messages, watches for the page's served URL
and turn-end status, and tells when the session has gone quiet.
"""

import json
import queue
import shutil
import subprocess
import threading
import time
from collections.abc import Iterable
from pathlib import Path
from typing import Self

from leaf.base.harnesses.antigravity import AntigravityHarness
from leaf.base.harnesses.claude_code import ClaudeCodeHarness
from leaf.base.harnesses.codex import CodexHarness
from leaf.log.event_log import initialized
from leaf_dev.arms import MODELS
from leaf_dev.eval_antigravity import AntigravityChild, run_antigravity_turn
from leaf_dev.eval_codex import CodexChild
from leaf_dev.sandbox import (
    authoring_sandbox,
    authoring_sandbox_instructions,
    child_home,
    claude_environment,
    claude_home,
    kill_process_group,
    linux_sandbox,
    terminate_process_group,
)
from leaf_dev.serving import read_page_state
from leaf_dev.traces import now, read_trace

# Duration is evidence to diagnose, not a task's correctness criterion. Allow
# hours for a native turn and a day for workflows that contain several turns.
TURN_LIMIT = 6 * 60 * 60
WORKFLOW_LIMIT = 24 * 60 * 60


def claude_child(
    cwd: Path,
    *args: str,
    dirs: Iterable[Path] = (),
    env: dict | None = None,
    model: str | None = None,
    sandbox: bool = True,
) -> dict:
    """The `subprocess` arguments for one isolated `claude -p` child in `cwd`.

    `args` follow `-p`, so a prompt goes first. `dirs` are what the child may read
    beyond `cwd`, and `env` adds to `environment()`. Output is verbose stream-json.
    `model` defaults to the Claude Code pin as `MODELS` holds it when called, which
    a run's `--model` sets. On macOS the child runs under `authoring_sandbox`,
    owning `cwd`, its home and `dirs`, unless `sandbox` is False, as a child that
    drives the harness's own browser is. Its private-home CLAUDE.md names the
    sandbox's scratch directory and restriction; an unsandboxed launch retires that
    generated file."""
    dirs = list(dirs)
    (cwd / "tmp").mkdir(exist_ok=True)
    home = claude_home(child_home(cwd))
    command = [
        "claude", "-p", *args, "--model", model or MODELS[ClaudeCodeHarness.name],
        "--strict-mcp-config", "--permission-mode", "bypassPermissions",
        "--output-format", "stream-json",
        "--verbose", *(arg for d in dirs for arg in ("--add-dir", str(d))),
    ]  # fmt: skip
    instructions = home / ".claude" / "CLAUDE.md"
    if sandbox and shutil.which("sandbox-exec"):
        instructions.parent.mkdir(exist_ok=True)
        instructions.write_text(authoring_sandbox_instructions(cwd))
        profile = authoring_sandbox(cwd, home, *dirs)
        command = ["sandbox-exec", "-p", profile, *command]
    else:
        instructions.unlink(missing_ok=True)
    child_env = claude_environment(
        home,
        TMPDIR=str(cwd / "tmp"),
        TMPPREFIX=str(cwd / "tmp/zsh"),
        **(env or {}),
    )
    return {"args": command, "cwd": cwd, "env": child_env}


def run_agent(
    cwd: Path,
    *args: str,
    out: Path,
    err: Path,
    dirs: Iterable[Path] = (),
    env: dict | None = None,
    harness: str = ClaudeCodeHarness.name,
    model: str | None = None,
    limit: float = TURN_LIMIT,
    sandbox: bool = True,
) -> list[dict]:
    """Run an isolated harness turn, optionally resuming its preceding session.

    `out` is normalized evidence; `err` is stderr. Codex and Antigravity keep
    their raw protocol events beside `err` with `.codex.jsonl` and `.agy.jsonl`
    suffixes. Every harness shares the same `limit`, TURN_LIMIT unless the caller
    bounds its turn more tightly; a timeout retains partial native evidence and
    marks `out.with_suffix(".timed-out")` without fabricating completion. `model`
    overrides the harness's author default; `sandbox` controls macOS Seatbelt
    isolation for Claude Code and Antigravity children, and `linux_sandbox` for Claude
    Code's where Bubblewrap is installed.
    """
    if harness == CodexHarness.name:
        with (
            CodexChild(
                cwd,
                args[0],
                *args[1:],
                stderr=err,
                limit=limit,
                timed_out=out.with_suffix(".timed-out"),
                dirs=dirs,
                env=env,
                model=model,
            ) as child,
            out.open("w") as stream,
        ):
            for record in child.records():
                stream.write(json.dumps(record) + "\n")
                if record.get("type") == "result":
                    break
    elif harness == ClaudeCodeHarness.name:
        dirs = list(dirs)
        child = claude_child(
            cwd,
            *args,
            dirs=dirs,
            env=env,
            model=model or MODELS[harness],
            sandbox=sandbox,
        )
        if sandbox and shutil.which("bwrap"):
            owned = (cwd, child_home(cwd), *dirs)
            child["args"] = [*linux_sandbox(*owned), *child["args"]]
        with out.open("w") as stdout, err.open("w") as stderr:
            try:
                subprocess.run(
                    **child,
                    stdin=subprocess.DEVNULL,
                    stdout=stdout,
                    stderr=stderr,
                    check=True,
                    timeout=limit,
                )
            except subprocess.TimeoutExpired:
                out.with_suffix(".timed-out").touch()
    elif harness == AntigravityHarness.name:
        run_antigravity_turn(
            cwd,
            args[0],
            *args[1:],
            out=out,
            err=err,
            dirs=dirs,
            env=env,
            model=model,
            limit=limit,
            sandbox=sandbox,
        )
    else:
        raise ValueError(f"unknown eval harness: {harness}")
    return read_trace(out)


class ClaudeSession:
    """Keep a native session open while the driver exercises Leaf feedback.

    The driver closes the session after observing the required page outcome.
    Close sends SIGTERM so Claude retires its watcher and runs SessionEnd; neither
    a final model reply nor a zero exit status is required after intentional close.
    One timer bounds the whole session. Native output is retained beside stderr.
    """

    def __init__(
        self,
        cwd: Path,
        prompt: str,
        *args: str,
        stderr: Path,
        limit: float,
        timed_out: Path,
        dirs: Iterable[Path] = (),
        env: dict | None = None,
    ) -> None:
        self.prompt, self.stderr, self.timed_out = prompt, stderr, timed_out
        self.native_sessions = child_home(cwd) / ".claude/projects"
        self.popen = claude_child(
            cwd,
            "--input-format",
            "stream-json",
            "--include-hook-events",
            *args,
            dirs=dirs,
            env=env,
        )
        self.deadline = threading.Timer(limit, self._give_up)
        self.closing = False

    def __enter__(self) -> Self:
        self.raw = self.stderr.with_suffix(".cc.jsonl").open("w")
        self.stderr_stream = self.stderr.open("w")
        try:
            self.proc = subprocess.Popen(
                **self.popen,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=self.stderr_stream,
                start_new_session=True,
                text=True,
            )
        except BaseException:
            self.raw.close()
            self.stderr_stream.close()
            raise
        assert self.proc.stdin is not None and self.proc.stdout is not None
        self.stdin, self.stdout = self.proc.stdin, self.proc.stdout
        self.deadline.start()
        try:
            self.send(self.prompt)
        except BaseException:
            self.__exit__()
            raise
        return self

    def send(self, text: str) -> None:
        """Send the user's next chat message; a turn still running takes it next."""
        message = {"type": "user", "message": {"role": "user", "content": text}}
        self.stdin.write(json.dumps(message) + "\n")
        self.stdin.flush()

    def records(self):
        """The native stream; malformed output and unexpected exits raise."""
        for line in self.stdout:
            self.raw.write(line)
            self.raw.flush()
            yield {**json.loads(line), "received_at": now()}
        code = self.proc.wait()
        if code and not self.closing:
            raise subprocess.CalledProcessError(code, self.popen["args"])

    def close(self) -> None:
        """Stop the native session once the driver has its required outcome."""
        if self.closing:
            return
        self.closing = True
        terminate_process_group(self.proc)

    def _give_up(self) -> None:
        self.timed_out.touch()
        kill_process_group(self.proc)

    def __exit__(self, *exc) -> None:
        self.deadline.cancel()
        self.deadline.join()
        try:
            self.close()
            # The caller joins its sole observer before leaving this context.
            shutil.copyfileobj(self.stdout, self.raw)
        finally:
            try:
                self.stdin.close()
            except BrokenPipeError:
                pass
            self.stdout.close()
            self.stderr_stream.close()
            self.raw.close()


def LiveChild(*args, harness: str = ClaudeCodeHarness.name, **kwargs):
    """Open the harness's native live session for automatic Leaf delivery."""
    if harness == CodexHarness.name:
        return CodexChild(*args, **kwargs)
    if harness == ClaudeCodeHarness.name:
        return ClaudeSession(*args, **kwargs)
    if harness == AntigravityHarness.name:
        return AntigravityChild(*args, **kwargs)
    raise ValueError(f"unknown eval harness: {harness}")


# What a `LiveSession`'s reader hands over once its child's records end.
_ENDED = object()
# How long a `LiveSession` leaving its context lets a closed child's records end.
CLOSING = 30


class LiveSession:
    """A `LiveChild` as a driver plays its user, the one mechanism every live eval
    driver shares.

    The child's native records go to the file `stream`, each written before the
    driver sees it, with the driver's own records (`note`) between them where it
    makes them. A thread drains the child's records into a queue while the driver
    acts or observes the page. The child continues working independently; pausing
    its reader can fill the transport buffer and prevent heartbeat replies from
    being read. The driver consumes queued records in order. Reading with `idle`
    yields None each time that long passes without a record, so a driver can tell
    a quiet session from one still working (`settle`).

    `watch` names the arm, its state home and the page the session serves. Once
    the page is served the session records `eval_served` with its keyed URL, active
    revision descriptor and event boundary from that same observation. This is
    first-observed availability, not proof of a usable page or its first HTTP response.
    `url` holds the address; at each turn's end `eval_status` records the page's
    status, from the time the page exists. Teardown retains native parent and worker
    session records beside the stream, before the isolated home is removed."""

    def __init__(
        self, child, stream: Path, watch: tuple[Path, Path, Path] | None = None
    ) -> None:
        self.child, self.path, self.watch = child, stream, watch
        self.url: str | None = None
        self.handed = queue.Queue()
        self.stopping = False
        # The turns ended so far, whether one is running, and when the last record
        # arrived.
        self.answered, self.running, self.heard = 0, False, time.monotonic()

    def __enter__(self) -> Self:
        self.stream = self.path.open("w")
        try:
            self.child = self.child.__enter__()
        except BaseException:
            self.stream.close()
            raise
        self.reader = threading.Thread(target=self._read, daemon=True)
        self.reader.start()
        return self

    def _read(self) -> None:
        try:
            for record in self.child.records():
                self.handed.put(record)
                if self.stopping:
                    return
        # The driver's thread raises what the child's records raised.
        except BaseException as error:
            self.handed.put(error)
            return
        self.handed.put(_ENDED)

    def note(self, record: dict) -> None:
        """Write one of the driver's own records into the stream."""
        self.stream.write(json.dumps(record) + "\n")
        self.stream.flush()

    def records(self, idle: float | None = None, before=None):
        """The child's native records, each written to the stream first, until it
        ends. `before`, given each record, runs before it is written, so what it
        notes precedes the record. With `idle`, None stands for each `idle`
        seconds without a record."""
        while True:
            try:
                item = self.handed.get(timeout=idle)
            except queue.Empty:
                yield None
                continue
            if item is _ENDED:
                return
            if isinstance(item, BaseException):
                raise item
            if before is not None:
                before(item)
            self.note(item)
            self._observe(item)
            self.heard = time.monotonic()
            if item.get("type") == "result":
                self.answered, self.running = self.answered + 1, False
            elif item.get("type") == "turn_started" or (
                item.get("harness") not in (CodexHarness.name, AntigravityHarness.name)
                and item.get("type") in ("assistant", "user")
            ):
                self.running = True
            yield item

    def _observe(self, record: dict) -> None:
        # An agent authoring the page has not made it yet.
        if self.watch is None or not initialized(self.watch[2]):
            return
        if not self.url and record.get("type") in ("user", "result"):
            state = read_page_state(*self.watch)
            server = state["server"]
            if server:
                self.url = server["url"]
                self.note(
                    {
                        "type": "eval_served",
                        "url": self.url,
                        "active": state["active"],
                        "event_seq": state["event_seq"],
                        "received_at": now(),
                    }
                )
        if record.get("type") == "result":
            state = read_page_state(*self.watch)
            self.note(
                {
                    "type": "eval_status",
                    "status": state.get("status"),
                    "listening": state["listening"],
                    "received_at": now(),
                }
            )

    def send(self, text: str) -> None:
        """Send the user's next chat message, recording it as `eval_send`."""
        self.note({"type": "eval_send", "text": text, "received_at": now()})
        self.child.send(text)

    def settle(self, since: int, *, grace: float, wake: float, before=None) -> bool:
        """Read until the session has answered and gone quiet: more than `since`
        turns have ended (`answered`), none is running, and `grace` seconds have
        passed without a record. Codex and Antigravity supply explicit turn starts;
        Claude Code starts at its first message. Every harness ends at its result,
        however long a tool call inside takes; late content cannot start another
        turn. Return False when no answer arrives and `wake` seconds pass with no
        turn running and no record, as when nothing reached the session."""
        self.heard = time.monotonic()
        for record in self.records(idle=1, before=before):
            if record is not None:
                continue
            quiet = time.monotonic() - self.heard
            if self.answered <= since and not self.running and quiet >= wake:
                return False
            if self.answered > since and not self.running and quiet >= grace:
                return True
        return self.answered > since

    def during(self, action):
        """Run `action` while the driver records and observes the child's output,
        and return what it returns."""
        done: queue.Queue = queue.Queue()

        def run():
            try:
                done.put((True, action()))
            # Raised again in the driver's thread.
            except BaseException as error:
                done.put((False, error))

        worker = threading.Thread(target=run, daemon=True)
        worker.start()
        try:
            for _ in self.records(idle=0.5):
                if not worker.is_alive():
                    break
        finally:
            # The action owns a browser and children of its own, which end with it
            # even when the session's records fail first.
            worker.join()
        succeeded, value = done.get()
        if not succeeded:
            raise value
        return value

    def close(self) -> None:
        """End the session; its remaining records still reach `records`."""
        self.child.close()

    def __exit__(self, *exc) -> None:
        self.stopping = True
        try:
            self.child.close()
            # A closed Claude Code or Antigravity child's output ends at once. A
            # Codex child's records wait out a running turn, which only leaving
            # its context, and so its socket, interrupts.
            self.reader.join(timeout=CLOSING)
            self.child.__exit__(*exc)
            self.reader.join()
        finally:
            self.stream.close()
            if self.child.native_sessions.exists():
                shutil.copytree(
                    self.child.native_sessions, self.path.with_suffix(".sessions")
                )
