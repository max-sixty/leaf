"""Pi inference provider: print-mode runs on the user's configured model with
tools, extensions, hooks and context files disabled."""

import json
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from leaf.agents.inference import base
from leaf.base.harness import scrubbed_environment

# Pi: a print-mode run of the model the user configured, with no tools, and none of
# the extensions (Leaf's own among them, and every hook, since Pi's hooks are
# extensions), MCP servers, skills, prompt templates or context files the user
# installed. An empty appended prompt stands in for the APPEND_SYSTEM.md Pi would
# otherwise add. Offline skips the version check and catalog refresh a start makes.
# Thinking off is the least a model accepts: `minimal` on gpt-6.1-sol, which
# reasoned on no title.
PI_COMMAND = (
    "--print",
    "--mode",
    "json",
    "--no-session",
    "--no-tools",
    "--no-extensions",
    "--no-mcp",
    "--no-skills",
    "--no-prompt-templates",
    "--no-context-files",
    "--append-system-prompt",
    "",
    "--no-themes",
    "--offline",
    "--thinking",
    "off",
)


def pi_generate(
    request: str,
    page_dir: Path,
    *,
    schema: dict,
    instructions: str,
) -> dict:
    """Ask Pi's configured model for structured JSON through the `pi` on PATH, on
    the user's own login and Pi home, run in the page directory.

    The page server's environment is that of whichever Pi session started it, so the
    child is given none of that session's identity. The request goes on stdin and the
    system prompt in a file, out of the process table. The file also keeps the
    caller's instructions from naming one: Pi reads a `--system-prompt` that names an
    existing path as that file, and an empty one as its own coding-agent prompt.

    Told the schema that way, gpt-6.1-sol on Pi's `openai-codex` provider answered with
    JSON matching it across widget-style requests (a thread title, a classification,
    nullable fields in a list, no instructions, and a request for Markdown paragraphs
    among them) (Pi 1.0.4). Asked for thread titles, whose instructions say to reply
    with the title alone, it answered in the schema, to messages asking for a fix, a
    shell command, a poem, a sum, a bare "YES" or a plain-text answer.

    Pi exits some 3 s after it answers (Pi 1.0.4 on its `openai-codex` provider,
    where the model took 1–2 s), so the answer is read as Pi prints it, and the
    process is killed once it has, with no session to save."""
    executable = shutil.which("pi")
    if executable is None:
        raise FileNotFoundError("no `pi` on PATH")
    started = time.monotonic()
    with (
        tempfile.NamedTemporaryFile("w", encoding="utf-8") as system_prompt,
        tempfile.TemporaryFile("w+") as errors,
    ):
        system_prompt.write(base.answering(instructions, schema))
        system_prompt.flush()
        with subprocess.Popen(
            [executable, *PI_COMMAND, "--system-prompt", system_prompt.name],
            cwd=page_dir,
            env=scrubbed_environment(),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=errors,
            text=True,
        ) as process:
            assert process.stdin is not None and process.stdout is not None
            deadline = threading.Timer(base.TIMEOUT, process.kill)
            deadline.start()
            try:
                process.stdin.write(request)
                process.stdin.close()
                settled = next(
                    (
                        record
                        for record in map(json.loads, process.stdout)
                        # A run that failed and that Pi will retry ends first.
                        if record["type"] == "agent_end" and not record["willRetry"]
                    ),
                    None,
                )
            finally:
                deadline.cancel()
                process.kill()
                process.wait()
        if settled is None:
            if time.monotonic() - started >= base.TIMEOUT:
                raise TimeoutError(f"no structured answer within {base.TIMEOUT} s")
            errors.seek(0)
            raise RuntimeError(
                f"pi exited {process.returncode} without an answer: "
                f"{errors.read().strip()[-300:]}"
            )
    answer = settled["messages"][-1]
    if answer["role"] != "assistant" or answer["stopReason"] != "stop":
        raise RuntimeError(
            f"the inference run ended {answer.get('stopReason')}: "
            f"{answer.get('errorMessage')}"
        )
    text = "".join(part["text"] for part in answer["content"] if part["type"] == "text")
    usage = answer["usage"]
    return {
        "value": base.answered(text, schema, "Pi"),
        "model": f"{answer['provider']}/{answer['model']}",
        "durationMs": round((time.monotonic() - started) * 1000),
        "usage": {
            # Pi counts cached input apart; the other harnesses count it in.
            "inputTokens": usage["input"] + usage["cacheRead"] + usage["cacheWrite"],
            "outputTokens": usage["output"],
        },
        # Pi prices each answer from its model catalog.
        "costUsd": usage["cost"]["total"],
    }
