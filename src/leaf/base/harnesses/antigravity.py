"""Antigravity (`agy` CLI and Antigravity App) harness implementation, endpoint
records, ConversationService and summary-index polling, and `agentapi` wake
helpers."""

from __future__ import annotations

import json
import os
import time
from collections.abc import Callable
from pathlib import Path

from leaf.base.harnesses.base import (
    NUDGE_WORDS,
    REGISTRY_READ_S,
    EnvironmentHarness,
)
from leaf.base.machine import ancestry, pid_alive
from leaf.base.page_memory import Slot, once
from leaf.base.refusals import Refused
from leaf.base.sessions import session_record
from leaf.base.state import (
    STRING,
    Record,
    aware_instant,
    described,
    hold_mode,
    object_schema,
    session_file,
    state_home,
)

_ANTIGRAVITY_ENDPOINT_SCHEMA = object_schema(
    {
        "address": described("The language server host:port.", STRING),
        "token": described(
            "The CSRF token authenticating local calls (empty string on agy CLI).",
            STRING,
        ),
        "pid": described(
            "The Antigravity language server or CLI process.",
            {"type": "integer"},
        ),
    },
    {
        "exe": described(
            "The binary carrying `agentapi` (ANTIGRAVITY_AGENTAPI_EXE).",
            STRING,
        ),
        "app_data": described(
            "Antigravity's product data directory (ANTIGRAVITY_APP_DATA_DIR).",
            STRING,
        ),
    },
)

ANTIGRAVITY_ENDPOINT = Record(
    "antigravity",
    described(
        "The Antigravity language server endpoint a session's environment named "
        "(`ANTIGRAVITY_LS_ADDRESS`), in the state home's `sessions/<digest>.antigravity` "
        "(mode 0600), used to query live status and wake an idle conversation through "
        "`agentapi`.",
        _ANTIGRAVITY_ENDPOINT_SCHEMA,
    ),
    since=66,
)

ANTIGRAVITY_APP_ENDPOINT = Record(
    "antigravity-app",
    described(
        "The Antigravity Desktop App's live language server endpoint, written by "
        "Leaf's sidecar (`sidecars/leaf/state.mjs`) in the state home's "
        "`antigravity-app.json` (mode 0600), so sandboxed Desktop App MCP tool calls "
        "resolve the live address and rotating sidecar CSRF token by matching PID.",
        _ANTIGRAVITY_ENDPOINT_SCHEMA,
    ),
    since=66,
)


