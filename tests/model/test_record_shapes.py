"""Each shape of a `state.Record` has a file of its own, so no Leaf reads or replaces
a record a Leaf of another shape wrote; one that arbitrates between Leaves holds while
any shape of it stands, and the agent learns what an update left in a page
(`layer-registry.md`, "Page protocol")."""

import contextlib
import json
import os
import re
import threading

import pytest
from click.testing import CliRunner
from interact_support import (
    STATED_TIMEOUT,
    append_carried_log_record,
    claim_page,
    inlined,
    record_claim,
    serving,
    vendored_at_another_protocol,
    wait_for,
)
from model_folds import leaf_page

from leaf.base import claims as claims_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import schema as schema_model
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as state_model
from leaf.base.refusals import Refused
from leaf.base.schema import DRAFTS_FILE, FILE_BINDINGS_FILE
from leaf.commands import hook_transport as hook_transport_model
from leaf.commands import hooks as hooks_model
from leaf.commands import session as session_model
from leaf.commands.cli import cli
from leaf.pages import hosting as hosting_model
from leaf.pages import vendoring as vendoring_model
from leaf.records import event_contracts as event_contracts_model
from leaf.records import transaction as transaction_model
from leaf.records.revisioning import activate_source
from leaf.serving.drafts import DRAFTS, no_drafts
from leaf.source.file_bindings import BINDINGS, bind_file, bound_paths, unbind_file


def another_shapes(record, path, value):
    """Write `value` where a Leaf at another shape of `record` keeps it, beside this
    Leaf's file."""
    other = path.with_name(f"{path.stem}@999{path.suffix}")
    other.parent.mkdir(parents=True, exist_ok=True)
    other.write_text(json.dumps({"format": f"leaf-{record.kind}/999", **value}))
    return other


def claim_at_another_shape(page_dir):
    """Leave the page's claim, with its session's locator, as a Leaf at another shape
    of `CLAIM` writes them."""
    payload = claims_model.CLAIM.file(claims_model.claim_path(page_dir))
    [locator] = claims_model.claims_home().glob(f"*/{payload.name}")
    name = re.sub("@[0-9]+", "@999", payload.name)
    payload.rename(payload.with_name(name))
    locator.rename(locator.with_name(name))


def run_hook(monkeypatch, event):
    """Run Leaf's Claude Code hook for `event` as `s1`'s registration does."""
    monkeypatch.setattr(
        hooks_model, "read_payload", lambda: {"hook_event_name": event, **HOOKED}
    )
    hooks_model.main("claude-code", if_claimed=True)


HOOKED = {"session_id": "s1", "prompt_id": "p1", "cwd": "/work"}


def test_grants_another_shape_recorded_grant_nothing_and_go_with_a_withdrawal(
    page_dir, tmp_path
):
    """Grants a Leaf of another shape recorded grant nothing here, and this Leaf's go
    in a file of their own, so that Leaf keeps its grants whatever this one grants.
    A withdrawal is the user's for every Leaf, so it removes that Leaf's record too."""
    first, second = tmp_path / "first.md", tmp_path / "second.md"
    first.write_text("first\n")
    second.write_text("second\n")
    grants = page_dir / FILE_BINDINGS_FILE
    other = another_shapes(
        BINDINGS, grants, {"bindings": {"first": str(first.resolve())}}
    )
    held = other.read_bytes()

    assert bound_paths(page_dir) == {}
    bind_file(page_dir, "second", second)
    assert set(bound_paths(page_dir)) == {"second"}
    assert other.read_bytes() == held

    unbind_file(page_dir, "second")
    assert not other.exists()


