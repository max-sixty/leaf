"""Whether a `leaf` command's stderr goes somewhere its stdout doesn't.

An agent often throws a command's result away, or takes one field of it: `>/dev/null`,
`| jq .id`, `$(…)`. A refusal printed only on stdout goes with it, and the agent reads
the command as done. Where the two streams are apart, stderr still reaches the agent,
so a refusal is said there as well (`cli.LeafGroup`). Where they are one, as with
`2>&1` or a harness that captures both in one file, the caller already has the refusal
from stdout, and a second line would repeat it, or break a parser reading that stream.

A sandboxed command runs under the bridge (`bridge.run`), and a Codex one under Leaf's
MCP server (`server/agents/mcp.ts`). Each gives the command two pipes of its own, so it passes what
the caller's streams are as `STDERR_APART`.
"""

import io
import os
import sys

# Set by a process that relays a command's output to "1" or "0": whether the caller's
# stderr goes somewhere its stdout doesn't.
STDERR_APART = "LEAF_STDERR_APART"


def apart(out: int, err: int) -> bool:
    """Whether two descriptors are open on different files, pipes or devices."""
    return not os.path.samestat(os.fstat(out), os.fstat(err))


def stderr_apart() -> bool:
    """Whether this command's caller has its stderr apart from its stdout. Taking the
    relayed value out of the environment leaves a `leaf` this command runs to read its
    own streams. Streams with no descriptor were handed in by a caller in process, which
    reads both, and a stream the caller closed is None."""
    if (relayed := os.environ.pop(STDERR_APART, None)) is not None:
        return relayed == "1"
    if sys.stdout is None or sys.stderr is None:
        return False
    try:
        return apart(sys.stdout.fileno(), sys.stderr.fileno())
    except (io.UnsupportedOperation, OSError):
        return False
