"""Name the landing that each test failing on main came in with.

    uv run leaf-dev suite culprits --since SHA --chromium DIR --firefox DIR

A push run on main covers every landing since the last push run that finished, so its
failures don't say which landing broke them. DIR holds that run's `pytest-results-*`
artifacts, unpacked, for the jobs that lent each engine as `browser`. The tests that
failed there run again:

- on this checkout's commit. One that passes now fails only sometimes on the same code,
  which is a race rather than a landing's break (`tests/AGENTS.md`, "Failing tests");
- on `--since`, the last commit tested. One that fails there came in earlier, and that
  commit's own run reported it;
- by halves over the landings between, until one landing is left.

Each commit runs its own version of a test on its own dependencies, so a landing that
changes a test and leaves it failing is named too, and a test that a commit doesn't have
counts as not failing there.

A test that fails only sometimes can fail twice here and then pass at the landing it
came in with, which names a later landing. `leaf-dev suite flake`, run at the landing
named and at its parent, settles whether that landing is the cause.

Prints the tests under each landing as it is found. Each run's output stays under
`.tmp/culprits/`. CI's `culprits` job runs this when a push run's tests fail.
"""

import subprocess
import tempfile
from collections.abc import Iterator
from pathlib import Path

import click

from leaf_dev import ROOT
from leaf_dev.arms import run_directory
from leaf_dev.commands.suite._runs import collected, pytest, read_junit, run

OUT = ROOT / ".tmp" / "culprits"
# As many as CI's own jobs run on a runner of this size.
WORKERS = "-n3"

# A test as one engine runs it: the engine lent as `browser`, and the node id.
Test = tuple[str, str]


def git(*args: str) -> str:
    return subprocess.run(
        ["git", "-C", ROOT, *args], capture_output=True, text=True, check=True
    ).stdout.strip()


def prepare(tree: Path) -> None:
    """Install `tree`'s own dependencies, as any new checkout does."""
    subprocess.run(
        ["uv", "run", "--frozen", "leaf-dev", "setup"],
        cwd=tree, stdout=subprocess.DEVNULL, check=True,
    )  # fmt: skip


class Search:
    """Reruns of one set of failures at the commits that could have caused them."""

    def __init__(self, scratch: Path, out: Path):
        self.scratch, self.out = scratch, out

    def failing(self, tree: Path, name: str, tests: set[Test]) -> set[Test]:
        """Those of `tests` that `tree` has and that don't pass there."""
        red = set()
        for engine in sorted({engine for engine, _ in tests}):
            wanted = {node for lent, node in tests if lent == engine}
            modules = {node.partition("::")[0] for node in wanted}
            here = sorted(module for module in modules if (tree / module).exists())
            if not here:
                continue
            listing = self.out / f"{name}-{engine}-collect.log"
            pytest(
                tree, "--collect-only", "-q", "-n0", f"--browser={engine}", *here,
                out=listing,
            )  # fmt: skip
            if items := sorted(wanted & set(collected(listing))):
                outcomes = run(
                    tree, tuple(items), items, self.out / f"{name}-{engine}",
                    f"--browser={engine}", WORKERS,
                )  # fmt: skip
                red |= {
                    (engine, node)
                    for node, outcome in outcomes.items()
                    if outcome.result not in ("passed", "skipped")
                }
        return red

    def failing_at(self, commit: str, tests: set[Test]) -> set[Test]:
        tree = self.scratch / commit
        git("worktree", "add", "--detach", str(tree), commit)
        prepare(tree)
        return self.failing(tree, commit[:9], tests)

    def landings(
        self, tests: set[Test], commits: list[str]
    ) -> Iterator[tuple[str, set[Test]]]:
        """Each landing among `commits`, oldest first, with the tests that came in with
        it. All of `tests` fail at the last commit, and none before the first."""
        if not tests:
            return
        if len(commits) == 1:
            yield commits[0], tests
            return
        middle = len(commits) // 2
        early = self.failing_at(commits[middle - 1], tests)
        yield from self.landings(early, commits[:middle])
        yield from self.landings(tests - early, commits[middle:])


def report(heading: str, tests: set[Test]) -> None:
    if tests:
        click.echo(f"\n{heading}\n")
        for engine, node in sorted(tests, key=lambda test: (test[1], test[0])):
            click.echo(f"- `{node}`" + (" in Firefox" if engine == "firefox" else ""))


@click.command()
@click.option("--since", required=True, help="The last commit a push run finished on.")
@click.option(
    "--chromium", type=click.Path(exists=True, file_okay=False, path_type=Path),
    help="The unpacked results of the jobs that lent Chromium.",
)  # fmt: skip
@click.option(
    "--firefox", type=click.Path(exists=True, file_okay=False, path_type=Path),
    help="The unpacked results of the jobs that lent Firefox.",
)  # fmt: skip
def culprits(since: str, chromium: Path | None, firefox: Path | None) -> None:
    """Name the landing that each test failing on main came in with.

    Reruns the tests that failed in a push run's results on this commit, on the last
    commit tested, and on the landings between.
    """
    tests = {
        (engine, node)
        for engine, results in (("chromium", chromium), ("firefox", firefox))
        if results
        for junit in results.rglob("results.xml")
        for node, outcome in read_junit(junit).items()
        if outcome.result in ("failed", "error")
    }
    if not tests:
        click.echo("No test failed.")
        return
    head = git("rev-parse", "--short=9", "HEAD")
    with tempfile.TemporaryDirectory(prefix="leaf-culprits-") as directory:
        search = Search(Path(directory), run_directory(OUT))
        try:
            again = search.failing(ROOT, "head", tests)
            report(
                f"Passed when rerun on {head}, so the failure comes and goes:",
                tests - again,
            )
            older = search.failing_at(since, again) if again else set()
            report(
                f"Already failing on {since[:9]}, the last commit tested before this run:",
                older,
            )
            commits = git(
                "rev-list", "--reverse", "--first-parent", f"{since}..HEAD"
            ).splitlines()
            for commit, found in search.landings(again - older, commits):
                report(
                    f"Came in with {git('show', '-s', '--format=%h %s', commit)}:",
                    found,
                )
        finally:
            for tree in search.scratch.iterdir():
                git("worktree", "remove", "--force", str(tree))
