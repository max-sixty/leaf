"""How Leaf writes a JSON value into text a model reads. Data, such as a delivery or the
schema of an answer, goes in a fenced block (`json_block`). A value that a sentence
quotes stays inline (`json_value`). JSON that a program reads, such as a command's
output, a record or a wire message, uses neither.

The maintainer chose a block indented one space. The fence sets the value apart from the
instructions around it, and the indent shows its nesting. Compact JSON would fit more
deliveries within a hook's context limit (`Harness.fits_hook_context`), but it reads as
one more line of prose. A wider indent costs bytes on every line against that limit and
shows no more of the structure.

The maintainer also asked for a blank line before every code block in Leaf's prompts.
The text that holds the block writes that line, so a block never opens with one.
"""

import json
from typing import Any

_OPENING = "```json\n"
_CLOSING = "\n```"


def json_value(value: object) -> str:
    return json.dumps(value, ensure_ascii=False)


def json_block(value: object) -> str:
    return f"{_OPENING}{json.dumps(value, ensure_ascii=False, indent=1)}{_CLOSING}"


def read_json_block(text: str) -> tuple[Any, str]:
    """The value of the block that opens `text`, and the lines after its closing fence.
    Raises ValueError where `text` doesn't open with a whole block, as when it was cut
    short."""
    if not text.startswith(_OPENING):
        raise ValueError("the text opens with no JSON block")
    value, end = json.JSONDecoder().raw_decode(text, len(_OPENING))
    if not text.startswith(_CLOSING, end):
        raise ValueError("the JSON block has no closing fence")
    return value, text[end + len(_CLOSING) :].removeprefix("\n")
