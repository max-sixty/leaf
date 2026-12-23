"""Shared contract and helpers for schema-constrained inference.

A request wants one answer and no action. Claude Code and Pi send the model no tools.
Codex offers it a few whatever Leaf asks, so its provider runs the request on a
read-only thread (`codex`). Antigravity still offers its model one tool, which has
nothing to act on (`antigravity.AGENT_HEAD`).

None of the providers loads the agent's conversation. The host fixes the model;
callers supply input, instructions and a required JSON Schema. Results contain
value, model, usage and duration metadata. This layer neither retries requests nor
collects or persists page data; callers own those policies.

Providers validate responses against the schema with `answered`; those that take no
native answer schema carry the schema in the system prompt (`answering`). An answer
that is not JSON matching the schema fails the request as any other failure does.
"""

import json

from leaf.agents import completions
from leaf.base.json_block import json_block
from leaf.source.registry.schema import json_validator

TIMEOUT = 60


class RateLimited(RuntimeError):
    """The provider refused the request for rate limits (HTTP 429)."""


def ask_completion(session_id: str, request: dict) -> dict:
    """Ask `session_id`'s hooks module or extension for a completion (`completions.ask`),
    giving it the model budget inside `TIMEOUT`, and raise `RateLimited` on HTTP 429
    or `RuntimeError` when the reply holds no text."""
    reply = completions.ask(
        session_id,
        {
            **request,
            "timeoutMs": round((TIMEOUT - completions.GRACE_S) * 1000),
        },
        timeout=TIMEOUT,
    )
    if "text" not in reply:
        status = reply.get("status")
        error = reply.get("error")
        detail = (
            f" (HTTP {status}: {error})" if status else f": {error}" if error else ""
        )
        raise (RateLimited if status == 429 else RuntimeError)(
            f"the completion gave no answer: {reply.get('failed')}{detail}"
        )
    return reply


# What a model that takes no answer schema is told after the caller's instructions.
JSON_ANSWER = (
    "Answer with one JSON value and nothing else: no prose before or after it, and "
    "no Markdown code fence around it. The value must match this JSON Schema:"
)


def answering(instructions: str, schema: dict) -> str:
    """The system prompt of a model that takes no answer schema: the caller's
    instructions, then the schema its answer must match."""
    return "\n\n".join(filter(None, [instructions, JSON_ANSWER, json_block(schema)]))


def answered(text: str, schema: dict, host: str) -> object:
    """The JSON value `text` holds, checked against `schema`. Prose can echo the
    user's words, so it stays out of the error."""
    try:
        value = json.loads(text)
    except json.JSONDecodeError as error:
        raise ValueError(f"{host}'s answer is not JSON ({error.msg})") from None
    json_validator(schema).validate(value)
    return value
