"""Which lines pylint calls unreachable after a call that ends the program."""

import subprocess
import sys

import pytest

HEAD = """\
import sys
import os


def work(a, b, items):
    {line}
    print("next", a, b, items)
"""


def said(tmp_path, source, message):
    path = tmp_path / "work.py"
    path.write_text(source)
    ran = subprocess.run(
        [sys.executable, "-m", "pylint", "--rcfile=/dev/null", "--disable=all",
         f"--enable={message}", "--score=n", "--msg-template={line}:{symbol}", str(path)],
        capture_output=True, text=True, timeout=60,
    )  # fmt: skip
    assert ran.returncode in (0, 4, 8), ran.stdout + ran.stderr
    return [line for line in ran.stdout.splitlines() if f":{message}" in line]


RUNS_ON = {
    "or": "a = b or sys.exit(1)",
    "or_with_a_call_as_told": "a = b.load() or sys.exit('no config')",
    "or_as_a_statement": "a or sys.exit(1)",
    "and": "a = b and sys.exit(1)",
    "or_inside_a_call": "print(a or sys.exit(1))",
    "conditional_first_branch": "a = sys.exit(1) if b else 2",
    "conditional_other_branch": "a = 2 if b else sys.exit(1)",
    "list_element": "a = [sys.exit(i) for i in items]",
    "set_element": "a = {sys.exit(i) for i in items}",
    "dict_value": "a = {i: sys.exit(i) for i in items}",
    "comprehension_condition": "a = [i for i in items if sys.exit(i)]",
    "comprehension_later_iterable": "a = [j for i in items for j in sys.exit(i)]",
    "chained_comparison": "a = a < b < sys.exit(1)",
    "assert_message": "assert a, sys.exit(1)",
}
ENDS = {
    "statement": "sys.exit(1)",
    "assigned": "a = sys.exit(1)",
    "argument": "print(sys.exit(1))",
    "first_of_or": "a = sys.exit(1) or b",
    "test_of_conditional": "a = 1 if sys.exit(1) else 2",
    "first_iterable": "a = [i for i in sys.exit(1)]",
    "first_comparison": "a = a < sys.exit(1)",
}


@pytest.mark.parametrize("case", RUNS_ON)
def test_not_unreachable(case, tmp_path):
    assert not said(tmp_path, HEAD.format(line=RUNS_ON[case]), "unreachable")


@pytest.mark.parametrize("case", ENDS)
def test_still_unreachable(case, tmp_path):
    assert said(tmp_path, HEAD.format(line=ENDS[case]), "unreachable")


def test_no_inconsistent_return_after_exit(tmp_path):
    source = """\
import sys


def pick(a):
    if a:
        return 1
    sys.exit(1)
"""
    assert not said(tmp_path, source, "inconsistent-return-statements")
