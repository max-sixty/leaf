"""Harness registry and dispatch: resolving the active or claiming harness from
the environment, hook registration, claim record, or detached-child argument,
and checking whether a session's lifetime owner still lives (`owner_lives`).

Each concrete harness and its protocol-specific helpers live in its own module
under `leaf.base.harnesses`; the base contract (`Harness`, `EnvironmentHarness`,
`EmbeddedHarness`) lives in `leaf.base.harnesses.base`. Every harness-neutral
caller dispatches through this module and `Harness` methods rather than comparing
harness names or importing a concrete harness module.

This module and `harnesses/` stand in `base`, since the event log, admission and
claims read a harness, so a method on `Harness` calls only modules below it.
Behaviour that needs a module above `base` lives above that module instead, and
reads a fact the harness declares (`inference`, `delivery_receipt`,
`watches_between_turns`).
"""

from __future__ import annotations

import json
import os
from dataclasses import asdict

from leaf.base.harnesses.antigravity import (
    AntigravityHarness,
    antigravity_session_lives,
)
from leaf.base.harnesses.base import EmbeddedHarness, EnvironmentHarness, Harness
from leaf.base.harnesses.claude_code import (
    ClaudeCodeHarness,
    claude_code_app_lives,
    claude_code_job_lives,
)
from leaf.base.harnesses.codex import CodexHarness, chat_exists
from leaf.base.harnesses.pi import PiHarness
from leaf.base.machine import ancestry, pid_alive

# The harnesses an environment can imply, in the order that breaks a tie in
# `session_harness`. A claim can also name `EmbeddedHarness` (`HARNESSES`).
_ENVIRONMENT_HARNESSES: tuple[type[EnvironmentHarness], ...] = (
    ClaudeCodeHarness,
    CodexHarness,
    PiHarness,
    AntigravityHarness,
)
# The harnesses whose hooks Leaf registers, by the name a registration passes
# (`hook_harness`).
HOOK_HARNESSES = {harness.name: harness for harness in _ENVIRONMENT_HARNESSES}
HARNESSES: dict[str, type[Harness]] = {
    harness.name: harness for harness in (*_ENVIRONMENT_HARNESSES, EmbeddedHarness)
}
# The display name a launch gives its session, whichever harness it runs under.
AGENT_VARIABLE = "LEAF_AGENT"
# Every variable that makes a process a harness session: each harness's identity and
# the display name. A process that must not act as the session it was started from
# scrubs the set: a build that publishes pages (`leaf-dev site build`), an eval's
# child (`dev/leaf_dev/arms.py`), the test suite (`tests/conftest.py`), and the
# inference providers' children (`scrubbed_environment`).
IDENTITY_VARIABLES = (
    *(
        variable
        for harness in _ENVIRONMENT_HARNESSES
        for variable in harness.identity_variables
    ),
    AGENT_VARIABLE,
)


def session_harness() -> Harness | None:
    """The harness running this command, or None outside an agent harness.

    Each harness states its session id in a variable of its own, and LEAF_SESSION_ID
    is the door a launch opens to name a Codex session Codex did not start. The
    display name is LEAF_AGENT where the launch set one — naming a worker in its
    environment needs no cooperation from the agent, so every command it runs
    speaks as that voice — and the harness's own default otherwise. The name is
    a display choice and nothing may dispatch on it, which is why the harness is
    a separate fact. What outlives the command is `Harness.lifetime`'s to find.

    A command inherits the identity of every harness above it: Pi run from a Claude
    Code shell, or Claude Code from Pi's, states both sessions. The harness running
    the command is the nearest one, so where more than one is implied they are
    ranked by how far above this process each one's `process_pid` runs, and the
    order below breaks a tie."""
    named = _named_session()
    if named is None:
        return None
    harness, session = named
    return harness(
        session=session,
        agent=os.environ.get(AGENT_VARIABLE) or harness.default_agent,
    )


def _named_session() -> tuple[type[EnvironmentHarness], str] | None:
    """The nearest harness the environment names, with its session id."""
    implied = [
        (harness, session)
        for harness in _ENVIRONMENT_HARNESSES
        if (
            session := next(
                filter(None, map(os.environ.get, harness.session_variables)), None
            )
        )
    ]
    if len(implied) > 1:
        depth = {pid: index for index, (pid, _) in enumerate(ancestry())}
        implied.sort(key=lambda pair: depth.get(pair[0].process_pid(), len(depth)))
    return implied[0] if implied else None


