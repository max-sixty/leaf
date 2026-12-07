"""A page server's lifetime: `server start`, `stop` and `run`, persistent, session,
background-job and desktop-app lifetimes, the reaper that retires a server, and restarts across a
re-vendor."""

import contextlib
import itertools
import json
import os
import select
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import pytest
from click.testing import CliRunner
from conftest import LEAF_COMMAND
from interact_support import (
    HELD_LEASES,
    STATED_TIMEOUT,
    append_carried_log_record,
    available_loopback_port,
    fixture_service,
    neighbour_page,
    read_record,
    record_claim,
    serving,
    vendored_at_another_protocol,
    wait_for,
    write_record,
)

from leaf.agents import agent_queue as agent_queue_model
from leaf.agents import presence as presence_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import schema as schema_model
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.detached import StartRefused
from leaf.base.findings import Finding
from leaf.base.refusals import Refused
from leaf.commands import cli as cli_model
from leaf.log.interaction_log import read_interactions
from leaf.pages import hosting as hosting_model
from leaf.pages import vendoring as vendoring_model
from leaf.records import transaction as transaction_model
from leaf.serving import server_lifetime as lifetime_model


def reaper_retires(page: Path, monkeypatch) -> bool:
    """Run the real lifetime decision for three cycles, advancing its grace clock.

    The HTTP process remains real and owns its own clock. Here the same reaper reads
    the real service and claim with controlled product time, so survival is observed
    after completed decisions rather than after a scheduling allowance.
    """
    clock = SimpleNamespace(now=0, cycles=0)

    class ChecksComplete(Exception):
        pass

    def next_check(_seconds):
        clock.cycles += 1
        clock.now += schema_model.ORPHAN_GRACE_SECS + 1
        if clock.cycles == 3:
            raise ChecksComplete

    def retire(code):
        assert code == 0
        raise SystemExit(code)

    with monkeypatch.context() as controlled:
        controlled.setattr(
            lifetime_model,
            "time",
            SimpleNamespace(monotonic=lambda: clock.now, sleep=next_check),
        )
        controlled.setattr(lifetime_model, "os", SimpleNamespace(_exit=retire))
        try:
            lifetime_model.stop_when_service_ends(page)
        except ChecksComplete:
            return False
        except SystemExit:
            return True
    raise AssertionError("the reaper neither completed its checks nor retired")


@pytest.mark.parametrize(
    "stopped", ["during the block", "during the lease wait", "never"]
)
def test_a_stop_during_a_restart_keeps_the_service_stopped(
    page_dir, monkeypatch, stopped
):
    """`leaf server stop` while `page init` holds a service down to re-vendor it
    finds the service already disabled, and the restart must not enable it
    again after the block: the stop is the later word. Without one, the restart
    enables the service and starts it as a revival. A stop can also land while the
    restart's own stop is still waiting out the old server's lease, between two of
    its passes, and a later pass must not write the restart's mark back over it."""
    write_record(
        page_dir / "service.json",
        {
            "host": "127.0.0.1",
            "bind": "127.0.0.1",
            "port": available_loopback_port(),
            "enabled": True,
            "lifetime": "persistent",
        },
    )
    starts = []

    def recorded_start(page, **kwargs):
        starts.append(kwargs)
        return hosting_model.PageStart("http://127.0.0.1:1/", None, page, True)

    monkeypatch.setattr(hosting_model, "start_server", recorded_start)
    if stopped == "during the lease wait":
        # The old server holds its lease through the restart's first pass, and the
        # plain stop runs in the pause before the next one.
        take_lease, sleep = hosting_model.take_lease, hosting_model.time.sleep
        held = iter([True])
        monkeypatch.setattr(
            hosting_model,
            "take_lease",
            lambda path: None if next(held, False) else take_lease(path),
        )
        paused = iter([True])

        def stop_in_the_pause(seconds):
            if next(paused, False):
                hosting_model.cmd_stop(page_dir)
            sleep(seconds)

        monkeypatch.setattr(hosting_model.time, "sleep", stop_in_the_pause)
    with hosting_model.restarting_server(page_dir, harness_model.session_harness()):
        assert not read_record(page_dir / "service.json")["enabled"]
        if stopped == "during the block":
            hosting_model.cmd_stop(page_dir)

    service = read_record(page_dir / "service.json")
    assert "restart" not in service
    if stopped == "never":
        assert service["enabled"]
        assert starts == [
            {
                "persistent": True,
                "revive": True,
                "harness": harness_model.session_harness(),
                "deadline": None,
            }
        ]
    else:
        assert not service["enabled"]
        assert starts == []


@pytest.mark.parametrize("record", ["this shape", "another shape"])
def test_a_restart_leaves_a_server_another_start_put_in_place_while_it_waits(
    page_dir, monkeypatch, record
):
    """A restart, such as `page init`'s, stops the server it finds as it begins and
    waits for that server to exit, and another start can commit its own server in
    that wait. The stop compares the server it found on every pass, under the lock
    that disables the service, so the other server keeps serving and the restart is
    refused before its block runs. A server whose record a Leaf of another `SERVICE`
    shape wrote is the one its lease names."""
    port = available_loopback_port()
    serving(page_dir, port, "persistent")
    if record == "another shape":
        server_model.SERVICE.remove(page_dir / "service.json")
        cleanup_model.write_json(older_service(page_dir), {"format": "leaf-service/0"})
    pending = [True]

    def between_passes(_seconds) -> None:
        if not pending.pop():
            pytest.fail("the restart stopped the server another start put in place")
        pending.append(False)
        # The server the stop disabled exits, and another start commits its own.
        leases_model.release_lease(HELD_LEASES.pop())
        another_start(page_dir, port)

    monkeypatch.setattr(hosting_model.time, "sleep", between_passes)
    with (
        pytest.raises(hosting_model.ServerReplaced),
        hosting_model.restarting_server(page_dir, None),
    ):
        pytest.fail("the restart ran its block")
    running = server_model.running_server(page_dir)
    assert running is not None and running["server_id"] == "another-server"


