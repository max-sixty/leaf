"""Isolated, resumable Codex sessions for the shared eval harness.

The native CLI installs the payload before App Server starts; the task then trusts
its hooks. App Server persists its thread under the child's home so a later phase
resumes that exact conversation.
Its complete notifications are retained beside the normalized eval trace. The
normalization exposes actual command execution, replies, hook output, subagent
activity, and turn starts and completions; it neither invents hooks nor acknowledges
a Leaf delivery itself. Subagent activity retains the native item, which describes
activity and identity, not the private brief.
"""

import json
import os
import threading
import time
from collections import deque
from contextlib import ExitStack
from pathlib import Path

from websockets.exceptions import ConnectionClosed

from leaf.agents.app_server import private_app_server
from leaf_dev.arms import MODELS, environment
from leaf_dev.codex_task import Task, queue_to_server, trust_plugin_hooks
from leaf_dev.sandbox import (
    authoring_sandbox_instructions,
    child_home,
    codex_home,
    codex_program,
    install_codex_plugin,
    parse_eval_options,
    private_program,
)
from leaf_dev.traces import now


def records_for(message: dict, session: str, final: str) -> list[dict]:
    """Normalize one observed notification at the evidence boundary."""
    method, params = message.get("method"), message.get("params") or {}
    if method == "turn/started":
        return [
            {
                "type": "turn_started",
                "session_id": session,
                "turn_id": params["turn"]["id"],
            }
        ]
    if method == "item/commandExecution/outputDelta":
        return [
            {
                "type": "tool_output",
                "tool_use_id": params["itemId"],
                "turn_id": params["turnId"],
                "output": params["delta"],
            }
        ]
    if method in {"item/started", "item/completed"}:
        item = params["item"]

        def call(name, arguments):
            block = {
                "type": "tool_use",
                "id": item["id"],
                "name": name,
                "input": arguments,
            }
            return [{"type": "assistant", "message": {"content": [block]}}]

        def result(content, failed=False):
            block = {
                "type": "tool_result",
                "tool_use_id": item["id"],
                "content": content,
                "is_error": item["status"] != "completed" or failed,
            }
            return [{"type": "user", "message": {"content": [block]}}]

        started = method == "item/started"
        match item["type"]:
            case "collabAgentToolCall":
                if started:
                    return call(
                        item["tool"],
                        {
                            "prompt": item.get("prompt"),
                            "receivers": item["receiverThreadIds"],
                        },
                    )
                return result(json.dumps(item["agentsStates"]))
            case "commandExecution":
                if started:
                    return call("Bash", {"command": item["command"]})
                return result(
                    item.get("aggregatedOutput") or "", failed=item.get("exitCode") != 0
                )
            case "mcpToolCall":
                if started:
                    return call(
                        f"mcp__{item['server']}__{item['tool']}", item["arguments"]
                    )
                # MCP content parts already have the shape of a Claude Code tool result.
                response = item.get("result")
                return result(
                    (response or {}).get("content")
                    or json.dumps(response or item.get("error"))
                )
            case "fileChange":
                if started:
                    return call("ApplyPatch", {"changes": item["changes"]})
                return result(json.dumps(item["changes"]))
        if started:
            return []
        match item["type"]:
            case "subAgentActivity":
                return [item]
            case "functionCallOutput":
                block = {
                    "type": "tool_result",
                    "tool_use_id": item["id"],
                    "tool_name": item["name"],
                    "content": item["output"],
                }
                return [{"type": "user", "message": {"content": [block]}}]
            case "userMessage":
                return [{"type": "user", "message": {"content": item["content"]}}]
            case "agentMessage":
                block = {"type": "text", "text": item["text"]}
                return [{"type": "assistant", "message": {"content": [block]}}]
    if method == "hook/completed":
        run = params["run"]
        return [
            {
                "type": "system",
                "subtype": "hook_response",
                "hook_event": run["eventName"],
                "hook_status": run["status"],
                "output": "\n".join(entry["text"] for entry in run["entries"]),
            }
        ]
    if method == "turn/completed":
        turn = params["turn"]
        return [
            {
                "type": "result",
                "session_id": session,
                "turn_id": turn["id"],
                "is_error": turn["status"] != "completed",
                "result": final,
                "error": turn.get("error"),
            }
        ]
    return []


_USAGE_KEYS = (
    "inputTokens",
    "cachedInputTokens",
    "cacheWriteInputTokens",
    "outputTokens",
)