def hook_harness(name: str, session: str) -> EnvironmentHarness:
    """The harness a hook registration names, for the session its payload names.

    A hook's environment is no evidence of its harness: Codex states no thread
    to its hooks, and a hook inherits the variables of every harness above its
    own, so a Codex task started from a Claude Code shell carries that session's
    identity. So each harness registers its own hooks, each passing its name:
    `hooks/claude-code.ts` and the background watch in `hooks/hooks.json` for
    Claude Code, `hooks/codex.json`, which Codex's manifest names in place of that
    default, `hooks/pi.ts` for Pi, and `hooks.json` for Antigravity."""
    harness = HOOK_HARNESSES[name]
    return harness(
        session=session,
        agent=os.environ.get(AGENT_VARIABLE) or harness.default_agent,
    )


def detached_environment(harness: Harness | None) -> dict[str, str]:
    """The environment for a process this one detaches on behalf of `harness`: its
    own, less the identity of every other harness.

    A detached process leaves the harnesses above this one behind, so it could not
    rank them by process again, and the tie order would choose for it: a server a
    Codex task under Claude Code starts would serve as the Claude Code session.
    Nor could a hook's child, whose environment never named its harness. So the
    starter settles the harness, the child inherits only that one's identity, and
    a child that acts for it is handed it whole (`harness_argument`)."""
    others = {
        variable
        for implied in _ENVIRONMENT_HARNESSES
        if not isinstance(harness, implied)
        for variable in implied.identity_variables
    }
    return {name: value for name, value in os.environ.items() if name not in others}


def scrubbed_environment() -> dict[str, str]:
    """The process environment without any harness session identity
    (`IDENTITY_VARIABLES`), so a child process never acts as the session that
    started it."""
    return {
        name: value
        for name, value in os.environ.items()
        if name not in IDENTITY_VARIABLES
    }


def harness_argument(harness: Harness | None) -> str:
    """`harness` as a detached child's argument, which `harness_from_argument`
    rebuilds, so the child acts for the harness its starter settled rather than
    one its environment implies."""
    return json.dumps(
        None if harness is None else {"name": harness.name, **asdict(harness)}
    )


def harness_from_argument(argument: str) -> Harness | None:
    record = json.loads(argument)
    return None if record is None else HARNESSES[record.pop("name")](**record)


def claim_harness(claim: dict | None) -> Harness | None:
    """The claimant's harness, rebuilt from the claim record, or None for no claim or
    one naming a harness this Leaf doesn't know, as a later Leaf's may. Such a claim
    still holds its page (`service.claim_reading`); this Leaf only can't act through
    its harness.

    A page server, the append door and the Stop hook all run in processes that
    need not be the claimant's, so they read the harness the claim names instead
    of the one their own environment implies."""
    if claim is None or (harness := HARNESSES.get(claim["harness"])) is None:
        return None
    return harness.from_claim(claim)


def message_identity() -> dict:
    """The voice an agent-authored event carries: the posting session's display
    name and session id, read from its own environment rather than the page's
    claim record — the claimant is whoever watches the page, and on a page
    several sessions report to, that is usually not the poster. Empty outside a
    harness session: the users' generic label covers an event with no voice, and
    a stored placeholder would only impersonate a name."""
    harness = session_harness()
    if harness is None:
        return {}
    return {"agent": harness.agent, "session": harness.session}


def owner_lives(lifetime: dict, record: dict | None) -> bool:
    """Whether a session's owner lives: its lifecycle `record`, where it has one,
    hasn't recorded its end, and the owner named by `lifetime` (`Harness.lifetime`)
    still stands. Each harness-specific lifetime kind dispatches to its owning
    harness module's reader; `pid` and `app_server` check process liveness.

    The one reading of owner liveness across page claims and sandbox-bridge
    registrations. An empty lifetime owns nothing. A kind this Leaf doesn't know
    reads as live until `record` says the session ended, because bridge
    registrations don't declare their lifetime keys and a later Leaf's kind can
    reach an older bridge sharing `bridge.py`'s shape. A harness adding a new
    lifetime kind declares it on `sessions.SESSION` and adds its dispatch here."""
    if record is not None and record["ended"] is not None:
        return False
    if "job" in lifetime:
        return claude_code_job_lives(lifetime["job"])
    if "app" in lifetime:
        return claude_code_app_lives(lifetime["id"], lifetime["app"])
    if lifetime.get("chat") is True:
        return chat_exists(record)
    if "antigravity" in lifetime:
        return antigravity_session_lives(lifetime["id"], lifetime["antigravity"])
    if "app_server" in lifetime:
        return pid_alive(lifetime["app_server"])
    if "pid" in lifetime:
        return pid_alive(lifetime["pid"])
    return bool(lifetime.keys() - {"id"})
