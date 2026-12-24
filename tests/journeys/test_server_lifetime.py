"""A page server's lifetime: `server start`, `stop` and `run`, persistent, session and
background-job lifetimes, the reaper that retires a server, and restarts across a
re-vendor."""

import json
import os
import signal
import socket
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

import psutil
import pytest
from click.testing import CliRunner
from conftest import LEAF_COMMAND
from interact_support import (
    STATED_TIMEOUT,
    append_carried_log_record,
    available_loopback_port,
    claim_page,
    fetch,
    handed_over,
    install_payload,
    leaf,
    page_packages,
    read_record,
    serve_page,
    stamp_version,
    start_server_command,
    wait_for,
    woken,
    write_record,
)

from leaf.agents import presence as presence_model
from leaf.base import files as files_model
from leaf.base import leases as leases_model
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.pages import hosting as hosting_model
from leaf.records import transaction as transaction_model
from leaf.source.registry.storage import layer_record
from leaf_dev.page_fixtures import package_selection_args


def _another_selection(page_dir):
    """`page init` arguments selecting one more package than the page does, so the
    re-vendor changes what the page runs under."""
    extra = page_dir.parent / "extra"
    extra.mkdir()
    (extra / "overrides.css").write_text("/* another selection */\n")
    return package_selection_args((*page_packages(), "./extra"))


@pytest.mark.parametrize("changed", [False, True])
def test_page_init_restarts_a_served_page_under_the_sessions_wait(
    page_dir, tmp_path, spawn, changed
):
    """`page init` on a served page restarts its server itself, so the session's
    `leaf wait` carries on watching it. The comment after the re-vendor is the
    proof: only a wait still watching delivers it.
    """
    stamp_version(page_dir)
    session = os.environ["CLAUDE_CODE_SESSION_ID"]
    started = start_server_command(page_dir, session_id=session)
    assert started.returncode == 0, started.stderr
    url = json.loads(started.stdout)["url"]
    state = urllib.parse.urlsplit(url)._replace(path="/api/state").geturl()

    def incarnation():
        with urllib.request.urlopen(state) as response:
            return response.headers["Leaf-Server"]

    # The record names the serving incarnation, which its responses carry as
    # `Leaf-Server`.
    original = server_model.running_server(page_dir)
    assert original is not None
    before = original["server_id"]
    claim = service_model.page_claim(page_dir)
    layer = layer_record(page_dir)
    assert layer is not None
    hosting_model.handoff_page(page_dir)
    waited = tmp_path / "wait.log"
    with waited.open("w", encoding="utf-8") as output:
        waiter = spawn(
            [*LEAF_COMMAND, "wait"],
            stdout=output,
            stderr=subprocess.STDOUT,
            text=True,
        )
    wait_for(
        lambda: waiter.poll() is None and leases_model.wait_is_live(page_dir, session),
        bool,
        failure="the wait did not start watching the page",
    )

    selection = _another_selection(page_dir) if changed else []
    revendored = subprocess.run(
        [*LEAF_COMMAND, "page", "init", *selection, str(page_dir)],
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert revendored.returncode == 0, revendored.stderr
    layer_2 = layer_record(page_dir)
    assert layer_2 is not None
    assert (layer_2 != layer) == changed
    assert (incarnation() != before) == changed
    assert (current := server_model.running_server(page_dir)) is not None
    assert current["url"] == url
    # The restart claims nothing, so the turn the claim records is left as it was.
    assert service_model.page_claim(page_dir) == claim
    assert waiter.poll() is None, waited.read_text()

    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": files_model.latest_revision(page_dir),
            "text": "still there?",
        },
    )
    assert waiter.wait(timeout=STATED_TIMEOUT) == 0, waited.read_text()
    _, batch, [event] = woken(waited.read_text())
    assert batch["page"] == str(page_dir)
    assert event["text"] == "still there?"


