"""Dispatch structured inference to the claiming harness's provider.

Each harness declares its transport (`Harness.inference`): Claude Code completions
(`claude_code`), Codex ephemeral App Server threads (`codex`), Pi print runs (`pi`),
or Antigravity CLI (`antigravity`).
"""

from collections.abc import Callable

from leaf.agents.inference import antigravity, claude_code, codex, pi
from leaf.base.harnesses.base import Harness


def harness_generator(harness: Harness) -> Callable[..., dict] | None:
    """Structured inference through `harness`'s login, by the transport it declares
    (`Harness.inference`), or None where it declares none."""
    if harness.inference == "completion":
        return claude_code.claude_code_generator(harness.session)
    if harness.inference == "app-server":
        return codex.codex_generate
    if harness.inference == "print":
        return pi.pi_generate
    if harness.inference == "antigravity":
        return antigravity.antigravity_generate
    return None
