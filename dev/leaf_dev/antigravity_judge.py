"""Configure and run isolated Antigravity (`agy`) Promptfoo grading providers.

Used for both text `llm-rubric` grading (no tools while inline; read-only prompt
spill file when oversized) and static screenshot `agent-rubric` grading (read-only
access to the run's screenshot tree under `private_program`).
`antigravity_judge.mjs` owns the Promptfoo provider adapter; this module builds
its config and executes each grading call in a disposable isolated home with a
`PreToolUse` gate denying every tool except `read_file` under allowed directories.
"""

from __future__ import annotations

import json
import shlex
import sys
import tempfile
from pathlib import Path

from leaf_dev.arms import JUDGE_MODELS
from leaf_dev.eval_antigravity import run_antigravity_stream
from leaf_dev.sandbox import child_home
from leaf_dev.traces import read_trace, trace_result

JUDGE_TIMEOUT = 15 * 60
# `agy` truncates a single user message near 190 KiB; spill larger prompts into
# a single read-only file that `read_file` pages through via `ByteOffset`.
INLINE_PROMPT_BYTES = 150_000


def antigravity_judge(
    screenshots: Path | None,
    *,
    model: str | None = None,
    output_schema: dict | None = None,
) -> dict:
    """Promptfoo provider config for an isolated Antigravity rubric judge."""
    return {
        "id": Path(__file__).with_suffix(".mjs").as_uri(),
        "config": {
            "model": model or JUDGE_MODELS["antigravity"],
            "screenshots": str(screenshots) if screenshots is not None else None,
            "output_schema": output_schema,
            "pythonExecutable": sys.executable,
        },
    }


def _stage_prompt(prompt: str, work: Path) -> tuple[str, Path | None]:
    """Keep normal prompts inline; spill oversized prompts to a read-only file."""
    if len(prompt.encode("utf-8")) <= INLINE_PROMPT_BYTES:
        return prompt, None
    prompt_dir = work / "prompt"
    prompt_dir.mkdir()
    prompt_path = (prompt_dir / "prompt.txt").resolve()
    prompt_path.write_text(prompt, encoding="utf-8")
    pointer = (
        "The grading prompt is too long to send inline. Read "
        f"`{prompt_path}` to its end, paging it by `ByteOffset` "
        "(each read returns at most 46,080 bytes, so once the first read gives its "
        "size you can request the remaining pages in parallel), "
        "and follow it as if it had been sent here."
    )
    return pointer, prompt_dir


def _judge_settings(read_dirs: list[Path]) -> dict:
    deny = [
        "command(*)",
        "write_file(*)",
        "read_url(*)",
        "execute_url(*)",
        "mcp(*)",
    ]
    allow = [f"read_file({directory.resolve()})" for directory in read_dirs]
    if not allow:
        deny.append("read_file(*)")
    return {
        "agentMode": "",
        "permissions": {"deny": deny, **({"allow": allow} if allow else {})},
    }


def _write_tool_gate(work: Path, read_dirs: list[Path]) -> None:
    """Install a `PreToolUse` hook allowing only `read_file` inside `read_dirs`
    (plus `finish`, which `agy --json-schema` uses to return structured output).

    `agy`'s `permissions.deny` schema omits tools such as `search_web` and
    ignores unknown rules. Writing a hook under the disposable home blocks
    every unlisted tool (including subagents and web search) and keeps
    `read_file` inside the resolved directories.
    """
    config_dir = child_home(work) / ".gemini" / "config"
    config_dir.mkdir(parents=True, exist_ok=True)
    allowed = [str(directory.resolve()) for directory in read_dirs]
    gate = config_dir / "tool-gate.py"
    gate.write_text(
        "import json, sys\n"
        "from pathlib import Path\n"
        f"allowed = {allowed!r}\n"
        "try:\n"
        "    tc = (json.load(sys.stdin) or {}).get('toolCall') or {}\n"
        "    name = tc.get('name')\n"
        "    ok = name == 'finish' or (\n"
        "        name == 'read_file'\n"
        "        and any(\n"
        "            Path((tc.get('args') or {}).get('Path')).resolve().is_relative_to(d)\n"
        "            for d in allowed\n"
        "        )\n"
        "    )\n"
        "    decision = 'allow' if ok else 'deny'\n"
        "    reason = 'ok' if ok else f'{name} is disabled'\n"
        "except Exception as exc:\n"
        "    decision, reason = 'deny', str(exc)\n"
        "print(json.dumps({'decision': decision, 'reason': reason}))\n",
        encoding="utf-8",
    )
    command = shlex.join([sys.executable, str(gate)])
    (config_dir / "hooks.json").write_text(
        json.dumps(
            {
                "judge-gate": {
                    "PreToolUse": [
                        {
                            "matcher": ".*",
                            "hooks": [{"type": "command", "command": command}],
                        }
                    ]
                }
            }
        ),
        encoding="utf-8",
    )


def run_judge(prompt: str, config: dict) -> dict:
    """Run one isolated `agy` grading turn and return a Promptfoo provider result."""
    screenshots = Path(config["screenshots"]) if config.get("screenshots") else None
    schema = config.get("output_schema")
    model = config["model"]
    with tempfile.TemporaryDirectory(prefix="leaf-agy-judge-") as root_name:
        root = Path(root_name)
        work = root / "work"
        work.mkdir()
        out, err = root / "stream.jsonl", root / "err.txt"
        effective_prompt, prompt_dir = _stage_prompt(prompt, work)
        read_dirs = [d for d in (screenshots, prompt_dir) if d is not None]
        _write_tool_gate(work, read_dirs)
        turn = run_antigravity_stream(
            work,
            effective_prompt,
            model=model,
            out=out,
            err=err,
            extra_args=(
                "--disable-slash-commands",
                "--settings",
                json.dumps(_judge_settings(read_dirs)),
                *(("--json-schema", json.dumps(schema)) if schema else ()),
            ),
            dirs=(screenshots.resolve(),) if screenshots else (),
            limit=JUDGE_TIMEOUT,
        )
        if turn.timed_out:
            return {"error": f"Antigravity judge timed out after {JUDGE_TIMEOUT}s"}
        result = trace_result(read_trace(out))
        stderr = err.read_text()
    if not result or result["is_error"]:
        detail = (
            result.get("error")
            or stderr.strip()
            or f"agy exited {turn.returncode} without a result"
        )
        return {"error": f"Antigravity judge failed: {detail}"}
    structured = result.get("structured_output")
    output = (
        json.dumps(structured)
        if structured is not None
        else str(result.get("result") or "")
    )
    token_usage = {}
    if usage := result.get("usage"):
        cached = usage["cache_read_input_tokens"]
        prompt_tokens = usage["input_tokens"] + cached
        completion_tokens = usage["output_tokens"]
        token_usage = {
            "prompt": prompt_tokens,
            "completion": completion_tokens,
            "cached": cached,
            "total": prompt_tokens + completion_tokens,
        }
    return {
        "output": output,
        **({"tokenUsage": token_usage} if token_usage else {}),
        "metadata": {
            "harness": "antigravity",
            "model": model,
            "conversation_id": result["session_id"] or None,
        },
    }


if __name__ == "__main__":
    print(json.dumps(run_judge(sys.stdin.read(), json.loads(sys.argv[1]))))