@pytest.mark.parametrize("service", ["stopped", "orphaned", "foreign"])
def test_page_init_leaves_a_service_it_cannot_restart_for_this_session(
    page_dir, service
):
    """Only an enabled service this command may restart comes back.

    A page another live session holds is refused before anything stops, served or
    stopped, since only that session's Leaf changes it (`service.refuse_held`). A
    session service whose session has ended has nobody to come back for, so the
    re-vendor ends its server and leaves the page to be served, by that session's
    next prompt or a `server start`.
    """
    stamp_version(page_dir)
    started = start_server_command(page_dir, session_id="other")
    assert started.returncode == 0, started.stderr
    layer_3 = layer_record(page_dir)
    assert layer_3 is not None
    if service == "stopped":
        assert hosting_model.cmd_stop(page_dir) is True
    elif service == "orphaned":
        sessions_model.end_session("other")

    result = CliRunner().invoke(
        cli_model.cli, ["page", "init", *_another_selection(page_dir), str(page_dir)]
    )

    layer_4 = layer_record(page_dir)
    assert layer_4 is not None
    revendored = layer_4 != layer_3
    if service != "orphaned":
        assert result.exit_code == 1
        assert "is held by session other" in result.output
        assert bool(server_model.running_server(page_dir)) == (service == "foreign")
        assert not revendored
        return
    assert result.exit_code == 0, result.output
    assert revendored
    assert server_model.running_server(page_dir) is None
    assert read_record(page_dir / "service.json")["enabled"]
    assert "stays down" in result.output


@pytest.mark.parametrize("lifetime", ["persistent", "session"])
def test_init_restarts_a_served_page_onto_the_replacement_contract(
    page_dir, spawn, monkeypatch, lifetime
):
    """Re-vendoring a served page restarts its server under the recorded lifetime
    and URL, onto the new layer, and preserves the active revision contract."""
    stamp_version(page_dir)
    old_plugin = install_payload(
        page_dir.parent / "plugins" / "cache" / "leaf" / "leaf" / "0a0a0a0a0a0a"
    )

    if lifetime == "persistent":
        monkeypatch.delenv("CLAUDE_CODE_SESSION_ID")
        monkeypatch.delenv("CLAUDE_PID")
    old_server = spawn(
        [
            # The old plugin's own launcher, so `PLUGIN_ROOT` resolves into it and
            # this server answers out of the registry there rather than the
            # checkout's.
            old_plugin / "bin" / "leaf",
            "server",
            "run",
            str(page_dir),
            *(["--lifetime", "persistent"] if lifetime == "persistent" else []),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    reading = json.loads(old_server.stdout.readline())
    url = reading["url"]
    assert url.startswith("http://127.0.0.1:")
    assert reading["lifetime"] == lifetime
    prior_handover = handed_over(page_dir)
    prior_owner = service_model.page_claim(page_dir)

    endpoint = urllib.parse.urlsplit(url)._replace(path="/api/event").geturl()
    comment = {
        "kind": "comment",
        "revision": 1,
        "text": "Can the replacement route this?",
        "attempt": "replacement_route_1",
    }
    status, body = fetch(endpoint, json.dumps(comment).encode(), token=None)
    assert status == 200, body

    project_layer = page_dir.parent / ".leaf"
    project_layer.mkdir()
    (project_layer / "overrides.css").write_text(":root { --lf-accent: red; }\n")
    revendored = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "init",
            *package_selection_args((*page_packages(), "./.leaf")),
            str(page_dir),
        ],
    )
    assert revendored.exit_code == 0, revendored.output
    layer_5 = layer_record(page_dir)
    assert layer_5 is not None
    assert layer_5["packages"][-1] == "./package-copies/.leaf"
    # The old server went down with the restart, and this checkout's came up in its
    # place at the same URL, under the lifetime and claim it had.
    old_server.wait(timeout=STATED_TIMEOUT)
    assert (current := server_model.running_server(page_dir)) is not None
    assert current["url"] == url
    assert read_record(page_dir / "service.json")["lifetime"] == lifetime
    assert service_model.page_claim(page_dir) == prior_owner
    restored = handed_over(page_dir)
    assert restored == prior_handover

    status, body = fetch(endpoint, data=json.dumps(comment).encode(), token=None)
    assert status == 200, body
    # The replacement's first read activated the re-vendored revision, which
    # names its place in the log; the retried comment was the one already taken.
    events = events_model.read_events(page_dir)
    assert [event["kind"] for event in events] == ["version", "comment", "activation"]
    assert events[1]["attempt"] == comment["attempt"]
    assert events[2]["revision"] == 2


import http.client
import shutil

from interact_support import (
    PLUGIN_ROOT,
    command_findings,
    record_claim,
)
from model.test_server_lifetime import (
    PROCESS_LISTING_REFUSED,
    reaper_retires,
)

from leaf.base import harness as harness_model
from leaf.base import schema as schema_model


