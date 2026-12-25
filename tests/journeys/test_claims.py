"""Page claims: which session and harness hold a page, what a claim records, when it
is active, and the leases and page locks that keep a wait and a claim exclusive."""

import json
import os
import shlex
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
from conftest import LEAF_COMMAND
from interact_support import (
    STATED_TIMEOUT,
    claim_and_wait_command,
    fetch,
    neighbour_page,
    page_publisher,
    record_claim,
    serve_page,
    spawn_probe,
    wait_for,
)
from leaf_support import (
    lock_is_held,
    page_key,
    run_leaf,
    session_file,
    state_home,
    write_json,
)

from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.pages import vendoring as vendoring_model


def _start_claimed_owner(page_dir):
    """Start a durable claimed page server and return `(url, ended_check)`."""
    from leaf.base.harness import session_harness
    from leaf.base.server import read_service
    from leaf.base.service import (
        claim_is_active,
        page_claim,
        prepare_claim,
        same_claim,
    )
    from leaf.pages.hosting import start_page

    harness = session_harness()
    claim = prepare_claim(harness, page_dir) if harness is not None else None
    url = start_page(page_dir, alongside=True, claim=claim)

    def ended() -> bool:
        svc = read_service(page_dir)
        if not svc or not svc["enabled"]:
            return True
        held = page_claim(page_dir)
        return not same_claim(held, claim) or (
            held is not None and not claim_is_active(held)
        )

    return url, ended


