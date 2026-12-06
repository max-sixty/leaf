"""What Leaf's Claude Code hooks module (`hooks/claude-code.ts`) and Pi extension
(`hooks/pi.ts`) run for Leaf, and what they report back of each. Leaf's Python
decides every model call the session makes for it, as instructions, and the
module or extension runs each and reports what it came to. Claude Code runs forks
of the conversation and completions; Pi runs completions only. A fork is light or a
spawn fork. A light fork answers from the conversation in a request or two and can
call no tool, which suits a question the conversation settles, such as the turn-end
check's. A spawn fork runs as the agent would, in the background with the session's
tools and permissions, for work that needs them, such as repairing a page. Claude
Code's module adds what it alone sees: the tool calls the main thread is running,
the main thread's last request, which a light fork resends, and the end of a
main-loop turn the model answered.

Leaf asks the session's model for these duties, and `hooks.cmd_fork` hands each
report to the step that takes it:

| duty | when Leaf asks it | call | module | what the agent hears back |
| --- | --- | --- | --- | --- |
| turn-end check | a main-loop turn the model answered ends while the session holds a page Leaf can read; turns that end while one runs report once after it | light fork | `turn_end_check.py` | each record it wrote, fix it made and finding, as a queued line |
| the asks' writer | the check's answer has asks, and its turn is still the current one | completion | `turn_end_check.py` (`writer`) | each ask it wrote, with the check's other lines; an ask Leaf couldn't post, with its message or notes and why, for the agent to ask; an ask whose question's thread awaits the agent's reply, a line to reply there; no asks where another turn opened before the writer answered |
| page repair | the check names a stale passage Leaf didn't fix, and its turn is still the current one; the module starts it only in a permission mode that asks the user nothing (`UNASKED_MODES`) | spawn fork | `turn_end_check.py` (`repair`), `page_repair.py` | as a queued line: the words it changed, with what it says it left undone; each finding as the check found it, with why, where it changed nothing; or the revision to compare the page with, where Leaf couldn't read its report |
| line fork | a round of the user's in a thread awaits the agent's working line, beside the round's delivery | light fork | `forks.py` | its line, a progress message the agent sees in the thread while it stands, until the agent's own answer supersedes it; nothing where the agent spoke in the thread first, when Leaf drops the line and notes it in the page's diagnostics |
| summary fork | at the line fork's moment, where Leaf suggests a range of a long thread to fold | light fork | `summary_fork.py` | the summary it wrote, or the range it couldn't fold, as a queued line; nothing where it folds nothing or a newer summary supersedes it |
| page-server completion | a page server asks for one, such as a new thread's title | completion | `completions.py` | nothing: the page server takes the reply |

How the agent hears what each call did, and when, is `agent_queue.py`'s rule. Each
duty reads its answer against its own schema (`read_answer`), and a duty that follows
the agent's guidance quotes it from the skill's references as the agent reads it
(`reference_paragraph`, `guidance`).

Claude Code keeps the module it loaded until it loads another copy or the module's
own code changes (`hooks/claude-code.ts`), while a session whose hooks run a checkout
Claude Code loads in place (`--plugin-dir`) runs each hook from that checkout as it
stands, so its module can be older than the Python the module reports to. The user chose that the module only carry instructions, over running
each kind of fork's steps itself, so a change to what Leaf forks for, to what it asks
of a call, or to what it does with an answer changes only the Python, and an older
module runs it as it runs any instruction. The module changes only for a call or an
event Leaf starts to use: it reports a main-loop turn's end only where the model
answered, so a fork at an interrupted turn would need it to report that end too. An
instruction whose `do` an older module doesn't know comes back
`failed` at once, which moves what waits on it on as any failure does, so nothing
checks that the two agree.

An instruction is an object: its `id`, unique among the session's instructions, since
the module runs each id once however often it is listed; `do`, what to run;
`request`, which the module passes to that call as it stands; and `basis`, which the
module hands back untouched with every report of it, and whose `kind` names the step
that takes the result. A basis can come back to a newer Leaf than wrote it, as when
the follower that listed it runs on under an older one, so a change to a basis's shape
is one to this contract.

| `do` | the module runs `request` through | its report adds |
| --- | --- | --- |
| `report` | nothing | nothing more |
| `light-fork` | `$.model.fork`, a light fork (`light_fork`) | `answer`, or why there is none (`failed`); `usage`, `elapsed_ms` and what it resent of the main thread's conversation (`resent`) |
| `spawn-fork` | `$.agent.spawn` with `subagentType: "fork"`, a spawn fork (`spawn_fork`), which the module reports once it ends; it starts none outside the permission modes that keep the fork's calls from asking the user (`UNASKED_MODES` in `hooks/claude-code.ts`) | `answer`, the fork's final text, or why there is none (`failed`); `usage`, `elapsed_ms` |
| `complete` | `$.model.complete` (Claude Code) or `ctx.modelRegistry.streamSimple` (Pi), on the session's model client | `text` (and `model` on Pi), or `failed` with an API error's `status` and `error`; `usage`, `elapsed_ms` |

A report is `leaf hook --fork` (`hooks.cmd_fork`), whose payload carries `running`,
the calls the main thread is running, each `{"tool", "input"}`, and either `turn_end`,
as a main-loop turn the model answered ends, or the instruction's `done` (its id),
`do` and `basis` with what came of it. The answer may list instructions to run next
(`do`) and a line for Claude Code's debug log (`log`); the module reads nothing else
of it. Where the step that takes an instruction's result fails, the module reports it
once more with `failed`, so whatever waits on it moves on. That report also carries
`step_failed`, which tells it from a failed call: a step that acts on a failed call,
as the turn-end check's writer step applies the fork's findings, applies nothing on
that report, since its first run may have applied part of the answer.
Turn ends report one at a time: the report, the instructions its answer lists and
their reports all finish before the next, and turns that end meanwhile report once
after. The pages follower lists instructions too (`hooks.cmd_pages`), the module's way
in for what the session's pages ask, such as a completion a page server wants or a
line fork for a round of the user's that awaits the agent's working line."""

