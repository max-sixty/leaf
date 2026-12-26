"""Which session a page stays with when another one runs `leaf server start` on it, and
how a person finds the server."""

import json
import os
import subprocess

from interact_support import ROOT, leaf, start_server_command

from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.source.structure import SourceDocument
from leaf_dev.example_data import named_source


def test_a_start_leaves_a_page_with_the_live_session_it_was_given_to(
    page_dir, initialized_page, tmp_path, monkeypatch
):
    other = initialized_page(tmp_path / "other", (), reading=False)
    first = start_server_command(page_dir, session_id="maker")
    assert first.returncode == 0, first.stdout
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    for session, page in (("taker", page_dir), ("maker", other)):
        monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", session)
        taken = leaf("page", "claim", page)
        assert taken.exit_code == 0, taken.output
    claim = service_model.page_claim(page_dir)
    service = server_model.read_service(page_dir)

    again = start_server_command(page_dir, session_id="maker")

    assert again.returncode != 0
    error = json.loads(again.stdout)["error"]
    assert "session taker" in error
    assert f"leaf page claim {page_dir}" in error
    assert service_model.page_claim(page_dir) == claim
    assert server_model.read_service(page_dir) == service
    assert server_model.running_server(page_dir) is not None


def test_a_start_takes_and_serves_a_page_whose_holder_has_ended(page_dir):
    first = start_server_command(page_dir, session_id="maker")
    assert first.returncode == 0, first.stdout
    sessions_model.end_session("maker")

    started = start_server_command(page_dir, session_id="successor")

    assert started.returncode == 0, started.stdout
    assert json.loads(started.stdout)["url"] == json.loads(first.stdout)["url"]
    claim = service_model.page_claim(page_dir)
    assert claim is not None and claim["id"] == "successor"
    assert server_model.running_server(page_dir) is not None


def test_the_site_shows_how_to_list_what_leaf_runs(page_dir):
    """How it works gives a command that lists what Leaf runs, and it lists a page's
    server and not itself."""
    tree = SourceDocument(named_source("how-it-works").read_text()).tree
    shown = tree.select_one("#machine-see pre code")
    assert shown is not None
    listing = shown.text.splitlines()[0]
    # The launcher an installed Leaf runs by, whose processes the command is for.
    started = subprocess.run(
        [ROOT / "bin/leaf", "server", "start", str(page_dir)],
        env=os.environ
        | {"CLAUDE_CODE_SESSION_ID": "maker", "CLAUDE_PID": str(os.getpid())},
        capture_output=True,
        text=True,
        check=False,
    )
    assert started.returncode == 0, started.stdout

    listed = subprocess.run(
        listing, shell=True, capture_output=True, text=True, check=False
    ).stdout.splitlines()

    assert any(str(page_dir) in line and "_serve" in line for line in listed), listed
    # Not the listing itself, which ends in its own search words.
    assert not any("grep" in line for line in listed), listed
