"""Claude Code inference provider: tool-free completions through the claimant
session's own model client (`completions`).

Claude Code puts its identity block before the system prompt, and the session's
other plugins can hook the completion.
"""

import time
from collections.abc import Callable
from pathlib import Path

from leaf.agents import completions
from leaf.agents.inference import base

# The model Claude Code is asked on, whatever model the session runs. The request names
# no effort: Haiku writes a title without thinking it over, and thinking makes its
# titles slower without better results.
CLAUDE_CODE_MODEL = "haiku"
# The most one reply can hold, claude-haiku-5-5's limit and `$.model.complete`'s
# (Claude Code 2.1.322), so the time limit ends a long answer, such as a widget's
# code, rather than the default cap of 1024 tokens.
CLAUDE_CODE_MAX_TOKENS = 64_000


def claude_code_generator(session_id: str) -> Callable[..., dict]:
    """Ask for structured JSON through the Claude Code session `session_id`, on its
    own model client, credentials and provider: a completion Leaf's hooks module
    makes (`completions`), with no tools, history or system prompt beyond Claude
    Code's identity block and the one given.

    Told the schema in the system prompt (`base.answering`), Haiku answers a thread
    title with JSON matching it; asked for the title as plain text, it can preface it
    with its reasoning about the request (Claude Code 2.1.322)."""

    def generate(
        request: str,
        page_dir: Path,
        *,
        schema: dict,
        instructions: str,
    ) -> dict:
        started = time.monotonic()
        reply = completions.ask(
            session_id,
            {
                "model": CLAUDE_CODE_MODEL,
                "system": base.answering(instructions, schema),
                "prompt": request,
                "maxTokens": CLAUDE_CODE_MAX_TOKENS,
                "timeoutMs": round((base.TIMEOUT - completions.GRACE_S) * 1000),
            },
            timeout=base.TIMEOUT,
        )
        if "text" not in reply:
            status = reply.get("status")
            raise (base.RateLimited if status == 429 else RuntimeError)(
                f"the completion gave no answer: {reply.get('failed')}"
                + (f" (HTTP {status}: {reply.get('error')})" if status else "")
            )
        usage = reply["usage"]
        return {
            "value": base.answered(reply["text"], schema, "Claude Code"),
            "model": CLAUDE_CODE_MODEL,
            "durationMs": round((time.monotonic() - started) * 1000),
            # The model call's share of `durationMs`, as the module timed it; the
            # rest is the relay through the session's pages follower and the module.
            "apiDurationMs": reply["elapsed_ms"],
            "usage": {
                "inputTokens": usage["input_tokens"]
                + usage["cache_read_input_tokens"]
                + usage["cache_creation_input_tokens"],
                "outputTokens": usage["output_tokens"],
            },
        }

    return generate