def test_a_refused_revendor_leaves_the_running_server_alone(page_dir):
    """A malformed incoming registry is refused before the server goes down.

    A restart after the refusal would put this Leaf's server over the layer the
    page keeps, so a page vendored by another Leaf would be served by code its
    runtime does not speak. The same process answers at the same URL before and
    after, which is what `Leaf-Server`, the server's incarnation, says."""
    # Original decision evidence can outlive its declaration. The malformed
    # incoming registry, rather than that history, causes this refusal.
    version = page_dir / "index.html"
    version.write_text(
        version.read_text().replace(
            "<h2>Plan</h2>",
            '<h2>Plan</h2><lf-draft id="d1"><pre>A decision.</pre></lf-draft>',
        )
    )
    stamp_version(page_dir)
    append_carried_log_record(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "d1",
            "verb": "decide",
            "detail": {"decision": "approved"},
            "facts": {"says": {}, "names": {}, "sent": True},
            "meaning": {
                "scope": "page",
                "unit": "d1",
                "depends": ["d1"],
                "answer": None,
                "state": {
                    "origin": "lf-draft",
                    "unit": "widget",
                    "record": None,
                    "creates": None,
                    "decides": True,
                    "detail": True,
                },
            },
        },
    )
    started = start_server_command(
        page_dir, session_id=os.environ["CLAUDE_CODE_SESSION_ID"]
    )
    assert started.returncode == 0, started.stderr
    url = json.loads(started.stdout)["url"]
    state = urllib.parse.urlsplit(url)._replace(path="/api/state").geturl()

    def incarnation():
        with urllib.request.urlopen(state) as response:
            return response.headers["Leaf-Server"], response.headers["Leaf-Layer"]

    before = incarnation()

    overlay = page_dir.parent / ".leaf"
    overlay.mkdir()
    (overlay / "registry.json").write_text("{broken")
    [refused] = command_findings("page", "init", "--package", "./.leaf", str(page_dir))

    assert refused.code == "registry-json"
    assert (current := server_model.running_server(page_dir)) is not None
    assert current["url"] == url
    assert incarnation() == before


def test_a_desktop_app_sessions_server_lives_as_long_as_the_app_session(
    page_dir, tmp_path, monkeypatch, dead_pid
):
    """The Claude desktop app stops a session's process to update, and resumes it
    only when the user opens the session, so a claim naming the process takes the
    page down while the user reads it in another window. The app's record of the
    session is the lifetime instead: the page stays served through the SessionEnd
    of the process's stop, comes back to the same generation when the session
    resumes, and retires once the record names another session or the user
    archives it."""
    monkeypatch.setenv("HOME", str(tmp_path))
    record = (
        tmp_path
        / "Library/Application Support/Claude/claude-code-sessions/acct/org"
        / "local_one.json"
    )
    record.parent.mkdir(parents=True)
    app = {"cliSessionId": "app-session", "isArchived": False}
    cleanup_model.write_json(record, app)
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "app-session")
    monkeypatch.setenv("CLAUDE_CODE_HOST_SESSION_ID", "local_one")
    monkeypatch.setenv("CLAUDE_PID", str(dead_pid))
    claim_page(page_dir)
    assert serve_page(page_dir)
    claim_record_2 = service_model.page_claim(page_dir)
    assert claim_record_2 is not None
    generation = claim_record_2["generation"]
    sessions_model.end_harness_instance("app-session")
    assert not reaper_retires(page_dir, monkeypatch)
    assert server_model.running_server(page_dir)
    harness_2 = harness_model.session_harness()
    assert harness_2 is not None
    assert (
        sessions_model.ensure_session("app-session", harness_2.owner())["generation"]
        == generation
    )
    assert service_model.claim_is_active(service_model.page_claim(page_dir))

    cleanup_model.write_json(record, {**app, "cliSessionId": "after-clear"})
    assert not service_model.claim_is_active(service_model.page_claim(page_dir))
    cleanup_model.write_json(record, {**app, "isArchived": True})
    assert reaper_retires(page_dir, monkeypatch)
    wait_for(
        lambda: server_model.running_server(page_dir),
        lambda running: not running,
        failure="the app session's server stayed up after it was archived",
    )


