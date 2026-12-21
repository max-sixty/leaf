"""The managed application entry for the console script and `python -m leaf`.

Click parses and dispatches every command here, including the harness entries
`leaf hook`, `leaf session-end`, and `leaf mcp`. Loading Click costs a managed hook
about 8 ms of CPU (measured on macOS), which is accepted so that one parser owns
every command's arguments, usage and errors rather than a second hand-rolled one.

Only one path stays off this entry and Click: `bin/leaf` runs a command confined by
Claude Code's sandbox (`SANDBOX_RUNTIME`) through the bridge client (`bridge.py`),
which forwards its arguments to Leaf unparsed.
"""

from leaf.base.leases import release_on_termination
from leaf.commands.cli import cli


def main() -> None:
    release_on_termination()
    cli(prog_name="leaf")


if __name__ == "__main__":
    main()