class AntigravityHarness(EnvironmentHarness):
    """Antigravity (`agy` CLI and Antigravity App): synchronous hooks (`PreInvocation`
    and `Stop`) carry input mid-turn and enforce turn obligations, and
    `agentapi send-message` wakes an idle conversation as a `SYSTEM_MESSAGE`.

    `PreInvocation` fires before every model call (`invocationNum == 0` at a turn's
    start, `> 0` after tool calls), runs outside the terminal sandbox, and injects
    context via `injectSteps`. `Stop` fires on turn completion and can continue the
    turn via `{"decision": "continue", "reason": ...}` (non-`NO_TOOL_CALL` endings
    such as `USER_CANCELED` map to `Interrupt` so Leaf never fights cancellation).

    In Antigravity App, `product.v1.ConversationService/GetConversation` reports the
    conversation's own turn state and title (`session_name`), while
    `<app_data>/conversation_summaries.db` tracks active background work after
    `GetConversation` returns `RUN_STATE_IDLE`: `not_fully_idle = 1` with an active
    child conversation (`parent_conversation_id = session`, `not_fully_idle = 1`)
    reports `busy` for background subagents, and `not_fully_idle = 1` without one
    reports `idle` with `command = True` for non-daemon background commands and
    timers (excluding idle subagents and `IsDaemon` commands). In `agy` CLI,
    `GetConversation` returns 404, so `live_turn` and `session_name` fall back to
    `<app_data>/conversation_summaries.db` when the endpoint records `app_data`,
    while `agentapi` wakes still work."""

    name = "antigravity"
    default_agent = "Antigravity"
    session_variables = ("ANTIGRAVITY_CONVERSATION_ID",)
    identity_variables = (
        *session_variables,
        "ANTIGRAVITY_AGENT",
        "ANTIGRAVITY_LS_ADDRESS",
        "ANTIGRAVITY_CSRF_TOKEN",
        "ANTIGRAVITY_AGENTAPI_EXE",
        "ANTIGRAVITY_APP_DATA_DIR",
    )
    delivery_receipt = "on_return"
    # Measured at agy 1.5.11: a 50,000-byte PreInvocation systemMessage was
    # truncated by 1,160 bytes at Antigravity's 48 KiB step cap (wrapper included).
    hook_context_bytes = 48_000
    inference = "antigravity"

    @classmethod
    def mcp_meta_env(cls, meta: dict) -> dict[str, str]:
        extra: dict[str, str] = {}
        if conv := meta.get("antigravity.google/conversation_id"):
            extra["ANTIGRAVITY_CONVERSATION_ID"] = str(conv)
        if artifacts := meta.get("antigravity.google/artifacts_dir"):
            path = Path(str(artifacts))
            if path.parent.name == "brain":
                extra["ANTIGRAVITY_APP_DATA_DIR"] = str(path.parent.parent)
        return extra

    @classmethod
    def process_pid(cls) -> int | None:
        """The nearest ancestor running `antigravity` (CLI) or `language_server`
        (Antigravity App / IDE)."""
        return next(
            (
                pid
                for pid, program in ancestry()
                if program in ("antigravity", "language_server")
            ),
            None,
        )

    @classmethod
    def transcript_path(cls, session: str) -> Path | None:
        roots: list[Path] = []
        record = ANTIGRAVITY_ENDPOINT.read(session_file(session, "antigravity"))
        if record and (app_data := record.get("app_data")):
            roots.append(Path(app_data))
        if env_data := os.environ.get("ANTIGRAVITY_APP_DATA_DIR"):
            roots.append(Path(env_data))
        roots.extend(
            (
                Path.home() / ".gemini" / "antigravity",
                Path.home() / ".gemini" / "antigravity-cli",
            )
        )
        for root in roots:
            logs = root / "brain" / session / ".system_generated" / "logs"
            for name in ("transcript_full.jsonl", "transcript.jsonl"):
                candidate = logs / name
                if candidate.is_file():
                    return candidate
        return None

    def record_endpoint(self, pid: int) -> None:
        """Persist this session's local Language Server endpoint (`0600`) when the
        current environment names `ANTIGRAVITY_LS_ADDRESS`.

        Never copies `antigravity-app.json` into the session file: Antigravity
        issues each sidecar launch its own CSRF token and revokes the previous
        one on restart, so Desktop App MCP sessions read `antigravity-app.json`
        live through `antigravity_endpoint` instead."""
        address = os.environ.get("ANTIGRAVITY_LS_ADDRESS")
        if not address:
            return
        token = os.environ.get("ANTIGRAVITY_CSRF_TOKEN") or ""
        record: dict = {"address": address, "token": token, "pid": pid}
        if exe := os.environ.get("ANTIGRAVITY_AGENTAPI_EXE"):
            record["exe"] = exe
        if app_data := os.environ.get("ANTIGRAVITY_APP_DATA_DIR"):
            record["app_data"] = app_data
        path = session_file(self.session, "antigravity")
        ANTIGRAVITY_ENDPOINT.write(path, record)
        hold_mode(ANTIGRAVITY_ENDPOINT.file(path), 0o600)

    def lifetime(self) -> dict:
        pid = self.process_pid()
        if pid is None:
            endpoint = antigravity_endpoint(self.session)
            if endpoint is not None and pid_alive(endpoint["pid"]):
                pid = endpoint["pid"]
        if pid is None:
            chain = " → ".join(program for _, program in ancestry())
            raise Refused(
                "ANTIGRAVITY_CONVERSATION_ID names an Antigravity session but no "
                f"antigravity or language_server process runs above this one ({chain}); "
                "leaf takes the session's lifetime from it"
            )
        self.record_endpoint(pid)
        return {"pid": pid}

    @classmethod
    def hook_payload(cls, payload: dict) -> dict:
        """Normalize Antigravity's camelCase hook payload into Leaf's canonical hook
        event names and fields."""
        raw_event = payload.get("hookEventName") or payload.get("hook_event_name") or ""
        sid = payload.get("conversationId") or payload.get("session_id") or ""
        transcript = payload.get("transcriptPath") or payload.get("transcript_path")
        normalized = dict(payload)
        if sid:
            normalized["session_id"] = sid
        if transcript:
            normalized["transcript_path"] = transcript
        if raw_event == "PreInvocation":
            invocation = payload.get("invocationNum") or 0
            normalized["hook_event_name"] = (
                "UserPromptSubmit" if invocation == 0 else "PostToolBatch"
            )
        elif raw_event == "Stop":
            reason = payload.get("terminationReason")
            if reason in (None, "", "NO_TOOL_CALL", "model_stop"):
                normalized["hook_event_name"] = "Stop"
                if payload.get("continuationActive"):
                    normalized["stop_hook_active"] = True
            else:
                normalized["hook_event_name"] = "Interrupt"
        elif raw_event:
            normalized["hook_event_name"] = raw_event
        return normalized

    @classmethod
    def hook_context(cls, event: str, message: str) -> dict:
        if event == "Stop":
            return {"decision": "continue", "reason": message}
        return {"injectSteps": [{"systemMessage": {"systemMessage": message}}]}

    @classmethod
    def hook_empty(cls, event: str) -> dict | None:
        if event in ("Stop", "Interrupt"):
            return {"decision": "allow"}
        return {}

    def input_unpicked(self, page_dir: Path, *, listening: bool) -> str:
        return "Leaf's Antigravity hooks put them in your context at your next turn."

    def input_wakes(self) -> bool:
        endpoint = antigravity_endpoint(self.session)
        return (
            endpoint is not None and antigravity_agentapi_command(endpoint) is not None
        )

    def nudge(
        self,
        page_dir: Path,
        quoted: Callable[[], str],
        *,
        kind: str = "input",
        on_failure: Callable[[int, str], None] | None = None,
    ) -> bool:
        if kind == "owed":
            title = "Leaf: unanswered update"
            text = f"leaf: {page_dir} has an update still owed an answer."
        elif kind == "due":
            title = "Leaf: active to-do"
            text = (
                f"leaf: {page_dir} has an active to-do waiting to be picked up "
                "or finished."
            )
        else:
            title = "Leaf: new input"
            text = " ".join(filter(None, [f"leaf: {page_dir} {NUDGE_WORDS}", quoted()]))
        return antigravity_send_message(
            self.session, text, title=title, on_failure=on_failure
        )

    def _busy_turn(self, fallback_updated: str | None) -> dict | None:
        record = session_record(self.session)
        opened = record.get("turn_opened") if record else None
        since = (
            opened
            if isinstance(opened, str) and aware_instant(opened) is not None
            else fallback_updated
        )
        if not isinstance(since, str) or aware_instant(since) is None:
            return None
        return {"state": "busy", "since": since, "command": False}

    @staticmethod
    def _idle_turn(updated: object, *, command: bool = False) -> dict | None:
        if not isinstance(updated, str) or aware_instant(updated) is None:
            return None
        return {"state": "idle", "since": updated, "command": command}

    def _idle_with_summary(self, updated: object, summary: dict | None) -> dict | None:
        if summary and summary["not_fully_idle"]:
            if summary["has_active_child"]:
                return self._busy_turn(updated if isinstance(updated, str) else None)
            return self._idle_turn(updated, command=True)
        return self._idle_turn(updated)

    def live_turn(self) -> dict | None:
        """Live run state from `ConversationService/GetConversation` and
        `<app_data>/conversation_summaries.db`.

        `GetConversation` reports only the parent conversation's own turn
        (`runState` drops to `RUN_STATE_IDLE` once the parent turn stops, even
        while a background subagent, non-daemon command, or timer still runs)
        and advances `state.updateTime` on every step rather than keeping a
        state-transition timestamp. Antigravity's `conversation_summaries.db`
        keeps `not_fully_idle = 1` across those background waits (and `0` once
        only idle subagents or `IsDaemon` commands remain) and rolls nested
        descendant activity up to direct child rows (`parent_conversation_id`),
        so an idle parent with `not_fully_idle = 1` maps to `busy` when a child
        conversation is active and `idle` with `command = True` when only a
        non-daemon background command or timer runs — matching `Harness.live_turn`.
        It also supplies live status for `agy` CLI where `GetConversation`
        returns 404.

        For `busy`, date `since` from the session record's `turn_opened`
        (falling back to the harness timestamp before any turn has opened): it
        stays fixed across steps and post-close subagent waits (so
        `activity.start_holds` keeps the closed turn's start until background
        work ends or a later turn opens, and page servers do not re-fold on
        every step), and advances whenever a later turn opens (so a start from
        an earlier turn lapses without relying on a poll catching an idle gap).
        For `idle`, return the harness update timestamp so an interrupted open
        turn compares `since >= renewed` cleanly (`activity.claimant_turn`)."""
        conversation = antigravity_conversation(self.session)
        if conversation:
            state = conversation.get("state") or {}
            run_state = state.get("runState")
            updated = state.get("updateTime")
            if run_state == "RUN_STATE_RUNNING":
                return self._busy_turn(updated)
            if run_state == "RUN_STATE_CANCELLING":
                return self._idle_turn(updated)
            if run_state == "RUN_STATE_IDLE":
                return self._idle_with_summary(
                    updated, antigravity_summary(self.session)
                )
            return None
        summary = antigravity_summary(self.session)
        if not summary:
            return None
        status = summary["status"]
        updated = summary["updated"]
        if status == "CASCADE_RUN_STATUS_CANCELING":
            return self._idle_turn(updated)
        if status in ("CASCADE_RUN_STATUS_RUNNING", "CASCADE_RUN_STATUS_BUSY"):
            return self._busy_turn(updated)
        if status == "CASCADE_RUN_STATUS_IDLE":
            return self._idle_with_summary(updated, summary)
        return None

    def session_name(self) -> str | None:
        conversation = antigravity_conversation(self.session)
        if conversation:
            annotations = conversation.get("annotations") or {}
            title = annotations.get("title")
            if isinstance(title, str) and title.strip():
                return title.strip()
            summary = (conversation.get("state") or {}).get("summary")
            if isinstance(summary, str) and summary.strip():
                return summary.strip()
            return None
        summary = antigravity_summary(self.session)
        return summary["title"] if summary else None

    def sidecar_url(self) -> str | None:
        """The Antigravity Desktop App sidecar URL when Leaf's sidecar is live for
        this session's Language Server process, or None in `agy` CLI or without the
        sidecar."""
        if _session_app_endpoint(self.session, self.process_pid()) is not None:
            return "sidecar://leaf/leaf/"
        return None


