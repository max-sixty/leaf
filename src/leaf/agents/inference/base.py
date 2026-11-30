"""Shared contract and helpers for tool-free, schema-constrained inference.

None of the providers loads the agent's conversation. The host fixes the model;
callers supply input, instructions and a required JSON Schema. Results contain
value, model, usage and duration metadata. This layer neither retries requests nor
collects or persists page data; callers own those policies.

Providers validate responses against the schema with `answered`; those that take no
native answer schema carry the schema in the system prompt (`answering`). An answer
that is not JSON matching the schema fails the request as any other failure does.
"""

import json

from leaf.base.json_block import json_block
from leaf.source.registry.schema import json_validator

TIMEOUT = 60


class RateLimited(RuntimeError):
    """The provider refused the request for rate limits (HTTP 429)."""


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
