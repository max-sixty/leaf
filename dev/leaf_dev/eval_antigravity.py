"""Isolated, resumable Antigravity (`agy`) sessions for the shared eval harness.

Single-turn runs (`run_antigravity_turn`) and Promptfoo rubric judges
(`antigravity_judge`) share `run_antigravity_stream`, which drives `agy
--input-format stream-json --output-format stream-json` with `--json-schema` and
`--add-dir`, keeping prompts on stdin so large evidence payloads never hit
`ARG_MAX`. Live multi-turn sessions (`AntigravityChild`) drive `agy acp`, which
streams tool and reply updates for both client-sent prompts (`session/prompt`)
and externally woken turns (`agentapi send-message` from Leaf's page server).

Both share the same isolated `HOME` (sharing only the host's Keychain login),
macOS Seatbelt `authoring_sandbox`, `agy plugin install` into that home, always-on
rules injection for system context, and normalization into Leaf's eval trace format.
Complete native events live beside stderr with a `.agy.jsonl` suffix.
"""

from __future__ import annotations

import contextlib
import itertools
import json
import os
import select
import sqlite3
import subprocess
import threading
import time
from collections import deque
from collections.abc import Iterable
from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path
from typing import IO, Self

from leaf_dev.arms import MODELS, environment, scrub_api_keys
from leaf_dev.page_io import (
    ANTIGRAVITY,
    observation_time,
    session_record,
    session_turn_id,
    turn_open,
)
from leaf_dev.sandbox import (
    antigravity_program,
    authoring_sandbox_instructions,
    child_home,
    install_antigravity_plugin,
    keychain_home,
    kill_process_group,
    parse_eval_options,
    private_program,
    terminate_process_group,
)
from leaf_dev.traces import now


def _summary_instant(value: object) -> str | None:
    if not isinstance(value, str) or not value:
        return None
    normalized = (
        value.replace(" ", "T", 1) if " " in value and "T" not in value else value
    )
    try:
        parsed = observation_time(normalized)
    except ValueError:
        return None
    return None if parsed.year <= 1 else normalized


def _read_antigravity_summary(session_id: str, app_data: str) -> dict | None:
    db_path = Path(app_data) / "conversation_summaries.db"
    if not db_path.is_file():
        return None
    try:
        uri = f"{db_path.resolve().as_uri()}?mode=ro"
        with contextlib.closing(sqlite3.connect(uri, uri=True, timeout=0.5)) as conn:
            row = conn.execute(
                "SELECT status, not_fully_idle, last_modified_time, title, "
                "CASE WHEN not_fully_idle != 0 THEN EXISTS("
                "SELECT 1 FROM conversation_summaries "
                "WHERE parent_conversation_id = ? AND not_fully_idle != 0"
                ") ELSE 0 END "
                "FROM conversation_summaries WHERE conversation_id = ?",
                (session_id, session_id),
            ).fetchone()
    except (sqlite3.Error, OSError):
        return None
    if row is None:
        return None
    raw_status, raw_not_idle, raw_updated, raw_title, raw_active_child = row
    not_fully_idle = (
        bool(raw_not_idle)
        if isinstance(raw_not_idle, int | bool)
        else str(raw_not_idle).strip().lower() in ("1", "true")
    )
    title = (
        raw_title.strip() if isinstance(raw_title, str) and raw_title.strip() else None
    )
    return {
        "status": raw_status if isinstance(raw_status, str) else "",
        "not_fully_idle": not_fully_idle,
        "has_active_child": bool(raw_active_child),
        "updated": _summary_instant(raw_updated),
        "title": title,
    }


def _summary_busy(summary: dict | None) -> bool | None:
    if not summary:
        return None
    status = summary["status"]
    if status == "CASCADE_RUN_STATUS_CANCELING":
        return False
    if status in ("CASCADE_RUN_STATUS_RUNNING", "CASCADE_RUN_STATUS_BUSY"):
        return True
    if status == "CASCADE_RUN_STATUS_IDLE":
        return bool(summary["not_fully_idle"] and summary["has_active_child"])
    return None