# Antigravity ConversationService and summary-index polling caches
# (`REGISTRY_READ_S` cadence) and bounded negative cache for CLI `(address, pid)`
# pairs where ConversationService returns 404.
_antigravity_conversations = Slot()
_antigravity_summaries = Slot()
_antigravity_no_conversation_service: set[tuple[str, int]] = set()


def antigravity_app_endpoint() -> dict | None:
    """The live Antigravity Desktop App endpoint written by Leaf's sidecar
    (`sidecars/leaf/state.mjs`), or None if absent or its LS process has exited."""
    record = ANTIGRAVITY_APP_ENDPOINT.read(state_home() / "antigravity-app.json")
    if record is None or not pid_alive(record["pid"]):
        return None
    return record


def _session_app_endpoint(session_id: str, pid: int | None = None) -> dict | None:
    """The live Desktop App endpoint when its LS PID matches `pid`, or
    `session_id`'s recorded lifetime PID when `pid` is None."""
    app = antigravity_app_endpoint()
    if app is None:
        return None
    if pid is None:
        session = session_record(session_id)
        lifetime = session.get("lifetime") if isinstance(session, dict) else None
        recorded = lifetime.get("pid") if isinstance(lifetime, dict) else None
        pid = recorded if isinstance(recorded, int) else None
    return app if pid == app["pid"] else None


