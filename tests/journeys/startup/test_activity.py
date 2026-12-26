"""Tests scheduled by the measured cost of their boundary."""

import json
import re
from datetime import datetime, timedelta

import pytest
from browser.threads import open_panel_thread
from interact_support import (
    append_carried_log_record,
)
from leaf_support import claim_page, now_iso, read_events, run_leaf, start_work
from playwright.sync_api import expect
from render_cases_layout import token_colour
from render_harness import (
    LONG_PAGE,
    expect_preview_words,
    hold_server_time,
    open_page,
    open_threads,
    panel_settled,
    told,
)

from leaf_dev.browser import ticked
from leaf_dev.in_page import threads_in_panel

pytestmark = pytest.mark.shifts_unsurveyed

# Where the icon of the folded panel says the status's whole sentence: under its
# name in its tooltip.
PEEK = ".lf-preview .lf-preview-detail"
ICON = ".lf-fp-icon"


def expect_status_says(page, words):
    """Fold the panel to its icon, the one seat that says the status's whole
    sentence when pointed at, read it in the icon's tooltip, and unfold the
    panel again. Folding puts away what stands open in the panel, and the pointer
    leaves, so the next reading is a new one."""
    close = page.locator(".lf-fp-close")
    if close.is_visible():
        close.click()
        panel_settled(page, open=False)
    page.evaluate("() => document.activeElement?.blur()")
    page.keyboard.press(".")
    panel = page.locator(".lf-floating-panel")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    page.locator(ICON).hover()
    expect(page.locator(PEEK)).to_have_text(words)
    page.mouse.move(5, 5)
    expect(page.locator(".lf-preview")).to_be_hidden()
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "row")


def workflow_of(scope, message):
    """The workflow line on `message`'s head where `scope` draws it."""
    return scope.locator(
        f'.lf-msg[data-lf-event="{message}"] > .lf-msg-head .lf-msg-sending'
    )


def thread_row_says(page, thread, resolved=False):
    """Open the panel's Threads and return what `thread`'s row says of where it stands,
    beside its name, among the open threads or, where `resolved`, under Resolved."""
    open_threads(page)
    state = "[data-lf-resolved]" if resolved else ":not([data-lf-resolved])"
    return page.locator(f'.lf-fp-thread[data-lf-key="{thread}"]{state} .lf-row-end')