def _tool_block(tool_id: str, name: str, params: dict) -> dict:
    """Normalize an Antigravity tool call into Leaf's canonical `tool_use` shape.

    `run_command` carries its shell line in `CommandLine`; mirror it under
    `command` as `Bash` so `authoring_eval.leaf_command` and `check_log` read it
    uniformly alongside Claude Code and Codex.
    """
    normalized_input = dict(params or {})
    if name == "run_command":
        if "CommandLine" in normalized_input and "command" not in normalized_input:
            normalized_input["command"] = normalized_input["CommandLine"]
        normalized_name = "Bash"
    else:
        normalized_name = name
    return {
        "type": "tool_use",
        "id": tool_id,
        "name": normalized_name,
        "input": normalized_input,
    }


def _extract_acp_output(update: dict) -> tuple[str, bool]:
    """Read tool output text and error status from an ACP `tool_call_update`."""
    raw_output = update.get("rawOutput")
    failed = update.get("status") == "failed"
    if isinstance(raw_output, dict):
        if raw_output.get("exit_code") not in (None, 0):
            failed = True
        if isinstance(raw_output.get("output"), str):
            return raw_output["output"], failed
    chunks = [
        inner["text"]
        for entry in update.get("content") or ()
        if isinstance(entry, dict)
        and isinstance(inner := entry.get("content"), dict)
        and isinstance(inner.get("text"), str)
    ]
    if chunks:
        return "\n".join(chunks), failed
    if raw_output is not None:
        return json.dumps(raw_output), failed
    return "", failed


class StreamNormalizer:
    """Normalize `agy --output-format stream-json` NDJSON events into Leaf traces.

    Accumulates `ACTIVE` `agent_response` `text_delta` chunks per `step_index`
    until `DONE`, and emits `tool_result` for both `DONE` and `ERROR` tool steps.
    Sets `result` to the latest non-empty completed `agent_response` (falling
    back to `result.response` when none arrived) because `agy` concatenates all
    mid-turn `agent_response` blocks into `result.response`.
    """

    def __init__(self, model: str | None = None) -> None:
        self._model = model
        self._text_chunks: dict[int, list[str]] = {}
        self._last_response = ""

    def feed(self, event: dict) -> list[dict]:
        kind = event.get("event")
        if kind == "step_update":
            step = event.get("step_update") or {}
            step_type = step.get("step_type")
            state = step.get("state")
            step_index = int(step.get("step_index") or 0)
            if step_type == "tool":
                info = step.get("tool_info") or {}
                tool_name = str(step.get("tool_name") or info.get("name") or "tool")
                step_id = f"step-{step_index}"
                if state == "ACTIVE":
                    block = _tool_block(
                        step_id, tool_name, info.get("parameters") or {}
                    )
                    return [{"type": "assistant", "message": {"content": [block]}}]
                if state in ("DONE", "ERROR"):
                    error = info.get("error")
                    output = info.get("output")
                    if output is None and error is not None:
                        output = (
                            error.get("message")
                            if isinstance(error, dict)
                            else json.dumps(error)
                        )
                    block = {
                        "type": "tool_result",
                        "tool_use_id": step_id,
                        "content": str(output or ""),
                        "is_error": state == "ERROR",
                    }
                    return [{"type": "user", "message": {"content": [block]}}]
            elif step_type == "agent_response":
                delta = step.get("text_delta")
                if isinstance(delta, str) and delta:
                    self._text_chunks.setdefault(step_index, []).append(delta)
                if state == "DONE":
                    text = "".join(self._text_chunks.pop(step_index, ()))
                    if text:
                        self._last_response = text
                        return [
                            {
                                "type": "assistant",
                                "message": {
                                    "content": [{"type": "text", "text": text}]
                                },
                            }
                        ]
            return []
        if kind == "result":
            res = event.get("result") or {}
            usage = res.get("usage")
            normalized_usage = (
                {
                    "input_tokens": int(usage["input_tokens"]),
                    "cache_read_input_tokens": int(usage.get("cache_read_tokens") or 0),
                    "cache_creation_input_tokens": int(
                        usage.get("cache_write_tokens") or 0
                    ),
                    "output_tokens": int(usage["output_tokens"]),
                }
                if isinstance(usage, dict)
                and usage.get("input_tokens") is not None
                and usage.get("output_tokens") is not None
                else None
            )
            record: dict = {
                "type": "result",
                "session_id": res.get("conversation_id") or "",
                "is_error": res.get("status") != "SUCCESS",
                "result": self._last_response or res.get("response") or "",
                "error": res.get("error"),
                "num_turns": res.get("num_turns") or 1,
                "duration_ms": int(float(res.get("duration_seconds") or 0) * 1000),
            }
            if model := res.get("model") or self._model:
                record["model"] = model
            if normalized_usage is not None:
                record["usage"] = normalized_usage
            if res.get("structured_output") is not None:
                record["structured_output"] = res["structured_output"]
            return [record]
        return []