def test_a_live_session_can_take_over_an_existing_server(
    page_dir, session_process, managed_server
):
    first, second = session_process(), session_process()
    server = managed_server(page_dir, "first", first.pid)
    record_claim(page_dir, id="second", pid=second.pid, agent="Codex")
    first.terminate()
    first.wait(timeout=STATED_TIMEOUT)
    assert server.poll() is None

    second.terminate()
    second.wait(timeout=STATED_TIMEOUT)
    server.wait(timeout=STATED_TIMEOUT)
    assert server.returncode == 0, server.stderr.read()
    assert read_record(page_dir / "service.json")["enabled"] is True


def test_server_start_hands_the_page_to_a_process_of_its_own(page_dir):
    """The command returns and the page stays up. Two long-running commands per
    leaf was one accident: `leaf wait` has to exit, its exit being how a comment
    reaches the agent, and the server has to not exit at all — so no one process
    does both, but only the watcher is the session's to hold open. The serve gets
    a session of its own, which is also what leaves a killed background task
    costing the watcher alone."""
    started = start_server_command(page_dir)
    assert started.returncode == 0, started.stderr
    reading = json.loads(started.stdout)
    url = reading["url"]
    assert url.startswith("http://127.0.0.1:")
    assert reading["lifetime"] == "session"
    info = server_model.running_server(page_dir)
    assert info and info["url"] == url
    # The child claims only after its refusal and bind checks, which is what lets
    # the loop's hooks find the session's pages without a failed start taking one.
    claim = service_model.page_claim(page_dir)
    assert claim is not None
    assert claim["id"] == "starter"
    service = server_model.read_service(page_dir)
    assert service is not None
    assert service["lifetime"] == "session"
    assert set(service) == {
        "host",
        "bind",
        "port",
        "enabled",
        "lifetime",
        "runtime",
        "server_id",
    }
    assert service["runtime"]["path"] == str(schema_model.PLUGIN_ROOT)
    state = urllib.parse.urlsplit(url)._replace(path="/api/state").geturl()
    response = urllib.request.urlopen(state)
    assert response.status == 200
    assert response.headers["Leaf-Server"] == service["server_id"]

    # A replacement that can't bind leaves the page's claim and server as they were.
    with socket.create_server(("127.0.0.1", 0)) as busy:
        port = busy.getsockname()[1]
        refused = start_server_command(page_dir, "--port", str(port))
    assert refused.returncode != 0
    assert (
        f"can't serve {page_dir} at http://127.0.0.1:{port}: "
        in (json.loads(refused.stdout)["error"])
    )
    assert service_model.page_claim(page_dir) == claim
    assert server_model.read_service(page_dir) == service
    assert urllib.request.urlopen(state).status == 200


def test_server_start_forwards_flags_and_restarts_in_place_on_flag_change(page_dir):
    """`server start` forwards `--lifetime` and `--host` to the service it spawns,
    restarting in place (preserving the port) when `--host` or `--lifetime persistent`
    changes how a running server serves, while still refusing `--lifetime persistent`
    when another live session holds the page."""
    # Start a session server owned by session-a, then verify another session cannot
    # upgrade it to persistent (refused before stopping).
    session_started = start_server_command(page_dir, session_id="session-a")
    assert session_started.returncode == 0, session_started.stderr
    session_url = json.loads(session_started.stdout)["url"]
    session_port = urllib.parse.urlsplit(session_url).port
    assert read_record(page_dir / "service.json")["lifetime"] == "session"

    refused = start_server_command(
        page_dir, "--lifetime", "persistent", session_id="session-b"
    )
    assert refused.returncode != 0
    said = json.loads(refused.stdout)
    assert "leaf page claim" in said["error"]
    assert "url" not in said
    assert read_record(page_dir / "service.json")["lifetime"] == "session"

    # The owning session upgrades it to persistent in place, keeping the port.
    upgraded = start_server_command(
        page_dir, "--lifetime", "persistent", session_id="session-a"
    )
    assert upgraded.returncode == 0, upgraded.stderr
    upgraded_out = json.loads(upgraded.stdout)
    assert upgraded_out["lifetime"] == "persistent"
    assert urllib.parse.urlsplit(upgraded_out["url"]).port == session_port
    assert read_record(page_dir / "service.json")["lifetime"] == "persistent"

    # Changing --host restarts in place on the new hostname, keeping port & lifetime.
    rehosted = start_server_command(
        page_dir, "--host", "devbox.corp.example", session_id="session-a"
    )
    assert rehosted.returncode == 0, rehosted.stderr
    rehosted_out = json.loads(rehosted.stdout)
    parsed = urllib.parse.urlsplit(rehosted_out["url"])
    assert parsed.hostname == "devbox.corp.example"
    assert parsed.port == session_port
    assert rehosted_out["lifetime"] == "persistent"
    assert read_record(page_dir / "service.json")["host"] == "devbox.corp.example"
    assert read_record(page_dir / "service.json")["lifetime"] == "persistent"

    # Changing --port restarts in place onto the requested port, keeping host & lifetime.
    pinned_port = available_loopback_port()
    assert pinned_port != session_port
    reported = start_server_command(
        page_dir, "--port", str(pinned_port), session_id="session-a"
    )
    assert reported.returncode == 0, reported.stderr
    reported_out = json.loads(reported.stdout)
    parsed_ported = urllib.parse.urlsplit(reported_out["url"])
    assert parsed_ported.hostname == "devbox.corp.example"
    assert parsed_ported.port == pinned_port
    assert reported_out["lifetime"] == "persistent"
    pinned_service = read_record(page_dir / "service.json")
    assert pinned_service["port"] == pinned_port
    assert pinned_service["host"] == "devbox.corp.example"
    assert pinned_service["lifetime"] == "persistent"

    # Passing the already-active --port reuses the server without restarting, and an
    # invalid --port is refused before stopping the running server.
    reused = start_server_command(
        page_dir, "--port", str(pinned_port), session_id="session-a"
    )
    assert reused.returncode == 0, reused.stderr
    assert (
        read_record(page_dir / "service.json")["server_id"]
        == pinned_service["server_id"]
    )

    bad_port = start_server_command(page_dir, "--port", "0", session_id="session-a")
    assert bad_port.returncode != 0
    assert "--port" in json.loads(bad_port.stdout)["error"]
    assert (
        read_record(page_dir / "service.json")["server_id"]
        == pinned_service["server_id"]
    )