def antigravity_endpoint(session_id: str) -> dict | None:
    """The live Antigravity Language Server endpoint for `session_id`,
    or None if absent or its process has exited.

    Prefers the session's own endpoint record when its environment supplied
    `ANTIGRAVITY_LS_ADDRESS` (`agy` CLI or unsandboxed shell). Otherwise
    resolves live from `antigravity-app.json` when the sidecar's language
    server PID matches the session's recorded lifetime PID, so sidecar restarts
    that rotate the sidecar CSRF token take effect immediately."""
    record = ANTIGRAVITY_ENDPOINT.read(session_file(session_id, "antigravity"))
    if record is not None and pid_alive(record["pid"]):
        return record
    return _session_app_endpoint(session_id)


def antigravity_agentapi_command(endpoint: dict) -> list[str] | None:
    """The command prefix that invokes Antigravity's `agentapi` subcommand."""
    import shutil

    exe = endpoint.get("exe")
    if isinstance(exe, str) and exe and os.access(exe, os.X_OK):
        return [exe, "agentapi"]
    if agy := shutil.which("agy"):
        return [agy, "agentapi"]
    return None


def antigravity_conversation(session_id: str) -> dict | None:
    """Read `session_id` from `product.v1.ConversationService/GetConversation`,
    cached per `REGISTRY_READ_S` bucket across all sessions in the process.
    Returns None on `agy` CLI (unimplemented 404), missing conversation, or
    network error."""
    endpoint = antigravity_endpoint(session_id)
    if endpoint is None:
        return None
    key = (endpoint["address"], endpoint["pid"])
    if key in _antigravity_no_conversation_service:
        return None
    bucket = time.monotonic() // REGISTRY_READ_S
    entries = _antigravity_conversations.get(bucket, dict)
    return once(
        entries,
        (session_id, key, endpoint["token"]),
        lambda: _fetch_antigravity_conversation(session_id, endpoint),
    )