def _prepare_runtime(
    cwd: Path,
    options: dict[str, str] | None = None,
    *,
    dirs: Iterable[Path] = (),
    env: dict[str, str] | None = None,
    output: IO[str] | None = None,
) -> tuple[Path, dict[str, str]]:
    """Build the isolated Antigravity home, launcher, and env (plus rules and
    plugin install when `options` is supplied)."""
    home = keychain_home(child_home(cwd))
    temporary = cwd / "tmp"
    temporary.mkdir(exist_ok=True)
    child_env = scrub_api_keys(
        environment(
            HOME=str(home),
            TMPDIR=str(temporary),
            TMPPREFIX=str(temporary / "zsh"),
            **(env or {}),
        )
    )
    executable = antigravity_program()
    isolated = private_program(executable, home, cwd, *dirs)
    if options is None:
        return isolated, child_env
    rules_file = home / ".gemini" / "config" / "rules" / "eval-context.md"
    rules_parts = [
        part
        for part in (
            options.get("--append-system-prompt"),
            authoring_sandbox_instructions(cwd) if isolated != executable else None,
        )
        if part
    ]
    if rules_parts:
        rules_file.parent.mkdir(parents=True, exist_ok=True)
        body = "\n\n".join(rules_parts)
        rules_file.write_text(
            "---\ntrigger: always_on\ndescription: Eval environment instructions\n---\n\n"
            + body
            + "\n"
        )
    else:
        rules_file.unlink(missing_ok=True)
    if payload := options.get("--plugin-dir"):
        installed = home / ".gemini" / "config" / "plugins" / "leaf"
        if not installed.is_dir():
            installed = install_antigravity_plugin(
                executable,
                Path(payload),
                cwd=cwd,
                env=child_env,
                output=output,
            )
        # Serve through the same install as the hooks so `leaf` matches `hooks.json`.
        child_env["PATH"] = os.pathsep.join((str(installed / "bin"), child_env["PATH"]))
    return isolated, child_env


@dataclass(frozen=True)
class StreamResult:
    """Outcome of one `agy --input-format stream-json` turn."""

    command: list[str]
    returncode: int
    timed_out: bool