def test_a_thread_says_what_the_agent_is_doing_about_it(
    browser, serve, spawn, _bun_leaf_host
):
    """An exact message workflow says which user question the agent is working on,
    beside the icon's account of the page as a whole.

    A user with three questions open and no replies under any of them cannot tell a
    question being worked from a question nobody has looked at, and the page holds the
    answer: the agent said so. What the log holds is what happened, so this is not in
    it — a sentence somebody rewrites every few minutes is a claim, painted as
    provisional news on the message while the answer is still owed.

    Nothing deletes the line directly. The agent's next reply answers the claim;
    resolution hides it while the thread is closed, and reopening reveals it
    again. The thread's view in the panel draws the line on its message, and Threads
    names the stage on the thread's row.

    A phase change updates that metadata without moving or replacing it: the line
    belongs beside the outgoing message's relative time, heartbeats leave it alone, and
    a semantic transition changes its words in place. Re-inserting the node would lose
    its identity and could replay presentation. Silence changes the wording, not the
    durable phase or the interaction seat."""
    url = serve(LONG_PAGE, comments=2)
    d = serve.page_dir
    comments = [e for e in read_events(d) if e["kind"] == "comment"]
    held, other = comments[0]["id"], comments[1]["id"]
    unpicked = append_carried_log_record(
        d,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Did this reach anyone?",
            "ts": (datetime.now().astimezone() - timedelta(minutes=3)).isoformat(
                timespec="seconds"
            ),
        },
    )
    page = open_page(browser, url)
    late = workflow_of(open_panel_thread(page, unpicked["id"]), unpicked["id"])
    expect(late).to_have_text("No agent")
    expect_preview_words(late, "No agent")

    view = open_panel_thread(page, held)
    held_workflow = workflow_of(view, held)
    expect(view.locator(".lf-msg-sending")).to_have_count(1)
    expect(held_workflow).to_be_visible()
    expect(held_workflow).to_have_text("No agent")
    beside_the_time = (
        "node => node.parentElement.matches('.lf-msg-meta') "
        "&& node.previousElementSibling.matches('time')"
    )
    assert held_workflow.evaluate(beside_the_time)
    expect(held_workflow.locator("time")).to_have_count(0)
    expect(view.locator(":scope > .lf-msg-sending")).to_have_count(0)
    held_workflow.evaluate(
        """node => {
          node.dataset.identityProbe = 'kept';
          window.__workflowMoves = 0;
          new MutationObserver((records) => {
            for (const record of records)
              if ([...record.removedNodes].includes(node)) window.__workflowMoves += 1;
          }).observe(node.parentElement, { childList: true });
        }"""
    )

    # The old page-wide start is deliberately stale: delivery into this exact turn,
    # rather than a fresh start, must be what changes the shared activity reading.
    holder = spawn(["sleep", "infinity"])
    claim_page(d, session="s", pid=holder.pid)
    dated = {
        "author": "agent",
        "ts": (datetime.now().astimezone() - timedelta(minutes=20)).isoformat(
            timespec="seconds"
        ),
    }
    earlier = append_carried_log_record(
        d,
        {"kind": "task", **dated, "subject": {"kind": "page"}, "title": "Earlier"},
    )["id"]
    append_carried_log_record(
        d, {"kind": "start", **dated, "item": earlier, "text": "the earlier task"}
    )
    # Durable delivery into the open turn advances the exact same row in place.
    _bun_leaf_host.pick_up(d, held)
    told(page)
    expect(held_workflow).to_have_text("Delivered")
    expect(held_workflow).to_have_attribute("data-identity-probe", "kept")

    # The agent finishes the earlier task and waits on the user.
    run_leaf("task", "status", d, earlier, "done")
    append_carried_log_record(d, {"kind": "handover", "author": "agent"})
    told(page)
    expect(held_workflow).to_have_text("Delivered")

    def harness_says(event):
        run_leaf(
            "hook",
            "--harness",
            "claude-code",
            input=json.dumps({"hook_event_name": event, "session_id": "s"}),
        )

    harness_says("Interrupt")
    told(page)
    expect(held_workflow).to_have_text("Stopped")
    harness_says("TurnStart")

    def start(item, line):
        run_leaf("task", "status", d, item, "running", "--text", line)
        told(page)

    start(held, "reading the reconnect traces")
    # One line, on the thread it names: a mark that stood on every open thread would
    # say only that the agent is busy, which the icon already says.
    expect(held_workflow).to_have_text("On it")
    expect_preview_words(held_workflow, "On it · reading the reconnect traces")
    expect(held_workflow).to_have_attribute("data-identity-probe", "kept")
    expect(held_workflow).to_have_count(1)
    # The move's state is metadata on the exact outgoing message, closing that row
    # rather than taking a full-width row of its own.
    expect(view.locator(":scope > .lf-msg-sending")).to_have_count(0)
    assert held_workflow.evaluate(beside_the_time)
    # At a narrow width the head keeps its author and whole time beside the line, and
    # the heartbeats that follow leave the line where it stands.
    page.set_viewport_size({"width": 340, "height": 800})
    told(page)
    expect(held_workflow).to_have_text("On it")
    header_reading = held_workflow.evaluate(
        """node => {
          const head = node.closest('.lf-msg-head');
          const author = head.querySelector(':scope > b');
          const metadata = head.querySelector(':scope > .lf-msg-meta');
          const time = metadata.querySelector(':scope > time');
          const contains = (outer, inner) => {
            const bounds = outer.getBoundingClientRect();
            const part = inner.getBoundingClientRect();
            return part.width > 0 && part.height > 0
              && part.left >= bounds.left - 0.5 && part.right <= bounds.right + 0.5;
          };
          return {
            authorVisible: contains(head, author),
            timeVisible: contains(head, time) && contains(metadata, time),
            timeWhole: time.scrollWidth <= time.clientWidth,
          };
        }"""
    )
    assert all(header_reading.values()), header_reading
    ticked(page)
    ticked(page)
    expect(held_workflow).to_have_attribute("data-identity-probe", "kept")
    assert page.evaluate("() => window.__workflowMoves") == 0
    assert (
        held_workflow.evaluate("node => node.getAnimations({ subtree: true }).length")
        == 0
    )
    page.set_viewport_size({"width": 1200, "height": 900})
    # Threads names the stage on each row, the held thread's and not the other's.
    expect(thread_row_says(page, held)).to_contain_text("On it")
    expect(thread_row_says(page, other)).to_contain_text("Queued for ")

    # New words do not detach the claim from the comment that started the work.
    followup = append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "user",
            "parent": held,
            "revision": 1,
            "text": "Also compare the retry after reconnecting.",
        },
    )
    told(page)
    view = open_panel_thread(page, held)
    held_workflow = workflow_of(view, held)
    followup_workflow = workflow_of(view, followup["id"])
    expect(held_workflow).to_have_text("On it")
    expect(followup_workflow).to_have_text(re.compile(r"^Queued for "))
    expect(view.locator(":scope > .lf-msg-sending")).to_have_count(0)

    # A later start on the page's own task is not an answer to the thread, so the
    # thread's line stands.
    start_work(d, "drafting v2")
    told(page)
    expect(held_workflow).to_have_count(1)
    expect_preview_words(held_workflow, "On it · reading the reconnect traces")

    # The answer is what ends it.
    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "parent": held,
            "responds": followup["id"],
            "revision": 1,
            "text": "The traces say it is the vendor's timer, not ours.",
        },
    )
    told(page)
    expect(view.locator(".lf-msg[data-lf-author=agent]")).to_have_count(1)
    expect(held_workflow).to_have_count(0)
    # The answer responds to the follow-up, whose line goes with it.
    expect(view.locator(".lf-msg-sending")).to_have_count(0)

    # Once the answer has settled the input, renewed work opens a task in a new
    # thread reply rather than opened without a message.
    replied = run_leaf(
        "thread",
        "reply",
        d,
        held,
        "--text",
        "I'll re-run it against the rolling deploy.",
        "--task",
        "Re-run against the rolling deploy",
    )
    start_work(
        d,
        "re-running it against the rolling deploy",
        task=json.loads(replied.stdout)["id"],
    )
    told(page)
    expect(held_workflow).to_have_count(0)
    # No message carries this work, so the thread's row still says it.
    expect(thread_row_says(page, held)).to_contain_text("On it")

    # A thread the user has closed asks nothing: its row no longer says the agent is
    # working on it.
    append_carried_log_record(d, {"kind": "resolve", "author": "user", "thread": held})
    told(page)
    expect(thread_row_says(page, held, resolved=True)).not_to_contain_text("On it")

    # Reopening restores the task, which no reply ends. Its start goes with the page
    # claim it is part of: once nothing holds the page, the task is open but nothing
    # runs on it under an icon that says nobody is there.
    append_carried_log_record(d, {"kind": "reopen", "author": "user", "thread": held})
    told(page)
    expect(thread_row_says(page, held)).to_contain_text("On it")
    holder.terminate()
    holder.wait()
    told(page)
    expect(thread_row_says(page, held)).to_contain_text("Still to do")


