"""What the render pass reads and what it tells. A version the agent hands over is read
once, a failure wakes the agent, and advice goes with what next reaches it. The parts
each visual drew reach `page state` while the version read is the one it shows."""

import json
import os
import signal
import subprocess
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from interact_support import (
    FLOW_PAGE,
    acknowledged_through,
    append_carried_log_record,
    append_command,
    continued,
    declare_data_input,
    declare_open,
    delivered,
    inlined,
    last_deliverable_seq,
    stamp,
    state_json,
    working,
)

from leaf.agents import delivery as delivery_model
from leaf.agents import thread as thread_model
from leaf.agents import wake as wake_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import sessions as sessions_model
from leaf.base.files import latest_revision
from leaf.base.findings import Finding
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.commands import hooks as hooks_model
from leaf.commands import session as session_model
from leaf.log import event_log as event_log_model
from leaf.log.event_log import read_events
from leaf.log.interaction_log import read_interactions
from leaf.records import page_data as page_data_model
from leaf.records import transaction as transaction_model
from leaf.records.authored_checks.source import check_source
from leaf.records.event_contracts import set_status
from leaf.records.render_reading import read_reading
from leaf.records.revisioning import activate_source
from leaf.serving import handover_pass as handover_pass_model
from leaf.serving.served_state.context import read_page
from leaf.source.revision_artifact import read_artifact

FAILURE: dict[str, Any] = {
    "code": "past-column",
    "severity": "error",
    "at": "<div id=wide>",
    "widths": [360, 900],
    "values": {"by": 40},
    "text": "at 360–900px wide, <div id=wide> is set 40px past the column",
}
DRAWN = {
    "flow": {
        "parts": [{"id": "node:A", "label": "A"}, {"id": "node:B", "label": "B"}],
        "whole": False,
    }
}
ADVICE: dict[str, Any] = {
    "code": "shrunk-labels",
    "severity": "advice",
    "at": "<svg>",
    "text": "<svg> draws labels below 10px",
}


@pytest.fixture
def pass_page(claimed, monkeypatch):
    """A claimed page in an open turn, whose readings this test counts, standing for
    `_read`, and which needs no time to stand before a look reads it."""
    sessions_model.prompt_turn("s1")
    monkeypatch.setattr(handover_pass_model, "QUIET_S", 0)
    reads = []
    monkeypatch.setattr(
        handover_pass_model.HandoverPass,
        "_read",
        lambda self, _digest: reads.append(self),
    )
    return SimpleNamespace(
        dir=claimed, passes=handover_pass_model.HandoverPass(claimed), reads=reads
    )


def write_unread(page_dir: Path, words: str) -> None:
    """Save the page as an agent does, with no tab open to make the save live."""
    source = page_dir / "index.html"
    source.write_text(
        source.read_text().replace("</section>", f"<p>{words}</p></section>", 1)
    )


def save(page_dir: Path, words: str) -> None:
    """Save the page with a tab open, which makes the save live."""
    write_unread(page_dir, words)
    assert activate_source(page_dir).error is None


def read_digest(page_dir: Path) -> str:
    revision = latest_revision(page_dir)
    assert revision is not None
    return read_artifact(page_dir, revision).digest


def browser_read(
    findings: list[dict], visuals: dict[str, dict] | None = None
) -> SimpleNamespace:
    """A browser that finished reading the page, found `findings` and read what each
    visual drew (`visuals`), as `command.BrowserCheck` answers."""
    return SimpleNamespace(
        findings=lambda: [
            SimpleNamespace(
                code=finding["code"], unread=False, json=lambda f=finding: f
            )
            for finding in findings
        ],
        render=SimpleNamespace(visuals=visuals or {}),
    )


def data_version(page_dir: Path) -> str:
    """The version of the data the page holds now (`data.data_version`)."""
    return read_page(page_dir, read_events(page_dir)).data["version"]


def leave_reading(
    page_dir: Path, findings: list[dict], digest: str | None = None
) -> None:
    """The reading an agent's own `page check --render` leaves."""
    handover_pass_model.remember_reading(
        page_dir,
        digest or read_digest(page_dir),
        data_version(page_dir),
        browser_read(findings),
    )