def test_a_restart_leaves_the_service_of_a_session_that_took_the_page_meanwhile(
    page_dir, monkeypatch
):
    """A re-vendor decides from the page's claim that its session may bring the
    service back, and another session can take the page before the service goes
    down. The stop then belongs to that session's service, not this one's, so it
    keeps running and the re-vendor is refused rather than run under the new owner."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    transaction_model.claim_page(page_dir)
    fixture_service(page_dir, available_loopback_port(), lifetime="session")
    restarting_for = harness_model.session_harness()
    decided = hosting_model.claim_is_active

    def taken_after_the_decision(claim):
        comes_back = decided(claim)
        monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s2")
        transaction_model.claim_page(page_dir)
        return comes_back

    monkeypatch.setattr(hosting_model, "claim_is_active", taken_after_the_decision)
    with (
        pytest.raises(Refused, match="another session took"),
        hosting_model.restarting_server(page_dir, restarting_for),
    ):
        pytest.fail("the re-vendor ran over another session's page")
    service = read_record(page_dir / "service.json")
    assert service["enabled"] and "restart" not in service


@pytest.mark.parametrize("lifetime", ["persistent", "session"])
def test_a_restart_for_another_session_refuses_a_held_page_before_it_stops(
    page_dir, lifetime
):
    """A restart for anyone but the session holding the page, such as a terminal's
    `server start` or the restart of a server that follows its copy while no
    session's Leaf acts for it, is refused while the page's server still runs,
    whatever the service's lifetime: only the holding session's Leaf serves it."""
    transaction_model.claim_page(page_dir)
    fixture_service(page_dir, available_loopback_port(), lifetime=lifetime)
    with (
        pytest.raises(Refused, match="is held by session"),
        hosting_model.restarting_server(page_dir, None),
    ):
        pytest.fail("the restart ran over a held page")
    service = read_record(page_dir / "service.json")
    assert service["enabled"] and "restart" not in service


def test_page_list_tracks_restarting_across_restart_phases(
    tmp_path, monkeypatch, dead_pid
):
    """`leaf page list` reports `restarting: True` with the recorded URL across every
    phase of `restarting_server` (stopped with restart mark, enabled while the
    replacement server binds, and freshly bound before `RowPublisher` writes its first
    row), including for an unclaimed persistent page, and clears it on failure, stop,
    or close."""
    from leaf.base import rows as rows_model
    from leaf.serving.server_rows import RowPublisher

    def by_page():
        return {entry["page"]: entry for entry in presence_model.page_list()}

    # 1. Claimed page restarting through block -> start_server.
    # Uses `dead=True` + `fixture_service` so `cmd_stop` does not wait on an
    # in-process `HELD_LEASES` lock with no serving thread to release it.
    claimed = tmp_path / "claimed"
    port = available_loopback_port()
    neighbour_page(claimed, title="Claimed Page", dead=True, port=port)
    fixture_service(claimed, port, lifetime="session")
    transaction_model.claim_page(claimed)
    claimed_key = str(claimed.resolve())
    expected_url = server_model.page_url("127.0.0.1", port, server_model.host_key())

    observed = {}

    def fake_start(page, **_kwargs):
        # During start_server, restart mark is still set until commit replaces it.
        observed["during_start"] = by_page()[claimed_key]
        return hosting_model.PageStart(expected_url, None, page, True)

    monkeypatch.setattr(hosting_model, "start_server", fake_start)
    with hosting_model.restarting_server(claimed, harness_model.session_harness()):
        observed["during_block"] = by_page()[claimed_key]

    assert observed["during_block"]["restarting"] is True
    assert observed["during_block"]["url"] == expected_url
    assert observed["during_block"]["on_user"] is None
    assert observed["during_start"]["restarting"] is True
    assert observed["during_start"]["url"] == expected_url
    assert observed["during_start"]["on_user"] is None
    # After restarting_server exits without a live replacement committing, mark is cleared.
    assert "restart" not in read_record(claimed / "service.json")
    assert by_page()[claimed_key]["restarting"] is False
    assert by_page()[claimed_key]["url"] is None

    # A yield failure also clears the restart mark so a stopped page is not stuck restarting.
    fixture_service(claimed, port, lifetime="session")
    with (
        pytest.raises(RuntimeError, match="boom"),
        hosting_model.restarting_server(claimed, harness_model.session_harness()),
    ):
        raise RuntimeError("boom")
    assert "restart" not in read_record(claimed / "service.json")
    assert by_page()[claimed_key]["restarting"] is False
    assert by_page()[claimed_key]["url"] is None

    # 2. Freshly bound server before its first row lands (pre-row window), then closed row.
    fresh = tmp_path / "fresh"
    fresh_port = available_loopback_port()
    fresh_url = neighbour_page(fresh, title="Fresh Page", port=fresh_port)
    transaction_model.claim_page(fresh)
    fresh_key = str(fresh.resolve())
    assert by_page()[fresh_key]["restarting"] is False
    assert by_page()[fresh_key]["on_user"] == 0

    rows_model.ROW.remove(rows_model.row_path(fresh))
    pre_row = by_page()[fresh_key]
    assert pre_row["restarting"] is True
    assert pre_row["url"] == fresh_url
    assert pre_row["on_user"] is None

    # Publishing a closed row flips restarting back to False (closed != starting).
    append_carried_log_record(
        fresh, {"kind": "status", "author": "agent", "state": "closed"}
    )
    server_id = read_record(fresh / "service.json")["server_id"]
    RowPublisher(fresh, server_id).refresh()
    closed = by_page()[fresh_key]
    assert closed["restarting"] is False
    assert closed["url"] == fresh_url
    assert closed["on_user"] is None

    # 3. Unclaimed persistent page stays listed while restarting (row kept until done),
    # and clears its restart mark when start_server fails.
    persistent = tmp_path / "persistent"
    p_port = available_loopback_port()
    neighbour_page(persistent, title="Persistent Page", dead=True, port=p_port)
    p_service = fixture_service(persistent, p_port, lifetime="persistent")
    RowPublisher(persistent, p_service["server_id"]).refresh()
    p_url = server_model.page_url("127.0.0.1", p_port, server_model.host_key())
    p_key = str(persistent.resolve())

    def failing_start(_page, **_kwargs):
        observed["persistent_during_start"] = by_page()[p_key]
        raise StartRefused("bind failed")

    monkeypatch.setattr(hosting_model, "start_server", failing_start)
    with (
        pytest.raises(Refused, match="did not start again"),
        hosting_model.restarting_server(persistent, None),
    ):
        observed["persistent_during_block"] = by_page()[p_key]

    assert observed["persistent_during_block"]["restarting"] is True
    assert observed["persistent_during_block"]["url"] == p_url
    assert observed["persistent_during_start"]["restarting"] is True
    assert observed["persistent_during_start"]["url"] == p_url
    assert "restart" not in read_record(persistent / "service.json")
    assert p_key not in by_page()

    # 4. A leftover mark from a killed restarter reads as stopped (and lets
    # live_servers drop its stale row) unless a detached replacement holds SERVER_LOCK.
    write_record(
        persistent / "service.json",
        {**p_service, "enabled": False, "restart": f"{dead_pid}:deadmark"},
    )
    RowPublisher(persistent, p_service["server_id"]).refresh()
    assert p_key not in by_page()
    assert not rows_model.ROW.file(rows_model.row_path(persistent)).exists()

    # Same dead restarter pid, but a detached replacement holds SERVER_LOCK (binding):
    # still reads as restarting until that lease drops or commits.
    lease = hosting_model._take_server_lease(persistent)
    try:
        write_record(
            persistent / "service.json",
            {**p_service, "enabled": True, "restart": f"{dead_pid}:deadmark"},
        )
        RowPublisher(persistent, p_service["server_id"]).refresh()
        binding = by_page()[p_key]
        assert binding["restarting"] is True
        assert binding["url"] == p_url
    finally:
        leases_model.release_lease(lease)
    assert p_key not in by_page()


CODEX_COPY = ("plugins", "cache", "leaf", "leaf", "local")
ANTIGRAVITY_COPY = (".gemini", "config", "plugins", "leaf")
CLAUDE_CODE_COPY = ("plugins", "cache", "leaf", "leaf", "0a0a0a0a0a0a")
COPIES = {
    "codex": CODEX_COPY,
    "antigravity": ANTIGRAVITY_COPY,
    "pi": (".pi", "agent", "git", "github.com", "max-sixty", "leaf"),
    "codex, once the session ended": CODEX_COPY,
    "claude-code": CLAUDE_CODE_COPY,
    "claude-code, once the session loads an update": CLAUDE_CODE_COPY,
    "claude-code, once the session moves on again": CLAUDE_CODE_COPY,
    "preview, when the session's hooks run another copy": CLAUDE_CODE_COPY,
    "checkout, when the session's hooks run another copy": ("checkout",),
}
# The copy the session's hooks record from the server's first pass on, where it
# changes.
HOOKS_MOVE_TO = {
    "claude-code, once the session loads an update": (
        *CLAUDE_CODE_COPY[:-1],
        "1b1b1b1b1b1b",
    ),
    "claude-code, once the session moves on again": (
        *CLAUDE_CODE_COPY[:-1],
        "1b1b1b1b1b1b",
    ),
    "preview, when the session's hooks run another copy": (
        *CLAUDE_CODE_COPY[:-1],
        "1b1b1b1b1b1b",
    ),
    "checkout, when the session's hooks run another copy": (
        *CLAUDE_CODE_COPY[:-1],
        "1b1b1b1b1b1b",
    ),
}
# The copy the session's hooks record from the server's second pass on, where the
# first copy it asked kept the server running.
HOOKS_MOVE_AGAIN = {
    "claude-code, once the session moves on again": (
        *CLAUDE_CODE_COPY[:-1],
        "2c2c2c2c2c2c",
    ),
}


@pytest.mark.parametrize("copy", COPIES)
def test_a_server_has_the_copy_its_session_runs_restart_it(
    claimed, tmp_path, monkeypatch, installed_copy, copy
):
    """A server follows the copy the session holding its page runs. Claude Code
    installs an update at a new path without `.git`, which the session's hooks
    record once the session loads it. Codex and Antigravity replace their copy by
    moving it aside and renaming another into its path, and Pi resets its git clone
    in place and then removes its `.venv`. A server the old copy started has the
    new copy restart it once a pass finds it: it starts `server _follow` once,
    through the new copy's launcher, naming itself, tries again when that launch
    fails, and goes on serving until that restart stops it. Where that copy left it
    running, it asks again only once the session's hooks run yet another copy. The
    child's environment names no harness; it reads the session from the page's claim.
    A server whose session has ended retires after its grace instead, as does one
    from Claude Code's copy whose `.venv` Claude Code deleted during GC, one
    serving a preview, and one a git checkout started."""
    follows = copy in (
        "codex",
        "antigravity",
        "pi",
        "claude-code, once the session loads an update",
        "claude-code, once the session moves on again",
    )
    dir_swap = COPIES[copy] in (CODEX_COPY, ANTIGRAVITY_COPY)
    root = tmp_path.joinpath(*COPIES[copy])
    hooks = tmp_path.joinpath(*HOOKS_MOVE_TO.get(copy, COPIES[copy]))
    clone = COPIES[copy] not in (CLAUDE_CODE_COPY, ANTIGRAVITY_COPY)
    for directory in (".venv", ".git") if clone else (".venv",):
        (root / directory).mkdir(parents=True)
    if copy.startswith("preview,"):
        service_model.PREVIEW.write(
            claimed / "preview.json",
            {
                "example": "triage-board",
                "checkout": "arm",
                "interaction": "user",
                "started": "2026-11-29T12:00:00Z",
                "input": {"source": "a" * 64, "authored": "b" * 64},
            },
        )
    serving(claimed, available_loopback_port(), "session")
    sessions_model.record_hook_seen("s1", root)
    if copy == "codex, once the session ended":
        sessions_model.end_harness_instance("s1")
    installed_copy(root)
    attempts, replaced = [], []
    refusals = iter([StartRefused("the new copy could not build its environment")])
    passes = itertools.count()

    @contextlib.contextmanager
    def starting(arguments, *, harness, launcher, **_options):
        assert replaced, "the server followed before another copy stood at its path"
        assert server_model.running_server(claimed), "the server stopped first"
        attempts.append((arguments, harness, launcher))
        if refusal := next(refusals, None):
            raise refusal
        yield {}

    class Inline:
        """A thread that runs as it starts, so a pass that follows has followed by
        its end."""

        def __init__(self, *, target, args, daemon):
            self.start = lambda: target(*args)

    def next_pass(seconds):
        if not seconds:
            return  # the follow's pause before it tries again
        number = next(passes)
        if number == 0 and dir_swap:
            root.rename(tmp_path / "replaced")
        elif number == 0 and copy in HOOKS_MOVE_TO:
            (hooks / "bin").mkdir(parents=True)
            (hooks / "bin" / "leaf").touch(mode=0o755)
            sessions_model.record_hook_seen("s1", hooks)
            replaced.append(copy)
        elif number == 0:
            (root / ".venv").rmdir()
            replaced.append(copy)
        elif number == 1 and dir_swap:
            assert attempts == [], "the server followed while no copy stood there"
            (root / (".git" if clone else ".antigravity-plugin")).mkdir(parents=True)
            replaced.append(copy)
        elif number == 1 and copy in HOOKS_MOVE_AGAIN:
            again = tmp_path.joinpath(*HOOKS_MOVE_AGAIN[copy])
            (again / "bin").mkdir(parents=True)
            (again / "bin" / "leaf").touch(mode=0o755)
            sessions_model.record_hook_seen("s1", again)
        elif number == 3:
            service = server_model.read_service(claimed)
            assert service is not None
            server_model.write_service(claimed, {**service, "enabled": False})

    class Stopped(BaseException):
        pass

    def stopped(status):
        assert status == 0
        raise Stopped

    monkeypatch.setattr(lifetime_model, "starting_detached", starting)
    monkeypatch.setattr(lifetime_model, "retry_delay", lambda _failures: 0)
    monkeypatch.setattr(lifetime_model, "threading", SimpleNamespace(Thread=Inline))
    monkeypatch.setattr(
        lifetime_model, "time", SimpleNamespace(sleep=next_pass, monotonic=lambda: 0)
    )
    monkeypatch.setattr(lifetime_model, "exit_serving", stopped)
    with pytest.raises(Stopped):
        lifetime_model.stop_when_service_ends(claimed)
    if not follows:
        assert attempts == []
        return
    arguments = ["server", "_follow", str(claimed), "--server-id", "fixture-server"]
    launch = (arguments, None, (hooks / "bin" / "leaf").resolve())
    if copy in HOOKS_MOVE_AGAIN:
        again = tmp_path.joinpath(*HOOKS_MOVE_AGAIN[copy])
        assert attempts == [launch] * 2 + [
            (arguments, None, (again / "bin" / "leaf").resolve())
        ]
    else:
        assert attempts == [launch] * 2


@pytest.mark.parametrize("in_place", [True, False], ids=["in-place", "foreign"])
def test_follow_copy_retries_in_place_rename_gap_and_abandons_vanished_foreign_copy(
    claimed, tmp_path, monkeypatch, in_place
):
    """During an in-place rename swap (`root == PLUGIN_ROOT`), `root` can briefly
    vanish between the two renames; `_follow_copy` keeps retrying until the new
    copy lands. A foreign path (`root != PLUGIN_ROOT`, as a GC'd Claude Code cache
    entry) that vanished stops retrying instead of spinning forever."""
    target = tmp_path / ("same" if in_place else "foreign")
    monkeypatch.setattr(
        lifetime_model, "PLUGIN_ROOT", target if in_place else tmp_path / "mine"
    )
    monkeypatch.setattr(lifetime_model, "retry_delay", lambda _failures: 0)
    monkeypatch.setattr(lifetime_model.time, "sleep", lambda _seconds: None)
    calls = 0

    @contextlib.contextmanager
    def starting(*_args, **_kwargs):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise FileNotFoundError(str(target / "bin" / "leaf"))
        yield {}

    serving(claimed, available_loopback_port(), "session")
    monkeypatch.setattr(lifetime_model, "starting_detached", starting)
    lifetime_model.follow_server(claimed, "fixture-server", target)
    assert calls == (2 if in_place else 1)


def test_a_new_copy_restarts_only_the_server_that_asked(claimed, monkeypatch):
    """`server _follow` from the copy that replaced a server's own answers as soon
    as it runs, then restarts that server, and only that one, under itself, at its
    address and for the session holding the page (`vendoring.follow_copy`). A server
    whose session has ended keeps running and retires after its grace, which is no
    failure of the follow."""
    serving(claimed, available_loopback_port(), "session")
    claim = service_model.page_claim(claimed)
    assert claim is not None
    holder = harness_model.claim_harness(claim)
    restarted, asking = [], {}

    @contextlib.contextmanager
    def restarting(page_dir, harness, server_id):
        heard, _, _ = select.select([asking["server"]], [], [], 0)
        assert heard, "the restart began before the server had its answer"
        restarted.append((page_dir, harness, server_id))
        yield

    monkeypatch.setattr(vendoring_model, "restarting_server", restarting)
    assert follow(claimed, "fixture-server", asking).exit_code == 0
    assert restarted == [(claimed, holder, "fixture-server")]
    sessions_model.end_harness_instance("s1")
    assert follow(claimed, "fixture-server", asking).exit_code == 0
    assert restarted == [(claimed, holder, "fixture-server")]


@pytest.mark.parametrize("replaced_when", ["before restart", "during restart"])
def test_follow_copy_hands_over_when_replaced_in_place_and_revives_stopped_service(
    claimed, tmp_path, monkeypatch, installed_copy, replaced_when
):
    """Back-to-back in-place updates can replace the copy running `server _follow`
    before it touches the old server or after it stops the old server and fails to
    spawn its replacement from its deleted `.venv`. Either way, the displaced follow
    hands the baton to the copy now at `PLUGIN_ROOT` instead of abandoning the page,
    and that copy revives the enabled service matching `server_id` even when the old
    server is already down."""
    root = tmp_path / "leaf-copy"
    (root / ".antigravity-plugin").mkdir(parents=True)
    resolved = installed_copy(root)
    monkeypatch.setattr(lifetime_model, "PLUGIN_ROOT", resolved)
    monkeypatch.setattr(lifetime_model, "retry_delay", lambda _failures: 0)
    monkeypatch.setattr(lifetime_model.time, "sleep", lambda _seconds: None)
    serving(claimed, available_loopback_port(), "session")
    claim = service_model.page_claim(claimed)
    assert claim is not None
    holder = harness_model.claim_harness(claim)

    def swap_plugin_root():
        root.rename(tmp_path / "leaf-copy-old")
        (root / ".antigravity-plugin").mkdir(parents=True)

    handed_over, restarted = [], []

    @contextlib.contextmanager
    def starting(arguments, *, harness, launcher, **_options):
        handed_over.append((arguments, harness, launcher))
        yield {}

    @contextlib.contextmanager
    def failing_restart(page_dir, harness, server_id):
        restarted.append((page_dir, harness))
        # Simulate `cmd_stop` having already stopped the old server while leaving
        # `service.json` enabled with the old `server_id`, then `start_server` failing
        # after the in-place update replaced this copy's `.venv`.
        (page_dir / "server.lock").unlink(missing_ok=True)
        swap_plugin_root()
        raise Refused("the page's server did not start again: venv removed")

    monkeypatch.setattr(lifetime_model, "starting_detached", starting)
    if replaced_when == "before restart":
        swap_plugin_root()
        monkeypatch.setattr(
            vendoring_model,
            "restarting_server",
            lambda *_a, **_kw: pytest.fail(
                "a replaced follow stopped the live server instead of handing over"
            ),
        )
    else:
        monkeypatch.setattr(vendoring_model, "restarting_server", failing_restart)

    vendoring_model.follow_copy(claimed, "fixture-server")

    assert handed_over == [
        (
            ["server", "_follow", str(claimed), "--server-id", "fixture-server"],
            None,
            (root / "bin" / "leaf").resolve(),
        )
    ]
    if replaced_when == "before restart":
        assert restarted == []
        return

    # The successor follow arrives after the old server was already stopped
    # (`running_server` is None), while `service.json` is still enabled with
    # `fixture-server`: it revives the service instead of returning early.
    assert server_model.running_server(claimed) is None
    revived = []

    @contextlib.contextmanager
    def reviving_restart(page_dir, harness, server_id):
        revived.append((page_dir, harness))
        yield

    # The successor process started after the swap, so its startup descriptor
    # names the replacement directory.
    installed_copy(root)
    monkeypatch.setattr(vendoring_model, "restarting_server", reviving_restart)
    assert follow(claimed, "fixture-server", {}).exit_code == 0
    assert revived == [(claimed, holder)]


def test_server_preloads_serving_modules_and_exit_needs_no_deleted_venv(page_dir):
    """`LeafHTTPServer.__init__` loads uvicorn's HTTP protocol, event loop, and
    lifespan modules before `commit()` advertises the server, and `exit_serving`
    exits cleanly without importing `app_server` when no private App Server was
    started."""
    probe = """
