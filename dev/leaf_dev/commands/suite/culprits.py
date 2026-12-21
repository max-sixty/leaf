"""Name the landing that each test failing on main came in with.

    uv run leaf-dev suite culprits --since SHA RESULTS

A push run on main covers every landing since the last push run that finished, so its
failures don't say which landing broke them. RESULTS holds that run's `pytest-results-*`
artifacts, unpacked. The tests that failed there run again:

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


def failing(tree: Path, tests: set[str], out: Path) -> set[str]:
    """Those of `tests` that `tree` has and that don't pass there."""
    modules = sorted({test.partition("::")[0] for test in tests})
    here = [module for module in modules if (tree / module).exists()]
    if not here:
        return set()
    listing = out.with_name(f"{out.name}-collect.log")
    pytest(tree, "--collect-only", "-q", "-n0", *here, out=listing)
    items = sorted(tests & set(collected(listing)))
    if not items:
        return set()
    # Three workers, as many as CI's own shards run on this size of runner.
    outcomes = run(tree, tuple(items), items, out, "-n3")
    return {
        test
        for test, outcome in outcomes.items()
        if outcome.result not in ("passed", "skipped")
    }


def failing_at(commit: str, tests: set[str], scratch: Path, out: Path) -> set[str]:
    """`failing` in a worktree of `commit`."""
    tree = scratch / commit
    git("worktree", "add", "--detach", str(tree), commit)
    try:
        prepare(tree)
        return failing(tree, tests, out / commit[:9])
    finally:
        git("worktree", "remove", "--force", str(tree))


def landings(
    tests: set[str], commits: list[str], scratch: Path, out: Path
) -> Iterator[tuple[str, set[str]]]:
    """Each landing among `commits`, oldest first, with the tests that came in with it.
    All of `tests` fail at the last commit, and none before the first."""
    if not tests:
        return
    if len(commits) == 1:
        yield commits[0], tests
        return
    middle = len(commits) // 2
    early = failing_at(commits[middle - 1], tests, scratch, out)
    yield from landings(early, commits[:middle], scratch, out)
    yield from landings(tests - early, commits[middle:], scratch, out)


def report(heading: str, tests: set[str]) -> None:
    if tests:
        click.echo(f"\n{heading}\n\n" + "\n".join(f"- `{t}`" for t in sorted(tests)))


@click.command()
@click.option("--since", required=True, help="The last commit a push run finished on.")
@click.argument(
    "results", type=click.Path(exists=True, file_okay=False, path_type=Path)
)
def culprits(since: str, results: Path) -> None:
    """Name the landing that each test failing on main came in with.

    Reruns the tests that failed in RESULTS, a push run's unpacked `pytest-results-*`
    artifacts, on this commit, on the last commit tested, and on the landings between.
    """
    tests = {
        test
        for junit in results.rglob("results.xml")
        for test, outcome in read_junit(junit).items()
        if outcome.result in ("failed", "error")
    }
    if not tests:
        click.echo("No test failed.")
        return
    out = run_directory(OUT)
    head = git("rev-parse", "--short=9", "HEAD")
    commits = git("rev-list", "--reverse", "--first-parent", f"{since}..HEAD")
    with tempfile.TemporaryDirectory(prefix="leaf-culprits-") as directory:
        scratch = Path(directory)
        again = failing(ROOT, tests, out / "head")
        report(
            f"Passed when rerun on {head}, so the failure comes and goes:",
            tests - again,
        )
        older = failing_at(since, again, scratch, out) if again else set()
        report(
            f"Already failing on {since[:9]}, the last commit tested before this run:",
            older,
        )
        for commit, found in landings(
            again - older, commits.splitlines(), scratch, out
        ):
            subject = git("show", "-s", "--format=%h %s", commit)
            report(f"Came in with {subject}:", found)
