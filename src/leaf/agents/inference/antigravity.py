"""Antigravity inference provider: `agy` runs one request as an agent of Leaf's own, in
a scratch directory of its own, on the user's existing Antigravity login."""

import json
import re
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
# The agent a request runs as, defined in the directory `agy` starts in. It lists no
# tools and leaves out `agy`'s default ones, with the prompt that describes them. `agy`
# still offers `manage_task`, which manages the background tasks of its own conversation
# and which no documented field leaves out (agy 1.5.25). With nothing able to start a
# task, it has nothing to act on. The file's body is the system prompt.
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
# The first `agy` that refuses to start when it can't find the agent it is given, rather
# than running another.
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
    login, as the agent `AGENT_HEAD` defines. It runs in a temporary directory holding
    only that agent, so workspace hooks and project instructions do not run on it, and
    takes the request on stdin, which keeps the request out of the process list. The
    schema goes in the system prompt, since with `--json-schema` this agent gave no
    structured answer (agy 1.5.25). An `agy` that doesn't say it is `AGENT_SINCE` or later
    is sent no request."""
    executable = shutil.which("agy")
    if executable is None:
        raise FileNotFoundError("no `agy` on PATH")
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="leaf-agy-infer-") as scratch:

        def agy(*arguments: str, stdin: str = "") -> subprocess.CompletedProcess[str]:
            return subprocess.run(
                [executable, *arguments],
                cwd=scratch,
                env=scrubbed_environment(),
                input=stdin,
                capture_output=True,
                text=True,
                timeout=base.TIMEOUT,
                check=False,
            )

        agent = Path(scratch, ".agents", "agents", AGENT, "agent.md")
        agent.parent.mkdir(parents=True)
        agent.write_text(
            AGENT_HEAD + base.answering(instructions, schema), encoding="utf-8"
        )
        try:
            asked = agy("--version")
            said = asked.stdout.strip()
            version = re.match(r"(\d+)\.(\d+)\.(\d+)", said)
            if (
                asked.returncode != 0
                or version is None
                or tuple(map(int, version.groups())) < AGENT_SINCE
            ):
                needed = ".".join(map(str, AGENT_SINCE))
                raise RuntimeError(
                    f"needs agy {needed} or later; `agy --version` exited"
                    f" {asked.returncode} saying {said[:80]!r}"
                )
            completed = agy(
                "--agent",
                AGENT,
                "--model",
                ANTIGRAVITY_MODEL,
                "--disable-slash-commands",
                "--output-format",
                "json",
                stdin=request,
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