def test_the_leaf_says_the_served_activity(browser, serve):
    """The served activity reaches the icon's name, its peek and dot, dated by the
    clock that wrote it. What it says for every reading
    is `tests/runtime/activity-words.test.mjs`'s, and which reading a log and claim come
    to is `server/agents/activity-contracts.test.ts`'s.

    Every timestamp a seat reads out was written by the server; `Date.now()` is the
    machine holding the tab. A laptop an hour fast therefore called a claim made this
    minute an hour stale — on the icon, on a roster row and under every question at
    once, always in the same direction, with nothing in the timestamp to give it away.
    The poll carries the server's own now, so the offset is measured rather than
    assumed.

    It is the user's clock that moves here, because that is the one of the two a page
    has to survive: the server writes the timestamps it later reads back and cannot
    disagree with itself, while the user's machine is not the page's to correct."""
    page = open_page(browser, serve(LONG_PAGE))
    claim_page(serve.page_dir)
    task = start_work(serve.page_dir, "Writing the page")
    told(page)
    expect(page.locator(".lf-fp-icon")).to_have_attribute(
        "aria-label", "Threads · Writing the page"
    )
    expect_status_says(
        page,
        re.compile(r"^\s*Writing the page \(just now\)\."),
    )
    expect(page.locator(ICON)).to_have_attribute("data-lf-tone", "working")

    # An hour fast. A fixed time rather than an installed clock, so the page's own
    # polling keeps running and the next reading is a real one.
    page.clock.set_fixed_time(datetime.now().astimezone() + timedelta(hours=1))
    # New words, so the line under test can only be one this user painted after the
    # clock moved: an unchanged sentence would pass on the render before it.
    start_work(serve.page_dir, "Waiting on the shard", task=task)
    told(page)
    expect_status_says(
        page,
        re.compile(r"^\s*Waiting on the shard \(just now\)\."),
    )
    expect(page.locator(ICON)).to_have_attribute("data-lf-tone", "working")


