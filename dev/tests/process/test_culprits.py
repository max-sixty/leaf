"""`leaf-dev suite culprits` names the landing each failure on main came in with."""

import importlib
import os
import subprocess
import sys
from pathlib import Path

from click.testing import CliRunner


def test_each_failure_is_placed_at_the_landing_it_came_in_with(tmp_path, monkeypatch):
    culprits = importlib.import_module("leaf_dev.commands.suite.culprits")
    root = tmp_path / "leaf"
    tests = root / "tests"
    tests.mkdir(parents=True)

    def git(*args):
        identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com"]
        return subprocess.run(
            ["git", "-C", root, *identity, *args],
            capture_output=True, text=True, check=True,
        ).stdout.strip()  # fmt: skip

    def land(subject, **files):
        for name, text in files.items():
            (tests / f"{name}.py").write_text(text)
        git("add", "--all")
        git("commit", "-q", "--allow-empty", "-m", subject)
        return git("rev-parse", "HEAD")

    git("init", "-q")
    since = land(
        "Last commit tested",
        conftest="def pytest_addoption(parser):\n parser.addoption('--browser')\n",
        width="WIDTH = 1\nHEIGHT = 1\n",
        test_width="from width import *\n"
        "def test_width():\n assert WIDTH == 1\n"
        "def test_height():\n assert HEIGHT == 1\n",
        test_old="def test_old():\n assert False\n",
        test_race="def test_race():\n pass\n",
    )
    land("Change nothing")
    land("Widen it (#2)", width="WIDTH = 2\nHEIGHT = 1\n")
    land("Add a failing test (#3)", test_added="def test_added():\n assert False\n")
    land("Raise it (#4)", width="WIDTH = 2\nHEIGHT = 2\n")
    land("Change nothing again")
    results = tmp_path / "results" / "pytest-results-test-1"
    results.mkdir(parents=True)
    failed = ("width::test_width", "width::test_height", "old::test_old")
    failed += ("added::test_added", "race::test_race")
    (results / "results.xml").write_text(
        "<testsuites><testsuite>"
        + "".join(
            f'<testcase classname="tests.test_{module}" name="{name}">'
            '<failure message="red"/></testcase>'
            for module, _, name in (test.partition("::") for test in failed)
        )
        + '<testcase classname="tests.test_width" name="test_green"/>'
        "</testsuite></testsuites>"
    )
    monkeypatch.setattr(culprits, "ROOT", root)
    monkeypatch.setattr(culprits, "OUT", root / ".tmp" / "culprits")
    monkeypatch.setattr(culprits, "prepare", lambda tree: None)
    monkeypatch.setenv(
        "PATH", str(Path(sys.executable).parent) + os.pathsep + os.environ["PATH"]
    )

    result = CliRunner().invoke(
        culprits.culprits,
        ["--since", since, "--chromium", str(tmp_path / "results")],
        catch_exceptions=False,
    )

    assert result.exit_code == 0, result.output
    found = {}
    for line in result.output.splitlines():
        if line.startswith("- "):
            found.setdefault(heading, []).append(line.partition("::")[2].strip("`"))
        elif line:
            heading = line
    head = git("rev-parse", "--short=9", "HEAD")
    subjects = {
        " ".join(heading.split()[4:]): names
        for heading, names in found.items()
        if heading.startswith("Came in with")
    }
    assert found[f"Passed when rerun on {head}, so the failure comes and goes:"] == [
        "test_race"
    ]
    assert found[
        f"Already failing on {since[:9]}, the last commit tested before this run:"
    ] == ["test_old"]
    assert subjects == {
        "Widen it (#2):": ["test_width"],
        "Add a failing test (#3):": ["test_added"],
        "Raise it (#4):": ["test_height"],
    }
    assert git("worktree", "list").count("\n") == 0
