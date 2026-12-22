"""Antigravity inference provider: `agy` runs one request as an agent with no tools, in
a scratch directory of its own, on the user's existing Antigravity login."""

import json
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from leaf.agents.inference import base
from leaf.base.harness import scrubbed_environment

# Fast, low-effort model available across every Antigravity plan (Free through
# Enterprise), named by the CLI slug `agy models` lists.
ANTIGRAVITY_MODEL = "gemini-helium-low"
# The agent a request runs as, defined in the directory `agy` starts in. `tools` is all
# an agent may use, and without the default components `agy` also leaves out its own
# tools and the prompt that describes them. The file's body is the system prompt.
AGENT = "leaf-inference"
AGENT_HEAD = f"""\
---
name: {AGENT}
description: Answers one request as JSON.
tools: []
excludeDefaultComponents: true
subagent: false
---
"""
# The first `agy` that reads every field above and refuses to start without the agent.
AGENT_SINCE = (1, 3, 4)
_STDERR_HEAD = 180
_STDERR_TAIL = 120


def _stderr_detail(stderr: str) -> str:
    """Keep the opening error line and trailing detail when `agy` prints a long
    diagnostic (such as the full model list after an invalid model error)."""
    text = stderr.strip()
    if len(text) <= _STDERR_HEAD + _STDERR_TAIL:
        return text
    return f"{text[:_STDERR_HEAD]} … {text[-_STDERR_TAIL:]}"


def antigravity_generate(
    request: str,
    page_dir: Path,
    *,
    schema: dict,
    instructions: str,
) -> dict:
    """Ask Antigravity CLI (`agy`) for one JSON answer on the user's existing Antigravity
    login, as an agent with no tools (`AGENT_HEAD`). It runs in a temporary directory
    holding only that agent, so workspace hooks and project instructions do not run on
    it, and takes the request on stdin, which keeps the request out of the process list.
    The schema goes in the system prompt, since with `--json-schema` this agent gave no
    structured answer (agy 1.5.25). An `agy` older than `AGENT_SINCE` is asked nothing."""
    executable = shutil.which("agy")
    if executable is None:
        raise FileNotFoundError("no `agy` on PATH")
    started = time.monotonic()
    installed = subprocess.run(
        [executable, "--version"],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=base.TIMEOUT,
        check=True,
    ).stdout.strip()
    if tuple(map(int, installed.split("."))) < AGENT_SINCE:
        needed = ".".join(map(str, AGENT_SINCE))
        raise RuntimeError(f"needs agy {needed} or later; this is {installed}")
    with tempfile.TemporaryDirectory(prefix="leaf-agy-infer-") as scratch:
        agent = Path(scratch, ".agents", "agents", AGENT, "agent.md")
        agent.parent.mkdir(parents=True)
        agent.write_text(
            AGENT_HEAD + base.answering(instructions, schema), encoding="utf-8"
        )
        try:
            completed = subprocess.run(
                [
                    executable,
                    "--agent",
                    AGENT,
                    "--model",
                    ANTIGRAVITY_MODEL,
                    "--disable-slash-commands",
                    "--output-format",
                    "json",
                ],
                cwd=scratch,
                env=scrubbed_environment(),
                input=request,
                capture_output=True,
                text=True,
                timeout=base.TIMEOUT,
                check=False,
            )
        except subprocess.TimeoutExpired:
            raise TimeoutError(
                f"no structured answer within {base.TIMEOUT} s"
            ) from None
    raw = completed.stdout.strip()
    if not raw:
        detail = _stderr_detail(completed.stderr)
        if "429" in completed.stderr or "RESOURCE_EXHAUSTED" in completed.stderr:
            raise base.RateLimited(detail)
        raise RuntimeError(
            f"agy exited {completed.returncode} without an answer: {detail}"
        )
    try:
        envelope = json.loads(raw)
    except json.JSONDecodeError as error:
        raise ValueError(f"Antigravity output is not JSON ({error.msg})") from None
    if completed.returncode != 0 or envelope.get("status") != "SUCCESS":
        detail = str(envelope.get("error") or _stderr_detail(completed.stderr))
        if (
            "429" in detail
            or "RESOURCE_EXHAUSTED" in detail
            or "429" in completed.stderr
            or "RESOURCE_EXHAUSTED" in completed.stderr
        ):
            raise base.RateLimited(detail)
        raise RuntimeError(f"Antigravity inference failed: {detail}")
    usage = envelope.get("usage") or {}
    return {
        "value": base.answered(
            str(envelope.get("response") or ""), schema, "Antigravity"
        ),
        "model": ANTIGRAVITY_MODEL,
        "durationMs": round((time.monotonic() - started) * 1000),
        "usage": {
            name: int(usage[key]) if usage.get(key) is not None else None
            for name, key in (
                ("inputTokens", "input_tokens"),
                ("outputTokens", "output_tokens"),
            )
        },
    }