def checking(
    findings: list[dict],
    digest: str | None = None,
    visuals: dict[str, dict] | None = None,
):
    """`check_page` with the browser's part standing in: a reading of `findings`, and of
    what each visual drew (`visuals`), in the live version, or in the version `digest`,
    with the data the page holds."""
    return lambda page_dir, **_options: (
        {},
        (
            digest or read_digest(page_dir),
            data_version(page_dir),
            browser_read(findings, visuals),
        ),
    )


def test_a_turn_reads_once_however_often_it_saved(pass_page):
    """Saves inside a turn wait for its end, which reads the version it handed over."""
    save(pass_page.dir, "one")
    save(pass_page.dir, "two")
    pass_page.passes.look()
    assert pass_page.reads == []

    sessions_model.close_session_turn("s1")
    pass_page.passes.look()
    pass_page.passes.look()
    assert len(pass_page.reads) == 1

    sessions_model.prompt_turn("s1")
    save(pass_page.dir, "three")
    pass_page.passes.look()
    assert len(pass_page.reads) == 1
    sessions_model.close_session_turn("s1")
    pass_page.passes.look()
    assert len(pass_page.reads) == 2


def test_an_explicit_wait_hands_over_prior_saves_only_while_a_hook_watch_does_not(
    pass_page,
):
    """A harness's mid-turn hook watch holds the session wait lease without handing
    saves over. An explicit `leaf wait` hands over saves written at or before the
    wait began (with no log write), while later saves made while a watcher already
    waits stay suppressed until the turn ends."""
    save(pass_page.dir, "mid-turn edit")
    harness = harness_model.session_harness()
    assert harness is not None

    hook_watch = session_model.Watch(harness)
    assert hook_watch.acquire(supersede=True)
    try:
        assert leases_model.wait_is_live(pass_page.dir, harness.session)
        assert (
            leases_model.explicit_wait_started(pass_page.dir, harness.session) is None
        )
        pass_page.passes.look()
        assert pass_page.reads == []
    finally:
        hook_watch.release()

    events_before = read_events(pass_page.dir)
    explicit_wait = session_model.Watch(harness)
    assert explicit_wait.acquire(explicit=True)
    try:
        assert leases_model.wait_is_live(pass_page.dir, harness.session)
        wait_started = leases_model.explicit_wait_started(
            pass_page.dir, harness.session
        )
        assert wait_started is not None
        pass_page.passes.look()
        assert len(pass_page.reads) == 1
        assert read_events(pass_page.dir) == events_before

        # A save written after the explicit wait already began (such as a page task
        # editing while a Codex watcher sits in `leaf wait`) stays suppressed.
        save(pass_page.dir, "later edit while watcher waits")
        later = wait_started + 10_000_000
        os.utime(pass_page.dir / "index.html", ns=(later, later))
        pass_page.passes.look()
        assert len(pass_page.reads) == 1

        # A hook watch superseding the explicit wait clears the explicit marker.
        superseded = session_model.Watch(harness)
        assert superseded.acquire(supersede=True)
        try:
            assert (
                leases_model.explicit_wait_started(pass_page.dir, harness.session)
                is None
            )
        finally:
            superseded.release()
    finally:
        explicit_wait.release()

    sessions_model.close_session_turn("s1")
    pass_page.passes.look()
    assert len(pass_page.reads) == 2