def test_page_check_names_the_drafts_another_version_kept(page_dir):
    """`page check` names a drafts store of another shape in the page directory, the
    user's unsent words, and says to point the user at it rather than read it. Its
    other records of other shapes are disposable, and this Leaf's own drafts are no
    leftover, so neither is named."""
    (page_dir / "index.html").write_text(leaf_page("Notes", "<p>Ship Tuesday.</p>"))
    activate_source(page_dir)

    def advised():
        checked = CliRunner().invoke(cli, ["page", "check", str(page_dir)])
        assert checked.exit_code == 0, checked.output
        return [
            finding["text"]
            for finding in json.loads(checked.output)["findings"]
            if finding["code"] == "other-version-drafts"
        ]

    DRAFTS.write(page_dir / DRAFTS_FILE, no_drafts())
    another_shapes(BINDINGS, page_dir / FILE_BINDINGS_FILE, {"bindings": {}})
    assert advised() == []

    drafts = another_shapes(DRAFTS, page_dir / DRAFTS_FILE, {"store": "s"})
    [noted] = advised()
    assert str(drafts) in noted and "tell the user where they are" in noted


@pytest.mark.parametrize("left", ["lifecycle", "claim"])
def test_a_page_a_session_holds_at_another_shape_stays_held(claimed, monkeypatch, left):
    """A session holding its page across an update that changes its lifecycle's or
    its claim's shape still holds the page for this Leaf, which can't read either
    record of that shape: a terminal can't re-initialize it, a `leaf wait` with no
    session can't take its input, and the refusal names the takeover."""
    if left == "lifecycle":
        lifecycle = state_model.session_file("s1", sessions_model.SESSION_SUFFIX)
        sessions_model.SESSION.file(lifecycle).rename(
            lifecycle.with_name(f"{lifecycle.stem}@999{lifecycle.suffix}")
        )
    else:
        payload = claims_model.claim_path(claimed)
        claims_model.CLAIM.file(payload).rename(
            payload.with_name(f"{payload.stem}@999{payload.suffix}")
        )
    claim = service_model.page_claim(claimed)

    assert not service_model.claim_is_active(claim)
    assert service_model.held_elsewhere(claimed, None)
    assert not service_model.may_receive(claimed, claim, None)
    monkeypatch.delenv("CLAUDE_CODE_SESSION_ID")
    with pytest.raises(Refused, match="leaf page claim"):
        vendoring_model.cmd_init(claimed, ())


@pytest.mark.parametrize("event", ["UserPromptSubmit", "Stop"])
def test_a_session_keeps_its_page_through_a_change_of_the_claims_shape(
    claimed, monkeypatch, capsys, event
):
    """The next hook of a session whose claim an update left at another shape claims
    the page again, so what the user wrote since reaches the agent at its next prompt
    without the agent running a command."""
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "which ships first?"}
    )
    claim_at_another_shape(claimed)
    assert transaction_model.held_pages("s1") == []

    run_hook(monkeypatch, event)
    assert transaction_model.held_pages("s1") == [claimed]
    assert claims_model.CLAIM.others(claims_model.claim_path(claimed)) == []
    if event == "Stop":
        run_hook(monkeypatch, "UserPromptSubmit")
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"]
    [batch] = inlined(context["additionalContext"])["batches"]
    assert [event["id"] for event in batch["events"]] == [asked["id"]]


def test_a_page_moved_after_a_renewal_renews_for_its_new_holder(claimed, monkeypatch):
    """A session that renewed its claim and then lost the page to a session of the
    other Leaf leaves no doubt who holds it, so that session's update renews it too."""
    claim_at_another_shape(claimed)
    run_hook(monkeypatch, "Stop")
    record_claim(claimed, id="other")
    claim_at_another_shape(claimed)

    assert claims_model.pages_at_another_shape("other") == [claimed]
    assert claims_model.pages_at_another_shape("s1") == []


@pytest.mark.parametrize("meanwhile", ["ended", "unreadable", "locked"])
def test_a_renewal_that_cant_finish_leaves_the_claim_to_a_later_hook(
    claimed, monkeypatch, meanwhile
):
    """A hook neither fails nor runs past its deadline over a page whose log it can't
    read or lock, and a session that ends while the hook waits for the page stays
    ended."""
    claim_at_another_shape(claimed)
    serving_locked = leases_model.serving_locked

    def ends_first(*args, **kwargs):
        sessions_model.end_session("s1")
        return serving_locked(*args, **kwargs)

    log = claimed / state_model.EVENTS_FILE
    held = contextlib.nullcontext()
    if meanwhile == "ended":
        monkeypatch.setattr(leases_model, "serving_locked", ends_first)
    elif meanwhile == "unreadable":
        with log.open("a") as events:
            events.write("[]\n")
    else:
        monkeypatch.setattr(hook_transport_model, "CONFIRM_WITHIN", 0.2)
        held = state_model.flocked(log)

    with held:
        run_hook(monkeypatch, "Stop")
    assert transaction_model.held_pages("s1") == []
    assert claims_model.pages_at_another_shape("s1") == [claimed]
    if meanwhile == "ended":
        assert not sessions_model.session_live(sessions_model.session_record("s1"))


