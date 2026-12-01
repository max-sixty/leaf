"""Pi inference provider: tool-free completions through the claimant session's
own model client (`completions`), on the session's active model with thinking
off."""

import time
from collections.abc import Callable
from pathlib import Path

from leaf.agents.inference import base


def pi_generator(session_id: str) -> Callable[..., dict]:
    """Ask for structured JSON through the Pi session `session_id`, on its
    active model, credentials and provider: a completion Leaf's Pi extension
    makes (`hooks/pi.ts`, `completions`), with no tools, history or system
    prompt beyond the one given.

    Told the schema in the system prompt (`base.answering`), Pi's model answers
    with JSON matching it across widget-style requests and thread titles."""

    def generate(
        request: str,
        page_dir: Path,
        *,
        schema: dict,
        instructions: str,
    ) -> dict:
        started = time.monotonic()
        reply = base.ask_completion(
            session_id,
            {
                "system": base.answering(instructions, schema),
                "prompt": request,
            },
        )
        usage = reply["usage"]
        return {
            "value": base.answered(reply["text"], schema, "Pi"),
            "model": reply["model"],
            "durationMs": round((time.monotonic() - started) * 1000),
            # The model call's share of `durationMs`, as the extension timed it;
            # the rest is the relay through the session's pages follower and the
            # extension.
            "apiDurationMs": reply["elapsed_ms"],
            "usage": {
                # Pi counts cached input apart; the other harnesses count it in.
                "inputTokens": usage["input"]
                + usage["cacheRead"]
                + usage["cacheWrite"],
                "outputTokens": usage["output"],
            },
            # Pi prices each answer from its model catalog.
            "costUsd": usage["cost"]["total"],
        }

    return generate