def _fetch_antigravity_conversation(session_id: str, endpoint: dict) -> dict | None:
    import urllib.error
    import urllib.request

    address = endpoint["address"]
    headers = {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
    }
    if endpoint["token"]:
        headers["x-antigravity-csrf-token"] = endpoint["token"]
    request = urllib.request.Request(
        f"http://{address}/product.v1.ConversationService/GetConversation",
        data=json.dumps({"conversationId": session_id}).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    # Bypass HTTP_PROXY/http_proxy so local CSRF tokens never leave loopback.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=1.5) as response:
            parsed = json.loads(response.read().decode("utf-8"))
            return parsed if isinstance(parsed, dict) else None
    except urllib.error.HTTPError as error:
        with error:
            if error.code == 404:
                # Connect maps both UNIMPLEMENTED (`agy` CLI) and per-conversation
                # NOT_FOUND (`{"code": "not_found", ...}` on Desktop App) to HTTP 404.
                # Only cache the LS address as lacking ConversationService when the
                # procedure itself is missing, never when a single conversation is.
                try:
                    body = json.loads(error.read().decode("utf-8", errors="replace"))
                except (OSError, ValueError):
                    body = None
                if not (isinstance(body, dict) and body.get("code") == "not_found"):
                    if len(_antigravity_no_conversation_service) >= 64:
                        _antigravity_no_conversation_service.clear()
                    _antigravity_no_conversation_service.add((address, endpoint["pid"]))
        return None
    except (OSError, ValueError):
        return None


def _summary_instant(value: object) -> str | None:
    """Normalize Antigravity SQLite's `last_modified_time`
    (`YYYY-MM-DD HH:MM:SS+00:00`) to RFC 3339, dropping Go's zero `time.Time`
    (`0001-01-01`)."""
    if not isinstance(value, str) or not value:
        return None
    normalized = (
        value.replace(" ", "T", 1) if " " in value and "T" not in value else value
    )
    parsed = aware_instant(normalized)
    if parsed is None or parsed.year <= 1:
        return None
    return normalized


def antigravity_summary(session_id: str) -> dict | None:
    """Read `session_id`'s row from `<app_data>/conversation_summaries.db`,
    cached per `REGISTRY_READ_S` bucket across all sessions in the process.
    Returns None when the session has no live endpoint with `app_data`, when
    the summary database or row is absent, or on read error."""
    endpoint = antigravity_endpoint(session_id)
    if endpoint is None:
        return None
    app_data = endpoint.get("app_data")
    if not isinstance(app_data, str) or not app_data:
        return None
    bucket = time.monotonic() // REGISTRY_READ_S
    entries = _antigravity_summaries.get(bucket, dict)
    return once(
        entries,
        (session_id, app_data),
        lambda: _read_antigravity_summary(session_id, app_data),
    )


def _read_antigravity_summary(session_id: str, app_data: str) -> dict | None:
    import contextlib
    import sqlite3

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


# Process-exit drain so short-lived CLI hooks still observe loopback RPC failures
# after releasing `PageTransaction`, bounded by the hook's own budget.
_WAKE_DRAIN_S = 5.0
_wake_threads: set = set()
_wake_drain_registered = False


def _drain_wake_threads() -> None:
    deadline = time.monotonic() + _WAKE_DRAIN_S
    for thread in list(_wake_threads):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        thread.join(timeout=remaining)


def antigravity_send_message(
    session_id: str,
    text: str,
    *,
    title: str = "Leaf: new input",
    on_failure: Callable[[int, str], None] | None = None,
) -> bool:
    """Wake or message `session_id` via `agentapi send-message`, returning True once
    the detached sender starts.

    Started without awaiting (as `resume_claude_code_job` does): the nudge runs
    under the page's exclusive `events.jsonl` lock, and the turn it wakes takes
    that same lock in its `PreInvocation` hook. When `on_failure` is given, a
    daemon thread waits for the child's exit (`proc.communicate()`, with no kill
    timeout so a slow-but-succeeding send is never aborted into a double-wake)
    and invokes `on_failure(returncode, stderr_tail)` on non-zero exit so callers
    can log the failure and advance the claim's wake backoff state; an `atexit` drain lets
    short-lived CLI hooks observe the loopback RPC after releasing the page lock."""
    import atexit
    import subprocess
    import threading

    global _wake_drain_registered

    endpoint = antigravity_endpoint(session_id)
    if endpoint is None:
        return False
    command = antigravity_agentapi_command(endpoint)
    if command is None:
        return False
    env = {
        **os.environ,
        "ANTIGRAVITY_LS_ADDRESS": endpoint["address"],
        "ANTIGRAVITY_CSRF_TOKEN": endpoint["token"],
    }
    try:
        proc = subprocess.Popen(
            [*command, "send-message", "--title", title, session_id, text],
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE if on_failure is not None else subprocess.DEVNULL,
            start_new_session=True,
        )
    except OSError:
        return False
    if on_failure is not None:
        if not _wake_drain_registered:
            atexit.register(_drain_wake_threads)
            _wake_drain_registered = True

        def _watch() -> None:
            try:
                _, raw_err = proc.communicate()
                code = proc.returncode
                if code != 0:
                    detail = (
                        raw_err.decode("utf-8", errors="replace").strip()[-500:]
                        if isinstance(raw_err, bytes)
                        else str(raw_err or "").strip()[-500:]
                    )
                    on_failure(code, detail)
            except Exception:
                return
            finally:
                _wake_threads.discard(watcher)

        watcher = threading.Thread(target=_watch, daemon=True)
        _wake_threads.add(watcher)
        watcher.start()
    return True