def test_an_exact_workflow_reports_stale_work_beside_a_live_page_claim(
    browser, serve, monkeypatch, _bun_leaf_host
):
    """A stale exact-input workflow, another session's start gone quiet, says so beside
    its message even while a fresh start on the page's own task keeps the icon
    working. Starting the move again restores On it. The claimant's own start stands
    however old, and through the close of its turn: the agent's word stands until it
    says otherwise."""
    page = open_page(browser, serve(LONG_PAGE, anchored=[("p1", "Paragraph 1.")]))
    d = serve.page_dir
    held = next(e for e in read_events(d) if e["kind"] == "comment")["id"]
    work_line = workflow_of(open_panel_thread(page, held), held)
    work_button = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    page_work = re.compile(r"^\s*rerunning the failing shard")

    own = append_carried_log_record(
        d,
        {
            "kind": "task",
            "author": "agent",
            "subject": {"kind": "page"},
            "title": "Work on the page",
        },
    )["id"]

    def claim(claim_ts, session="s"):
        """A start on the comment last renewed whenever, beside a start on the page's
        own task made now."""
        append_carried_log_record(
            d,
            {
                "kind": "start",
                "author": "agent",
                "agent": "Claude",
                "session": session,
                "item": held,
                "text": "reading the reconnect traces",
                "ts": claim_ts,
            },
        )
        append_carried_log_record(
            d,
            {
                "kind": "start",
                "author": "agent",
                "item": own,
                "text": "rerunning the failing shard",
            },
        )
        told(page)

    def held_by(session):
        """`session` takes the page, an hour ago by the server's clock."""
        monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", session)
        hold_server_time(held_since)
        _bun_leaf_host.run("page", "claim", "--alongside", d)
        _bun_leaf_host.set_clock(None)

    def turn_ends(session):
        """`session`'s turn is seen to end five minutes ago."""
        ended = datetime.now().astimezone() - timedelta(minutes=5)
        run_leaf(
            "hook",
            "--harness",
            "claude-code",
            input=json.dumps(
                {
                    "hook_event_name": "Interrupt",
                    "session_id": session,
                    "ended_at": ended.timestamp(),
                }
            ),
        )

    # Each holder took the page before any start here was written, so none of them ended
    # as it changed hands.
    held_since = datetime.now().astimezone() - timedelta(hours=1)
    held_by("s")
    claim(now_iso())
    # A claim somebody is keeping says nothing about silence.
    expect(work_line).to_have_count(1)
    expect(work_line).to_have_text("On it")
    expect(work_button).to_have_count(1)
    expect(work_button).to_have_attribute("data-lf-agent-workflow", "working")

    quiet_ts = (datetime.now().astimezone() - timedelta(minutes=40)).isoformat(
        timespec="seconds"
    )
    claim(quiet_ts, session="other")
    expect(work_line).to_have_text("Gone quiet")
    expect_preview_words(work_line, "Gone quiet · reading the reconnect traces")
    expect(work_line.locator("time")).to_have_count(0)
    expect(work_button).not_to_have_attribute(
        "data-lf-agent-workflow", re.compile(".+")
    )
    expect(work_line).to_have_css("color", token_colour(page, "--lf-muted"))
    # The page's own line is as fresh as it was, which is the whole case: this is one
    # claim going quiet beside a live one, not a page that has gone quiet all over.
    expect_status_says(page, page_work)
    expect(thread_row_says(page, held)).to_contain_text("Gone quiet")

    # The claimant's own start, written before its turn was seen to end, stands.
    work_line = workflow_of(open_panel_thread(page, held), held)
    turn_ends("s")
    claim(
        (datetime.now().astimezone() - timedelta(minutes=6)).isoformat(
            timespec="seconds"
        )
    )
    expect(work_line).to_have_text("On it")
    expect(work_button).to_have_attribute("data-lf-agent-workflow", "working")
    work_line = workflow_of(open_panel_thread(page, held), held)

    # Turn closure belongs to one exact session. When a Codex watcher task holds the
    # page, its turn ending is no evidence that the page task, which wrote this claim,
    # has abandoned it.
    held_by("watcher")
    turn_ends("watcher")
    claim(
        (datetime.now().astimezone() - timedelta(minutes=6)).isoformat(
            timespec="seconds"
        ),
        session="page-task",
    )
    expect(work_line).to_have_text("On it")
    expect(work_line.locator("time")).to_have_count(0)
    expect(work_button).to_have_attribute("data-lf-agent-workflow", "working")

    # And it goes when the claim is kept again, so the word tracks the claim rather
    # than latching on the first time it is late.
    held_by("s")
    claim(now_iso())
    expect(work_line).to_have_text("On it")
    expect(work_line).to_have_count(1)
    expect(work_button).to_have_attribute("data-lf-agent-workflow", "working")
    # The semantic Target button carries the workflow; the thread card it opens does
    # not repeat it as a decorative gutter. The card opens beside the passage once the
    # tab opens threads there again, which the panel's view above chose against.
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    threads_in_panel.choose(page, False)
    work_button.click()
    inline = page.locator(
        f'.lf-margin-preview .lf-page-thread[data-lf-thread="{held}"]'
    )
    expect(inline).to_be_visible()
    expect(inline).not_to_have_attribute("data-lf-agent-workflow", re.compile(".+"))
    assert inline.evaluate("node => getComputedStyle(node).boxShadow") == "none"
    claim(quiet_ts, session="other")
    expect(inline.locator(".lf-msg-sending")).to_have_text("Gone quiet")
    expect(inline).not_to_have_attribute("data-lf-agent-workflow", re.compile(".+"))
    assert inline.evaluate("node => getComputedStyle(node).boxShadow") == "none"
    expect(inline.locator(".lf-msg-sending")).to_have_css(
        "color", token_colour(page, "--lf-muted")
    )
