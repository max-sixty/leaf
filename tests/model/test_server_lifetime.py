"""A page server's lifetime: `server start`, `stop` and `run`, persistent, session,
background-job and desktop-app lifetimes, the reaper that retires a server, and restarts across a
re-vendor."""

import contextlib
import itertools
import json
import os
import re
import select
import shutil
import signal
import socket
import subprocess
import sys
import threading
import urllib.parse
import urllib.request
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

import psutil
import pytest
from conftest import LEAF_COMMAND
from interact_support import (
    HELD_LEASES,
    PAGE,
    PLUGIN_ROOT,
    STATED_TIMEOUT,
    append_carried_log_record,
    available_loopback_port,
    claim_page,
    fetch,
    fixture_service,
    follow_in_process,
    hooks_ran_another_leaf,
    leaf,
    neighbour_page,
    read_record,
    record_claim,
    serving,
    starting_sockets,
    vendored_at_another_protocol,
    wait_for,
    write_record,
)

from leaf.agents import agent_queue as agent_queue_model
from leaf.agents import presence as presence_model
from leaf.base import claims as claims_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import schema as schema_model
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.detached import StartRefused, StillStarting
from leaf.base.event_reader import read_events
from leaf.base.findings import Finding
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.base.refusals import Refused
from leaf.commands import reconnect as reconnect_model
from leaf.log.observation_log import read_observations
from leaf.pages import hosting as hosting_model
from leaf.pages import vendoring as vendoring_model
from leaf.serving import server_lifetime as lifetime_model


def exiting_through(patch, exit_) -> None:
    """Have `exit_serving` end through `exit_` rather than end this process, whose own
    exit handlers stay for its own end."""
    patch.setattr(lifetime_model, "os", SimpleNamespace(_exit=exit_))
    patch.setattr(
        lifetime_model, "atexit", SimpleNamespace(_run_exitfuncs=lambda: None)
    )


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

    served = server_model.read_service(page) or {"server_id": "removed"}
    with monkeypatch.context() as controlled:
        controlled.setattr(
            lifetime_model,
            "time",
            SimpleNamespace(monotonic=lambda: clock.now, sleep=next_check),
        )
        exiting_through(controlled, retire)
        try:
            lifetime_model.stop_when_service_ends(page, served["server_id"])
        except ChecksComplete:
            return False
        except SystemExit:
            return True
    raise AssertionError("the reaper neither completed its checks nor retired")


@pytest.mark.parametrize("stopped", [True, False])
def test_a_stop_during_a_restart_waits_and_stops_what_it_started(
    page_dir, monkeypatch, stopped
):
    """`leaf server stop` while `page init` holds a service down to re-vendor it
    waits for the restart, which holds the page's serving lock until its start is
    done, and then stops the server the restart started: the stop is the later word,
    and the service ends stopped. Without one, the restart starts the service as a
    revival."""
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
    starts, stops = [], []
    stopping = threading.Thread(
        target=lambda: stops.append(hosting_model.cmd_stop(page_dir))
    )
    waiting = threading.Event()
    acquire = cleanup_model.acquire

    def stop_waits(held, path, deadline):
        if (
            path.name == schema_model.SERVING_LOCK
            and threading.current_thread() is stopping
        ):
            waiting.set()
        return acquire(held, path, deadline)

    @contextlib.contextmanager
    def recorded_start(page, **kwargs):
        starts.append((kwargs, list(stops)))
        yield hosting_model.PageStart("http://127.0.0.1:1/", None, page, True)

    monkeypatch.setattr(cleanup_model, "acquire", stop_waits)
    monkeypatch.setattr(hosting_model, "_starting_server", recorded_start)
    with (
        leases_model.serving_locked(page_dir) as lock,
        hosting_model.restarting_server(
            page_dir, harness_model.session_harness(), lock=lock
        ),
    ):
        if stopped:
            stopping.start()
            assert waiting.wait(STATED_TIMEOUT), "the stop never reached the lock"
    if stopped:
        stopping.join(STATED_TIMEOUT)
        assert stops == [False]
    # The restart started the service once, before the stop acted.
    assert starts == [
        (
            {
                "persistent": True,
                "revive": True,
                "harness": harness_model.session_harness(),
                "lock": lock,
                "deadline": None,
            },
            [],
        )
    ]
    assert read_record(page_dir / "service.json")["enabled"] is not stopped


def test_a_replacement_cut_short_leaves_the_page_to_be_served(claimed, monkeypatch):
    """While one server gives way to another, the page's record says to serve it at
    every moment, so a process killed anywhere in between leaves a page its session's
    next prompt serves again, rather than one that reads as stopped. The record ends
    the old server by naming another."""
    harness = harness_model.session_harness()
    assert harness is not None
    serving(claimed, available_loopback_port(), "session")
    seen = []

    def old_server_exits(_seconds):
        service = server_model.read_service(claimed)
        assert service is not None
        seen.append(
            (
                service["enabled"],
                lifetime_model.service_ended(service, "fixture-server"),
            )
        )
        leases_model.release_lease(HELD_LEASES.pop())

    monkeypatch.setattr(hosting_model.time, "sleep", old_server_exits)
    with (
        pytest.raises(KeyboardInterrupt),
        leases_model.serving_locked(claimed) as lock,
        hosting_model.restarting_server(claimed, harness, lock=lock),
    ):
        assert reconnect_model.to_serve(harness) == [claimed]
        raise KeyboardInterrupt
    assert seen == [(True, "replaced")]
    assert reconnect_model.to_serve(harness) == [claimed]


def test_a_hook_past_its_deadline_leaves_the_server_serving(claimed):
    """A hook with no time left to replace a server doesn't end it: the page's layer
    isn't renewed yet, so nothing could start another until a later hook renews it."""
    harness = harness_model.session_harness()
    assert harness is not None
    serving(claimed, available_loopback_port(), "session")
    with (
        pytest.raises(leases_model.ServerChanging, match="no time left"),
        leases_model.serving_locked(claimed) as lock,
        hosting_model.restarting_server(claimed, harness, deadline=0, lock=lock),
    ):
        pytest.fail("the block ran beside the old server")
    running = server_model.running_server(claimed)
    assert running is not None and running["server_id"] == "fixture-server"


