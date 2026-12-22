"""The contract between Leaf's Python and the code that runs model calls for it in the
user's session: Claude Code's hooks module (`hooks/claude-code.ts`) and Pi's extension
(`hooks/pi.ts`). Python decides each call and writes it as an instruction. The module or
extension runs the instruction and reports what came of it, and Python decides what
happens next. Pi runs completions only.

A light fork answers from the conversation in a request or two and can call no tool,
which suits a question the conversation settles. A spawn fork runs in the background as
the agent would, with the session's tools and permissions, which suits work such as
repairing a page.

An instruction holds:

- `id`, unique in the session. The module runs each id once, however often it is listed.
- `do`, what to run (below).
- `request`, passed to that call unchanged.
- `basis`, handed back unchanged with every report. Its `kind` names the step that takes
  the result (`hooks.cmd_fork`). A newer Leaf can receive a basis that an older one
  wrote, so a change to a basis's shape changes this contract.

| `do` | the module runs `request` through | its report adds |
| --- | --- | --- |
| `report` | nothing | nothing more |
| `light-fork` | `$.model.fork` (`light_fork`) | `answer`, or why there is none (`failed`); `usage`, `elapsed_ms` and what it resent of the main thread's conversation (`resent`) |
| `spawn-fork` | `$.agent.spawn` with `subagentType: "fork"` (`spawn_fork`), only in the permission modes that keep the fork's calls from asking the user (`UNASKED_MODES` in `hooks/claude-code.ts`) | once the fork ends, `answer`, its final text, or `failed`; `usage`, `elapsed_ms` |
| `complete` | `$.model.complete` (Claude Code) or `ctx.modelRegistry.streamSimple` (Pi), on the session's model client | `text` (and `model` on Pi), or `failed` with an API error's `status` and `error`; `usage`, `elapsed_ms` |

A report is a run of `leaf hook --fork` (`hooks.cmd_fork`). Its payload carries
`running`, the calls the main thread is running, each `{"tool", "input"}`, and one of
two things:

- `turn_end`, sent when a main-loop turn that the model answered ends. The module
  reports one turn end at a time, and finishes the instructions in Python's reply, with
  their reports, before it reports the next. Turns that end meanwhile share that next
  report.
- the instruction's id (`done`), its `do` and `basis`, and what came of it.

Python's reply may list instructions to run next (`do`) and a line for the debug log
(`log`). The pages follower lists instructions too (`hooks.cmd_pages`), such as a
completion that a page server wants.

When the step that takes a result fails, Claude Code's module reports the instruction
once more, with `failed` and `step_failed`, so that whatever waits on it moves on. Some
steps, such as the turn-end check's `written`, still do work when a call failed. On a
`step_failed` report such a step applies nothing, since its first run may have applied
part of the result.

The maintainer chose that the module only carry instructions, rather than run each kind
of fork's steps itself. Claude Code keeps the module it loaded while the Python it
reports to can change, so the module may be the older of the two. A change to what Leaf
forks for, asks or does with an answer then needs only the Python. The module changes
only for a call or an event that Leaf starts to use, and an instruction whose `do` it
doesn't know comes back `failed`.

How the agent hears what a call did is in `agent_queue.py`.
"""

import json

from leaf.base.schema import SKILL_FILE

# Words an answer gives: a string holding more than whitespace (`read_answer`).
WORDS = {"type": "string", "minLength": 1, "pattern": r"\S"}
# The skill's references. A call that follows the agent's guidance quotes paragraphs
# from them (`reference_paragraph`).
REFERENCES = SKILL_FILE.parent / "references"


def light_fork(instruction: str, prompt: str, basis: dict) -> dict:
    """The instruction to fork the conversation lightly with `prompt`, whose report
    comes back with `basis`.

    Every light fork thinks at the session's effort. A fork at another effort reads
    the conversation from the cache only where Claude Code's per-message effort
    reaches the model. Elsewhere it writes the conversation to the cache again, as on
    Vertex, through a proxy that rewrites mid-conversation system messages, or with
    `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`. Rejected: learning from each fork's
    usage which backends carry the effort to the model, which needs a stored answer
    per backend and a regular recheck.

    Where an answer loses its use with time, the prompt instead tells the fork to
    answer straight away without thinking it over, which scored as well as `low` effort
    on the eval cases. The line fork's prompt does, since its line is dropped once the
    session speaks in the thread, and so does the turn-end check's, since its asks
    are dropped once another turn opens."""
    # TODO: fork at `low` effort again (`"effort": "low"` in the request) once Claude
    # Code carries a change of effort per message on every backend it serves, with no
    # environment variable to set (`ModelForkRequest.effort`).
    return {
        "id": instruction,
        "do": "light-fork",
        "request": {"prompt": prompt},
        "basis": basis,
    }


def complete(instruction: str, request: dict, basis: dict) -> dict:
    """The instruction to make the completion `request`, whose report comes back with
    `basis`."""
    return {"id": instruction, "do": "complete", "request": request, "basis": basis}


def spawn_fork(instruction: str, prompt: str, basis: dict) -> dict:
    """The instruction to start a spawn fork with `prompt`, whose report comes back
    with `basis` once the fork ends."""
    return {
        "id": instruction,
        "do": "spawn-fork",
        "request": {"prompt": prompt},
        "basis": basis,
    }


def run_facts(payload: dict) -> dict:
    """What a page's diagnostics note of a call, from the module's report of it: its
    `usage`, its time (`elapsedMs`) and what a light fork resent of the main thread's
    conversation (`request`), each where the report gives it."""
    facts = {
        "usage": payload.get("usage"),
        "elapsedMs": payload.get("elapsed_ms"),
        "request": payload.get("resent"),
    }
    return {name: value for name, value in facts.items() if value is not None}


def read_answer(text: str, schema: dict) -> dict:
    """A call's reply as an answer `schema` takes, or `Refused` saying why not. A
    fenced or prefaced object is read from its first `{` to its last `}`."""
    from leaf.base.refusals import Refused
    from leaf.source.registry.schema import json_validator

    start, end = text.find("{"), text.rfind("}")
    if start < 0:
        raise Refused("the answer holds no JSON object")
    try:
        answer = json.loads(text[start : end + 1])
    except json.JSONDecodeError as error:
        raise Refused(f"the answer is not JSON ({error.msg})") from error
    errors = sorted(json_validator(schema).iter_errors(answer), key=str)
    if errors:
        raise Refused(f"the answer doesn't fit its schema: {errors[0].message}")
    return answer


def guidance(passages: tuple) -> list[str]:
    """The paragraphs of the agent's guidance that `passages` name, each by its
    reference's name and its opening words (`reference_paragraph`)."""
    return [reference_paragraph(*passage) for passage in passages]


def reference_paragraph(name: str, opening: str) -> str:
    """The paragraph of the skill's reference `name` that opens with `opening`, with
    any fenced example right after it. A call that follows the agent's guidance quotes
    it from here, so the guidance is written once."""
    text = (REFERENCES / name).read_text()
    start = text.find(f"\n\n{opening}") + 2
    if start < 2:
        raise ValueError(f"{name} has no paragraph opening {opening!r}")
    end = text.find("\n\n", start)
    while end >= 0 and text.startswith("```", end + 2):
        closed = text.find("\n```", text.find("\n", end + 2))
        end = text.find("\n\n", closed + 4)
    return text[start:] if end < 0 else text[start:end]