def test_explicit_wait_hands_over_subsequent_batches_on_settlement_only(
    pass_page, monkeypatch
):
    """While an explicit `leaf wait` lease is held across batches (as in Codex
    watcher mode where the watcher re-waits before the page task edits), mid-edit
    saves and progress starts stay suppressed; an agent reply, stamp (`note`), or
    terminal `todo_status` hands the preceding save over, and later edits suppress
    again. Without an explicit wait lease, a mid-turn agent reply does not hand
    the turn's edits over early."""
    harness = harness_model.session_harness()
    assert harness is not None
    base = datetime.now().astimezone().replace(microsecond=0) + timedelta(seconds=2)
    clock = [base]
    monkeypatch.setattr(
        event_log_model,
        "now_iso",
        lambda: clock[0].isoformat(timespec="milliseconds"),
    )
    monkeypatch.setattr(handover_pass_model.time, "time", lambda: clock[0].timestamp())

    def at(seconds: int) -> int:
        clock[0] = base + timedelta(seconds=seconds)
        return int(clock[0].timestamp() * 1_000_000_000)

    def save_at(words: str, seconds: int) -> None:
        save(pass_page.dir, words)
        ns = at(seconds)
        os.utime(pass_page.dir / "index.html", ns=(ns, ns))

    # Control: without an explicit wait lease (normal running turn), an agent reply
    # mid-turn keeps turn-scoped coalescing intact until the turn closes.
    save_at("normal turn edit", 1)
    comment = append_command(
        pass_page.dir,
        {"kind": "comment", "author": "user", "text": "revise this", "revision": 1},
    )
    at(2)
    thread_model.post_reply(
        pass_page.dir, {"parent": comment["id"], "responds": comment["id"]}, "Replied."
    )
    pass_page.passes.look()
    assert pass_page.reads == []

    # Start an explicit wait lease dated ahead of subsequent page-task saves.
    explicit_wait = session_model.Watch(harness)
    assert explicit_wait.acquire(explicit=True)
    try:
        lease_path = leases_model.waiter_lease_path(pass_page.dir, harness.session)
        assert lease_path is not None
        wait_ns = at(3)
        os.utime(lease_path, ns=(wait_ns, wait_ns))

        # Batch 2: mid-edit save and progress `start` after `wait_started` stay suppressed.
        at(4)
        followup = append_command(
            pass_page.dir,
            {
                "kind": "reply",
                "author": "user",
                "parent": comment["id"],
                "text": "also update copy",
                "revision": latest_revision(pass_page.dir),
            },
        )
        save_at("batch 2 mid-edit", 5)
        at(6)
        start = working(pass_page.dir, "editing batch 2")
        pass_page.passes.look()
        assert pass_page.reads == []

        # Answering the thread hands batch 2's save over immediately.
        at(7)
        thread_model.post_reply(
            pass_page.dir,
            {"parent": comment["id"], "responds": followup["id"]},
            "Updated copy.",
        )
        pass_page.passes.look()
        assert len(pass_page.reads) == 1

        # Batch 3: a newer save after that reply is suppressed again until settled.
        save_at("batch 3 mid-edit", 8)
        pass_page.passes.look()
        assert len(pass_page.reads) == 1

        # Stamping (`note`) hands batch 3 over.
        at(9)
        stamp(pass_page.dir, "batch 3 stamped")
        pass_page.passes.look()
        assert len(pass_page.reads) == 2

        # Batch 4: a newer save after the stamp stays suppressed until the to-do ends.
        save_at("batch 4 mid-edit", 10)
        pass_page.passes.look()
        assert len(pass_page.reads) == 2

        at(11)
        append_command(
            pass_page.dir,
            {
                "kind": "todo_status",
                "author": "agent",
                "todo": start["item"],
                "state": "done",
                "detail": "finished",
            },
        )
        pass_page.passes.look()
        assert len(pass_page.reads) == 3
    finally:
        explicit_wait.release()


def test_work_in_hand_waits_and_a_page_declared_open_is_read_in_its_turn(pass_page):
    """Where no hook closes the turn record, the agent's own declaration hands over."""
    item = working(pass_page.dir, "editing the cutover note")
    save(pass_page.dir, "handed over")
    pass_page.passes.look()
    assert pass_page.reads == [], item
    declare_open(pass_page.dir)
    pass_page.passes.look()
    assert len(pass_page.reads) == 1


