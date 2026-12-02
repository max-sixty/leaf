"""Each shape of a `state.Record` has a file of its own, so no Leaf reads or replaces
a record a Leaf of another shape wrote; one that arbitrates between Leaves holds while
any shape of it stands, and the agent learns what an update left in a page
(`layer-registry.md`, "Page protocol")."""

import json
import os
import threading

import pytest
from click.testing import CliRunner
from interact_support import (
    STATED_TIMEOUT,
    append_carried_log_record,
    record_claim,
    serving,
    vendored_at_another_protocol,
    wait_for,
)
from model_folds import leaf_page

from leaf.base import claims as claims_model
from leaf.base import leases as leases_model
from leaf.base import schema as schema_model
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as state_model
from leaf.base.refusals import Refused
from leaf.base.schema import DRAFTS_FILE, FILE_BINDINGS_FILE
from leaf.commands import session as session_model
from leaf.commands.cli import cli
from leaf.pages import hosting as hosting_model
from leaf.pages import vendoring as vendoring_model
from leaf.records import event_contracts as event_contracts_model
from leaf.records import transaction as transaction_model
from leaf.records.revisioning import activate_source
from leaf.serving.drafts import DRAFTS
from leaf.source.file_bindings import BINDINGS, bind_file, bound_paths, unbind_file


def another_shapes(record, path, value):
    """Write `value` where a Leaf at another shape of `record` keeps it, beside this
    Leaf's file."""
    other = path.with_name(f"{path.stem}@999{path.suffix}")
    other.parent.mkdir(parents=True, exist_ok=True)
    other.write_text(json.dumps({"format": f"leaf-{record.kind}/999", **value}))
    return other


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

    DRAFTS.write(page_dir / DRAFTS_FILE, {"store": "s", "version": 0, "drafts": {}})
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
    assert transaction_model.claim_page(page_dir)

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

    transition = transaction_model.take_page_claim(page_dir)
    assert transition is not None and not other.exists()
    transaction_model.restore_page_claim(page_dir, transition)

    assert other.read_bytes() == held
    assert service_model.page_claim(page_dir) is None
    assert service_model.held_elsewhere(page_dir, None)


@pytest.mark.parametrize("holder", ["claim", "lifecycle", "session"])
def test_server_start_takes_over_and_renews_an_older_protocol_held_page(
    page_dir, monkeypatch, holder
):
    """Taking over an older-protocol page held by another claim shape, another
    lifecycle shape or another live session breaks the refusal loop: `page init`
    names `leaf page claim`, and `server start` claims and renews in one step."""
    (page_dir / "index.html").write_text(leaf_page("Notes", "<p>Ship Tuesday.</p>"))
    activate_source(page_dir)
    if holder == "claim":
        payload = claims_model.claim_path(page_dir)
        another_shapes(claims_model.CLAIM, payload, {"page": str(page_dir)})
    else:
        record_claim(page_dir, id="other")
        if holder == "lifecycle":
            lifecycle = state_model.session_file("other", sessions_model.SESSION_SUFFIX)
            sessions_model.SESSION.file(lifecycle).rename(
                lifecycle.with_name(f"{lifecycle.stem}@999{lifecycle.suffix}")
            )
    vendored_at_another_protocol(page_dir)

    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "taker")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    runner = CliRunner()

    init_before = runner.invoke(cli, ["page", "init", str(page_dir)])
    assert init_before.exit_code != 0
    assert f"leaf page claim {page_dir}" in init_before.output

    def checked_start(directory, host, persistent):
        hosting_model.check_servable(directory)
        return hosting_model.PageStart(
            "http://127.0.0.1:1/", service_model.page_claim(directory), directory, True
        )

    monkeypatch.setattr(hosting_model, "start_page", checked_start)
    started = runner.invoke(cli, ["server", "start", str(page_dir)])
    assert started.exit_code == 0, started.output
    assert event_contracts_model.write_refusal(page_dir) is None
    assert claims_model.CLAIM.others(claims_model.claim_path(page_dir)) == []
    taken = service_model.page_claim(page_dir)
    assert taken is not None and taken["id"] == "taker"
    assert service_model.claim_is_active(taken)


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


@pytest.mark.parametrize("protocol", ["older", "current"])
def test_following_refusals_repairs_an_uncomposable_held_page_without_looping(
    page_dir, monkeypatch, protocol
):
    """A held page whose packages no longer compose refuses `server start` naming
    `page init`, which refuses naming `page claim`; following that chain claims,
    re-initializes and serves the page without looping at either protocol."""
    layer_path = page_dir / schema_model.LAYER_FILE
    record = json.loads(layer_path.read_text(encoding="utf-8"))
    layer_path.write_text(
        json.dumps({**record, "packages": ["missing-pkg"]}), encoding="utf-8"
    )
    if protocol == "older":
        vendored_at_another_protocol(page_dir)
    payload = claims_model.claim_path(page_dir)
    another_shapes(claims_model.CLAIM, payload, {"page": str(page_dir)})

    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "taker")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    runner = CliRunner()

    def checked_start(directory, host, persistent):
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


@pytest.mark.parametrize("held", [False, True])
def test_server_start_renews_an_older_page_with_another_service_shape_running(
    page_dir, monkeypatch, held
):
    """When an older-protocol page has a running server of another `SERVICE` shape,
    renewal stops that unreadable server so `server start` finishes in one step
    whether or not another claim shape held the page."""
    other_service = another_shapes(
        server_model.SERVICE,
        page_dir / schema_model.SERVICE_FILE,
        {"enabled": True},
    )
    if held:
        another_shapes(
            claims_model.CLAIM,
            claims_model.claim_path(page_dir),
            {"page": str(page_dir)},
        )
    vendored_at_another_protocol(page_dir)
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "taker")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))

    def checked_start(directory, host, persistent):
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


@pytest.mark.parametrize(
    ("reason", "extra_args", "expected"),
    [
        ("persistent", ["--lifetime", "persistent"], "leaf page claim"),
        ("sessionless", [], "leaf page claim"),
        ("broken-layer", [], "missing-pkg"),
        ("newer-layer", [], "Use a newer Leaf"),
        ("host-conflict", ["--host", "other.example"], "already serving at"),
    ],
)
def test_server_start_refusals_leave_an_older_protocol_held_page_untouched(
    page_dir, monkeypatch, reason, extra_args, expected
):
    """A `server start` that cannot take over or renew a held page refuses before
    displacing the other shape's claim or rewriting the layer record."""
    payload = claims_model.claim_path(page_dir)
    other = another_shapes(claims_model.CLAIM, payload, {"page": str(page_dir)})
    held_claim = other.read_bytes()
    layer_path = page_dir / schema_model.LAYER_FILE
    if reason == "broken-layer":
        record = json.loads(layer_path.read_text(encoding="utf-8"))
        layer_path.write_text(
            json.dumps({**record, "packages": ["missing-pkg"]}), encoding="utf-8"
        )
    vendored_at_another_protocol(page_dir, newer=reason == "newer-layer")
    held_layer = layer_path.read_bytes()

    if reason == "host-conflict":
        serving(page_dir, 1)

    if reason == "sessionless":
        monkeypatch.delenv("CLAUDE_CODE_SESSION_ID")
    else:
        monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "taker")
        monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))

    refused = CliRunner().invoke(cli, ["server", "start", *extra_args, str(page_dir)])

    assert refused.exit_code != 0, refused.output
    assert expected in refused.output
    assert other.read_bytes() == held_claim
    assert service_model.page_claim(page_dir) is None
    assert layer_path.read_bytes() == held_layer