import json

from leaf.base.schema import SKILL_FILE

# Words an answer gives: a string holding more than whitespace (`read_answer`).
WORDS = {"type": "string", "minLength": 1, "pattern": r"\S"}
# The skill's references, whose paragraphs a duty that follows the agent's guidance
# quotes (`reference_paragraph`).
REFERENCES = SKILL_FILE.parent / "references"


def light_fork(instruction: str, prompt: str, basis: dict) -> dict:
    """The instruction `instruction` to fork the conversation lightly with `prompt`,
    whose report comes back with `basis`.

    Every light fork thinks at the session's effort. The turn-end check's and the
    line fork's prompts ask it to answer straight away without thinking it over, as
    Claude Code's `$.model.fork` documentation suggests for a quick side job, since
    each answer is worth more the sooner it comes: the line fork's line goes in
    nowhere once the session's own words reach its thread, and a turn opened before
    the turn-end check answers drops its asks. The summary fork's prompt doesn't,
    since its summary comes second to the line. A fork at xhigh asked to answer straight away does as well as one
    at `low` on the turn-end and line-fork eval cases, and one at `low` writes lines
    as good as xhigh's while skipping the occasional line xhigh spends seconds
    thinking over (`notes/fork-replies.md`, "How well the fork judges").

    A fork at another effort reads the conversation from the cache only where Claude
    Code's per-message effort reaches the model; elsewhere, as on Vertex, through a
    proxy that rewrites mid-conversation system messages, or with
    `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`, it writes the conversation to the cache
    again from the session's first reply on. Learning that per backend from each
    fork's usage would cost a stored answer per backend, a rewrite to learn it and
    another to check it again each week."""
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
    """The instruction `instruction` to make the completion `request`, whose report
    comes back with `basis`."""
    return {"id": instruction, "do": "complete", "request": request, "basis": basis}


def spawn_fork(instruction: str, prompt: str, basis: dict) -> dict:
    """The instruction `instruction` to start a spawn fork with `prompt`, whose report,
    once the fork ends, comes back with `basis`."""
    return {
        "id": instruction,
        "do": "spawn-fork",
        "request": {"prompt": prompt},
        "basis": basis,
    }


def run_facts(payload: dict) -> dict:
    """What a page's diagnostics note of a fork's run, from the module's report of it
    (`light_fork`, `spawn_fork`): its `usage`, its time (`elapsedMs`) and what it
    resent of the main thread's conversation (`request`), each where the report gives
    it."""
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
    """The agent's guidance in `passages`, each a reference's name and the words
    that open one of its paragraphs, each paragraph as the agent reads it, with its
    example (`reference_paragraph`)."""
    return [reference_paragraph(*passage) for passage in passages]


def reference_paragraph(name: str, opening: str) -> str:
    """The paragraph of the skill's reference `name` that opens with `opening`, with
    any fenced example right after it, as the agent reads it, for a call that follows
    the agent's guidance."""
    text = (REFERENCES / name).read_text()
    start = text.find(f"\n\n{opening}") + 2
    if start < 2:
        raise ValueError(f"{name} has no paragraph opening {opening!r}")
    end = text.find("\n\n", start)
    while end >= 0 and text.startswith("```", end + 2):
        closed = text.find("\n```", text.find("\n", end + 2))
        end = text.find("\n\n", closed + 4)
    return text[start:] if end < 0 else text[start:end]