def test_a_watch_keeps_its_page_through_a_change_of_the_claims_shape(
    claimed, interactive
):
    """The watch a Stop starts beside the module's Stop hook claims the page again too,
    since it may look before that hook has, and wakes for the input."""
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "which ships first?"}
    )
    sessions_model.close_session_turn("s1")
    claim_at_another_shape(claimed)

    woke = hooks_model.cmd_watch("claude-code", {"hook_event_name": "Stop", **HOOKED})
    assert woke is not None and "which ships first?" in woke


@pytest.mark.parametrize(
    "moved",
    [
        "taken-here",
        "taken-there",
        "released",
        "preview",
        "elsewhere",
        "ended",
        "resumed",
    ],
)
def test_a_session_takes_back_no_page_it_may_not_hold(
    claimed, dead_pid, monkeypatch, moved
):
    """A hook claims again only a page the session's claim of another shape still
    holds: none that another session took under either Leaf, or took and released, or
    that a developer preview's own command serves. Nor does it claim for a session
    still living in another process. One that ended, or whose process exited, waits
    for its prompt, since a claim opens a turn."""
    if moved == "resumed":
        record_claim(claimed, pid=dead_pid)
    claim_at_another_shape(claimed)
    if moved == "taken-here":
        record_claim(claimed, id="other")
    elif moved == "taken-there":
        # Under this Leaf the takeover removes s1's payload; a claim the other Leaf
        # writes next has the name s1's locator kept.
        record_claim(claimed, id="other")
        claim_at_another_shape(claimed)
    elif moved == "released":
        record_claim(claimed, id="other")
        claims_model.remove_claim(claims_model.claim_path(claimed))
    elif moved == "ended":
        sessions_model.end_session("s1")
    elif moved == "elsewhere":
        monkeypatch.setenv("CLAUDE_PID", str(os.getppid()))
    elif moved == "preview":
        service_model.PREVIEW.file(claimed / schema_model.PREVIEW_FILE).write_text("{}")
    claims = {
        path: path.read_bytes() for path in claims_model.claims_home().glob("*.json")
    }

    run_hook(monkeypatch, "Stop")
    assert claims == {
        path: path.read_bytes() for path in claims_model.claims_home().glob("*.json")
    }
    run_hook(monkeypatch, "UserPromptSubmit")
    taken = [claimed] if moved in {"ended", "resumed"} else []
    assert transaction_model.held_pages("s1") == taken


def test_taking_over_a_page_held_at_another_shape_leaves_one_owner(
    page_dir, monkeypatch
):
    """A claim of another shape holds the page even where this shape's claim names
    a session that ended, so no session-less reader takes its input. A takeover
    ends the claim it replaces at every shape, so the page is left with one owner
    rather than two that both receive its input."""
    record_claim(page_dir, id="ended")
    sessions_model.end_session("ended")
    payload = claims_model.claim_path(page_dir)
    another_shapes(claims_model.CLAIM, payload, {"page": str(page_dir)})
    claim = service_model.page_claim(page_dir)

    assert service_model.held_elsewhere(page_dir, None)
    assert not service_model.may_receive(page_dir, claim, None)

    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "taker")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    claim_page(page_dir)

    assert claims_model.CLAIM.others(payload) == []
    taken = service_model.page_claim(page_dir)
    assert taken is not None and taken["id"] == "taker"
    assert service_model.claim_is_active(taken)
    assert service_model.held_elsewhere(page_dir, None) == "session taker"