def test_a_save_reaches_a_reading_with_no_tab_open_to_activate_it(pass_page):
    """Nothing has read the page since the save, so the look makes it live itself, once a
    reading is due: the saves inside a turn make no revisions."""
    made = latest_revision(pass_page.dir) or 0
    write_unread(pass_page.dir, "unread")
    pass_page.passes.look()
    assert (latest_revision(pass_page.dir) or 0) == made and pass_page.reads == []

    sessions_model.close_session_turn("s1")
    pass_page.passes.look()
    assert latest_revision(pass_page.dir) == made + 1 and len(pass_page.reads) == 1


def test_a_data_update_after_the_declaration_still_hands_the_version_over(pass_page):
    """A data update makes no new version, so a process that keeps updating the page's
    data takes back no declaration and holds off no reading."""
    # The save that binds the data, which a tab makes live.
    declare_data_input(pass_page.dir, "builds", {"type": "array"})
    declare_open(pass_page.dir)
    page_data_model.cmd_data_set(pass_page.dir, "builds", ["green"])
    pass_page.passes.look()
    assert len(pass_page.reads) == 1


def test_a_declaration_in_the_millisecond_of_the_save_hands_it_over(pass_page):
    """The declaration keeps its time to the millisecond, so a save later in the same
    millisecond was made before it."""
    write_unread(pass_page.dir, "handed over at once")
    status = declare_open(pass_page.dir)
    declared = round(datetime.fromisoformat(status["ts"]).timestamp() * 1000)
    saved = declared * 1_000_000 + 999_999
    os.utime(pass_page.dir / "index.html", ns=(saved, saved))
    pass_page.passes.look()
    assert len(pass_page.reads) == 1


def test_a_version_a_reading_has_read_is_not_read_again_by_a_later_server(pass_page):
    """The reading outlives the server, so reopening a page reads only what changed, and
    the agent's own check leaves one, so a version it checked isn't read again."""
    save(pass_page.dir, "read before")
    leave_reading(pass_page.dir, [])
    sessions_model.close_session_turn("s1")
    handover_pass_model.HandoverPass(pass_page.dir).look()
    assert pass_page.reads == []


def test_saves_with_no_turn_open_wait_until_the_version_stands(pass_page, monkeypatch):
    """A build left running after the turn ended coalesces in the quiet window."""
    sessions_model.close_session_turn("s1")
    save(pass_page.dir, "from a build")
    monkeypatch.setattr(handover_pass_model, "QUIET_S", 3600)
    pass_page.passes.look()
    assert pass_page.reads == []
    monkeypatch.setattr(handover_pass_model, "QUIET_S", 0)
    pass_page.passes.look()
    assert len(pass_page.reads) == 1


def test_a_page_nobody_holds_has_nobody_to_tell(pass_page):
    save(pass_page.dir, "after the session")
    sessions_model.end_session("s1")
    pass_page.passes.look()
    assert pass_page.reads == []


def test_a_page_its_agent_closed_has_nobody_to_tell(pass_page):
    save(pass_page.dir, "last words")
    sessions_model.close_session_turn("s1")
    with transaction_model.PageTransaction(pass_page.dir) as page:
        set_status(page, "closed")
    pass_page.passes.look()
    assert pass_page.reads == []


def test_a_reading_beside_another_of_its_version_tells_nothing_twice(claimed):
    """A server started again mid-reading may read that version a second time, and a
    reading taken at another viewport may find otherwise. The first reading to tell
    tells the version; the other tells nothing."""
    save(claimed, "read twice")
    first = checking([FAILURE])

    def beside_another(page_dir, **options):
        handover_pass_model.read_and_tell(page_dir, first)
        return checking([ADVICE])(page_dir, **options)

    handover_pass_model.read_and_tell(claimed, beside_another)
    [event] = [e for e in events_of(claimed) if e["kind"] == "render"]
    assert [f["text"] for f in event["findings"]] == [FAILURE["text"]]


