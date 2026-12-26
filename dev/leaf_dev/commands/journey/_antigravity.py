"""The `antigravity` journey: a real Antigravity CLI (`agy acp`) session with
Leaf's plugin loaded from this checkout, and the steps a user takes.

    uv run leaf-dev journey run antigravity [--sandbox]

It installs this working tree's plugin payload (`place.payload`) into the
isolated workspace's `.agents/plugins/leaf/`, starts `agy acp` with
`--dangerously-skip-permissions` (and `--sandbox` when requested), and drives
turns over ACP JSON-RPC while posting user comments at the journey's user end.

The steps, in order:
- `setup`: the agent serves the page, recording the session's Language Server
  endpoint so Leaf can wake it;
- `release`: while the session is idle, the user posts the release ask; Leaf
  wakes the conversation via `agentapi send-message`, `PreInvocation` delivers
  the comment, the agent updates the page and replies, and the page server
  titles the thread via `agy`;
- `mid-turn`: a comment posted during the user's running shell command enters
  the same turn via `PreInvocation` (`invocationNum > 0`) and is answered before
  the turn closes;
- `in-place-update`: replacing `.agents/plugins/leaf` in place (as `agy plugin
  install` does) leaves the page server running, and a follow-up comment through it
  wakes the conversation, whose prompt hook restarts the server at its recorded URL
  while a tab holds an open HTTP/1.1 connection, and receives a reply;
- `quit`: terminating `agy acp` ends the session's ancestor process so the
  page's claim becomes inactive and its endpoint is no longer live.
"""

from __future__ import annotations

import http.client
import itertools
import json
import os
import queue
import shutil
import socket
import subprocess
import threading
import time
from collections.abc import Callable, Generator
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

import click

from leaf_dev import ROOT
from leaf_dev.arms import environment
from leaf_dev.commands.journey._journey import (
    STEP_LIMIT,
    Isolation,
    Terminal,
    User,
    isolated,
    user_at,
)
from leaf_dev.review_scenario import SLEEP, USER_TURN, prepare, require
from leaf_dev.serving import read_page_state
from leaf_dev.traces import now


