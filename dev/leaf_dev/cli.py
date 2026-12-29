"""`leaf-dev`: developer commands loaded only when selected.

Each module in `dev/ts/commands/` or `dev/leaf_dev/commands/` is a command named after
it (`lint.ts` for `leaf-dev lint`, `setup.py` for `leaf-dev setup`). Help finds the names
without importing a module, and describes each command by the first paragraph of its
module's docstring or opening comment, read from source. A command module defines the
command of its name, which owns its options and detailed help.
"""

import ast
import os
import sys
from importlib import import_module
from pathlib import Path
from pkgutil import iter_modules

import click

from leaf_dev import ROOT, commands

# The commands that run on Bun, each a module named after it. `dev/leaf-dev` runs them.
TYPESCRIPT = ROOT / "dev" / "ts" / "commands"


def summary(source: Path) -> str:
    """The first paragraph of a module's docstring, or of the comment that opens a
    TypeScript one, read without importing it."""
    if source.suffix == ".ts":
        comment = source.read_text().removeprefix("/**").split("*/")[0]
        docstring = "\n".join(line.strip(" *") for line in comment.splitlines())
    else:
        docstring = ast.get_docstring(ast.parse(source.read_text())) or ""
    return " ".join(docstring.split("\n\n")[0].split())


class DeveloperCommands(click.Group):
    """Every command, in either language."""

    def modules(self) -> dict[str, Path]:
        """Each command's name, and its module."""
        python = {
            module.name: Path(commands.__path__[0], f"{module.name}.py")
            for module in iter_modules(commands.__path__)
        }
        return python | {
            p.stem: p for p in TYPESCRIPT.glob("*.ts") if "." not in p.stem
        }

    def list_commands(self, ctx):
        return sorted(self.modules())

    def get_command(self, ctx, cmd_name):
        source = self.modules().get(cmd_name)
        if source is None:
            return None
        if source.suffix == ".ts":
            launcher = str(ROOT / "dev" / "leaf-dev")
            os.execv(launcher, [launcher, *sys.argv[1:]])
        return getattr(import_module(f"{commands.__name__}.{cmd_name}"), cmd_name)

    def format_commands(self, ctx, formatter):
        with formatter.section("Commands"):
            formatter.write_dl(
                [(name, summary(path)) for name, path in sorted(self.modules().items())]
            )


@click.group(cls=DeveloperCommands)
def cli() -> None:
    """Leaf's developer tooling. Use COMMAND --help for command options."""