def test_a_reading_its_alarm_ended_is_told_as_a_failure_and_costs_it_once(
    claimed, monkeypatch
):
    """A page whose script never stops is told it couldn't be read, its version isn't
    read again, and its next version is."""
    ran = []

    def overran(*args, **_kwargs):
        ran.append(args)
        return subprocess.CompletedProcess(args, -signal.SIGALRM)

    monkeypatch.setattr(handover_pass_model, "QUIET_S", 0)
    monkeypatch.setattr(handover_pass_model.subprocess, "run", overran)
    sessions_model.prompt_turn("s1")
    save(claimed, "loops")
    sessions_model.close_session_turn("s1")
    handover_pass_model.HandoverPass(claimed).look()
    handover_pass_model.HandoverPass(claimed).look()
    [run] = read_interactions(claimed, types=("render_pass",), gaps=False)
    assert (run["outcome"], run["findingCodes"], run["told"]) == (
        "timed-out",
        ["reading-overran"],
        1,
    )
    assert len(ran) == 1
    [event] = [e for e in events_of(claimed) if e["kind"] == "render"]
    [finding] = event["findings"]
    assert finding["severity"] == "error"
    assert "after 30 minutes" in finding["text"]
    sessions_model.prompt_turn("s1")
    save(claimed, "fixed")
    sessions_model.close_session_turn("s1")
    handover_pass_model.HandoverPass(claimed).look()
    assert len(ran) == 2


@pytest.mark.parametrize(
    "unread",
    [
        Finding("gate-failed", values={"error": "Target closed"}),
        Finding("probe-failed", values={"error": "Target closed"}),
        Finding("browser-error", values={"error": "Target closed"}),
        Finding("server-stopped", values={"error": "Timeout 30000ms exceeded."}),
        Finding("no-browser", values={"error": "no browser launched: none found"}),
    ],
    ids=lambda finding: finding.code,
)
def test_a_reading_a_browser_could_not_finish_leaves_none(page_dir, unread):
    """A browser that crashed or a preview server that stopped answering says
    nothing of the page, so nothing is told or refused for it, as where no browser
    ran."""
    handover_pass_model.remember_reading(
        page_dir, "sha256:0", "data", SimpleNamespace(findings=lambda: [unread])
    )
    assert read_reading(page_dir) is None


def test_unread_render_pass_records_the_reason_even_without_a_page_reading(claimed):
    failure = Finding("no-browser", values={"error": "no browser launched"})

    def check(page_dir, **_options):
        return {}, (
            read_digest(page_dir),
            "data",
            SimpleNamespace(findings=lambda: [failure]),
        )

    handover_pass_model.read_and_tell(claimed, check)
    [run] = read_interactions(claimed, types=("render_pass",), gaps=False)
    assert (run["outcome"], run["findingCodes"], run["told"]) == (
        "unread",
        ["no-browser"],
        0,
    )
    assert read_reading(claimed) is None


@pytest.fixture
def told(claimed):
    """Save a version and read and tell `findings` of it, as a server's child does
    with each version handed over."""
    versions = iter(range(1, 100))

    def read(findings: list[dict]) -> list[dict]:
        save(claimed, f"version {next(versions)}")
        handover_pass_model.read_and_tell(claimed, checking(findings))
        return [e for e in events_of(claimed) if e["kind"] == "render"]

    return read


def events_of(page_dir: Path) -> list[dict]:
    with transaction_model.PageTransaction(page_dir) as page:
        return list(page.events)


def deliverable(page_dir: Path) -> list[dict]:
    with transaction_model.PageTransaction(page_dir) as page:
        return delivery_model.deliverable(page)


def test_a_failure_wakes_the_agent_and_its_words_reach_it(claimed, told, capsys):
    [event] = told([FAILURE, ADVICE])
    assert event["attention"] is True
    assert [e["id"] for e in deliverable(claimed)] == [event["id"]]

    assert session_model.cmd_wait(claimed) == 0
    _, batch, [shown] = delivered(capsys)
    assert [f["text"] for f in shown["findings"]] == [FAILURE["text"], ADVICE["text"]]
    # The words carry the measurements; the log needn't hold them twice.
    assert all("values" not in f for f in shown["findings"])
    [clause] = [batch["handling"][ref] for ref in shown["handling"]]
    assert "Fix each failure" in clause and "Weigh each piece of advice" in clause
    assert "answer" not in shown