class CodexChild:
    """A private App Server that remains reachable between user turns.

    `close` ends observation after an active turn completes; `limit` bounds the
    entire session, including its idle delivery waits. The production detached
    adapter may open further turns until the driver closes this session.

    Leaf's adapter queues its deliveries with `codex queue`, which the task's own
    `codex` sends to this session's server (`codex_task.queue_to_server`).
    """

    def __init__(
        self,
        cwd,
        prompt,
        *args,
        stderr,
        limit,
        timed_out,
        dirs=(),
        env=None,
        model=None,
    ):
        self.cwd, self.prompt = cwd, prompt
        self.stderr, self.timed_out = stderr, timed_out
        self.queue, self.outbox, self.closing = deque(), deque(), False
        self.final, self.model = "", model or MODELS["codex"]
        self.usage = None
        self.usage_baseline = None
        self.started_at = time.monotonic()
        self.deadline = threading.Timer(limit, self._give_up)
        self.options = parse_eval_options(args, harness="Codex")
        # Claude Code's `--json-schema`, which App Server takes as the turn's
        # `outputSchema`; the result then carries the answer as `structured_output`,
        # as Claude Code's does.
        schema = self.options.get("--json-schema")
        self.schema = json.loads(schema) if schema else None
        home = child_home(cwd)
        home.mkdir(mode=0o700, exist_ok=True)
        temporary = cwd / "tmp"
        temporary.mkdir(exist_ok=True)
        config_home = home / ".codex"
        self.native_sessions = config_home / "sessions"
        if not config_home.exists():
            codex_home(
                config_home,
                'model_reasoning_effort = "medium"\nweb_search = "disabled"\n[features]\nmemories = false\nmulti_agent = true\napps = false\n',
            )
        self.env = environment(
            HOME=str(home),
            CODEX_HOME=str(config_home),
            TMPDIR=str(temporary),
            TMPPREFIX=str(temporary / "zsh"),
            **(env or {}),
        )
        self.executable = codex_program()
        isolated = private_program(self.executable, home, cwd, *dirs)
        self.instructions = "\n\n".join(
            part
            for part in (
                self.options.get("--append-system-prompt"),
                authoring_sandbox_instructions(cwd)
                if isolated != self.executable
                else None,
            )
            if part
        )
        program = queue_to_server(home, str(isolated))
        self.env["PATH"] = f"{Path(program).parent}{os.pathsep}{self.env['PATH']}"
        self.server = private_app_server(program, env=self.env, cwd=str(cwd))

    def _hear(self, message):
        self.raw.write(json.dumps(message) + "\n")
        self.raw.flush()
        params = message.get("params") or {}
        session = getattr(getattr(self, "task", None), "thread", "")
        if session and not self.task.owns(message):
            return
        if message.get("method") == "turn/started":
            self.final = ""
            self.usage = None
            self.usage_baseline = None
            self.started_at = time.monotonic()
        elif message.get("method") == "thread/tokenUsage/updated":
            last = params["tokenUsage"]["last"]
            total = params["tokenUsage"]["total"]
            if self.usage_baseline is None:
                self.usage_baseline = {
                    key: (total.get(key) or 0) - (last.get(key) or 0)
                    for key in _USAGE_KEYS
                }
            self.usage = {
                key: (total.get(key) or 0) - self.usage_baseline[key]
                for key in _USAGE_KEYS
            }
        if message.get("method") == "item/completed":
            item = params["item"]
            if item["type"] == "agentMessage" and item.get("phase") == "final_answer":
                self.final = item["text"]
        for record in records_for(message, session, self.final):
            if record["type"] == "result":
                record["model"] = self.model
                record["num_turns"] = 1
                record["duration_ms"] = int((time.monotonic() - self.started_at) * 1000)
                if self.usage is not None:
                    total_in = max(0, self.usage["inputTokens"])
                    cached = min(max(0, self.usage["cachedInputTokens"]), total_in)
                    cache_write = min(
                        max(0, self.usage["cacheWriteInputTokens"]),
                        total_in - cached,
                    )
                    output_tokens = max(0, self.usage["outputTokens"])
                    record["usage"] = {
                        "input_tokens": total_in - cached - cache_write,
                        "cache_read_input_tokens": cached,
                        "cache_creation_input_tokens": cache_write,
                        "output_tokens": output_tokens,
                    }
                if self.schema is not None and not record["is_error"]:
                    record["structured_output"] = json.loads(self.final)
            self.queue.append({**record, "harness": "codex", "received_at": now()})

    def __enter__(self):
        self.resources = ExitStack()
        try:
            self.raw = self.resources.enter_context(
                self.stderr.with_suffix(".codex.jsonl").open("w")
            )
            payload = self.options.get("--plugin-dir")
            with self.stderr.open("w") as output:
                if payload:
                    installed = install_codex_plugin(
                        self.executable,
                        Path(payload),
                        cwd=self.cwd,
                        env=self.env,
                        output=output,
                    )
                    # Serve through the same install as the hooks. Starting the
                    # arm's launcher makes its adapter hand over to the hook's
                    # copy while the turn is trying to finish.
                    self.env["PATH"] = os.pathsep.join(
                        (str(installed / "bin"), self.env["PATH"])
                    )
            self.task = Task(self.resources.enter_context(self.server)[0], self._hear)
            self.resources.callback(self.task.socket.close)
            if payload:
                trust_plugin_hooks(self.task, self.cwd)
            params = {
                "cwd": str(self.cwd),
                "approvalPolicy": "never",
                "sandbox": "danger-full-access",
                "model": self.model,
            }
            if session := self.options.get("--resume"):
                params["threadId"] = session
            if self.instructions:
                params["developerInstructions"] = self.instructions
            self.task.thread = self.task.request(
                "thread/resume" if session else "thread/start", params
            )["thread"]["id"]
            self.task.say(self.prompt, self.schema)
            self.deadline.start()
            return self
        except BaseException:
            self.resources.close()
            raise

    def records(self):
        while True:
            while self.outbox:
                self.task.say(self.outbox.popleft())
            while self.queue:
                yield self.queue.popleft()
            if self.closing and not self.task.running:
                return
            try:
                self.task.receive(0.5)
            except ConnectionClosed:
                if self.closing:
                    return
                raise

    def send(self, text):
        """Send the user's next chat message as a turn of the same thread. The
        thread reading `records` owns the socket, so it starts the turn."""
        self.outbox.append(text)

    def close(self):
        self.closing = True

    def _give_up(self):
        self.timed_out.touch()
        self.closing = True
        self.task.socket.close()

    def __exit__(self, *exc):
        self.deadline.cancel()
        self.deadline.join()
        self.resources.__exit__(*exc)