def test_a_wait_for_no_session_takes_no_input_from_a_page_held_at_another_shape(
    page_dir, sessionless, capsys
):
    """A wait acting for no session stops at a page whose claim is at another
    shape, as at one a session holds at this shape, naming the takeover, rather
    than handing out input it could never acknowledge."""
    serving(page_dir, 1)
    payload = claims_model.claim_path(page_dir)
    another_shapes(claims_model.CLAIM, payload, {"page": str(page_dir)})
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "for its holder"}
    )

    assert session_model.cmd_wait(page_dir) == 2
    printed = capsys.readouterr()
    assert printed.out == ""
    assert "a session of another Leaf version" in printed.err
    assert f"leaf server start {page_dir}` in an agent session" in printed.err


def test_a_rolled_back_takeover_leaves_the_other_shapes_holder_in_place(
    page_dir, monkeypatch
):
    """A takeover that fails after publishing, as a Codex start whose offer fails
    does, puts back the claim of another shape it removed, so the session holding
    the page under another Leaf keeps it."""
    payload = claims_model.claim_path(page_dir)
    other = another_shapes(claims_model.CLAIM, payload, {"page": str(page_dir)})
    held = other.read_bytes()
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "taker")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))

    harness = harness_model.session_harness()
    assert harness is not None
    with (
        leases_model.serving_locked(page_dir),
        transaction_model.PageTransaction(page_dir) as page,
    ):
        transition = page.take_claim(harness)
    assert not other.exists()
    transaction_model.restore_page_claim(page_dir, transition)

    assert other.read_bytes() == held
    assert service_model.page_claim(page_dir) is None
    assert service_model.held_elsewhere(page_dir, None)


@pytest.mark.parametrize("command", ["start", "run"])
def test_a_serve_refuses_an_older_page_another_session_holds_until_claimed(
    page_dir, monkeypatch, command
):
    """Only the session holding a page renews it to this Leaf's page protocol, so a
    serve from another session refuses an older page that session holds, naming
    `leaf page claim`, and leaves the holder's claim and the page's layer as they
    were. The claim takes the page over and renews it, and the serve then serves
    it."""
    (page_dir / "index.html").write_text(leaf_page("Notes", "<p>Ship Tuesday.</p>"))
    activate_source(page_dir)
    record_claim(page_dir, id="other")
    vendored_at_another_protocol(page_dir)
    layer = (page_dir / schema_model.LAYER_FILE).read_bytes()
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "taker")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))

    def serve(directory, *_args, **_kwargs):
        hosting_model.check_servable(directory)
        return hosting_model.PageStart(
            "http://127.0.0.1:1/", service_model.page_claim(directory), directory, True
        )

    monkeypatch.setattr(hosting_model, "start_page", serve)
    monkeypatch.setattr(hosting_model, "cmd_serve", serve)
    runner = CliRunner()

    refused = runner.invoke(cli, ["server", command, str(page_dir)])
    assert refused.exit_code != 0, refused.output
    assert f"leaf page claim {page_dir}" in refused.output
    held = service_model.page_claim(page_dir)
    assert held is not None and held["id"] == "other"
    assert (page_dir / schema_model.LAYER_FILE).read_bytes() == layer

    claimed = runner.invoke(cli, ["page", "claim", str(page_dir)])
    assert claimed.exit_code == 0, claimed.output
    assert event_contracts_model.write_refusal(page_dir) is None

    served = runner.invoke(cli, ["server", command, str(page_dir)])
    assert served.exit_code == 0, served.output


def test_page_claim_renews_an_older_protocol_page_held_at_another_shape(
    page_dir, monkeypatch
):
    """`page claim` claims first and then renews an older-protocol page, so taking
    over a page whose claim was written at an earlier shape leaves it at this
    Leaf's protocol without needing a separate `page init`."""
    (page_dir / "index.html").write_text(leaf_page("Notes", "<p>Ship Tuesday.</p>"))
    activate_source(page_dir)
    payload = claims_model.claim_path(page_dir)
    another_shapes(claims_model.CLAIM, payload, {"page": str(page_dir)})
    vendored_at_another_protocol(page_dir)

    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "taker")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    claimed = CliRunner().invoke(cli, ["page", "claim", str(page_dir)])
    assert claimed.exit_code == 0, claimed.output
    assert claims_model.CLAIM.others(payload) == []
    taken = service_model.page_claim(page_dir)
    assert taken is not None and taken["id"] == "taker"
    assert event_contracts_model.write_refusal(page_dir) is None