def test_advice_alone_wakes_nobody_and_goes_with_what_next_reaches_the_agent(
    claimed, told, capsys
):
    [event] = told([ADVICE])
    assert event["attention"] is False
    assert deliverable(claimed) == []

    comment = append_command(
        claimed,
        {"kind": "comment", "author": "user", "text": "looks good", "revision": 1},
    )
    assert session_model.cmd_wait(claimed) == 0
    _, batch, shown = delivered(capsys)
    assert [e["id"] for e in shown] == [event["id"], comment["id"]]
    assert batch["handling"][shown[0]["handling"][0]].startswith("Leaf's render check")
    # The receipt moved the cursor past it, so it reaches the agent once.
    assert event["id"] not in [e["id"] for e in deliverable(claimed)]


def test_advice_wakes_nobody_once_what_came_with_it_is_answered(
    claimed, interactive, told, monkeypatch
):
    """A comment the agent answered before its receipt still rides in the receipt
    batch, and the advice told beside it goes with it (`delivery.deliverable`). With
    the comment answered, advice is all that is left for the agent, and it wakes the
    session by none of the three routes: a watch between turns, the nudge a watch
    sends for what it leaves as it ends, and the server's nudge after a turn Escape
    interrupted."""
    [advice] = told([ADVICE])
    comment = append_command(
        claimed,
        {"kind": "comment", "author": "user", "text": "looks good", "revision": 1},
    )
    thread_model.post_reply(
        claimed, {"parent": comment["id"], "responds": comment["id"]}, "Thanks."
    )
    assert [e["id"] for e in deliverable(claimed)] == [advice["id"], comment["id"]]
    nudged = []
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness,
        "nudge",
        lambda harness, page, quoted, **_kw: nudged.append(page) or True,
    )

    # A Stop hook closed the turn; its watch makes one pass, its harness process then
    # ends, and the watch nudges for what it leaves.
    sessions_model.record_hook_seen("s1")
    sessions_model.close_session_turn("s1")
    runs = iter([True])
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness,
        "process_runs",
        lambda harness: next(runs, False),
    )
    monkeypatch.setattr(
        session_model.Watch, "await_news", lambda watch, mark, timeout=0: False
    )
    stop = {"hook_event_name": "Stop", "session_id": "s1"}
    assert hooks_model.cmd_watch("claude-code", stop) is None
    assert nudged == []

    # Escape interrupts the next turn, which Claude Code's record reads as idle.
    sessions_model.prompt_turn("s1")
    idle = {
        "state": "idle",
        "since": datetime.now().astimezone().isoformat(),
        "command": False,
    }
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness, "live_turn", lambda harness: dict(idle)
    )
    wake_model.wake_pending_page(claimed, only_interrupted=True)
    assert nudged == []


def test_advice_holds_no_turn_and_goes_in_with_what_a_hook_hands_over(
    claimed, printing, told, capsys
):
    [advice] = told([ADVICE])
    repeated = {"hook_event_name": "Stop", "session_id": "s1", "stop_hook_active": True}
    hooks_model.cmd_hook("claude-code", repeated)
    assert capsys.readouterr().out == ""

    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "is it readable?"}
    )
    sessions_model.prompt_turn("s1")
    hooks_model.cmd_hook("claude-code", repeated)
    envelope = inlined(continued(json.loads(capsys.readouterr().out)))
    [batch] = envelope["batches"]
    assert [e["id"] for e in batch["events"]] == [advice["id"], comment["id"]]

    # The Stop that follows the continued turn confirms what it read, advice included.
    hooks_model.cmd_hook("claude-code", repeated)
    capsys.readouterr()
    assert acknowledged_through(claimed) == last_deliverable_seq(claimed)
    assert advice["id"] not in [e["id"] for e in deliverable(claimed)]


def test_only_what_the_last_reading_did_not_hold_is_told(claimed, told):
    """An edit that moves a measurement tells nothing again; a fault fixed and
    reintroduced is told again."""
    assert len(told([FAILURE])) == 1
    moved = {**FAILURE, "widths": [360, 700], "text": "at 360–700px wide, moved"}
    assert len(told([moved])) == 1
    assert told([]) and len(told([moved])) == 2