def run_antigravity_stream(
    cwd: Path,
    prompt: str,
    *,
    model: str,
    out: Path,
    err: Path,
    extra_args: Iterable[str] = (),
    dirs: Iterable[Path] = (),
    limit: float,
    options: dict[str, str] | None = None,
    env: dict[str, str] | None = None,
) -> StreamResult:
    """Run one isolated `agy --input-format stream-json --output-format stream-json` turn.

    Pipes `prompt` over stdin in a background thread so large payloads never
    deadlock, writes normalized trace records to `out`, raw NDJSON beside `err`
    (`.agy.jsonl`), and kills the process group on `limit`.
    """
    dirs_list = list(dirs)
    normalizer = StreamNormalizer(model=model)
    timed_out = threading.Event()
    with (
        err.open("w") as stderr_file,
        out.open("w") as stream,
        err.with_suffix(".agy.jsonl").open("w") as raw_stream,
    ):
        launcher, child_env = _prepare_runtime(
            cwd,
            options,
            dirs=dirs_list,
            env=env,
            output=stderr_file,
        )
        command = [
            str(launcher),
            "--model",
            model,
            *extra_args,
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            *(arg for d in dirs_list for arg in ("--add-dir", str(d))),
        ]
        with subprocess.Popen(
            command,
            cwd=cwd,
            env=child_env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=stderr_file,
            start_new_session=True,
            text=True,
            bufsize=1,
        ) as proc:

            def give_up() -> None:
                timed_out.set()
                kill_process_group(proc)

            timer = threading.Timer(limit, give_up)
            timer.start()
            try:
                assert proc.stdin is not None and proc.stdout is not None
                stdin = proc.stdin
                # Pipe the prompt in a background thread so large payloads never
                # deadlock if the child writes stdout before reading all of stdin.
                message = (
                    json.dumps({"event": "user", "message": {"content": prompt}}) + "\n"
                )

                def write_input() -> None:
                    try:
                        stdin.write(message)
                        stdin.flush()
                    except BrokenPipeError:
                        pass
                    finally:
                        try:
                            stdin.close()
                        except OSError:
                            pass

                writer = threading.Thread(target=write_input, daemon=True)
                writer.start()
                for line in proc.stdout:
                    raw_stream.write(line)
                    raw_stream.flush()
                    if not line.strip():
                        continue
                    try:
                        event = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    for record in normalizer.feed(event):
                        enriched = {
                            **record,
                            "harness": ANTIGRAVITY,
                            "received_at": now(),
                        }
                        stream.write(json.dumps(enriched) + "\n")
                        stream.flush()
                writer.join(timeout=5)
                code = proc.wait()
            finally:
                timer.cancel()
                timer.join()
                if proc.poll() is None:
                    kill_process_group(proc)
                    proc.wait()
    return StreamResult(command=command, returncode=code, timed_out=timed_out.is_set())


def run_antigravity_turn(
    cwd: Path,
    prompt: str,
    *args: str,
    out: Path,
    err: Path,
    dirs: Iterable[Path] = (),
    env: dict[str, str] | None = None,
    model: str | None = None,
    limit: float,
) -> None:
    """Run one isolated Antigravity turn via `agy --input-format stream-json`."""
    options = parse_eval_options(args, harness="Antigravity")
    extra = ["--dangerously-skip-permissions"]
    if conversation := options.get("--resume"):
        extra += ["--conversation", conversation]
    if schema := options.get("--json-schema"):
        extra += ["--json-schema", schema]
    turn = run_antigravity_stream(
        cwd,
        prompt,
        model=model or MODELS[ANTIGRAVITY],
        out=out,
        err=err,
        extra_args=extra,
        dirs=dirs,
        limit=limit,
        options=options,
        env=env,
    )
    if turn.timed_out:
        out.with_suffix(".timed-out").touch()
    elif turn.returncode:
        raise subprocess.CalledProcessError(turn.returncode, turn.command)