def test_following_refusals_repairs_an_uncomposable_held_page_without_looping(
    page_dir, monkeypatch
):
    """A held page whose packages no longer compose refuses `server start` naming
    `page init`, which refuses naming `page claim`; following that chain claims,
    re-initializes and serves the page without looping."""
    layer_path = page_dir / schema_model.LAYER_FILE
    record = json.loads(layer_path.read_text(encoding="utf-8"))
    layer_path.write_text(
        json.dumps({**record, "packages": ["missing-pkg"]}), encoding="utf-8"
    )
    payload = claims_model.claim_path(page_dir)
    another_shapes(claims_model.CLAIM, payload, {"page": str(page_dir)})

    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "taker")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    runner = CliRunner()

    def checked_start(directory, host, persistent, **_options):
        hosting_model.check_servable(directory)
        return hosting_model.PageStart(
            "http://127.0.0.1:1/", service_model.page_claim(directory), directory, True
        )

    monkeypatch.setattr(hosting_model, "start_page", checked_start)

    refused_start = runner.invoke(cli, ["server", "start", str(page_dir)])
    assert refused_start.exit_code != 0
    assert "missing-pkg" in refused_start.output
    assert claims_model.CLAIM.others(payload)

    refused_init = runner.invoke(cli, ["page", "init", "--no-packages", str(page_dir)])
    assert refused_init.exit_code != 0
    assert f"leaf page claim {page_dir}" in refused_init.output

    claimed = runner.invoke(cli, ["page", "claim", str(page_dir)])
    assert claimed.exit_code == 0, claimed.output
    assert claims_model.CLAIM.others(payload) == []

    repaired = runner.invoke(cli, ["page", "init", "--no-packages", str(page_dir)])
    assert repaired.exit_code == 0, repaired.output
    assert event_contracts_model.write_refusal(page_dir) is None

    started = runner.invoke(cli, ["server", "start", str(page_dir)])
    assert started.exit_code == 0, started.output


def test_server_start_renews_an_older_page_with_another_service_shape_running(
    page_dir, monkeypatch
):
    """When an older-protocol page has a running server of another `SERVICE` shape,
    renewal stops that unreadable server so `server start` finishes in one step."""
    other_service = another_shapes(
        server_model.SERVICE,
        page_dir / schema_model.SERVICE_FILE,
        {"enabled": True},
    )
    vendored_at_another_protocol(page_dir)
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "taker")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))

    def checked_start(directory, host, persistent, **_options):
        hosting_model.check_servable(directory)
        return hosting_model.PageStart(
            "http://127.0.0.1:1/", service_model.page_claim(directory), directory, True
        )

    monkeypatch.setattr(hosting_model, "start_page", checked_start)

    # Hold the real server lease and release it once `cmd_stop` unlinks the
    # other-shape service record, matching how an older Leaf server exits.
    lease = leases_model.take_lease(page_dir / schema_model.SERVER_LOCK)
    assert lease is not None
    done = threading.Event()

    def release_when_stopped():
        try:
            wait_for(
                lambda: done.is_set() or not other_service.exists(),
                bool,
                failure="other-shape service record was not removed",
            )
        finally:
            leases_model.release_lease(lease)

    watcher = threading.Thread(target=release_when_stopped, daemon=True)
    watcher.start()
    try:
        started = CliRunner().invoke(cli, ["server", "start", str(page_dir)])
    finally:
        done.set()
        watcher.join(timeout=STATED_TIMEOUT)
        assert not watcher.is_alive()

    assert started.exit_code == 0, started.output
    assert not other_service.exists()
    assert event_contracts_model.write_refusal(page_dir) is None