def test_the_app_s_shared_codex_is_not_taken_for_one_session_s_lifetime(
    tmp_path, under_codex, codex_env, codex_queue, native_codex_chat
):
    """The one word that separates the two Codex shapes, and the claim each writes.

    `CodexHarness.owner` finds a session by walking for the nearest `codex`
    ancestor. Under the CLI that process is the session and its pid is exact.
    The ChatGPT app runs one `codex ... app-server` for the whole app and every
    thread hangs off it, so the same walk handed every session one pid
    that outlives them all: a session-managed server checks `pid_alive` and
    never sees it die, and the page stays served until the app quits. Found in
    the wild as 133 unreleased claims naming a single app-server pid, 49 of
    their servers still up, the oldest 28 hours past its thread.

    Both runs go through the real claim door under a real process of that name,
    so what is asserted is the claim leaf writes rather than a reading of the
    walk. Nothing varies between them but the word.
    """

    def claimed(name, *, app_server):
        if app_server:
            native_codex_chat(name)
        page = tmp_path / name
        subprocess.run([*LEAF_COMMAND, "page", "init", page], env=codex_env, check=True)
        started = under_codex(
            shlex.join([*LEAF_COMMAND, "server", "start", str(page)]),
            codex_env | codex_queue | {"CODEX_THREAD_ID": name},
            app_server=app_server,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        out, err = started.communicate(timeout=STATED_TIMEOUT)
        assert started.returncode == 0, f"{out}{err}"
        claim = service_model.page_claim(page)
        subprocess.run(
            [*LEAF_COMMAND, "server", "stop", page], env=codex_env, check=True
        )
        return claim

    session = claimed("cli-thread", app_server=False)
    assert session["pid"] > 0
    assert "chat" not in session

    app = claimed("app-thread", app_server=True)
    assert "pid" not in app
    assert app["chat"] is True


def test_a_fresh_init_does_not_delete_a_concurrently_created_pages_claim(
    tmp_path, monkeypatch, spawn
):
    """The first page creation is one serialized transition."""
    monkeypatch.chdir(tmp_path)
    page = tmp_path / "concurrent-page"
    reached_layer = threading.Event()
    resume = threading.Event()
    plan_page = vendoring_model._plan_page

    # Held where init reads the selection under the page lock, which runs on every init.
    def held_plan(*args, **kwargs):
        reached_layer.set()
        assert resume.wait(timeout=STATED_TIMEOUT), (
            "the concurrent init never released its peer"
        )
        return plan_page(*args, **kwargs)

    monkeypatch.setattr(vendoring_model, "_plan_page", held_plan)
    executor = ThreadPoolExecutor(max_workers=1)
    first = executor.submit(vendoring_model.cmd_init, page)
    try:
        assert reached_layer.wait(timeout=STATED_TIMEOUT), (
            "the first init never reached its held read"
        )
        requested = tmp_path / "second-init-requested"
        second = spawn_probe(
            spawn,
            page,
            """\
import fcntl
native_flock = fcntl.flock
identity = Path(os.environ["PAGE"]).stat()
observed = []
def observed_flock(fd, operation):
    descriptor = fd if isinstance(fd, int) else fd.fileno()
    # The first take overlaps the first init; a later one, as the existing page's
    # re-initialization takes, follows it.
    if (
        not observed
        and operation == fcntl.LOCK_EX
        and os.path.samestat(os.fstat(descriptor), identity)
    ):
        observed.append(True)
        try:
            native_flock(fd, operation | fcntl.LOCK_NB)
        except BlockingIOError:
            Path(os.environ["REQUESTED"]).write_text("blocked")
        else:
            raise AssertionError("the overlapping init bypassed the page lease")
    return native_flock(fd, operation)
fcntl.flock = observed_flock
sys.argv = ["leaf", "page", "init", os.environ["PAGE"]]
cli_model.cli()
""",
            REQUESTED=requested,
        )
        wait_for(
            requested.exists,
            bool,
            failure="the overlapping init never attempted the held page lease",
        )
        resume.set()
        first.result(timeout=STATED_TIMEOUT)
        second_out, second_err = second.communicate(timeout=STATED_TIMEOUT)
        assert second.returncode == 0, f"{second_out}{second_err}"
        idled = subprocess.run(
            [*LEAF_COMMAND, "page", "close", page],
            capture_output=True,
            text=True,
            check=False,
        )
        assert idled.returncode == 0, idled.stderr
        picked_up = subprocess.run(
            claim_and_wait_command(page),
            shell=True,
            env=os.environ
            | {
                "CLAUDE_CODE_SESSION_ID": "new-owner",
                "CLAUDE_PID": str(os.getpid()),
            },
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )
        assert picked_up.returncode == 2, picked_up.stderr
        claim_record_5 = service_model.page_claim(page)
        assert claim_record_5 is not None
        assert claim_record_5["id"] == "new-owner"
    finally:
        resume.set()
        executor.shutdown(wait=True, cancel_futures=True)
    assert first.done()
    claim_record_6 = service_model.page_claim(page)
    assert claim_record_6 is not None
    assert claim_record_6["id"] == "new-owner"


def test_page_list_names_each_page_and_the_session_holding_it(dead_pid):
    """`leaf page list` is how a session finds the machine's pages and which session
    each one's comments reach. A claimed page is listed with its claimant even
    while nothing serves it, since that is when "who holds it" matters most; a page
    nothing claimed is listed only while it serves, by its row."""
    pages = state_home() / "pages"
    held, stopped, unclaimed = pages / "held", pages / "stopped", pages / "unclaimed"
    url = neighbour_page(held, title="Held page", port=59001)
    record_claim(held, id="s1", cwd="/work/held")
    registry = claude_code_model.claude_code_sessions()
    registry.mkdir(parents=True, exist_ok=True)
    write_json(
        registry / f"{os.getpid()}.json",
        {
            "pid": os.getpid(),
            "sessionId": "s1",
            "status": "idle",
            "statusUpdatedAt": int(time.time() * 1000),
            "name": "Fix the build",
        },
    )
    neighbour_page(stopped, title="Stopped page", dead=True)
    record_claim(stopped, id="s2", pid=dead_pid, cwd="/work/stopped")
    neighbour_page(unclaimed, title="Unclaimed page", port=59002)

    listed = run_leaf("page", "list")
    assert json.loads(listed.stdout)["pages"] == [
        {
            "page": str(held.resolve()),
            "page_key": page_key(held),
            "title": "Held page",
            "url": url,
            "questions": 0,
            "threads": {"open": 0, "unread": 0},
            "restarting": False,
            "harness": "claude-code",
            "claim_session": "s1",
            "session_name": "Fix the build",
            "session_cwd": "/work/held",
            "session_alive": True,
        },
        {
            "page": str(stopped.resolve()),
            "page_key": page_key(stopped),
            "title": "Stopped page",
            "url": None,
            "questions": None,
            "threads": None,
            "restarting": False,
            "harness": "claude-code",
            "claim_session": "s2",
            "session_name": None,
            "session_cwd": "/work/stopped",
            "session_alive": False,
        },
        {
            "page": str(unclaimed.resolve()),
            "page_key": page_key(unclaimed),
            "title": "Unclaimed page",
            "url": server_model.page_url(
                unclaimed, "127.0.0.1", 59002, server_model.host_key()
            ),
            "questions": 0,
            "threads": {"open": 0, "unread": 0},
            "restarting": False,
            "harness": None,
            "claim_session": None,
            "session_name": None,
            "session_cwd": None,
            "session_alive": None,
        },
    ]

    # A session on another Leaf keeps its record at a shape this one doesn't read, so
    # its page's own server says that it lives.
    page_publisher(held).refresh()
    session = sessions_model.SESSION.file(
        session_file("s1", sessions_model.SESSION_SUFFIX)
    )
    session.rename(session.with_name("s1@999.session"))
    listed = run_leaf("page", "list")
    assert json.loads(listed.stdout)["pages"][0]["session_alive"] is True


@pytest.mark.parametrize("failure", [RuntimeError, KeyboardInterrupt])
@pytest.mark.parametrize("handoff", ["start", "run"])
def test_failed_delivery_preserves_the_existing_preview(
    page_dir, monkeypatch, failure, handoff
):
    """A start whose delivery fails leaves the page's server and claim as they were."""
    from leaf.base.harness import session_harness
    from leaf.base.server import running_server
    from leaf.base.service import page_claim, prepare_claim
    from leaf.pages import hosting as hosting_model
    from leaf.pages.hosting import cmd_stop, run_page, start_page

    url, original_ended = _start_claimed_owner(page_dir)
    claim = page_claim(page_dir)
    published = json.loads(
        server_model.SERVICE.file(page_dir / "service.json").read_text()
    )

    def refuse(_harness):
        assert page_claim(page_dir) == claim
        assert not original_ended()
        raise failure("delivery refused")

    monkeypatch.setattr(hosting_model, "preparing_delivery", refuse)
    try:
        with pytest.raises(failure, match="delivery refused"):
            harness = session_harness()
            assert harness is not None
            taking = prepare_claim(harness, page_dir)
            if handoff == "start":
                start_page(page_dir, claim=taking)
            else:
                run_page(page_dir, None, False, port=None, claim=taking)
        assert page_claim(page_dir) == claim
        assert not original_ended()
        assert (
            json.loads(server_model.SERVICE.file(page_dir / "service.json").read_text())
            == published
        )
        assert (current := running_server(page_dir)) is not None
        assert current["url"] == url
        assert fetch(url)[0] == 200
    finally:
        cmd_stop(page_dir)


@pytest.mark.parametrize("refusal", ["layer", "cancel"])
def test_failed_serving_preparation_never_publishes_a_takeover(
    page_dir, monkeypatch, refusal
):
    """A takeover refused or cancelled in preparation leaves the original claim."""
    from leaf.base.refusals import Refused
    from leaf.base.service import page_claim
    from leaf.pages.hosting import cmd_stop

    _, original_ended = _start_claimed_owner(page_dir)
    claim = page_claim(page_dir)
    cmd_stop(page_dir)
    # Keep the original watcher/claim, with its server down. Its next revival is
    # independent of a failed takeover's private preparation.
    record = json.loads(
        server_model.SERVICE.file(page_dir / "service.json").read_text()
    )
    record["enabled"] = True
    server_model.SERVICE.file(page_dir / "service.json").write_text(json.dumps(record))
    if refusal == "layer":
        from interact_support import vendored_at_another_protocol

        vendored_at_another_protocol(page_dir)
    else:
        from leaf.base import detached

        def interrupted(*_waited):
            assert page_claim(page_dir) == claim
            assert not original_ended()
            raise KeyboardInterrupt

        monkeypatch.setattr(detached, "select", SimpleNamespace(select=interrupted))
    try:
        with pytest.raises(KeyboardInterrupt if refusal == "cancel" else Refused):
            serve_page(page_dir)
        assert page_claim(page_dir) == claim
        assert not original_ended()
    finally:
        cmd_stop(page_dir)


@pytest.mark.parametrize("then", ["ended", "resumed"])
def test_a_start_whose_session_ends_meanwhile_leaves_the_page_unclaimed(
    page_dir, monkeypatch, then
):
    from leaf.base import harness
    from leaf.base.refusals import Refused
    from leaf.base.service import page_claim, prepare_claim
    from leaf.base.sessions import end_session, ensure_session
    from leaf.pages.hosting import cmd_stop, start_page

    url = start_page(page_dir, persistent=True, claim=None)
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "candidate")
    try:
        candidate = harness.session_harness()
        assert candidate is not None
        claim = prepare_claim(candidate, page_dir)
        end_session("candidate")
        if then == "resumed":
            ensure_session("candidate", candidate.owner())
        with pytest.raises(Refused, match="no longer has a live session"):
            start_page(page_dir, claim=claim)
        assert page_claim(page_dir) is None
        assert fetch(url)[0] == 200
    finally:
        cmd_stop(page_dir)