import os, sys
from pathlib import Path
from leaf.pages.hosting import LeafHTTPServer
from leaf.serving import server_lifetime
from leaf.serving.http import page_endpoint

endpoint = page_endpoint(Path(sys.argv[1]), "test-token")
httpd = LeafHTTPServer(("127.0.0.1", 0), endpoint)
httpd.server_close()
missing = [
    name
    for name in (
        "h11",
        "uvicorn.protocols.http.h11_impl",
        "uvicorn.loops.asyncio",
        "uvicorn.lifespan.off",
    )
    if name not in sys.modules
]
assert not missing, f"modules left unloaded after LeafHTTPServer.__init__: {missing}"

# Block importing `app_server` (as happens when an in-place update replaces the copy)
# and verify `exit_serving` still reaches `os._exit` without raising `ImportError`.
sys.modules["leaf.agents.app_server"] = None
exited = []
os._exit = lambda code: exited.append(code)
server_lifetime.exit_serving(0)
assert exited == [0]
"""
    result = subprocess.run(
        [sys.executable, "-c", probe, str(page_dir)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr


def follow(page_dir: Path, server_id: str, asking: dict):
    """Run `server _follow` for the server `server_id` names, as a server that
    accepts the answer as it hears it, which it keeps at `asking["server"]` while the
    command runs."""
    asking["server"], child = socket.socketpair()
    with asking["server"]:
        asking["server"].sendall(b"\n")
        return CliRunner().invoke(
            cli_model.cli,
            [
                *("server", "_follow", str(page_dir), "--server-id", server_id),
                *("--handshake", str(child.detach())),
            ],
        )


@pytest.mark.parametrize("hooks_run", ["this Leaf", "another Leaf"])
def test_a_new_copy_renews_a_page_left_at_an_older_protocol_first(
    claimed, monkeypatch, hooks_run
):
    """An update that moves the page protocol leaves the page at the old one, which
    the new copy can't serve. `server _follow` renews it first, for the session
    holding the page, as that session's next hook would, and queues what holds the
    renewal back for the session. The renewal restarts the server, so the follow
    finds another server in place of the one that asked and restarts nothing more.
    Where the session's hooks run another Leaf, the page stays at the protocol they
    read."""
    sessions_model.record_hook_seen(
        "s1",
        Path("/another/leaf")
        if hooks_run == "another Leaf"
        else cleanup_model.PLUGIN_ROOT,
    )
    fixture_service(claimed, available_loopback_port(), "session")
    claim = service_model.page_claim(claimed)
    assert claim is not None
    held_back = Finding(
        "unready-reinit", values={"page": str(claimed), "errors": ["not activated"]}
    )
    renewals = []

    def renew(page_dir, harness, server_id):
        assert server_id == "fixture-server", "the renewal doesn't name its server"
        renewals.append((page_dir, harness))
        service = server_model.read_service(page_dir)
        assert service is not None
        server_model.write_service(page_dir, {**service, "server_id": "renewed"})
        return held_back

    starts = []
    monkeypatch.setattr(vendoring_model, "renew_layer", renew)
    monkeypatch.setattr(
        hosting_model, "start_server", lambda page, **_kwargs: starts.append(page)
    )
    assert follow(claimed, "fixture-server", {}).exit_code == 0
    if hooks_run == "another Leaf":
        assert renewals == []
        assert agent_queue_model.waking("s1") == []
        return
    assert renewals == [(claimed, harness_model.claim_harness(claim))]
    assert starts == [], "the follow restarted the renewed server again"
    assert agent_queue_model.waking("s1") == [str(held_back)]


def test_a_stale_follow_leaves_the_server_that_took_its_place(page_dir, monkeypatch):
    """A server can ask the new copy to follow it, and another start can put its own
    server in place on the page before the follow runs. Where the page is at an
    older page protocol, the follow's renewal restarts the page's server, and its
    stop finds, under the lock that would disable the service, that the server in
    place is not the one that asked: that server keeps running and the page keeps
    its protocol, as a page that needs no renewal keeps its server."""
    serving(page_dir, available_loopback_port(), "session")
    foreign = vendored_at_another_protocol(page_dir)
    monkeypatch.setattr(
        hosting_model.time,
        "sleep",
        lambda _seconds: pytest.fail(
            "the stale follow stopped the server in its place"
        ),
    )
    monkeypatch.setattr(
        hosting_model,
        "start_server",
        lambda *_args, **_kwargs: pytest.fail("the stale follow restarted the page"),
    )
    follow(page_dir, "the-server-that-asked", {})
    running = server_model.running_server(page_dir)
    assert running is not None and running["server_id"] == "fixture-server"
    layer = json.loads((page_dir / schema_model.LAYER_FILE).read_text())
    assert layer["format"] == f"leaf-layer/{foreign}"


def test_a_follow_leaves_the_server_another_start_put_in_place(claimed, monkeypatch):
    """A follow decides to restart the server that asked, and a revival, or another
    start that leaves the page's claim as it was, can put its own server on the page
    before the follow's restart reads the service. The follow's stop compares the
    server that asked under the lock that disables the service, so the other server
    keeps serving and the follow restarts nothing."""
    port = available_loopback_port()
    serving(claimed, port, "session")
    restart = vendoring_model.restarting_server

    def replaced_first(*args, **kwargs):
        # The server that asked has died, and a start revives the page.
        leases_model.release_lease(HELD_LEASES.pop())
        another_start(claimed, port)
        return restart(*args, **kwargs)

    monkeypatch.setattr(vendoring_model, "restarting_server", replaced_first)
    monkeypatch.setattr(
        hosting_model.time,
        "sleep",
        lambda _seconds: pytest.fail("the follow stopped the server in its place"),
    )
    starts = []
    monkeypatch.setattr(
        hosting_model, "start_server", lambda page, **_kwargs: starts.append(page)
    )

    vendoring_model.follow_copy(claimed, "fixture-server")

    running = server_model.running_server(claimed)
    assert running is not None and running["server_id"] == "another-server"
    assert "restart" not in running
    assert starts == []


def another_start(page_dir: Path, port: int) -> None:
    """Commit a server another start put on the page while no other holds its lease:
    the lease naming it, and this shape's service record naming it, as `cmd_serve`
    commits one."""
    lease = hosting_model._take_server_lease(page_dir)
    lease.write(b"another-server")
    lease.flush()
    HELD_LEASES.append(lease)
    service = fixture_service(page_dir, port, "persistent")
    write_record(page_dir / "service.json", {**service, "server_id": "another-server"})


def test_server_maintenance_needs_no_native_subscription(page_dir, monkeypatch):
    """Retained servers publish rows and retire without spending native watchers.

    Advance maintenance after a log append and then a service withdrawal. Both
    loops must still read the files and act on the next look.
    """
    from leaf.base import rows
    from leaf.log import file_changes
    from leaf.serving import server_rows

    fixture_service(page_dir, available_loopback_port(), lifetime="persistent")

    def forbidden(*_args, **_kwargs):
        pytest.fail("server maintenance allocated a native subscription")

    monkeypatch.setattr(file_changes, "FileChanges", forbidden)
    publisher = server_rows.RowPublisher(page_dir, "maintenance-test")
    monkeypatch.setattr(
        server_rows,
        "exit_serving",
        lambda status: pytest.fail(f"row publisher exited with status {status}"),
    )

    class Finished(BaseException):
        pass

    seen = []

    def after_row(seconds):
        assert seconds == presence_model.PRESENCE_CACHE_S
        record = rows.ROW.read(publisher.path)
        assert record is not None
        row = record["row"]
        seen.append(row["threads"]["open"])
        if len(seen) == 1:
            assert seen == [0]
            append_carried_log_record(
                page_dir, {"kind": "comment", "author": "user", "text": "why?"}
            )
            return
        assert seen == [0, 1]
        raise Finished

    with monkeypatch.context() as timer:
        timer.setattr(
            server_rows,
            "time",
            SimpleNamespace(
                monotonic=time.monotonic,
                time=time.time,
                sleep=after_row,
            ),
        )
        with pytest.raises(Finished):
            publisher.run()

    def stop_after_check(_seconds):
        service = server_model.read_service(page_dir)
        assert service is not None
        server_model.write_service(page_dir, {**service, "enabled": False})

    def exited(status):
        assert status == 0
        raise Finished

    monkeypatch.setattr(lifetime_model, "time", SimpleNamespace(sleep=stop_after_check))
    monkeypatch.setattr(lifetime_model, "exit_serving", exited)
    with pytest.raises(Finished):
        lifetime_model.stop_when_service_ends(page_dir)


def test_a_claim_takes_the_job_lifetime_only_for_the_jobs_own_session(
    page_dir, tmp_path, monkeypatch
):
    """CLAUDE_JOB_DIR is inherited, so a session started under a background job's
    shell tool carries the job's directory while being a process of its own: its
    claim names its pid. A job record that is not there is refused, since a claim
    written on it would be over before the server it licensed came up."""
    job = tmp_path / "job"
    job.mkdir()
    cleanup_model.write_json(job / "state.json", {"sessionId": "the-job"})
    monkeypatch.setenv("CLAUDE_JOB_DIR", str(job))
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "nested")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    assert transaction_model.claim_page(page_dir)
    claim_record = service_model.page_claim(page_dir)
    assert claim_record is not None
    assert claim_record["pid"] == os.getpid()
    value_2 = service_model.page_claim(page_dir)
    assert value_2 is not None
    assert "job" not in value_2

    (job / "state.json").unlink()
    with pytest.raises(Refused, match="names no job record"):
        transaction_model.claim_page(page_dir)


def test_a_claim_takes_the_app_lifetime_only_for_the_apps_own_session(
    page_dir, tmp_path, monkeypatch
):
    """CLAUDE_CODE_HOST_SESSION_ID is inherited, so a session started under an app
    session's shell tool names the app's record while being a process of its own;
    so does a session whose app keeps no record."""
    monkeypatch.setenv("HOME", str(tmp_path))
    record = (
        tmp_path
        / "Library/Application Support/Claude/claude-code-sessions/acct/org"
        / "local_one.json"
    )
    record.parent.mkdir(parents=True)
    cleanup_model.write_json(record, {"cliSessionId": "the-app", "isArchived": False})
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "nested")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    for host in ("local_one", "local_unrecorded"):
        monkeypatch.setenv("CLAUDE_CODE_HOST_SESSION_ID", host)
        harness_3 = harness_model.session_harness()
        assert harness_3 is not None
        assert harness_3.lifetime() == {"pid": os.getpid()}


def test_server_stop_disables_desired_state_without_signalling_a_pid(
    page_dir, monkeypatch
):
    write_record(
        page_dir / "service.json",
        {
            "host": "127.0.0.1",
            "bind": "127.0.0.1",
            "port": 41000,
            "enabled": True,
            "lifetime": "persistent",
        },
    )
    (page_dir / "server.lock").write_bytes(b"")

    def unexpected_signal(*_args):
        pytest.fail("an unlocked record's pid was signalled")

    monkeypatch.setattr(os, "kill", unexpected_signal)

    assert hosting_model.cmd_stop(page_dir) is False
    assert read_record(page_dir / "service.json")["enabled"] is False


def test_server_stop_waits_for_the_live_server_to_release_its_lease(
    page_dir, persistent_server
):
    server = persistent_server(page_dir)
    # The ready lines are printed inside the server's startup page lock. Let that
    # transaction finish before pausing the process, so this checks the live lease
    # barrier rather than freezing startup while it still owns the page lock.
    with leases_model.page_locked(page_dir):
        pass
    os.kill(server.pid, signal.SIGSTOP)
    outcomes, errors = [], []

    def stop():
        try:
            outcomes.append(hosting_model.cmd_stop(page_dir))
        except BaseException as error:
            errors.append(error)

    stopping = threading.Thread(target=stop)
    stopping.start()
    try:
        wait_for(
            lambda: read_record(page_dir / "service.json")["enabled"],
            lambda enabled: not enabled,
            failure="server stop never disabled the service",
        )
        returned_while_paused = not stopping.is_alive()
    finally:
        os.kill(server.pid, signal.SIGCONT)
    stopping.join(timeout=STATED_TIMEOUT)
    assert not stopping.is_alive(), "server stop never returned once the server resumed"
    server.wait(timeout=STATED_TIMEOUT)

    assert not returned_while_paused, "server stop returned before lock release"
    assert not stopping.is_alive(), "server stop did not cross the release barrier"
    assert errors == []
    assert outcomes == [True]
    assert not leases_model.lock_is_held(page_dir / "server.lock")


def test_server_run_persistent_declines_the_claim_a_harness_session_offers(
    page_dir, spawn
):
    """`--lifetime persistent` from inside a harness is the bare-shell statement made
    explicit: the launch declines the claim it could have made, so the server
    records the persistent lifetime and the page stays nobody's — no watcher
    thread to stop it when the harness pid goes, no SessionEnd reaper. The harness is
    the suite's own session, which every command here already runs under. Its user
    stops it with Ctrl-C, which ends it at once, as `server stop` does
    (`exit_serving`), with SIGINT's status."""
    process = spawn(
        [
            *LEAF_COMMAND,
            "server",
            "run",
            "--lifetime",
            "persistent",
            str(page_dir),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    reading = json.loads(process.stdout.readline())
    assert reading["url"].startswith("http://127.0.0.1:")
    assert reading["lifetime"] == "persistent"
    assert read_record(page_dir / "service.json")["lifetime"] == "persistent"
    assert service_model.page_claim(page_dir) is None

    process.send_signal(signal.SIGINT)
    _, error = process.communicate(timeout=STATED_TIMEOUT)
    assert process.returncode == 128 + signal.SIGINT, error


def test_server_run_temporary_uses_the_browser_harness_boundary(page_dir, spawn):
    """A temporary serve is real HTTP with process-owned lifetime and access.

    It writes neither half of durable delivery: no service for a later wait to revive,
    and no claim for this test's harness session to watch.
    """
    process = spawn(
        [*LEAF_COMMAND, "server", "run", "--lifetime", "temporary", str(page_dir)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    ready = process.stdout.readline()
    reading = json.loads(ready)
    url = reading["url"]
    assert url.startswith("http://127.0.0.1:")
    assert reading["lifetime"] == "temporary"
    state = urllib.parse.urlsplit(url)._replace(path="/api/state").geturl()
    assert urllib.request.urlopen(state).status == 200
    assert not server_model.SERVICE.file(page_dir / "service.json").exists()
    assert service_model.page_claim(page_dir) is None

    process.send_signal(signal.SIGINT)
    output, error = process.communicate(timeout=STATED_TIMEOUT)
    assert process.returncode == 1, error
    assert json.loads(output)["error"] == "interrupted"
    command = read_interactions(page_dir, types=("leaf_command",))[-1]
    assert command["command"] == "server run"
    assert command["stdoutBytes"] == len((ready + output).encode())


# The refusal Codex's macOS sandbox makes of a listing of every process, with the
# same error psutil raises there.
PROCESS_LISTING_REFUSED = (
    '(version 1)(allow default)(deny sysctl-read (sysctl-name "kern.proc.all"))'
)


@pytest.mark.parametrize("subcommand", ["start", "run"])
def test_server_persistent_refuses_held_page_before_stopping(
    page_dir, monkeypatch, subcommand
):
    """`--lifetime persistent` on a page held by another live session refuses before
    stopping the running server, on both `server start` and `server run`."""
    serving(page_dir, 1, "session")
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "other-session")
    record_claim(page_dir, id="live-owner", pid=os.getpid())
    result = CliRunner().invoke(
        cli_model.cli, ["server", subcommand, "--lifetime", "persistent", str(page_dir)]
    )
    assert result.exit_code != 0
    assert "leaf page claim" in result.output
    assert read_record(page_dir / "service.json")["enabled"] is True


# A server a Leaf of another `SERVICE` shape started: it holds the serving lease
# and exits once its record, in that shape's file, is gone, as
# `server_lifetime.stop_when_service_ends` does.
OLDER_SERVER = """
import sys, time
from pathlib import Path
from leaf.base.leases import take_lease
page, record = Path(sys.argv[1]), Path(sys.argv[2])
lease = take_lease(page / "server.lock")
print("held" if lease else "refused", flush=True)
while record.exists():
    time.sleep(0.02)
"""


def older_service(page_dir):
    """Where a Leaf of another `SERVICE` shape keeps the page's service record."""
    return page_dir / "service@0.json"


def older_server(page_dir, spawn):
    """A persistent serve a Leaf of another `SERVICE` shape started: its record in
    that shape's file, and a process holding the lease over it."""
    cleanup_model.write_json(
        older_service(page_dir),
        {
            "format": "leaf-service/0",
            "host": "127.0.0.1",
            "bind": "127.0.0.1",
            "port": 1,
            "enabled": True,
            "lifetime": "standing",
        },
    )
    process = spawn(
        [
            sys.executable,
            "-c",
            OLDER_SERVER,
            str(page_dir),
            str(older_service(page_dir)),
        ],
        stdout=subprocess.PIPE,
        text=True,
    )
    assert process.stdout.readline().strip() == "held"
    return process


def test_a_service_record_this_version_cannot_read_is_no_service(page_dir, spawn):
    """A Leaf of another `SERVICE` shape keeps its serve's record in that shape's
    file, which this version reads as no service, so a persistent start is not
    refused as a session server. An explicit stop removes that record, which is what
    ends a server the other Leaf runs over it, and reports it stopped: whether a
    server ran is the lease's to say, not the record's."""
    process = older_server(page_dir, spawn)
    assert server_model.read_service(page_dir) is None
    assert server_model.running_server(page_dir) is None
    assert hosting_model._reuse_server(page_dir, None, persistent=True) is None
    # A start can reach that server neither to reuse it nor to stop it, so it names
    # the stop that can.
    with pytest.raises(Refused) as refused:
        hosting_model._take_server_lease(page_dir)
    assert f"run `leaf server stop {page_dir}`, then `leaf server start" in str(
        refused.value
    )

    assert hosting_model.cmd_stop(page_dir) is True
    assert not older_service(page_dir).exists()
    assert process.wait(timeout=STATED_TIMEOUT) == 0
    assert not leases_model.lock_is_held(page_dir / "server.lock")


def test_a_stop_ends_another_shapes_server_beside_this_shapes_record(page_dir, spawn):
    """A page this Leaf served before a Leaf of another `SERVICE` shape served it
    keeps both records, and the server running is that Leaf's. A stop removes that
    record too, which ends its server, and returns once the lease is free, rather
    than disabling only its own record and waiting on a server that never exits."""
    fixture_service(page_dir, available_loopback_port(), "persistent")
    process = older_server(page_dir, spawn)
    own = server_model.read_service(page_dir)
    assert own is not None and own["enabled"]

    assert hosting_model.cmd_stop(page_dir) is True
    assert not older_service(page_dir).exists()
    assert process.wait(timeout=STATED_TIMEOUT) == 0
    assert not leases_model.lock_is_held(page_dir / "server.lock")


def test_a_re_vendor_stops_a_server_whose_record_it_cannot_read(
    page_dir, spawn, capsys
):
    """`page init` re-vendors with no server running, since the layer a server serves
    is what the re-vendor replaces. A server a Leaf of another `SERVICE` shape
    runs over its own record is still running, so the re-vendor stops it first, and
    it stays stopped: there is no lifetime this version could bring it back
    under."""
    process = older_server(page_dir, spawn)
    with hosting_model.restarting_server(page_dir, harness_model.session_harness()):
        assert not leases_model.lock_is_held(page_dir / "server.lock")
    assert process.wait(timeout=STATED_TIMEOUT) == 0
    assert not older_service(page_dir).exists()
    assert "stays stopped" in capsys.readouterr().err