def test_a_sessionless_server_ignores_a_stale_claim_and_requires_explicit_stop(
    page_dir, dead_pid, persistent_server, monkeypatch
):
    record_claim(page_dir, id="old-session", pid=dead_pid, agent="Codex")
    server = persistent_server(page_dir)
    assert not reaper_retires(page_dir, monkeypatch)
    assert server.poll() is None, "a manual server inherited the stale session claim"
    assert hosting_model.cmd_stop(page_dir) is True
    server.wait(timeout=STATED_TIMEOUT)


def test_a_persistent_server_outlives_a_session_that_picks_the_page_up(
    page_dir, persistent_server, monkeypatch, capsys
):
    """The persistent serve, the whole way round: a page kept up across sessions, and a
    session that works on it for an afternoon and goes. Picking a page up earns the
    duty to watch it and nothing else, so the session's end must take down neither the
    process it didn't start nor a leaf that outlives it."""
    server = persistent_server(page_dir)
    launched = server_model.running_server(page_dir)
    assert launched is not None
    assert read_record(page_dir / "service.json")["lifetime"] == "persistent"

    # A session picks the page up, the way `leaf wait` does.
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "later")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    claim_page(page_dir)
    hosting_model.handoff_page(page_dir)
    # Without this the hook would skip the page for the wrong reason and the test
    # would pass with the bug in: the persistent check has to be what spares it.
    assert page_dir in transaction_model.held_pages("later")

    # A `server run` of its own finds this one up and reports the lifetime the
    # running server has, not the one this claiming launch would have given it.
    ran = leaf("server", "run", page_dir)
    assert ran.exit_code == 0, ran.output
    served = json.loads(ran.stdout)
    assert (served["url"], served["lifetime"]) == (launched["url"], "persistent")

    sessions_model.end_harness_instance("later")

    # The synchronous hook left the persistent service enabled and live.
    assert server_model.running_server(page_dir) == launched
    assert not service_model.claim_is_active(service_model.page_claim(page_dir))
    assert page_dir not in transaction_model.held_pages("later")
    # Explicit stop crosses that server's release barrier before returning.
    assert hosting_model.cmd_stop(page_dir) is True
    server.wait(timeout=STATED_TIMEOUT)