class Antigravity(Terminal):
    """One `agy acp` session over stdio JSON-RPC, hearing session updates and
    driving prompts as a client terminal."""

    def __init__(
        self,
        executable: str,
        cwd: Path,
        page: Path,
        log: Path,
        *,
        sandbox: bool = False,
    ) -> None:
        super().__init__()
        self.page = page
        argv = [
            executable,
            "acp",
            "--dangerously-skip-permissions",
            "--log-file",
            str(log),
        ]
        if sandbox:
            argv.append("--sandbox")
        self.process = subprocess.Popen(
            argv,
            cwd=cwd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            bufsize=1,
        )
        self.heard: queue.Queue[dict] = queue.Queue()
        self.ids = itertools.count(1)
        self.pending_prompt_id: int | None = None
        self.saw_first_output = False
        threading.Thread(target=self._read, daemon=True).start()

        self.request(
            "initialize",
            {"protocolVersion": 1, "clientCapabilities": {}},
        )
        created = self.request("session/new", {"cwd": str(cwd), "mcpServers": []})
        self.session = require(
            (created or {}).get("sessionId"), "agy acp returned no sessionId"
        )

    def _read(self) -> None:
        assert self.process.stdout is not None
        for line in self.process.stdout:
            line = line.strip()
            if not line:
                continue
            try:
                self.heard.put(json.loads(line))
            except json.JSONDecodeError:
                continue

    def _send(self, payload: dict) -> None:
        assert self.process.stdin is not None
        self.process.stdin.write(json.dumps({"jsonrpc": "2.0", **payload}) + "\n")
        self.process.stdin.flush()

    def _hear(self, message: dict) -> None:
        if "id" in message and message["id"] == self.pending_prompt_id:
            self.pending_prompt_id = None
            self.saw_first_output = False
            self.trace.append({"type": "turn_end", "received_at": now()})
            return
        if message.get("method") != "session/update":
            return
        update = (message.get("params") or {}).get("update") or {}
        kind = update.get("sessionUpdate")
        if kind == "tool_call":
            cid = str(update.get("toolCallId") or "")
            raw_input = update.get("rawInput") or {}
            title = str(update.get("title") or "")
            command = (
                raw_input.get("CommandLine")
                or raw_input.get("command")
                or (title if SLEEP in title else "")
            )
            if cid and isinstance(command, str) and command:
                self.running_commands[cid] = command
            call = {
                "type": "tool_use",
                "id": cid,
                "name": title or str(update.get("kind") or "tool"),
                "input": raw_input,
            }
            self.trace.append(
                {
                    "type": "assistant",
                    "message": {"content": [call]},
                    "received_at": now(),
                }
            )
        elif kind == "tool_call_update":
            cid = str(update.get("toolCallId") or "")
            raw_input = update.get("rawInput") or {}
            command = raw_input.get("CommandLine") or raw_input.get("command")
            if cid and isinstance(command, str) and command:
                self.running_commands[cid] = command
            if update.get("status") in ("completed", "failed"):
                if done := self.running_commands.pop(cid, None):
                    self.commands.append(done)
                result = {"type": "tool_result", "tool_use_id": cid}
                self.trace.append(
                    {
                        "type": "user",
                        "message": {"content": [result]},
                        "received_at": now(),
                    }
                )
        elif kind == "agent_message_chunk" and not self.saw_first_output:
            self.saw_first_output = True
            self.trace.append({"type": "first_output", "received_at": now()})

    def receive(self, seconds: float) -> dict | None:
        try:
            message = self.heard.get(timeout=seconds)
        except queue.Empty:
            require(self.process.poll() is None, "agy acp exited unexpectedly")
            return None
        self._hear(message)
        return message

    def hear(self, seconds: float) -> None:
        deadline = time.monotonic() + seconds
        while (left := deadline - time.monotonic()) > 0:
            self.receive(min(left, 0.5))

    def request(self, method: str, params: dict) -> dict | None:
        mid = next(self.ids)
        self._send({"id": mid, "method": method, "params": params})
        deadline = time.monotonic() + STEP_LIMIT
        while time.monotonic() < deadline:
            message = self.receive(0.5)
            if message and message.get("id") == mid:
                if "error" in message:
                    raise click.ClickException(
                        f"agy acp refused `{method}`: {message['error']}"
                    )
                return message.get("result")
        raise click.ClickException(f"agy acp did not answer `{method}`")

    def _page_state(self) -> dict:
        return read_page_state(ROOT, None, self.page)

    def idle(self) -> bool:
        if self.pending_prompt_id is not None:
            return False
        state = self._page_state()
        return not (
            state["claim_session"] == self.session
            and state["session_alive"] is True
            and state["turn"] is not None
            and state["turn_closed"] is None
        )

    def listening(self) -> bool:
        state = self._page_state()
        return (
            state["claim_session"] == self.session
            and state["session_alive"] is True
            and state["turn_closed"] is not None
            and state["activity"]["presence"] == "here"
        )

    def say(self, text: str) -> None:
        mid = next(self.ids)
        self.pending_prompt_id = mid
        self.saw_first_output = False
        self.trace.append({"type": "turn_start", "received_at": now()})
        self._send(
            {
                "id": mid,
                "method": "session/prompt",
                "params": {
                    "sessionId": self.session,
                    "prompt": [{"type": "text", "text": text}],
                },
            }
        )

    def work(self, turn: str = USER_TURN) -> None:
        self.say(turn)
        self.await_command(SLEEP, "the user's turn did not start its shell command")

    def leave(self) -> None:
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=10)


def _swap_plugin_in_place(place: Isolation) -> None:
    """Replace the journey's `.agents/plugins/leaf` copy in place, mirroring
    `agy plugin install` (new directory inode, unlinked old copy, cold `.venv`)."""
    plugin_dir = place.work / ".agents" / "plugins" / "leaf"
    replacement = place.root / "plugin-next"
    previous = place.root / "plugin-previous"
    shutil.copytree(place.payload, replacement)
    plugin_dir.rename(previous)
    replacement.rename(plugin_dir)
    shutil.rmtree(previous)


