"""Which session a page stays with when another one runs `leaf server start` on it."""

import json
import os

from interact_support import leaf, start_server_command

from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model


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
