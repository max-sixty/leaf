"""The managed application entry for the console script and `python -m leaf`.

Click parses and dispatches every Python command here, including the harness entries
`leaf hook` and `leaf session-end`. Loading Click costs a managed hook
about 8 ms of CPU (measured on macOS), which is accepted so that one parser owns
every command's arguments, usage and errors rather than a second hand-rolled one.

Commands ported to the Effect v4 server (`--root`, `mcp`, `page events`,
`page observations`) dispatch through `bin/leaf` to `server/main.ts` on Bun;
`bin/leaf` also runs Python commands confined by Claude Code's sandbox
(`SANDBOX_RUNTIME`) through the bridge client (`bridge.py`), which forwards arguments
to Leaf unparsed.
"""

import atexit
import gc

# isort: off
import leaf.base.loaded_copy  # noqa: F401  Reads which copy this is before the rest loads.
from leaf.commands.cli import cli
# isort: on


def main() -> None:
    # Skips the interpreter's last collections, so a file left open or a generator
    # left suspended at exit may never be flushed or run its `finally`.
    atexit.register(gc.freeze)
    cli(prog_name="leaf")


if __name__ == "__main__":
    main()
