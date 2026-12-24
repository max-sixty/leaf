"""A run goes on past a test that hangs, and its line of counts says what never ran."""

import re
import subprocess
import sys

import pytest

LATER = """
import time
import pytest

{group}
def test_first():
    {first}

{group}
@pytest.mark.parametrize("n", range(60))
def test_later(n):
    time.sleep(0.02)
"""


def counts_line(tmp_path, *options, first, group=""):
    (tmp_path / "test_scratch.py").write_text(LATER.format(first=first, group=group))
    (tmp_path / "pytest.ini").write_text(
        "[pytest]\nfaulthandler_timeout = 5\nfaulthandler_exit_on_timeout = true\n"
    )
    ran = subprocess.run(
        [
            *(sys.executable, "-m", "pytest", "-n", "2", "--dist", "loadgroup"),
            *("-p", "leaf_dev.commands.suite._whole_run", "-p", "no:cacheprovider"),
            *options,
        ],
        cwd=tmp_path,
        capture_output=True,
        text=True,
    )
    counts = re.search(r"^=+ (.*) in [\d.]+s =+$", ran.stdout, re.MULTILINE)
    assert counts, ran.stdout + ran.stderr
    return counts[1]


@pytest.mark.parametrize("group", ["", '@pytest.mark.xdist_group(name="one")'])
def test_a_hung_test_fails_once_and_the_rest_still_run(tmp_path, group):
    line = counts_line(tmp_path, first="time.sleep(120)", group=group)
    assert line == "1 failed, 60 passed"


def test_a_run_cut_short_counts_the_tests_that_never_ran(tmp_path):
    line = counts_line(tmp_path, "--maxfail=1", first="assert False")
    counts = re.fullmatch(r"1 failed, (\d+) passed, (\d+) never ran", line)
    assert counts, line
    assert int(counts[1]) + int(counts[2]) == 60
