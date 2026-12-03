"""What Leaf's Claude Code hooks module (`hooks/claude-code.ts`) and Pi extension
(`hooks/pi.ts`) run for Leaf, and what they report back of each. Leaf's Python
decides every model call the session makes for it, as instructions, and the
module or extension runs each and reports what it came to. Claude Code runs
conversation forks, completions and subagents; Pi runs completions only. Claude
Code's module adds what it alone sees: the tool calls the main thread is running,
the main thread's last request, which a fork resends, the start of each main-loop
turn, which ends what a subagent Leaf started may do, and the end of a main-loop
turn the model answered.

The user asked that the agent hear what every call Leaf runs did, at its next step and
as its own record, which it keeps or changes as it would one it wrote: what the
turn-end check wrote, fixed, repaired and left to the agent, and the summary fork's
summaries, reach it as queued lines (`clerk.queue`), and the line fork's line in its
thread's next delivery. None of them wakes the agent, even where it leaves the agent
work: the user chose that Leaf's upkeep of the page wait for the agent's next step.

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
`request`, which the module passes to that call as it stands; for `spawn`, `roots`,
the paths the agent may touch; and `basis`, which the
module hands back untouched with every report of it, and whose `kind` names the step
that takes the result. A basis can come back to a newer Leaf than wrote it, as when
the follower that listed it runs on under an older one, so a change to a basis's shape
is one to this contract.

| `do` | the module runs `request` through | its report adds |
| --- | --- | --- |
| `report` | nothing | nothing more |
| `fork` | `$.model.fork`, a fork of the conversation that can call no tool (`fork`) | `answer`, or why there is none (`failed`); `usage`, `elapsed_ms` and what it resent of the main thread's conversation (`resent`) |
| `complete` | `$.model.complete` (Claude Code) or `ctx.modelRegistry.streamSimple` (Pi), on the session's model client | `text` (and `model` on Pi), or `failed` with an API error's `status` and `error`; `usage`, `elapsed_ms` |
| `spawn` | `$.agent.spawn`, a background subagent of the type `subagentType` names, running in the directory `cwd`: a call of Read, Grep or Edit on a path that lands under one of `roots`, every link in it followed, runs without asking anyone, and any other call is denied. A main-loop turn that starts after the report or listing that gave the instruction has the module report the instruction at once, as `failed`: the agent isn't started where the turn came first, and every call it makes after is denied (`spawn`) | `answer`, the agent's final text, or why there is none (`failed`); `usage`, `elapsed_ms` |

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

from pathlib import Path


def fork(instruction: str, prompt: str, basis: dict) -> dict:
    """The instruction `instruction` to fork the conversation with `prompt`, whose
    report comes back with `basis`.

    The fork thinks at the session's effort, and Leaf's prompts ask it to answer
    straight away. A fork at another effort reads the conversation from the cache only
    where Claude Code's per-message effort reaches the model; elsewhere, as on Vertex,
    through a proxy that rewrites mid-conversation system messages, or with
    `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`, it writes the conversation to the cache
    again from the session's first reply on. Learning that per backend from each
    fork's usage would cost a stored answer per backend, a rewrite to learn it and
    another to check it again each week."""
    # TODO: fork at `low` effort again (`"effort": "low"` in the request) once Claude
    # Code carries a change of effort per message on every backend it serves, with no
    # environment variable to set (`ModelForkRequest.effort`).
    return {
        "id": instruction,
        "do": "fork",
        "request": {"prompt": prompt},
        "basis": basis,
    }


def complete(instruction: str, request: dict, basis: dict) -> dict:
    """The instruction `instruction` to make the completion `request`, whose report
    comes back with `basis`."""
    return {"id": instruction, "do": "complete", "request": request, "basis": basis}


def spawn(instruction: str, request: dict, roots: list[Path], basis: dict) -> dict:
    """The instruction `instruction` to start the subagent `request` names, which
    runs in the directory `request["cwd"]` and may touch only the paths `roots`, each
    with every link in it followed, and whose report, once it ends, comes back with
    `basis`."""
    return {
        "id": instruction,
        "do": "spawn",
        "request": request,
        "roots": [str(root) for root in roots],
        "basis": basis,
    }


def run_facts(payload: dict) -> dict:
    """What a page's diagnostics note of a fork's run, from the module's report of it
    (`fork`): its `usage`, its time (`elapsedMs`) and what it resent of the main
    thread's conversation (`request`), each where the report gives it."""
    facts = {
        "usage": payload.get("usage"),
        "elapsedMs": payload.get("elapsed_ms"),
        "request": payload.get("resent"),
    }
    return {name: value for name, value in facts.items() if value is not None}