def test_a_finding_naming_no_element_is_not_told_again_for_its_measurements(
    claimed, told
):
    """A sideways scroll's words carry how far it scrolls and names no element, so
    another reading that measures it anew holds nothing the agent hasn't heard."""
    scrolls = {
        "code": "page-scrolls",
        "severity": "error",
        "widths": [360, 480],
        "values": {"past": 206},
        "text": "at 360–480px wide, the page scrolls sideways by 206px",
    }
    assert len(told([scrolls])) == 1
    remeasured = {
        **scrolls,
        "widths": [360, 400],
        "values": {"past": 190},
        "text": "at 360–400px wide, the page scrolls sideways by 190px",
    }
    assert len(told([remeasured])) == 1


def test_console_errors_are_told_apart_by_their_words(claimed, told):
    """A console error names no element, so its words are what make it another fault."""
    first = {
        "code": "console-error",
        "severity": "error",
        "text": "console: first",
        "values": {"text": "first"},
    }
    second = {**first, "text": "console: second", "values": {"text": "second"}}
    assert len(told([first])) == 1
    assert len(told([first, second])) == 2


def test_findings_on_threads_are_told_apart_by_their_thread(claimed, told):
    """A thread on a part its visual didn't draw names no element, so the thread it
    names is what makes it another fault."""
    first = {
        "code": "undrawn-part",
        "severity": "error",
        "text": "open thread a1 stands on part 'node:C'",
        "values": {"thread": "a1", "section": "flow", "part": "node:C", "drew": []},
    }
    second = {**first, "values": {**first["values"], "thread": "b2"}}
    assert len(told([first])) == 1
    assert len(told([first, second])) == 2


def test_a_save_before_the_check_froze_the_source_is_the_version_told(claimed):
    """The check reads the source as it stands when it starts, a save the activation
    before it missed included, and that save is the version the agent hears about."""
    activate_source(claimed)

    def saved_first(page_dir, **_options):
        write_unread(page_dir, "saved as the check began")
        checked = check_source(page_dir, read_events(page_dir))
        assert checked.artifact is not None
        return checking([FAILURE], checked.artifact.digest)(page_dir)

    handover_pass_model.read_and_tell(claimed, saved_first)
    [event] = [e for e in events_of(claimed) if e["kind"] == "render"]
    assert event["revision"] == latest_revision(claimed)
    reading = read_reading(claimed)
    assert reading is not None and reading["digest"] == read_digest(claimed)


def test_a_save_past_the_version_read_leaves_its_findings_to_the_next_reading(
    claimed, told
):
    """Nothing is told of a version nobody sees any more, and none of it is lost."""
    activate_source(claimed)
    stale = read_digest(claimed)

    def moved_on(page_dir, **_options):
        save(page_dir, "moved on")
        return checking([FAILURE], stale)(page_dir)

    handover_pass_model.read_and_tell(claimed, moved_on)
    assert [e for e in events_of(claimed) if e["kind"] == "render"] == []

    [event] = told([FAILURE])
    assert event["revision"] == latest_revision(claimed)


def flow_element(page_dir: Path) -> dict:
    """The diagram `flow` as `page state` lists it among the page's elements."""
    (element,) = (e for e in state_json(page_dir)["elements"] if e["id"] == "flow")
    return element


def test_page_state_lists_the_parts_drawn_in_the_version_it_shows(claimed):
    """The reading of a version hands `page state` the parts each visual drew in it,
    on the visual's element, and a later version shows none of them until it is read
    in turn: its visuals may draw other parts."""
    (claimed / "index.html").write_text(FLOW_PAGE)
    assert activate_source(claimed).error is None
    handover_pass_model.read_and_tell(claimed, checking([], visuals=DRAWN))
    assert flow_element(claimed)["parts"] == DRAWN["flow"]["parts"]
    save(claimed, "a later version")
    assert "parts" not in flow_element(claimed)