def test_service_publication_failure_keeps_previous_preview_claim(
    page_dir, monkeypatch
):
    from leaf_support import write_json

    from leaf.base.harness import session_harness
    from leaf.base.service import page_claim, prepare_claim
    from leaf.pages import hosting

    _, original_ended = _start_claimed_owner(page_dir)
    previous = page_claim(page_dir)
    hosting.cmd_stop(page_dir)
    published = json.loads(
        server_model.SERVICE.file(page_dir / "service.json").read_text()
    )
    published["enabled"] = True
    write_json(server_model.SERVICE.file(page_dir / "service.json"), published)
    harness_2 = session_harness()
    assert harness_2 is not None
    intent = prepare_claim(harness_2, page_dir)

    def unavailable(_directory, _record):
        raise PermissionError("service cannot be published")

    monkeypatch.setattr(hosting, "write_service", unavailable)
    try:
        with pytest.raises(PermissionError, match="service cannot be published"):
            hosting.run_page(page_dir, None, False, port=None, claim=intent)
        assert page_claim(page_dir) == previous
        assert not original_ended()
        assert not lock_is_held(page_dir / "server.lock")
        assert (
            json.loads(server_model.SERVICE.file(page_dir / "service.json").read_text())
            == published
        )
    finally:
        monkeypatch.undo()
        hosting.cmd_stop(page_dir)