def steps(agy: Antigravity, user: User, place: Isolation) -> None:
    """The Antigravity journey steps after setup."""
    page = place.page

    def step(name: str, started: float, *comments: str) -> None:
        agy.passed(user, page, name, started, *comments)

    started = time.monotonic()
    agy.release(user)
    step("release", started, "release")

    started = time.monotonic()
    agy.mid_turn(user, page)
    step("mid-turn", started, "mid-turn")

    def running_server_state() -> dict | None:
        return read_page_state(ROOT, None, page)["server"]

    started = time.monotonic()
    before = require(
        running_server_state(), "in-place-update: no running server before swap"
    )
    if socket.has_dualstack_ipv6():
        require(
            before["bind"] == "::",
            f"in-place-update: expected wildcard bind `::`, got {before['bind']!r}",
        )
    parts = urlsplit(before["url"])
    assert parts.hostname is not None and parts.port is not None
    connection = http.client.HTTPConnection(parts.hostname, parts.port, timeout=30)
    try:
        connection.request("GET", f"/api/state?{parts.query}")
        response = connection.getresponse()
        require(
            response.status == 200 and bool(response.read()),
            "in-place-update: keep-alive state check failed before swap",
        )
        _swap_plugin_in_place(place)
        user.comment("reconnect")
        agy.until(
            lambda: (
                (current := running_server_state()) is not None
                and current["server_id"] != before["server_id"]
            ),
            "in-place-update: page server did not restart onto the replaced plugin copy",
        )
    finally:
        connection.close()
    after = require(
        running_server_state(), "in-place-update: page server missing after swap"
    )
    require(
        after["url"] == before["url"],
        f"in-place-update: URL moved from {before['url']} to {after['url']}",
    )
    agy.until(
        lambda: user.answered("reconnect") and agy.idle(),
        "in-place-update: follow-up comment was not answered after plugin swap",
    )
    step("in-place-update", started, "reconnect")

    started = time.monotonic()
    agy.leave()
    require(
        not read_page_state(ROOT, None, page)["session_alive"],
        "quit: the ended session's claim on the page is still active",
    )
    user.passed("quit", started)


@contextmanager
def answering(
    browser, *, sandbox: bool = False
) -> Generator[tuple[User, Callable[[], None]]]:
    """The user at the page an Antigravity CLI session serves, once it has, and
    the steps that follow."""
    executable = shutil.which("agy")
    if not executable:
        raise click.ClickException("no `agy` on PATH")

    def isolated_environment(place: Isolation) -> dict[str, str]:
        plugin_dir = place.work / ".agents" / "plugins" / "leaf"
        plugin_dir.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(place.payload, plugin_dir)
        subprocess.run(
            ["git", "init", "-q"],
            cwd=place.work,
            check=True,
            capture_output=True,
        )
        config_dir = place.root / "config"
        (config_dir / "leaf").mkdir(parents=True)
        # Bind the dual-stack wildcard (`::`) on every host, not only machines
        # whose personal `~/.config/leaf/config.toml` sets `host`.
        (config_dir / "leaf" / "config.toml").write_text('host = "0.0.0.0"\n')
        env = environment(
            XDG_STATE_HOME=str(place.state), XDG_CONFIG_HOME=str(config_dir)
        )
        env["PATH"] = f"{plugin_dir / 'bin'}{os.pathsep}{env['PATH']}"
        # Pre-warm the extracted plugin's uv environment so the first hook call
        # never races the 20 s hook timeout on cold dependency sync.
        subprocess.run(
            [str(plugin_dir / "bin" / "leaf"), "--root"],
            env=env,
            check=True,
            capture_output=True,
        )
        return env

    with isolated("antigravity", isolated_environment) as place:
        prepare(ROOT, place.state, place.page)
        agy = Antigravity(
            executable,
            place.work,
            place.page,
            place.evidence / "agy-acp.log",
            sandbox=sandbox,
        )
        try:
            started = time.monotonic()
            agy.setup(place.page)
            with user_at(browser, place, agy, started) as user:
                yield user, lambda: steps(agy, user, place)
        finally:
            agy.leave()
