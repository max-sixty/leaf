"""Antigravity inference provider: `agy -p --json-schema` runs in an empty scratch
directory on the user's existing Antigravity login."""

import json
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from leaf.agents.inference import base
from leaf.base.harness import scrubbed_environment
from leaf.source.registry.schema import json_validator

# Fast, low-effort model available across every Antigravity plan (Free through
# Enterprise), named by the CLI slug `agy models` lists.
ANTIGRAVITY_MODEL = "gemini-4-hydrogen-low"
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
    """Ask Antigravity CLI (`agy -p --json-schema`) for structured JSON on the user's
    existing Antigravity login, run in an empty temporary directory so workspace hooks
    and project instructions do not run on it. `agy` CLI currently offers
    `--disable-slash-commands` without a separate tool-disabling flag and takes the
    prompt on `-p`."""
    executable = shutil.which("agy")
    if executable is None:
        raise FileNotFoundError("no `agy` on PATH")
    started = time.monotonic()
    prompt = "\n\n".join(filter(None, [instructions, request]))
    with tempfile.TemporaryDirectory(prefix="leaf-agy-infer-") as scratch:
        try:
            completed = subprocess.run(
                [
                    executable,
                    "--model",
                    ANTIGRAVITY_MODEL,
                    "--disable-slash-commands",
                    "--output-format",
                    "json",
                    "--json-schema",
                    json.dumps(schema),
                    "-p",
                    prompt,
                ],
                cwd=scratch,
                env=scrubbed_environment(),
                stdin=subprocess.DEVNULL,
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
    if "structured_output" in envelope and envelope["structured_output"] is not None:
        value = envelope["structured_output"]
        json_validator(schema).validate(value)
    else:
        value = base.answered(
            str(envelope.get("response") or ""), schema, "Antigravity"
        )
    usage = envelope.get("usage") or {}
    return {
        "value": value,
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
