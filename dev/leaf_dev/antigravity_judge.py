"""Configure and run isolated Antigravity (`agy`) Promptfoo grading providers.

Used for both text `llm-rubric` grading (no tools while inline; read-only prompt
spill file when oversized) and static screenshot `agent-rubric` grading (read-only
access to the run's screenshot tree under `private_program`).
`antigravity_judge.mjs` owns the Promptfoo provider adapter; this module builds
its config and executes each grading call in a disposable isolated home.
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

from leaf_dev.arms import JUDGE_MODELS, environment
from leaf_dev.sandbox import (
    antigravity_program,
    keychain_home,
    kill_process_group,
    private_program,
)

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
    return {"permissions": {"deny": deny, **({"allow": allow} if allow else {})}}


def run_judge(prompt: str, config: dict) -> dict:
    """Run one isolated `agy` grading turn and return a Promptfoo provider result."""
    screenshots = Path(config["screenshots"]) if config.get("screenshots") else None
    schema = config.get("output_schema")
    model = config["model"]
    executable = antigravity_program()
    with tempfile.TemporaryDirectory(prefix="leaf-agy-judge-") as root_name:
        root = Path(root_name)
        home = keychain_home(root / "home")
        work = root / "work"
        work.mkdir()
        tdir = work / "tmp"
        tdir.mkdir()
        effective_prompt, prompt_dir = _stage_prompt(prompt, work)
        read_dirs = [d for d in (screenshots, prompt_dir) if d is not None]
        owned = (work, *([screenshots] if screenshots is not None else ()))
        launcher = private_program(executable, home, *owned)
        command = [
            str(launcher),
            "--model",
            model,
            "--disable-slash-commands",
            "--settings",
            json.dumps(_judge_settings(read_dirs)),
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            *(("--add-dir", str(screenshots.resolve())) if screenshots else ()),
            *(("--json-schema", json.dumps(schema)) if schema else ()),
        ]
        env = environment(HOME=str(home), TMPDIR=str(tdir))
        message = (
            json.dumps({"event": "user", "message": {"content": effective_prompt}})
            + "\n"
        )
        proc = subprocess.Popen(
            command,
            cwd=work,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=True,
            text=True,
        )
        try:
            stdout, stderr = proc.communicate(input=message, timeout=JUDGE_TIMEOUT)
        except subprocess.TimeoutExpired:
            kill_process_group(proc)
            proc.wait()
            return {"error": f"Antigravity judge timed out after {JUDGE_TIMEOUT}s"}
    result_event = None
    for line in stdout.splitlines():
        if not line.strip():
            continue
        try:
            parsed = json.loads(line)
        except json.JSONDecodeError:
            continue
        if parsed.get("event") == "result":
            result_event = parsed.get("result")
    if result_event is None or result_event.get("status") != "SUCCESS":
        detail = (
            (result_event or {}).get("error")
            or stderr.strip()
            or f"agy exited {proc.returncode} without a result"
        )
        return {"error": f"Antigravity judge failed: {detail}"}
    structured = result_event.get("structured_output")
    output = (
        json.dumps(structured)
        if structured is not None
        else str(result_event.get("response") or "")
    )
    usage = result_event.get("usage") or {}
    token_usage = {}
    if usage.get("input_tokens") is not None:
        cached = int(usage.get("cache_read_tokens") or 0)
        prompt_tokens = int(usage["input_tokens"]) + cached
        completion_tokens = int(usage.get("output_tokens") or 0)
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
            "conversation_id": result_event.get("conversation_id"),
        },
    }


if __name__ == "__main__":
    print(json.dumps(run_judge(sys.stdin.read(), json.loads(sys.argv[1]))))
