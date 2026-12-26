"""`packages/inbox/scripts/start.ts`, against a `leaf` that logs its calls."""

import json
import subprocess
import sys

import pytest
from fleet_support import BUN

from leaf.base.state import PLUGIN_ROOT

SCRIPT = PLUGIN_ROOT / "packages" / "inbox" / "scripts" / "start.ts"


@pytest.fixture
def leaf_calls(tmp_path):
    """The log of the `leaf` commands the script has run, one a line."""
    calls = tmp_path / "calls.jsonl"
    calls.touch()
    return calls


@pytest.fixture
def start(tmp_path, leaf_calls):
    leaf = tmp_path / "leaf"
    leaf.write_text(
        f"#!{sys.executable}\n"
        "import json, sys\n"
        "from pathlib import Path\n"
        f"with open({str(leaf_calls)!r}, 'a') as log:\n"
        "    log.write(json.dumps(sys.argv[1:]) + '\\n')\n"
        "if sys.argv[1] == 'page':\n"
        "    page = Path(sys.argv[-1])\n"
        "    page.mkdir(parents=True, exist_ok=True)\n"
        "    (page / 'layer.json').touch()\n"
        "else:\n"
        "    print('served')\n"
        "    sys.exit(4 if '99' in sys.argv else 0)\n"
    )
    leaf.chmod(0o755)

    def run(*arguments):
        return subprocess.run(
            [*BUN, str(SCRIPT), *map(str, arguments)],
            env={"HOME": str(tmp_path), "LEAF_BIN": str(leaf)},
            capture_output=True,
            text=True,
            check=False,
        )

    return run


def test_an_inbox_starts_once_and_is_served_again_as_it_stands(
    start, leaf_calls, tmp_path
):
    page = tmp_path / ".local/state/leaf/pages/inbox"
    serve = ["server", "start", str(page), "--lifetime", "persistent"]

    first = start("--layout", "split")
    assert (first.returncode, first.stdout) == (0, "served\n"), first.stderr
    written = (page / "index.html").read_text()
    assert '<lf-inbox id="inbox" layout="split">' in written
    again = start("--port", "99", "--host", "box.local")
    # The server's own exit is the script's.
    assert again.returncode == 4
    assert (page / "index.html").read_text() == written
    assert [json.loads(line) for line in leaf_calls.read_text().splitlines()] == [
        ["page", "init", "--package", "ui", "--package", "inbox", str(page)],
        serve,
        ["page", "init", str(page)],
        [*serve, "--port", "99", "--host", "box.local"],
    ]


def test_an_inbox_leaves_another_page_as_it_was(start, leaf_calls, tmp_path):
    index = tmp_path / "other" / "index.html"
    index.parent.mkdir()
    index.write_text("<title>Mine</title>")

    refused = start("--page", "~/other")

    assert refused.returncode == 1
    assert "does not contain `<lf-inbox>`" in refused.stderr
    assert index.read_text() == "<title>Mine</title>"
    assert leaf_calls.read_text() == ""


@pytest.mark.parametrize("wrong", [["--port", "x"], ["--layout", "x"], ["--x"], ["x"]])
def test_a_wrong_argument_says_how_to_start_an_inbox(start, leaf_calls, wrong):
    refused = start(*wrong)
    assert refused.returncode == 2
    assert refused.stderr.startswith("usage: leaf package run inbox start.ts")
    assert leaf_calls.read_text() == ""