def test_a_data_update_lists_no_parts_until_a_check_reads_it(claimed):
    """A data update makes no new version but can change what a visual draws, so the
    parts a check drew list only while the page holds the data it read, and the next
    check lists them again."""
    (claimed / "index.html").write_text(FLOW_PAGE)
    declare_data_input(claimed, "builds", {"type": "array"})
    handover_pass_model.remember_reading(
        claimed, read_digest(claimed), data_version(claimed), browser_read([], DRAWN)
    )
    assert flow_element(claimed)["parts"] == DRAWN["flow"]["parts"]
    page_data_model.cmd_data_set(claimed, "builds", ["green"])
    assert "parts" not in flow_element(claimed)
    handover_pass_model.remember_reading(
        claimed, read_digest(claimed), data_version(claimed), browser_read([], DRAWN)
    )
    assert flow_element(claimed)["parts"] == DRAWN["flow"]["parts"]


def test_targeted_page_state_draws_visual_parts_on_demand_and_notes_source_error(
    claimed, monkeypatch
):
    """Targeted `leaf page state <page> <visual-id>` draws single-pass visual parts on
    demand and caches them in `render_reading.VISUALS` without overwriting the full
    render reading or launching a browser on whole-page `page state`. When saved source
    is invalid, `page state` notes `source-not-activated` beside its JSON output."""
    from click.testing import CliRunner

    from leaf.commands import cli as cli_model
    from leaf.pages.render_gate import drawn_anchor as drawn_anchor_model
    from leaf.records import render_reading as render_reading_model
    from leaf.source.anchor_capture import Drawing

    (claimed / "index.html").write_text(FLOW_PAGE)
    assert activate_source(claimed).error is None
    calls = []

    def stub_drawn(page_dir, revision, *, document=None):
        calls.append((page_dir, revision))
        render_reading_model.write_visuals(
            page_dir, read_digest(page_dir), data_version(page_dir), DRAWN
        )
        return Drawing(DRAWN, "drawn")

    monkeypatch.setattr(drawn_anchor_model, "drawn_visuals", stub_drawn)

    # Whole-page `page state` stays fast and never invokes Playwright.
    assert "parts" not in flow_element(claimed)
    assert calls == []

    # Targeted `page state <page> flow` draws on demand and caches in VISUALS without
    # creating a full render reading (so handover_pass still sees revision as unread).
    first = CliRunner().invoke(cli_model.cli, ["page", "state", str(claimed), "flow"])
    assert first.exit_code == 0, first.output
    assert json.loads(first.output)["widget"]["parts"] == DRAWN["flow"]["parts"]
    assert len(calls) == 1
    assert read_reading(claimed) is None

    # A second targeted read hits the VISUALS cache without redrawing.
    second = CliRunner().invoke(cli_model.cli, ["page", "state", str(claimed), "flow"])
    assert second.exit_code == 0, second.output
    assert json.loads(second.output)["widget"]["parts"] == DRAWN["flow"]["parts"]
    assert len(calls) == 1

    # Editing source invalidates the cached visuals so targeted state redraws once.
    save(claimed, "new version")
    third = CliRunner().invoke(cli_model.cli, ["page", "state", str(claimed), "flow"])
    assert third.exit_code == 0, third.output
    assert json.loads(third.output)["widget"]["parts"] == DRAWN["flow"]["parts"]
    assert len(calls) == 2

    # Invalid saved source notes `source-not-activated` (advice) beside `page state` output.
    (claimed / "index.html").write_text("<lf-unknown>broken</lf-unknown>")
    for args in (
        ["page", "state", str(claimed)],
        ["page", "state", str(claimed), "flow"],
    ):
        broken = CliRunner().invoke(cli_model.cli, args)
        assert broken.exit_code == 0, broken.output
        payload = json.loads(broken.output)
        if args[-1] != "flow":
            assert payload["source"]["error"] is not None
        assert [(f["code"], f["severity"]) for f in payload.get("findings", [])] == [
            ("source-not-activated", "advice")
        ]