class AntigravityChild:
    """A live `agy acp` session that stays reachable between user turns.

    Direct user turns go through `session/prompt` and conclude on their JSON-RPC
    response. Externally woken turns (`agentapi send-message` from Leaf's server)
    start on ACP activity or a new Leaf turn and conclude once Leaf's `Stop` hook
    closes the session's turn and Antigravity's summary index reports idle. Token
    counts for externally woken turns are read from new `PLANNER_RESPONSE` entries
    appended to `transcript_full.jsonl`.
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
        env: dict[str, str] | None = None,
        model: str | None = None,
    ) -> None:
        self.cwd, self.prompt = cwd, prompt
        self.stderr, self.timed_out = stderr, timed_out
        self.dirs = list(dirs)
        self.extra_env = env
        self.model = model or MODELS[ANTIGRAVITY]
        self.options = parse_eval_options(args, harness="Antigravity")
        self.queue: deque[dict] = deque()
        self.outbox: deque[str] = deque()
        self.closing = False
        self.ids = itertools.count(1)
        self.session = ""
        self.pending_prompt_id: int | None = None
        self.woken_turn = False
        self.last_leaf_turn: str | None = None
        self.turn_started_at = time.monotonic()
        self.turn_chunks: list[str] = []
        self.last_reply = ""
        self.transcript_offset = 0
        self.deadline = threading.Timer(limit, self._give_up)
        self.home = child_home(cwd)
        self.app_data = self.home / ".gemini" / "antigravity-cli"
        self.native_sessions = self.app_data / "brain"

    def _send(self, payload: dict) -> None:
        assert self.proc.stdin is not None
        self.proc.stdin.write(json.dumps({"jsonrpc": "2.0", **payload}) + "\n")
        self.proc.stdin.flush()

    def _emit(self, record: dict) -> None:
        self.queue.append({**record, "harness": ANTIGRAVITY, "received_at": now()})

    def _transcript_path(self) -> Path:
        return (
            self.app_data
            / "brain"
            / self.session
            / ".system_generated"
            / "logs"
            / "transcript_full.jsonl"
        )

    def _snapshot_transcript_offset(self) -> None:
        path = self._transcript_path()
        self.transcript_offset = path.stat().st_size if path.is_file() else 0

    def _read_woken_usage(self) -> dict[str, int] | None:
        """Sum model usage appended to `transcript_full.jsonl` since turn start."""
        path = self._transcript_path()
        if not path.is_file():
            return None
        with path.open("rb") as handle:
            handle.seek(self.transcript_offset)
            chunk = handle.read().decode("utf-8", errors="replace")
            self.transcript_offset = handle.tell()
        input_tokens = 0
        cache_read = 0
        cache_write = 0
        output_tokens = 0
        saw = False
        for line in chunk.splitlines():
            if not line.strip():
                continue
            try:
                entry = json.loads(line)
            except json.JSONDecodeError:
                continue
            if entry.get("type") != "PLANNER_RESPONSE":
                continue
            if entry.get("input_tokens") is None or entry.get("output_tokens") is None:
                continue
            saw = True
            input_tokens += int(entry["input_tokens"])
            cache_read += int(entry.get("cache_read_tokens") or 0)
            cache_write += int(entry.get("cache_write_tokens") or 0)
            output_tokens += int(entry["output_tokens"])
        if not saw:
            return None
        return {
            "input_tokens": input_tokens,
            "cache_read_input_tokens": cache_read,
            "cache_creation_input_tokens": cache_write,
            "output_tokens": output_tokens,
        }

    def _leaf_turn_state(self) -> tuple[bool, str | None]:
        state_root = self.child_env.get("XDG_STATE_HOME")
        if not state_root or not self.session:
            return False, None
        record = session_record(self.session, state_home=Path(state_root) / "leaf")
        return bool(turn_open(record)), session_turn_id(record)

    def _summary_running(self) -> bool | None:
        if not self.session:
            return None
        return _summary_busy(
            _read_antigravity_summary(self.session, str(self.app_data))
        )

    def _flush_reply(self) -> None:
        text = "".join(self.turn_chunks)
        self.turn_chunks = []
        if text:
            self._emit(
                {
                    "type": "assistant",
                    "message": {"content": [{"type": "text", "text": text}]},
                }
            )
            self.last_reply = text

    def _begin_woken_turn(self) -> None:
        self.woken_turn = True
        self.turn_started_at = time.monotonic()
        self.turn_chunks = []
        self._emit({"type": "turn_started", "session_id": self.session})

    def _finish_woken_turn(self) -> None:
        self._flush_reply()
        reply, self.last_reply = self.last_reply, ""
        record: dict = {
            "type": "result",
            "session_id": self.session,
            "model": self.model,
            "is_error": False,
            "result": reply,
            "num_turns": 1,
            "duration_ms": int((time.monotonic() - self.turn_started_at) * 1000),
        }
        if usage := self._read_woken_usage():
            record["usage"] = usage
        self._emit(record)
        self.woken_turn = False
        _, self.last_leaf_turn = self._leaf_turn_state()

    def _poll_woken_state(self) -> None:
        if self.pending_prompt_id is not None:
            return
        leaf_open, leaf_turn = self._leaf_turn_state()
        if not self.woken_turn:
            if leaf_open and leaf_turn != self.last_leaf_turn:
                self._begin_woken_turn()
            return
        if not leaf_open and self._summary_running() is False:
            self._finish_woken_turn()

    def _hear(self, message: dict) -> None:
        self.raw.write(json.dumps(message) + "\n")
        self.raw.flush()
        if "id" in message and message["id"] == self.pending_prompt_id:
            self.pending_prompt_id = None
            self._flush_reply()
            reply, self.last_reply = self.last_reply, ""
            error = message.get("error")
            result = message.get("result") or {}
            usage = result.get("usage")
            record: dict = {
                "type": "result",
                "session_id": self.session,
                "model": self.model,
                "is_error": bool(error),
                "result": reply,
                "error": error,
                "num_turns": 1,
                "duration_ms": int((time.monotonic() - self.turn_started_at) * 1000),
            }
            if (
                isinstance(usage, dict)
                and usage.get("inputTokens") is not None
                and usage.get("outputTokens") is not None
            ):
                record["usage"] = {
                    "input_tokens": int(usage["inputTokens"]),
                    "cache_read_input_tokens": int(usage.get("cachedReadTokens") or 0),
                    "cache_creation_input_tokens": int(
                        usage.get("cachedWriteTokens") or 0
                    ),
                    "output_tokens": int(usage["outputTokens"]),
                }
            self._snapshot_transcript_offset()
            _, self.last_leaf_turn = self._leaf_turn_state()
            self._emit(record)
            return
        if message.get("method") != "session/update":
            return
        update = (message.get("params") or {}).get("update") or {}
        kind = update.get("sessionUpdate")
        if (
            kind
            in (
                "tool_call",
                "tool_call_update",
                "agent_message_chunk",
                "agent_thought_chunk",
            )
            and self.pending_prompt_id is None
            and not self.woken_turn
        ):
            self._begin_woken_turn()
        if kind == "tool_call":
            self._flush_reply()
            cid = str(update.get("toolCallId") or "")
            name = str(update.get("name") or "tool")
            params = update.get("rawInput") or {}
            block = _tool_block(cid, name, params)
            self._emit({"type": "assistant", "message": {"content": [block]}})
        elif kind == "tool_call_update" and update.get("status") in (
            "completed",
            "failed",
        ):
            cid = str(update.get("toolCallId") or "")
            content, failed = _extract_acp_output(update)
            block = {
                "type": "tool_result",
                "tool_use_id": cid,
                "content": content,
                "is_error": failed,
            }
            self._emit({"type": "user", "message": {"content": [block]}})
        elif kind == "agent_message_chunk":
            content = update.get("content") or {}
            text = content.get("text") if isinstance(content, dict) else None
            if isinstance(text, str) and text:
                self.turn_chunks.append(text)

    def _request(self, method: str, params: dict) -> dict:
        mid = next(self.ids)
        self._send({"id": mid, "method": method, "params": params})
        assert self.proc.stdout is not None
        while True:
            ready, _, _ = select.select([self.proc.stdout], [], [], 0.5)
            if not ready:
                if self.proc.poll() is not None:
                    raise RuntimeError(
                        f"agy acp exited ({self.proc.returncode}) during {method}"
                    )
                continue
            line = self.proc.stdout.readline()
            if not line:
                raise RuntimeError(f"agy acp closed stdout during {method}")
            message = json.loads(line)
            if message.get("id") == mid:
                if "error" in message:
                    raise RuntimeError(f"agy acp refused {method}: {message['error']}")
                return message.get("result") or {}
            self._hear(message)

    def _start_prompt(self, text: str) -> None:
        mid = next(self.ids)
        self.pending_prompt_id = mid
        self.turn_started_at = time.monotonic()
        self.turn_chunks = []
        self._emit({"type": "turn_started", "session_id": self.session})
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

    def __enter__(self) -> Self:
        self.resources = ExitStack()
        try:
            self.raw = self.resources.enter_context(
                self.stderr.with_suffix(".agy.jsonl").open("w")
            )
            self.stderr_stream = self.resources.enter_context(self.stderr.open("w"))
            launcher, self.child_env = _prepare_runtime(
                self.cwd,
                self.options,
                dirs=self.dirs,
                env=self.extra_env,
                output=self.stderr_stream,
            )
            command = [
                str(launcher),
                "acp",
                "--dangerously-skip-permissions",
                *(arg for d in self.dirs for arg in ("--add-dir", str(d))),
            ]
            self.proc = subprocess.Popen(
                command,
                cwd=self.cwd,
                env=self.child_env,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=self.stderr_stream,
                start_new_session=True,
                text=True,
                bufsize=1,
            )
            self.deadline.start()
            self._request(
                "initialize",
                {"protocolVersion": 1, "clientCapabilities": {}},
            )
            if resume := self.options.get("--resume"):
                self._request(
                    "session/resume", {"sessionId": resume, "cwd": str(self.cwd)}
                )
                self.session = resume
            else:
                created = self._request(
                    "session/new", {"cwd": str(self.cwd), "mcpServers": []}
                )
                self.session = str(created["sessionId"])
            self._request(
                "session/set_model",
                {"sessionId": self.session, "modelId": self.model},
            )
            self._snapshot_transcript_offset()
            self._start_prompt(self.prompt)
            return self
        except BaseException:
            self.deadline.cancel()
            self._terminate()
            self.resources.close()
            raise

    def records(self):
        assert self.proc.stdout is not None
        while True:
            while (
                self.outbox and self.pending_prompt_id is None and not self.woken_turn
            ):
                self._start_prompt(self.outbox.popleft())
            while self.queue:
                yield self.queue.popleft()
            if self.closing and self.pending_prompt_id is None and not self.woken_turn:
                return
            ready, _, _ = select.select([self.proc.stdout], [], [], 0.25)
            if ready:
                line = self.proc.stdout.readline()
                if not line:
                    if self.closing:
                        return
                    code = self.proc.wait()
                    raise subprocess.CalledProcessError(code, self.proc.args)
                if line.strip():
                    self._hear(json.loads(line))
            self._poll_woken_state()

    def send(self, text: str) -> None:
        """Queue the user's next chat message; `records` starts its turn once idle."""
        self.outbox.append(text)

    def _terminate(self) -> None:
        proc = getattr(self, "proc", None)
        if proc is not None:
            terminate_process_group(proc)

    def close(self) -> None:
        if self.closing:
            return
        self.closing = True
        self._terminate()

    def _give_up(self) -> None:
        self.timed_out.touch()
        self.close()

    def __exit__(self, *exc) -> None:
        self.deadline.cancel()
        self.deadline.join()
        try:
            self.close()
        finally:
            for handle in (
                getattr(self.proc, "stdin", None),
                getattr(self.proc, "stdout", None),
            ):
                if handle is not None:
                    try:
                        handle.close()
                    except OSError:
                        pass
            self.resources.__exit__(*exc)