def test_a_claim_during_a_restart_waits_for_it(page_dir, monkeypatch):
    """`leaf page claim` from another session, made just after a re-vendor's
    restart has found the page its own session's, waits for the restart, which
    holds the page's serving lock until its start is done. So the restart stops and
    brings back the service of the session it checked, rather than stopping the
    claimant's and then failing to start one for anyone, and the claim then moves
    the page, served, to the session that asked."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    claim_page(page_dir)
    fixture_service(page_dir, available_loopback_port(), lifetime="session")
    successor = claude_code_model.ClaudeCodeHarness("s2", "Claude")
    claiming = threading.Thread(
        target=lambda: hosting_model.claim_for_harness(page_dir, successor),
        daemon=True,
    )
    waiting = threading.Event()
    acquire = cleanup_model.acquire
    checked = hosting_model.refuse_held

    def claim_waits(held, path, deadline):
        if (
            path.name == schema_model.SERVING_LOCK
            and threading.current_thread() is claiming
        ):
            waiting.set()
        return acquire(held, path, deadline)

    def claimed_after_the_check(page, harness):
        checked(page, harness)
        claiming.start()
        wait_for(
            lambda: waiting.is_set() or not claiming.is_alive(),
            bool,
            failure="the claim neither waited nor landed",
        )

    started_for = []

    def holder() -> str | None:
        claim = service_model.page_claim(page_dir)
        return claim["id"] if claim else None

    @contextlib.contextmanager
    def recorded_start(page, **kwargs):
        started_for.append(kwargs["harness"].session)
        yield hosting_model.PageStart("http://127.0.0.1:1/", None, page, True)

    monkeypatch.setattr(cleanup_model, "acquire", claim_waits)
    monkeypatch.setattr(hosting_model, "refuse_held", claimed_after_the_check)
    monkeypatch.setattr(hosting_model, "_starting_server", recorded_start)
    with (
        leases_model.serving_locked(page_dir) as lock,
        hosting_model.restarting_server(
            page_dir, harness_model.session_harness(), lock=lock
        ),
    ):
        assert holder() == "s1"
    claiming.join(STATED_TIMEOUT)
    assert not claiming.is_alive(), "the claim never landed after the restart"
    assert started_for == ["s1"]
    assert holder() == "s2"
    assert read_record(page_dir / "service.json")["enabled"]


def test_a_refused_start_holds_the_page_until_its_process_has_gone(page_dir):
    """A refused start answers its starter before its process exits, which can take
    long on a slow machine. No other change to the page's server begins meanwhile, so
    starts tried again and again never stand side by side."""
    with socket.socket() as holder:
        holder.bind(("127.0.0.1", 0))
        holder.listen()
        fixture_service(page_dir, holder.getsockname()[1])
        others = psutil.Process().children()
        # A command writes its trace as it exits, and waits for the trace's lock.
        with cleanup_model.flocked(page_dir / schema_model.OBSERVATIONS_FILE):
            with pytest.raises(StartRefused, match="already in use"):
                hosting_model.start_server(page_dir, revive=True, harness=None)
            [refused] = [p for p in psutil.Process().children() if p not in others]
            with (
                pytest.raises(leases_model.ServerChanging),
                leases_model.serving_locked(page_dir, deadline=0),
            ):
                pytest.fail("another start began beside the refused one")
            assert refused.is_running()
    refused.wait(STATED_TIMEOUT)
    with leases_model.serving_locked(page_dir, deadline=0):
        pass


def test_a_start_whose_process_dies_at_once_is_refused(page_dir, monkeypatch):
    """A server killed or broken before it runs any of Leaf refuses the start, as one
    that says why does, rather than failing whatever command or hook began it."""
    fixture_service(page_dir, available_loopback_port())
    monkeypatch.setattr(sys, "executable", shutil.which("false"))
    with pytest.raises(StartRefused, match="did not start"):
        hosting_model.start_server(page_dir, revive=True, harness=None)


@pytest.mark.parametrize("start", ["revival", "follow"])
def test_a_start_a_hook_left_is_the_only_one_under_way(page_dir, start):
    """A hook out of time leaves its start to finish by itself. The next hook, a
    stop or a restart finds the page's server changing and starts nothing beside it,
    whether the hook was reviving the page or moving its server to another copy."""
    fixture_service(page_dir, available_loopback_port())

    def begin():
        if start == "revival":
            hosting_model.start_server(page_dir, revive=True, harness=None, deadline=0)
        else:
            lifetime_model.start_follow(page_dir, "fixture-server", deadline=0)

    others = psutil.Process().children()
    # Either start needs this lock to finish.
    with leases_model.page_locked(page_dir):
        with pytest.raises(StillStarting):
            begin()
        for _ in range(2):
            with pytest.raises(leases_model.ServerChanging):
                begin()
        [left] = [p for p in psutil.Process().children() if p not in others]
        assert left.is_running()
    after = wait_for(
        lambda: server_model.running_server(page_dir),
        bool,
        failure="the start ended with the hook",
    )
    assert after["server_id"] != "fixture-server"
    with leases_model.serving_locked(page_dir):
        pass  # a start that is over, its server standing, holds nothing


@pytest.mark.parametrize("lifetime", ["persistent", "session"])
def test_a_restart_for_another_session_refuses_a_held_page_before_it_stops(
    page_dir, lifetime
):
    """A restart for anyone but the session holding the page, such as a terminal's
    `server start` or the restart of a server that follows its copy while no
    session's Leaf acts for it, is refused while the page's server still runs,
    whatever the service's lifetime: only the holding session's Leaf serves it."""
    claim_page(page_dir)
    fixture_service(page_dir, available_loopback_port(), lifetime=lifetime)
    with (
        leases_model.serving_locked(page_dir) as lock,
        pytest.raises(Refused, match="is held by session"),
        hosting_model.restarting_server(page_dir, None, lock=lock),
    ):
        pytest.fail("the restart ran over a held page")
    assert read_record(page_dir / "service.json")["enabled"]


def test_page_list_tracks_restarting_while_the_serving_lock_is_held(
    tmp_path, monkeypatch
):
    """`leaf page list` reports `restarting: True` with the recorded URL while a
    change to which server runs the page holds its serving lock, across a restart's
    block and its start, including for an unclaimed persistent page, whose listing is
    kept meanwhile; and in the gap before a freshly bound server's first page listing.
    It reports False once the change ends, as after a block or a start that failed, or
    on a closed entry."""
    from leaf.base import page_listings as listings_model
    from leaf.serving.page_listing_publisher import PageListingPublisher

    def by_page():
        return {entry["page"]: entry for entry in presence_model.page_list()}

    # 1. Claimed page restarting through block -> start.
    # Uses `dead=True` + `fixture_service` so the stop does not wait on an
    # in-process `HELD_LEASES` lock with no serving thread to release it.
    claimed = tmp_path / "claimed"
    port = available_loopback_port()
    neighbour_page(claimed, title="Claimed Page", dead=True, port=port)
    fixture_service(claimed, port, lifetime="session")
    claim_page(claimed)
    claimed_key = str(claimed.resolve())
    expected_url = server_model.page_url("127.0.0.1", port, server_model.host_key())

    observed = {}

    @contextlib.contextmanager
    def fake_start(page, **_kwargs):
        observed["during_start"] = by_page()[claimed_key]
        yield hosting_model.PageStart(expected_url, None, page, True)

    monkeypatch.setattr(hosting_model, "_starting_server", fake_start)
    with (
        leases_model.serving_locked(claimed) as lock,
        hosting_model.restarting_server(
            claimed, harness_model.session_harness(), lock=lock
        ),
    ):
        observed["during_block"] = by_page()[claimed_key]

    for phase in ("during_block", "during_start"):
        assert observed[phase]["restarting"] is True
        assert observed[phase]["url"] == expected_url
        assert observed[phase]["on_user"] is None
    # No replacement committed, and the lock is let go.
    assert by_page()[claimed_key]["restarting"] is False
    assert by_page()[claimed_key]["url"] is None

    # A failed block lets the lock go too, so a stopped page is not stuck restarting.
    fixture_service(claimed, port, lifetime="session")
    with (
        pytest.raises(RuntimeError, match="boom"),
        leases_model.serving_locked(claimed) as lock,
        hosting_model.restarting_server(
            claimed, harness_model.session_harness(), lock=lock
        ),
    ):
        raise RuntimeError("boom")
    assert by_page()[claimed_key]["restarting"] is False
    assert by_page()[claimed_key]["url"] is None

    # 2. Freshly bound server before its first page listing lands, then closed entry.
    fresh = tmp_path / "fresh"
    fresh_port = available_loopback_port()
    fresh_url = neighbour_page(fresh, title="Fresh Page", port=fresh_port)
    claim_page(fresh)
    fresh_key = str(fresh.resolve())
    assert by_page()[fresh_key]["restarting"] is False
    assert by_page()[fresh_key]["on_user"] == 0

    listings_model.PAGE_LISTING.remove(listings_model.page_listing_path(fresh))
    pre_listing = by_page()[fresh_key]
    assert pre_listing["restarting"] is True
    assert pre_listing["url"] == fresh_url
    assert pre_listing["on_user"] is None

    # Publishing a page listing flips restarting back to False.
    server_id = read_record(fresh / "service.json")["server_id"]
    PageListingPublisher(fresh, server_id).refresh()
    refreshed = by_page()[fresh_key]
    assert refreshed["restarting"] is False
    assert refreshed["url"] == fresh_url
    assert refreshed["on_user"] == 0

    # 3. Unclaimed persistent page stays listed while restarting (listing kept until
    # done), and drops out once a failed start lets the lock go.
    persistent = tmp_path / "persistent"
    p_port = available_loopback_port()
    neighbour_page(persistent, title="Persistent Page", dead=True, port=p_port)
    p_service = fixture_service(persistent, p_port, lifetime="persistent")
    PageListingPublisher(persistent, p_service["server_id"]).refresh()
    p_url = server_model.page_url("127.0.0.1", p_port, server_model.host_key())
    p_key = str(persistent.resolve())

    def failing_start(_page, **_kwargs):
        observed["persistent_during_start"] = by_page()[p_key]
        raise StartRefused("bind failed")

    monkeypatch.setattr(hosting_model, "_starting_server", failing_start)
    with (
        pytest.raises(Refused, match="did not start again"),
        leases_model.serving_locked(persistent) as lock,
        hosting_model.restarting_server(persistent, None, lock=lock),
    ):
        observed["persistent_during_block"] = by_page()[p_key]

    for phase in ("persistent_during_block", "persistent_during_start"):
        assert observed[phase]["restarting"] is True
        assert observed[phase]["url"] == p_url
    assert p_key not in by_page()
    assert not listings_model.PAGE_LISTING.file(
        listings_model.page_listing_path(persistent)
    ).exists()


def test_page_list_keeps_a_page_live_when_its_listing_lands_mid_scan(
    tmp_path, monkeypatch
):
    """A restarted server that publishes its page listing after `page_list`'s initial
    `live_pages` snapshot stays live instead of reporting `on_user=None` with
    `restarting=False`."""
    from leaf.base import page_listings as listings_model
    from leaf.serving.page_listing_publisher import PageListingPublisher

    claimed = tmp_path / "claimed-mid-scan"
    c_url = neighbour_page(
        claimed, title="Claimed Mid-Scan", port=available_loopback_port()
    )
    claim_page(claimed)
    c_server_id = read_record(claimed / "service.json")["server_id"]
    listings_model.PAGE_LISTING.remove(listings_model.page_listing_path(claimed))

    real_live_pages = presence_model.live_pages

    def live_pages_then_publish(among=None):
        result = real_live_pages(among)
        PageListingPublisher(claimed, c_server_id).refresh()
        return result

    monkeypatch.setattr(presence_model, "live_pages", live_pages_then_publish)
    entries = {entry["page"]: entry for entry in presence_model.page_list()}
    entry = entries[str(claimed.resolve())]
    assert entry["on_user"] == 0
    assert entry["restarting"] is False
    assert entry["url"] == c_url


def test_page_list_names_a_claimed_page_it_cannot_read_beside_the_others(tmp_path):
    for name in ("healthy", "unreadable"):
        neighbour_page(tmp_path / name, title=f"The {name} page", dead=True)
        claim_page(tmp_path / name)
    for manifest in (tmp_path / "unreadable" / "revisions").glob("*.json"):
        manifest.unlink()
    listed = subprocess.run(
        [*LEAF_COMMAND, "page", "list"], capture_output=True, text=True, check=True
    )
    assert [entry["title"] for entry in json.loads(listed.stdout)["pages"]] == [
        "The healthy page",
        "unreadable",
    ]


CODEX_COPY = ("plugins", "cache", "leaf", "leaf", "local")
ANTIGRAVITY_COPY = (".gemini", "config", "plugins", "leaf")
CLAUDE_CODE_COPY = ("plugins", "cache", "leaf", "leaf", "0a0a0a0a0a0a")
COPIES = {
    "codex": CODEX_COPY,
    "antigravity": ANTIGRAVITY_COPY,
    "pi": (".pi", "agent", "git", "github.com", "max-sixty", "leaf"),
    "codex, once the session ended": CODEX_COPY,
    "claude-code": CLAUDE_CODE_COPY,
}


@pytest.mark.parametrize("copy", COPIES)
def test_a_server_has_the_copy_put_in_its_place_restart_it(
    claimed, tmp_path, monkeypatch, installed_copy, copy
):
    """Codex and Antigravity replace their copy by moving it aside and renaming
    another into its path, and Pi resets its git clone in place and then removes its
    `.venv`. A server the old copy started has the new copy restart it once a pass
    finds it: it starts `server _follow` once, through the new copy's launcher,
    naming itself, tries again when that launch fails, as it can't build the new
    copy's environment or find its launcher between two renames, and goes on serving
    until that restart stops it. The child's environment names no harness; it reads
    the session from the page's claim. A server whose session has ended retires after
    its grace instead, and one from Claude Code's copy whose `.venv` Claude Code
    deleted during GC goes on as it is."""
    follows = copy in ("codex", "antigravity", "pi")
    dir_swap = COPIES[copy] in (CODEX_COPY, ANTIGRAVITY_COPY)
    root = tmp_path.joinpath(*COPIES[copy])
    clone = COPIES[copy] not in (CLAUDE_CODE_COPY, ANTIGRAVITY_COPY)
    for directory in (".venv", ".git") if clone else (".venv",):
        (root / directory).mkdir(parents=True)
    serving(claimed, available_loopback_port(), "session")
    if copy == "codex, once the session ended":
        sessions_model.end_harness_instance("s1")
    installed_copy(root)
    attempts, replaced = [], []
    refusals = iter(
        [
            FileNotFoundError(root / "bin" / "leaf")
            if copy == "antigravity"
            else StartRefused("the new copy could not build its environment")
        ]
    )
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
        elif number == 0:
            (root / ".venv").rmdir()
            replaced.append(copy)
        elif number == 1 and dir_swap:
            assert attempts == [], "the server followed while no copy stood there"
            (root / (".git" if clone else ".antigravity-plugin")).mkdir(parents=True)
            replaced.append(copy)
        elif number == 3:
            service = server_model.read_service(claimed)
            assert service is not None
            server_model.write_service(claimed, {**service, "enabled": False})

    class Stopped(BaseException):
        pass

    def stopped(status, *_args, **_kwargs):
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
        lifetime_model.stop_when_service_ends(claimed, "fixture-server")
    if not follows:
        assert attempts == []
        return
    arguments = ["server", "_follow", str(claimed), "--server-id", "fixture-server"]
    assert attempts == [(arguments, None, (root / "bin" / "leaf").resolve())] * 2


def test_a_replaced_server_hands_over_again_when_ownership_moves_to_another_shape(
    claimed, tmp_path, monkeypatch, installed_copy
):
    """A replaced server asks its replacement once while held at its own record
    shapes, asks once more when ownership moves to a shape only another Leaf
    reads, and does not loop if either follow declines."""
    root = tmp_path.joinpath(*ANTIGRAVITY_COPY)
    for directory in (".git", ".venv"):
        (root / directory).mkdir(parents=True)
    serving(claimed, available_loopback_port(), "session")
    installed_copy(root)
    root.rename(tmp_path / "replaced")
    (root / ".git").mkdir(parents=True)
    attempts = []
    passes = itertools.count()

    @contextlib.contextmanager
    def starting(arguments, *, harness, launcher, **_options):
        attempts.append((arguments, harness, launcher))
        yield {}

    class Inline:
        def __init__(self, *, target, args, daemon):
            self.start = lambda: target(*args)

    def next_pass(_seconds):
        number = next(passes)
        if number == 0:
            assert len(attempts) == 1
        elif number == 1:
            assert len(attempts) == 1, "repeated follow while still owned at this shape"
            session_path = cleanup_model.session_file(
                "s1", sessions_model.SESSION_SUFFIX
            )
            newer = session_path.with_name(
                f"{session_path.stem}@{sessions_model.SESSION.since + 1}{session_path.suffix}"
            )
            cleanup_model.write_json(newer, {"generation": "newer-leaf"})
            claim = service_model.page_claim(claimed)
            assert claim is not None
            claims_model.CLAIM.write(
                claims_model.claim_path(claimed),
                {**claim, "generation": "newer-leaf"},
            )
            assert isinstance(
                service_model.page_holder(
                    claimed, service_model.page_claim(claimed), None
                ),
                str,
            )
        elif number == 2:
            assert len(attempts) == 2
        elif number == 3:
            assert len(attempts) == 2, "repeated follow while held at foreign shape"
            service = server_model.read_service(claimed)
            assert service is not None
            server_model.write_service(claimed, {**service, "enabled": False})

    class Stopped(BaseException):
        pass

    def stopped(status, *_args, **_kwargs):
        assert status == 0
        raise Stopped

    monkeypatch.setattr(lifetime_model, "starting_detached", starting)
    monkeypatch.setattr(lifetime_model, "threading", SimpleNamespace(Thread=Inline))
    monkeypatch.setattr(
        lifetime_model, "time", SimpleNamespace(sleep=next_pass, monotonic=lambda: 0)
    )
    monkeypatch.setattr(lifetime_model, "exit_serving", stopped)
    with pytest.raises(Stopped):
        lifetime_model.stop_when_service_ends(claimed, "fixture-server")
    arguments = ["server", "_follow", str(claimed), "--server-id", "fixture-server"]
    assert attempts == [(arguments, None, (root / "bin" / "leaf").resolve())] * 2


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
    def restarting(page_dir, harness, **_options):
        heard, _, _ = select.select([asking["server"]], [], [], 0)
        assert heard, "the restart began before the server had its answer"
        restarted.append((page_dir, harness))
        yield

    monkeypatch.setattr(vendoring_model, "restarting_server", restarting)
    assert follow(claimed, "fixture-server", asking).exit_code == 0
    assert restarted == [(claimed, holder)]
    sessions_model.end_harness_instance("s1")
    assert follow(claimed, "fixture-server", asking).exit_code == 0
    assert restarted == [(claimed, holder)]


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
    installed_copy(root)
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
    def failing_restart(page_dir, harness, **_options):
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

    follow_in_process(claimed, "fixture-server")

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
    def reviving_restart(page_dir, harness, **_options):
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
# and verify `exit_serving` records `server_exit` and reaches `os._exit` without
# needing any lazy import from `.venv`.
for mod in ("leaf.log.observation_log", "leaf.log.event_log"):
    assert mod in sys.modules, f"{mod} was not preloaded"
sys.modules["leaf.agents.app_server"] = None
exited = []
os._exit = lambda code: exited.append(code)
page_dir = Path(sys.argv[1])
server_lifetime.exit_serving(0, page_dir, "disabled")
assert exited == [0]
from leaf.log.observation_log import read_observations
records = read_observations(page_dir, types=("server_exit",))
assert len(records) == 1
assert records[0]["source"] == "server"
assert records[0]["status"] == 0
assert records[0]["reason"] == "disabled"
"""
    result = subprocess.run(
        [sys.executable, "-c", probe, str(page_dir)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr


def test_a_server_whose_install_is_deleted_goes_on_serving(
    initialized_page, tmp_path, spawn
):
    """Claude Code deletes a copy of Leaf it has replaced, while a persistent page's
    server that copy started goes on running. A page of Leaf's own packages that was
    open before still loads, takes a comment, shows a save, and runs a sample, with every
    file of the copy and its environment gone."""
    page_dir = initialized_page(
        tmp_path / "page",
        ("reading",),
        (
            "ONE PARAGRAPH",
            lambda template: (template / "index.html").write_text(
                "<!doctype html><html lang='en'><head><title>P</title></head>"
                "<body><main><h1>Page</h1><p>Words.</p></main></body></html>"
            ),
        ),
    )
    install, deleted = tmp_path / "install", tmp_path / "deleted"
    for part in ("src", "browser", "packages"):
        shutil.copytree(
            PLUGIN_ROOT / part,
            install / part,
            ignore=shutil.ignore_patterns("*.ts", "__pycache__"),
        )
    # The environment is this suite's own, so the process refuses itself its files
    # rather than losing them.
    (install / "src" / "sitecustomize.py").write_text(
        f"""
import os, sys

def refuse(event, args, deleted={str(deleted)!r}):
    if event in ("open", "import") and any(
        isinstance(arg, str) and "site-packages" in arg for arg in args
    ) and os.path.exists(deleted):
        raise FileNotFoundError(f"deleted: {{args}}")

sys.addaudithook(refuse)
"""
    )
    process = spawn(
        [
            sys.executable,
            *("-P", "-m", "leaf", "server", "run", "--lifetime", "persistent"),
            str(page_dir),
        ],
        env={**os.environ, "PYTHONPATH": str(install / "src")},
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    started = json.loads(process.stdout.readline())
    assert started["runtime"]["path"] == str(install.resolve())
    base, _, token = started["url"].partition("/?t=")
    for path in ("/", "/api/state"):
        assert fetch(f"{base}{path}", token=token)[0] == 200
    shutil.rmtree(install)
    deleted.touch()

    status, document = fetch(f"{base}/", token=token)
    assert status == 200, document
    entry = re.search(rb'data-lf-entry="([^"]+)"', document)
    assert entry is not None
    for path in (
        "/api/state",
        "/registry.json",
        entry[1].decode(),
        "/api/inspect?revision=1",
    ):
        status, body = fetch(f"{base}{path}", token=token)
        assert status == 200, (path, body)
    for path, posted in (
        (
            "/api/event",
            {"kind": "comment", "revision": 1, "text": "Is **this** `kept`?"},
        ),
        (
            "/api/samples",
            {
                "source": "<!doctype html><html lang='en'><head><title>S</title></head>"
                "<body><main><h1>Sample</h1></main></body></html>"
            },
        ),
    ):
        status, body = fetch(
            f"{base}{path}", data=json.dumps(posted).encode(), token=token
        )
        assert status == 200, (path, body)
    # A comment refused for its layer answers 200 too, so the log says it landed.
    assert read_events(page_dir)[-1]["text"] == "Is **this** `kept`?"
    source = page_dir / "index.html"
    source.write_text(source.read_text().replace("</main>", "<p>Saved.</p></main>"))
    status, body = fetch(f"{base}/api/state", token=token)
    state = json.loads(body)
    assert (status, state["source_error"]) == (200, None)
    assert b"Saved." in fetch(f"{base}/", token=token)[1]
    hosting_model.cmd_stop(page_dir)
    process.communicate(timeout=STATED_TIMEOUT)
    assert process.returncode == 0


def follow(page_dir: Path, server_id: str, asking: dict):
    """Run `server _follow` for the server `server_id` names, as a server that
    accepts the answer as it hears it, which it keeps at `asking["server"]` while the
    command runs."""
    asking["server"], child = starting_sockets()
    with asking["server"]:
        asking["server"].sendall(b"\n")
        return leaf(
            "server",
            "_follow",
            page_dir,
            "--server-id",
            server_id,
            "--starter",
            child.detach(),
        )


def test_a_new_copy_renews_a_page_left_at_an_older_protocol_first(claimed, monkeypatch):
    """An update that moves the page protocol leaves the page at the old one, which
    the new copy can't serve. `server _follow` renews it first, for the session
    holding the page, as that session's next hook would, and queues what holds the
    renewal back for the session. The renewal restarts the server, so the follow
    finds another server in place of the one that asked and restarts nothing more."""
    sessions_model.record_hook_seen("s1", cleanup_model.PLUGIN_ROOT)
    fixture_service(claimed, available_loopback_port(), "session")
    claim = service_model.page_claim(claimed)
    assert claim is not None
    held_back = Finding(
        "unready-reinit", values={"page": str(claimed), "errors": ["not activated"]}
    )
    renewals = []

    def renew(page_dir, harness, _lock, *, deadline=None):
        renewals.append((page_dir, harness))
        service = server_model.read_service(page_dir)
        assert service is not None
        server_model.write_service(page_dir, {**service, "server_id": "renewed"})
        return held_back

    starts = []

    @contextlib.contextmanager
    def recorded_start(page, **_kwargs):
        starts.append(page)
        yield hosting_model.PageStart("http://127.0.0.1:1/", None, page, True)

    monkeypatch.setattr(vendoring_model, "renew_layer", renew)
    monkeypatch.setattr(hosting_model, "_starting_server", recorded_start)
    assert follow(claimed, "fixture-server", {}).exit_code == 0
    assert renewals == [(claimed, harness_model.claim_harness(claim))]
    assert starts == [], "the follow restarted the renewed server again"
    assert agent_queue_model.waking("s1") == [str(held_back)]


def test_a_follow_leaves_a_page_at_the_protocol_its_sessions_hooks_read(
    claimed, tmp_path
):
    """A server another harness's copy started can serve a page a session took since.
    Once a copy at a later page protocol replaces that one in place, its follow
    leaves the page as the session's own hooks read it, and its server running."""
    hooks_ran_another_leaf("s1", tmp_path / "copy")
    serving(claimed, available_loopback_port(), "session")
    foreign = vendored_at_another_protocol(claimed)

    assert follow(claimed, "fixture-server", {}).exit_code == 1
    layer = json.loads((claimed / schema_model.LAYER_FILE).read_text())
    assert layer["format"] == f"leaf-layer/{foreign}"
    running = server_model.running_server(claimed)
    assert running is not None and running["server_id"] == "fixture-server"


def test_a_stale_follow_leaves_the_server_that_took_its_place(page_dir, monkeypatch):
    """A server can ask the new copy to follow it, and another start can put its own
    server in place on the page before the follow runs. Where the page is at an
    older page protocol, the follow's renewal would restart the page's server, but
    it finds, under the page's serving lock, that the server in place is not the
    one that asked: that server keeps running and the page keeps its protocol, as a
    page that needs no renewal keeps its server."""
    serving(page_dir, available_loopback_port(), "session")
    foreign = vendored_at_another_protocol(page_dir)
    monkeypatch.setattr(
        hosting_model.time,
        "sleep",
        lambda _seconds: pytest.fail(
            "the stale follow stopped the server in its place"
        ),
    )
    assert follow(page_dir, "the-server-that-asked", {}).exit_code == 0
    running = server_model.running_server(page_dir)
    assert running is not None and running["server_id"] == "fixture-server"
    layer = json.loads((page_dir / schema_model.LAYER_FILE).read_text())
    assert layer["format"] == f"leaf-layer/{foreign}"


def test_a_follow_leaves_the_server_another_start_put_in_place(claimed, monkeypatch):
    """A server can ask the new copy to follow it and then die, and a revival, or
    another start that leaves the page's claim as it was, can put its own server on
    the page before the follow takes the page's serving lock. The follow decides
    under that lock from what the start left: the server in place is not the one
    that asked, so it keeps serving and the follow restarts nothing."""
    port = available_loopback_port()
    serving(claimed, port, "session")
    # The server that asked has died, and a start revives the page.
    leases_model.release_lease(HELD_LEASES.pop())
    another_start(claimed, port)
    monkeypatch.setattr(
        hosting_model.time,
        "sleep",
        lambda _seconds: pytest.fail("the follow stopped the server in its place"),
    )
    monkeypatch.setattr(
        hosting_model,
        "_starting_server",
        lambda *_args, **_kwargs: pytest.fail("the follow restarted the page"),
    )

    follow_in_process(claimed, "fixture-server")

    running = server_model.running_server(claimed)
    assert running is not None and running["server_id"] == "another-server"


def test_a_follow_wakes_the_session_whose_server_it_left_stopped(claimed, monkeypatch):
    """An update in place that changes the `SERVICE` shape leaves the new copy no
    service record it can read, so its follow stops the server and can't bring it
    back. Nothing reads the follow's output, so the session holding the page is
    woken with what the follow noted, which names the `leaf server start` that
    serves the page again."""
    serving(claimed, available_loopback_port(), "session")
    server_model.SERVICE.remove(claimed / "service.json")
    cleanup_model.write_json(older_service(claimed), {"format": "leaf-service/0"})
    # The server exits once the stop removes its record.
    monkeypatch.setattr(
        hosting_model.time,
        "sleep",
        lambda _seconds: leases_model.release_lease(HELD_LEASES.pop()),
    )

    follow_in_process(claimed, "fixture-server")

    assert not leases_model.lock_is_held(claimed / "server.lock")
    stopped = Finding("server-stays-stopped", values={"page": str(claimed)})
    assert agent_queue_model.waking("s1") == [str(stopped)]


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
    """Retained servers publish listings and retire without spending native watchers,
    or searching the claims of every page on the machine.

    Advance maintenance after a log append and then a service withdrawal. Both
    loops must still read the files and act on the next look.
    """
    from leaf.base import page_listings
    from leaf.log import file_changes
    from leaf.serving import page_listing_publisher

    fixture_service(page_dir, available_loopback_port(), lifetime="persistent")

    def forbidden(*_args, **_kwargs):
        pytest.fail("idle server maintenance watched files or searched the claims")

    monkeypatch.setattr(file_changes, "FileChanges", forbidden)
    publisher = page_listing_publisher.PageListingPublisher(
        page_dir, "maintenance-test"
    )

    class Finished(BaseException):
        pass

    seen = []

    def after_listing(seconds):
        assert seconds == presence_model.PRESENCE_CACHE_S
        record = page_listings.PAGE_LISTING.read(publisher.path)
        assert record is not None
        listing = record["listing"]
        seen.append(listing["threads"]["open"])
        if len(seen) == 1:
            assert seen == [0]
            append_carried_log_record(
                page_dir, {"kind": "comment", "author": "user", "text": "why?"}
            )
            return
        assert seen == [0, 1]
        raise Finished

    with monkeypatch.context() as timer:
        timer.setattr(publisher._wake, "wait", after_listing)
        with pytest.raises(Finished):
            publisher.run()

    def stop_after_check(_seconds):
        service = server_model.read_service(page_dir)
        assert service is not None
        server_model.write_service(page_dir, {**service, "enabled": False})

    def exited(status, *_args, **_kwargs):
        assert status == 0
        raise Finished

    monkeypatch.setattr(cleanup_model.Record, "others", forbidden)
    monkeypatch.setattr(lifetime_model, "time", SimpleNamespace(sleep=stop_after_check))
    monkeypatch.setattr(lifetime_model, "exit_serving", exited)
    with pytest.raises(Finished):
        lifetime_model.stop_when_service_ends(page_dir, "fixture-server")


def test_a_deadline_that_passes_while_its_listing_is_made_is_due_at_once(
    page_dir, monkeypatch
):
    """A listing names the moment its activity next changes. Where that moment passes
    before the listing is published, nothing else would move, so the next look has to
    fold the page again."""
    from leaf.serving.page_listing_publisher import PageListingPublisher

    fixture_service(page_dir, available_loopback_port(), lifetime="persistent")
    publisher = PageListingPublisher(page_dir, "deadline-test")
    fold = publisher.service.page_listing
    folds = []

    def passing():
        listing, reading, live = fold()
        folds.append(listing)
        if len(folds) == 1:
            due = datetime.now(UTC).isoformat()
            listing["activity"]["next_transition_at"] = due
        return listing, reading, live

    monkeypatch.setattr(publisher.service, "page_listing", passing)
    publisher.refresh()
    publisher.refresh()
    assert len(folds) == 2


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
    claim_page(page_dir)
    claim_record = service_model.page_claim(page_dir)
    assert claim_record is not None
    assert claim_record["pid"] == os.getpid()
    value_2 = service_model.page_claim(page_dir)
    assert value_2 is not None
    assert "job" not in value_2

    (job / "state.json").unlink()
    with pytest.raises(Refused, match="names no job record"):
        claim_page(page_dir)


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
        assert harness_3.owner() == {"pid": os.getpid()}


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
    # The ready lines are printed inside the server's startup locks, the serving lock
    # released last. Let startup let go of it before pausing the process, so this
    # checks the live lease barrier rather than freezing startup while it still
    # holds the lock the stop takes first.
    with leases_model.serving_locked(page_dir):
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


def test_a_stopped_server_leaves_nothing_in_the_temporary_folder(
    page_dir, persistent_server, tmp_path, monkeypatch
):
    """A page's live samples each stand in a temporary directory for as long as its
    server runs, so a server that left them would add a tree to the user's temporary
    folder for every sample they ever opened."""
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    monkeypatch.setenv("TMPDIR", str(scratch))
    server = persistent_server(page_dir)
    running = server_model.running_server(page_dir)
    assert running is not None
    url = urllib.parse.urlsplit(running["url"])
    status, answer = fetch(
        f"{url.scheme}://{url.netloc}/api/samples",
        data=json.dumps({"source": PAGE}).encode(),
        token=urllib.parse.parse_qs(url.query)["t"][0],
    )
    assert status == 200, answer
    assert len(list(scratch.iterdir())) == 1

    assert hosting_model.cmd_stop(page_dir) is True
    server.wait(timeout=STATED_TIMEOUT)
    assert list(scratch.iterdir()) == []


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
    exits = read_observations(page_dir, types=("server_exit",))
    assert len(exits) == 1
    assert exits[0]["source"] == "server"
    assert exits[0]["status"] == 128 + signal.SIGINT
    assert exits[0]["reason"] == "signal"


def test_page_listing_publisher_retries_failures_and_logs_without_exiting(
    page_dir, monkeypatch
):
    """Page-listing publication errors are recorded in `observations.jsonl`, once while
    their traceback repeats, and retried on `detached.retry_delay`, resetting
    backoff once refresh recovers, without ending the serving process."""
    from leaf.base import page_listings
    from leaf.serving import page_listing_publisher

    fixture_service(page_dir, available_loopback_port(), lifetime="persistent")
    publisher = page_listing_publisher.PageListingPublisher(page_dir, "retry-test")
    real_refresh = publisher.refresh
    attempts = itertools.count(1)
    sleeps: list[float] = []

    class Finished(BaseException):
        pass

    def flaky_refresh():
        step = next(attempts)
        if step <= 2:
            raise RuntimeError(f"transient rpc #{step}")
        if step == 3:
            return real_refresh()
        raise ValueError("later fault")

    def fake_sleep(seconds):
        sleeps.append(seconds)
        if len(sleeps) == 5:
            raise Finished

    monkeypatch.setattr(publisher, "refresh", flaky_refresh)
    monkeypatch.setattr(publisher._wake, "wait", fake_sleep)
    with pytest.raises(Finished):
        publisher.run()

    assert sleeps == [1, 2, presence_model.PRESENCE_CACHE_S, 1, 2]
    assert page_listings.PAGE_LISTING.read(publisher.path) is not None
    logged = read_observations(page_dir, types=("page_listing_publication_failed",))
    assert [(row["source"], row["error"], row["failures"]) for row in logged] == [
        ("server", "RuntimeError", 1),
        ("server", "RuntimeError", 2),
        ("server", "ValueError", 1),
    ]
    assert "RuntimeError: transient rpc #1" in logged[0]["detail"]
    assert "flaky_refresh" in logged[0]["detail"]
    assert "ValueError: later fault" in logged[2]["detail"]


def test_server_fault_noted_on_a_later_retry_when_the_trace_lock_is_held(page_dir):
    """A fault whose first record finds another writer holding the trace's lock is
    noted on the next retry rather than treated as already noted."""
    import fcntl

    fixture_service(page_dir, available_loopback_port(), lifetime="persistent")
    error = ValueError("persistent fault")
    trace = page_dir / schema_model.OBSERVATIONS_FILE
    with open(trace, "ab") as held:
        fcntl.flock(held.fileno(), fcntl.LOCK_EX)
        last = lifetime_model.note_server_fault(page_dir, "probe_failed", error, None)
    assert last is None
    last = lifetime_model.note_server_fault(page_dir, "probe_failed", error, last)
    lifetime_model.note_server_fault(page_dir, "probe_failed", error, last)
    assert len(read_observations(page_dir, types=("probe_failed",))) == 1


def test_server_exit_records_reason_and_never_blocks_or_recreates_page(
    page_dir, monkeypatch
):
    """`stop_when_service_ends` records `server_exit` reasons (`disabled`,
    `orphaned`) in `observations.jsonl`, survives malformed claim records so a
    subsequent stop still lands, skips writing into an emptied page directory,
    and `exit_serving` never blocks when another writer holds the trace lock."""
    import fcntl

    # 1. Disabled service exits with reason="disabled".
    fixture_service(page_dir, available_loopback_port(), lifetime="persistent")
    service = server_model.read_service(page_dir)
    assert service is not None
    server_model.write_service(page_dir, {**service, "enabled": False})
    assert reaper_retires(page_dir, monkeypatch)

    # 2. Unclaimed session service retires with reason="orphaned".
    fixture_service(page_dir, available_loopback_port(), lifetime="session")
    assert reaper_retires(page_dir, monkeypatch)

    exits = read_observations(page_dir, types=("server_exit",))
    assert [(row["source"], row["status"], row["reason"]) for row in exits] == [
        ("server", 0, "disabled"),
        ("server", 0, "orphaned"),
    ]

    # 3. Malformed claim raising AttributeError (non-string id) does not kill the
    # lifetime supervisor; it logs `lifetime_check_failed` once across repeated
    # failing ticks and a subsequent disable still exits cleanly.
    fixture_service(page_dir, available_loopback_port(), lifetime="persistent")
    bad_claim = claims_model.CLAIM.file(claims_model.claim_path(page_dir))
    bad_claim.parent.mkdir(parents=True, exist_ok=True)
    bad_claim.write_text(
        json.dumps({"format": claims_model.CLAIM.format, "id": 5, "generation": "g"})
    )
    ticks = itertools.count(1)

    def disable_after_malformed_ticks(_seconds):
        if next(ticks) == 2:
            current = server_model.read_service(page_dir)
            assert current is not None
            server_model.write_service(page_dir, {**current, "enabled": False})

    exited_reasons: list[tuple[int, str]] = []

    class Stopped(BaseException):
        pass

    def capture_exit(status, _page_dir, reason, **_kwargs):
        exited_reasons.append((status, reason))
        raise Stopped

    with monkeypatch.context() as ctx:
        ctx.setattr(
            lifetime_model,
            "time",
            SimpleNamespace(sleep=disable_after_malformed_ticks),
        )
        ctx.setattr(lifetime_model, "exit_serving", capture_exit)
        with pytest.raises(Stopped):
            lifetime_model.stop_when_service_ends(page_dir, "fixture-server")
    assert exited_reasons == [(0, "disabled")]
    check_failures = read_observations(page_dir, types=("lifetime_check_failed",))
    assert len(check_failures) == 1
    assert check_failures[0]["source"] == "server"
    assert check_failures[0]["error"] == "AttributeError"
    assert "AttributeError" in check_failures[0]["detail"]
    claims_model.CLAIM.remove(claims_model.claim_path(page_dir))

    # 4. Contended observations.jsonl lock skips logging instead of blocking exit.
    trace = page_dir / schema_model.OBSERVATIONS_FILE
    exited: list[int] = []
    with open(trace, "ab") as held:
        fcntl.flock(held.fileno(), fcntl.LOCK_EX)
        exiting_through(monkeypatch, exited.append)
        lifetime_model.exit_serving(1, page_dir, "serve-ended")
    assert exited == [1]
    assert len(read_observations(page_dir, types=("server_exit",))) == 2

    # 5. Emptied page directory (no events.jsonl) exits without creating observations.jsonl.
    trace.unlink()
    (page_dir / cleanup_model.EVENTS_FILE).unlink()
    server_model.SERVICE.remove(page_dir / "service.json")
    assert reaper_retires(page_dir, monkeypatch)
    assert not trace.exists()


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
    command = read_observations(page_dir, types=("leaf_command",))[-1]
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
    result = leaf("server", subcommand, "--lifetime", "persistent", page_dir)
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
    with (
        leases_model.serving_locked(page_dir) as lock,
        hosting_model.restarting_server(
            page_dir, harness_model.session_harness(), lock=lock
        ),
    ):
        assert not leases_model.lock_is_held(page_dir / "server.lock")
    assert process.wait(timeout=STATED_TIMEOUT) == 0
    assert not older_service(page_dir).exists()
    assert "stays stopped" in capsys.readouterr().err