_HARNESS_STAND_IN = """
import json, os, subprocess, sys

import psutil

lifetime, ended, page, *leaf = sys.argv[1:]
os.environ.update(CLAUDE_CODE_SESSION_ID="ending", CLAUDE_PID=str(os.getpid()))
start = [*leaf, "server", "start", "--lifetime", lifetime, page]
subprocess.run(start, check=True, stdout=subprocess.DEVNULL)
subprocess.run([*leaf, "page", "claim", page], check=True, stdout=subprocess.DEVNULL)
watch = subprocess.Popen(
    [*leaf, "hook", "--harness", "claude-code", "--watch"],
    stdin=subprocess.PIPE,
    process_group=0,
)
watch.stdin.write(
    json.dumps({"hook_event_name": "Stop", "session_id": "ending"}).encode()
)
watch.stdin.close()
print("watching", flush=True)
sys.stdin.read()
descended = [psutil.Process(watch.pid), *psutil.Process(watch.pid).children(recursive=True)]
stopped = [
    process
    for process in descended
    if ended == "descendants" or os.getpgid(process.pid) == watch.pid
]
for process in stopped:
    process.terminate()
psutil.wait_procs(stopped)
"""


@pytest.mark.parametrize("ended", ["group", "descendants"])
@pytest.mark.parametrize("lifetime", ["persistent", "session"])
def test_a_restarted_server_keeps_its_lifetime_as_the_harness_ends_its_watch(
    page_dir, spawn, lifetime, ended
):
    """The session's background watch restarts a server that died. As the session
    ends, its harness stops the watch, by its process group or with every process
    descended from it, and that reaches no server the watch started: a persistent one
    stays up, and a session one retires because its session has ended."""
    session = spawn(
        [
            *(sys.executable, "-c", _HARNESS_STAND_IN),
            *(lifetime, ended, str(page_dir), *LEAF_COMMAND),
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    assert session.stdout.readline() == "watching\n"
    wait_for(
        lambda: leases_model.wait_is_live(page_dir, "ending"),
        bool,
        failure="the session's watch never started",
    )
    first = server_model.running_server(page_dir)
    assert first is not None
    [server] = [
        process
        for process in psutil.process_iter(["cmdline"])
        if {"_serve", str(page_dir.resolve())} <= set(process.info["cmdline"] or ())
    ]
    server.send_signal(signal.SIGTERM)
    restarted = wait_for(
        lambda: server_model.running_server(page_dir),
        lambda running: running and running["server_id"] != first["server_id"],
        failure="the watch never restarted the server",
    )

    session.communicate(timeout=STATED_TIMEOUT)

    if lifetime == "persistent":
        assert server_model.running_server(page_dir) == restarted
    else:
        wait_for(
            lambda: leases_model.lock_is_held(page_dir / "server.lock"),
            lambda held: not held,
            failure="a session server outlived its session",
        )
    exits = [
        (record["status"], record["reason"])
        for line in (page_dir / "observations.jsonl").read_text().splitlines()
        if (record := json.loads(line)).get("type") == "server_exit"
    ]
    assert exits == [(143, "signal")] + [(0, "orphaned")] * (lifetime == "session")


def test_a_background_jobs_server_lives_as_long_as_the_job(
    page_dir, tmp_path, monkeypatch, dead_pid
):
    """A background job runs each sitting on a worker its daemon retires between
    them, so a claim naming that worker's pid takes the page down an hour after
    every turn. The job's record is the lifetime instead: the page stays held
    and served whatever became of the process that claimed it, including the
    SessionEnd Claude Code runs as the worker retires, and retires when the job
    is deleted — which takes the record and may leave the directory."""
    job = tmp_path / "job"
    job.mkdir()
    cleanup_model.write_json(job / "state.json", {"sessionId": "bg-job"})
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "bg-job")
    monkeypatch.setenv("CLAUDE_PID", str(dead_pid))
    monkeypatch.setenv("CLAUDE_JOB_DIR", str(job))
    claim_page(page_dir)
    assert serve_page(page_dir)
    assert read_record(page_dir / "service.json")["lifetime"] == "session"
    sessions_model.end_harness_instance("bg-job")
    turn_record = sessions_model.session_record("bg-job")
    assert turn_record is not None
    assert turn_record["turn_closed"] is not None
    assert not reaper_retires(page_dir, monkeypatch)
    assert server_model.running_server(page_dir)
    assert transaction_model.held_pages("bg-job") == [page_dir.resolve()]
    assert presence_model.presence(page_dir, [])["session_alive"] is True

    (job / "state.json").unlink()
    assert reaper_retires(page_dir, monkeypatch)
    wait_for(
        lambda: server_model.running_server(page_dir),
        lambda running: not running,
        failure="the background-job server stayed up after its job was deleted",
    )
    assert transaction_model.held_pages("bg-job") == []
    assert presence_model.presence(page_dir, [])["session_alive"] is False


def test_a_server_exits_when_its_session_is_hard_killed(
    page_dir, session_process, managed_server
):
    owner = session_process()
    server = managed_server(page_dir, "abandoned", owner.pid)
    owner.terminate()
    owner.wait(timeout=STATED_TIMEOUT)

    server.wait(timeout=STATED_TIMEOUT)
    assert server.returncode == 0, server.stderr.read()
    assert read_record(page_dir / "service.json")["enabled"] is True
    assert not leases_model.lock_is_held(page_dir / "server.lock")


@pytest.mark.parametrize(
    "command",
    [
        pytest.param(LEAF_COMMAND, id="module"),
        pytest.param([str(PLUGIN_ROOT / "bin" / "leaf")], id="launcher"),
        pytest.param(
            [
                "sandbox-exec",
                "-p",
                PROCESS_LISTING_REFUSED,
                str(PLUGIN_ROOT / "bin" / "leaf"),
            ],
            id="sandboxed launcher",
            marks=pytest.mark.skipif(
                not shutil.which("sandbox-exec"), reason="macOS's sandbox"
            ),
        ),
    ],
)
def test_a_temporary_server_ends_when_the_process_that_ran_it_exits(
    page_dir, spawn, command
):
    """A temporary server leaves nothing `server stop` could reach, so a caller
    that dies without stopping it, as a killed test does, must not leave it serving.
    The caller here is a shell that starts it in the background and exits. Through
    the launcher, the server's own parent is the `uv run` that `bin/leaf` execs,
    which waits on it and so outlives the caller. Codex's macOS sandbox refuses a
    listing of every process, so finding that caller must not take one."""
    # The caller hands its stdout and stderr to the server and closes its own, so
    # they reach their end when the server exits, whether it served or failed.
    caller = spawn(
        [
            "sh",
            "-c",
            '"$@" & exec >&- 2>&-; read _',
            "sh",
            *command,
            "server",
            "run",
            "--lifetime",
            "temporary",
            str(page_dir),
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    started = caller.stdout.readline()
    assert started, caller.communicate(timeout=STATED_TIMEOUT)[1]
    state = urllib.parse.urlsplit(json.loads(started)["url"])
    state = state._replace(path="/api/state").geturl()
    assert urllib.request.urlopen(state).status == 200

    # Closing its stdin ends the caller, and reading the server's stdout and stderr
    # to their end waits for the server to exit.
    _, error = caller.communicate(timeout=STATED_TIMEOUT)
    assert error == ""
    with pytest.raises(urllib.error.URLError):
        urllib.request.urlopen(state)


def test_server_stop_closes_accepted_keep_alive_connections(
    page_dir, persistent_server
):
    server = persistent_server(page_dir)
    service = read_record(page_dir / "service.json")
    connection = http.client.HTTPConnection(service["host"], service["port"])
    connection.request("GET", f"/api/state?t={server_model.host_key()}")
    response = connection.getresponse()
    assert response.status == 200
    response.read()
    accepted = connection.sock
    accepted.sendall(
        (
            f"GET /api/state?t={server_model.host_key()} HTTP/1.1\r\n"
            f"Host: {service['host']}\r\n"
        ).encode()
    )

    assert hosting_model.cmd_stop(page_dir) is True
    server.wait(timeout=STATED_TIMEOUT)

    # A closed connection reads as end of stream or a reset. A socket still open,
    # as one a surviving child process inherited would be, times out instead, and
    # `TimeoutError` is an `OSError` this must not take for a close.
    accepted.settimeout(STATED_TIMEOUT)
    try:
        accepted.sendall(b"\r\n")
        remainder = accepted.recv(1)
    except (ConnectionResetError, BrokenPipeError):
        remainder = b""
    assert remainder == b""


def test_server_stop_reports_a_server_that_exits_as_soon_as_it_is_disabled(
    page_dir, persistent_server, monkeypatch
):
    server = persistent_server(page_dir)
    write_service = hosting_model.write_service

    def write_and_wait_for_exit(directory, value):
        write_service(directory, value)
        if not value["enabled"]:
            wait_for(
                lambda: leases_model.lock_is_held(page_dir / "server.lock"),
                lambda held: not held,
                failure="server did not release its lease after stop",
            )

    monkeypatch.setattr(hosting_model, "write_service", write_and_wait_for_exit)
    assert hosting_model.cmd_stop(page_dir) is True
    server.wait(timeout=STATED_TIMEOUT)


def test_stating_this_machine_takes_a_running_server_off_the_network(page_dir):
    """A `--host` that asks for a narrower bind restarts a server its URL already
    names, so a page open to the network can't be handed over as private."""
    port = available_loopback_port()
    exposed = {"host": "localhost", "bind": "::", "port": port}
    write_record(
        page_dir / "service.json",
        {**exposed, "enabled": False, "lifetime": "persistent"},
    )
    try:
        started = start_server_command(page_dir)
        assert started.returncode == 0, started.stdout
        assert read_record(page_dir / "service.json").items() >= exposed.items()

        restated = start_server_command(page_dir, "--host", "localhost")
        assert restated.returncode == 0, restated.stdout
        assert json.loads(restated.stdout)["url"] == json.loads(started.stdout)["url"]
        assert read_record(page_dir / "service.json")["bind"] == "127.0.0.1"
    finally:
        hosting_model.cmd_stop(page_dir)


def test_an_update_in_place_leaves_the_page_working_until_the_next_prompt_moves_it(
    page_dir, tmp_path
):
    """Codex, Pi and Antigravity replace the plugin directory a page's server runs from.
    The server goes on taking comments, and the session's next prompt, run by the new
    copy, carries them and restarts the server there at its recorded URL, for a `--host`
    (`bind="::"`) server too and while a tab holds a connection open."""
    stamp_version(page_dir)
    session_env = harness_model.scrubbed_environment() | {
        "PI_SESSION_ID": "in-place-swap",
        "LEAF_PI_PID": str(os.getpid()),
        "LEAF_PI_WATCH": "1",
    }
    plugin_dir = tmp_path / "plugins" / "leaf"
    install_payload(plugin_dir)
    started = subprocess.run(
        [
            str(plugin_dir / "bin" / "leaf"),
            "server",
            "start",
            "--host",
            "0.0.0.0",
            str(page_dir),
        ],
        cwd=plugin_dir,
        env=session_env,
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert started.returncode == 0, f"{started.stdout}{started.stderr}"
    url = json.loads(started.stdout)["url"]
    before = server_model.running_server(page_dir)
    assert before is not None
    if socket.has_dualstack_ipv6():
        assert read_record(page_dir / "service.json")["bind"] == "::"

    parts = urllib.parse.urlsplit(url)
    assert parts.hostname is not None and parts.port is not None
    connection = http.client.HTTPConnection(
        parts.hostname, parts.port, timeout=STATED_TIMEOUT
    )
    try:
        connection.request("GET", f"/api/state?{parts.query}")
        response = connection.getresponse()
        assert response.status == 200 and response.read()

        replacement = tmp_path / "plugins" / "replacement"
        previous = tmp_path / "plugins" / "previous"
        install_payload(replacement)
        plugin_dir.rename(previous)
        replacement.rename(plugin_dir)
        shutil.rmtree(previous)

        origin = url.partition("/?t=")[0]
        status, body = fetch(
            f"{origin}/api/event",
            data=json.dumps(
                {"kind": "comment", "revision": 1, "text": "Sent after the update"}
            ).encode(),
            token=url.partition("/?t=")[2],
        )
        assert status == 200, body
        assert server_model.running_server(page_dir) == before

        prompted = subprocess.run(
            [str(plugin_dir / "bin" / "leaf"), "hook", "--harness", "pi"],
            input=json.dumps(
                {"hook_event_name": "UserPromptSubmit", "session_id": "in-place-swap"}
            ),
            env=session_env,
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )
        assert prompted.returncode == 0, prompted.stderr
        assert "Sent after the update" in prompted.stdout
        after = wait_for(
            lambda: server_model.running_server(page_dir),
            lambda running: bool(
                running and running["server_id"] != before["server_id"]
            ),
            failure="the next prompt did not move the page server to the new copy",
        )
        assert after["url"] == url
        state_url = parts._replace(path="/api/state").geturl()
        with urllib.request.urlopen(state_url, timeout=STATED_TIMEOUT) as check:
            assert check.status == 200
            assert check.headers["Leaf-Server"] == after["server_id"]
    finally:
        connection.close()
        hosting_model.cmd_stop(page_dir)
