"""Undo, refusal, outbox, and reconciliation tests."""

import json
import math
import re
from datetime import UTC, datetime, timedelta

import pytest
from in_page import adopted_state, focus, gestures, render_outbox
from interact_support import (
    add_test_widget,
    append_carried_log_record,
    append_command,
    refused_on,
)
from playwright.sync_api import expect
from render_cases_interaction import (
    HOLD_MOTION,
    SUGGESTION_PAGE,
    live_url,
    panel_comment,
)
from render_cases_layout import (
    unfolded_button,
)
from render_cases_navigation import (
    NESTED_SUGGESTION,
    UNDO_PAGE,
    actions,
    anchored_comment_box_quote,
    mark_shows_beside_anchored_comment_box,
    pending_text,
)
from render_harness import (
    BOARD_PAGE,
    EXAMPLE_PACKAGES,
    INLINE_PAGE,
    LONG_PAGE,
    REPLAYED_PAGE,
    SETTLED_PAGE,
    CutOff,
    _traffic,
    available_commands,
    await_browser_errors,
    clocked,
    consume_browser_errors,
    draft_control,
    expect_panel_offers,
    expect_panel_says,
    expect_questions_answered,
    fetch_whole_state,
    heard_draft,
    heard_draft_settled,
    held_frames,
    hold_routes,
    holding,
    http_error_console,
    is_problem,
    leaf_page,
    navigate,
    nudge,
    open_page,
    open_threads,
    page_comment,
    pane_scroll_behavior,
    panel_control,
    panel_settled,
    press_draft_control,
    primed,
    refuse,
    reported_browser_errors,
    resized,
    root_overflow,
    round_trip,
    scroll_settled,
    sending,
    stamp_page,
    suggestion_control,
    take_browser_errors,
    told,
    undo,
    undo_offered,
    wait_for_revision,
    write,
)

from browser.test_render_application_boundary import long_thread
from browser.threads import open_panel_thread
from leaf.base import schema as schema_model
from leaf.log import event_log as events_model
from leaf.pages.render_check.scheme import console_finding
from leaf.records import page_data as page_data_model
from leaf.source.registry.contract import RANK
from leaf.source.render_probes import rendered
from leaf_dev.browser import PANEL_THREAD, panel_view, threads_tab

pytestmark = pytest.mark.shifts_unsurveyed


def fail_reading_commit(page, reading, fault):
    """Fail one required reading stamp after its accepted state has been published.

    A widget's explicit fail-soft view is valid presentation; this required commit
    has no such fallback. Match the reading so unrelated responses cannot spend the
    fault, and restore the native method before throwing so a later read can recover.
    """
    page.evaluate(
        """({reading, fault}) => {
          const body = document.body;
          const setAttribute = body.setAttribute;
          body.setAttribute = function(name, value) {
            if (name === 'data-lf-reading' && value === reading) {
              body.setAttribute = setAttribute;
              throw new Error(fault);
            }
            return setAttribute.call(this, name, value);
          };
        }""",
        {"reading": reading, "fault": fault},
    )


def test_a_refused_message_cannot_present_before_its_thread_reconciles(
    serve, held_events
):
    """The rejection publication owes new chrome, even without any widget renderer: from
    the first task after it, a page that reads as presented no longer draws the refused
    thread, since the document's root draws the refusal before any task runs."""
    browser, held = held_events
    page = open_page(browser, serve(INLINE_PAGE))
    field = page_comment(page)
    write(field, "A message the server will refuse")
    field.press("ControlOrMeta+Enter")
    holding(page, held, 1, "the optimistic message")
    expect(page.locator(PANEL_THREAD)).to_contain_text(
        "A message the server will refuse"
    )
    # Observe the first task after the immutable rejection publishes and seals, as a
    # reader outside the page first can.
    render_outbox.watch_rejection(page, PANEL_THREAD)
    held.pop().fulfill(
        status=200, json={"ok": False, "final": True, "error": "refused"}
    )
    round_trip(page)
    reading = render_outbox.rejection_presentation.wait(page).json_value()
    assert reading["sealed"] is True, reading
    assert not (reading["presented"] and reading["shown"]), reading
    expect(page.locator(PANEL_THREAD)).to_have_count(0)


def test_undo_takes_back_the_thread_the_user_just_resolved(browser, serve):
    """The gesture with no reverse in front of the user: resolving a thread moves the
    user on from it, so putting it back by hand means finding it under Resolved and
    pressing Reopen. What ⌘Z writes is a withdrawal
    naming the resolve — not a second settlement, which would read as the user
    deciding to reopen a thread they had only meant not to close. A thread the agent
    closed with `leaf thread resolve` is not the user's to reopen by pressing undo, so
    it stays closed."""
    page = open_page(browser, serve(LONG_PAGE, comments=3))
    comments = [
        e["id"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "comment"
    ]
    comment = comments[0]
    append_carried_log_record(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "A", "thread": comments[1]},
    )
    told(page)

    open_panel_thread(page, comment)
    page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click()
    round_trip(page)

    undo(page)
    # Back among the open threads: the user's own and the third, the second still
    # the agent's closed.
    expect(threads_tab(page).locator(".lf-fp-count")).to_have_text("2")
    log = events_model.read_events(serve.page_dir)
    assert log[-1] == {
        **log[-1],
        "kind": "undo",
        "author": "user",
        "undoes": next(
            e["id"] for e in log if e["kind"] == "resolve" and e["author"] == "user"
        ),
    }
    assert [e["kind"] for e in log if e["kind"] == "reopen"] == []


def test_bare_z_takes_nothing_back_and_undo_still_does(browser, serve):
    """Undo is ⌘Z (Ctrl+Z off a Mac), never a bare `z`: a word with a "z" in it,
    typed while focus is on the page rather than in a field, would otherwise take
    back the user's last gesture. The bare press comes while ⌘Z would be taken, so
    an undo bound to `z` would take the pick; the ⌘Z after it is the later gesture of
    the same kind whose withdrawal lands behind anything the `z` sent."""
    page = open_page(browser, serve(UNDO_PAGE))
    with sending(page, "the pick"):
        page.locator("#opt-a").click()
    picked = actions(serve.page_dir)[-1]
    focus.release_focus(page)
    undo_offered(page)

    page.keyboard.press("z")
    expect(page.locator("lf-option[selected]")).to_have_attribute("id", "opt-a")

    undo(page)
    expect(page.locator("lf-option[selected]")).to_have_attribute("id", "opt-b")
    assert _undos(serve.page_dir) == [picked["id"]]


def test_undo_waits_for_an_unanswered_thread_resolution(browser, serve):
    """Resolve and reopen are undoable gestures too. While a second resolve is in
    the outbox, undo cannot name the older resolve still visible in the log."""
    page = open_page(browser, serve(LONG_PAGE, comments=3))
    comment_ids = [
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    open_panel_thread(page, comment_ids[0])
    page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click()
    round_trip(page)
    undo_offered(page)

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    sent = _traffic(page).sends
    # Resolving the thread open from Threads moves the user on to the next one.
    expect(page.locator(PANEL_THREAD)).to_have_attribute(
        "data-lf-thread", comment_ids[1]
    )
    page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click()
    holding(page, held, 1, "the second resolution")
    undo_offered(page, offered=False)
    page.keyboard.press("ControlOrMeta+z")
    assert _traffic(page).sends == sent + 1

    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    undo(page)
    assert [
        event["kind"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] in {"resolve", "undo"} and event["author"] == "user"
    ] == ["resolve", "resolve", "undo"]


def test_undo_takes_back_a_reply_the_user_sent(browser, serve):
    """⌘Z takes back the user's newest gesture, a reply they sent included, and doesn't
    stop at the reply as said rather than unsaid. The reply's thread is out of view,
    so the press takes the reply back and then opens the thread it left."""
    url = serve(LONG_PAGE, comments=3)
    second = [
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ][1]
    reply = append_carried_log_record(
        serve.page_dir,
        {"kind": "reply", "author": "user", "parent": second, "text": "And this?"},
    )
    page = open_page(browser, url)
    undo(page)
    expect(page.locator(".lf-live")).to_contain_text("Undone: replied “And this?”")
    taken = events_model.read_events(serve.page_dir)[-1]
    assert (taken["kind"], taken["undoes"]) == ("undo", reply["id"])
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{second}"]')
    expect(thread).to_be_in_viewport()
    expect(thread.locator(".lf-msg")).not_to_contain_text(["And this?"])


def test_undo_names_what_it_takes_and_how_long_ago_in_a_fresh_tab(browser, serve):
    """A page opened weeks after the user's last gesture still says what ⌘Z would
    take back, read from the log rather than from the tab that made it: the Leaf
    menu names the thread they resolved and how long ago, and so does the undo's
    notice. An action is named in its own document's words, under the name the page
    gives its widget. However long the words, the row stands on one line beside its
    age, cut where the line runs out."""
    url = serve(UNDO_PAGE, comments=1)
    [comment] = [
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "thread_title",
            "author": "agent",
            "thread": comment,
            "title": "Rollout safety",
        },
    )
    weeks_ago = datetime.now(UTC) - timedelta(days=21)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "resolve",
            "author": "user",
            "thread": comment,
            "ts": weeks_ago.isoformat(),
        },
    )
    page = open_page(browser, url)
    # The row says the age at its end.
    row = panel_control(page, "command:history.undo")
    expect(row.locator(".lf-fp-label")).to_have_text("Undo: resolved “Rollout safety”")
    expect(row.locator(".lf-fp-value")).to_have_text("21d ago")
    with sending(page, "the withdrawal"):
        row.click()
    expect(page.locator(".lf-live")).to_have_text(
        "Undone: resolved “Rollout safety” 21d ago"
    )

    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "picks",
            "verb": "choose",
            "detail": {"value": ["opt-a"]},
            "answered": True,
        },
    )
    told(page)
    row = panel_control(page, "command:history.undo")
    expect(row.locator(".lf-fp-label")).to_have_text(
        "Undo: chose “Keep the mounts” in “Should we keep the mounts?”"
    )
    expect(row.locator(".lf-fp-value")).to_have_text("just now")

    # A comment's words run past the row's line: they stand on it cut, beside the
    # age, and the row stands as tall as the menu's one-line rows.
    append_command(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "The CLI exiting does not mean its background jobs have finished.",
            "anchor": {"quote": "Second paragraph of the note."},
        },
    )
    told(page)
    row = panel_control(page, "command:history.undo")
    label = row.locator(".lf-fp-label")
    expect(label).to_have_text(
        "Undo: commented “The CLI exiting does not mean its background…”"
    )
    expect(row.locator(".lf-fp-value")).to_have_text("just now")
    assert label.evaluate("el => el.scrollWidth > el.clientWidth")
    about = panel_control(page, "inspection")
    assert row.bounding_box()["height"] == about.bounding_box()["height"]


def _undos(page_dir):
    return [
        e["undoes"] for e in events_model.read_events(page_dir) if e["kind"] == "undo"
    ]


def _old_resolve_below_the_fold(serve):
    """A page whose user resolved a thread on its 56th paragraph three weeks ago, in
    another tab. Returns the page's URL, the thread's id and the resolve's."""
    url = serve(LONG_PAGE, anchored=(("p55", "Paragraph 55."),))
    [comment] = [
        e["id"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "comment"
    ]
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "thread_title",
            "author": "agent",
            "thread": comment,
            "title": "Feeder",
        },
    )
    resolve = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "resolve",
            "author": "user",
            "thread": comment,
            "ts": (datetime.now(UTC) - timedelta(days=21)).isoformat(),
        },
    )
    return url, comment, resolve["id"]


@pytest.mark.parametrize("route", ["key", "menu"])
def test_undo_takes_an_old_resolve_out_of_view_then_opens_its_thread(
    browser, serve, route
):
    """A thread resolved weeks ago below the fold is reopened by one press of ⌘Z or of
    its row in the Leaf menu, which then opens the thread, so the user sees what the
    press took back, and the notice says what it was and how old."""
    url, thread, resolve = _old_resolve_below_the_fold(serve)
    page = open_page(browser, url)
    if route == "key":
        undo(page)
    else:
        with sending(page, "the withdrawal"):
            panel_control(page, "command:history.undo").click()
    assert _undos(serve.page_dir) == [resolve]
    expect(page.locator(".lf-live")).to_have_text("Undone: resolved “Feeder” 21d ago")
    # Open again, the thread opens in its card beside its passage, as a route to it
    # opens it.
    card = page.locator(f'.lf-margin-thread .lf-page-thread[data-lf-thread="{thread}"]')
    expect(card).to_be_in_viewport()


def test_undo_takes_a_gesture_in_view_at_once_whatever_the_agent_has_received(
    browser, serve
):
    """A choice in front of the user, made in another tab, is taken back by one press,
    whether or not the agent has picked it up. ⌘Z doesn't show it first if the agent
    has, which would have the same press do two things depending on a delivery the user
    never saw happen."""
    url = serve(UNDO_PAGE)
    choice = append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "picks",
            "verb": "choose",
            "detail": {"value": ["opt-a"]},
            "answered": True,
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "pickup",
            "author": "page",
            "attention": False,
            "events": [choice["id"]],
            "phase": "opened",
            "session": "show-then-take",
            "turn": "turn-1",
        },
    )
    page = open_page(browser, url)
    undo_offered(page)
    with sending(page, "the withdrawal"):
        page.keyboard.press("ControlOrMeta+z")
    assert _undos(serve.page_dir) == [choice["id"]]


FAR_CHOICE_PAGE = leaf_page(
    "undo-far",
    """
<h1 id="h">Far</h1>
{paras}
<lf-group id="picks-decision" label="Should we keep the mounts?"><h2 id="picks-decision-h">Should we keep the mounts?</h2>
<lf-options id="picks">
  <lf-option id="opt-a">Keep the mounts</lf-option>
  <lf-option id="opt-b" selected>Replace the mounts</lf-option>
</lf-options></lf-group>
""",
).format(
    paras="\n".join(
        f"<p id='p{i}'>Paragraph {i}. " + "Filler. " * 20 + "</p>" for i in range(40)
    )
)


def test_undo_takes_a_choice_out_of_view_then_travels_to_it(browser, serve):
    """A choice out of view is taken back by one press, which then brings it into view
    with the user on it, as no navigation: the address keeps no fragment for it and Back
    adds no step back to where they pressed."""
    url = serve(FAR_CHOICE_PAGE)
    choice = append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "picks",
            "verb": "choose",
            "detail": {"value": ["opt-a"]},
            "answered": True,
        },
    )
    page = open_page(browser, url)
    picks = page.locator("#picks")
    expect(picks).not_to_be_in_viewport()
    address = "() => [location.hash, history.length]"
    before = page.evaluate(address)
    undo(page)
    assert _undos(serve.page_dir) == [choice["id"]]
    expect(picks).to_be_in_viewport()
    expect(picks).to_be_focused()
    expect(page.locator("lf-option[selected]")).to_have_attribute("id", "opt-b")
    assert page.evaluate(address) == before


def test_undo_pressed_as_a_walk_starts_reads_the_page_its_scroll_leaves(browser, serve):
    """A fast user walks to a thread far above their choice and presses ⌘Z before the
    walk's scroll has drawn a frame. The press reads the page that scroll leaves, where
    the choice is out of view, so it takes the choice and then goes to it, rather than
    taking it where it stood and letting the scroll carry the user away from it."""
    url = serve(FAR_CHOICE_PAGE)
    panel_comment(
        serve.page_dir,
        "Is the opening right?",
        anchor={"element": "p0"},
        author="agent",
    )
    choice = _choose(serve.page_dir)
    page = open_page(browser, url)
    picks = page.locator("#picks")
    picks.scroll_into_view_if_needed()
    undo_offered(page)
    with sending(page, "the withdrawal"), held_frames(page):
        page.keyboard.press("Shift+t")
        page.keyboard.press("ControlOrMeta+z")
    assert _undos(serve.page_dir) == [choice["id"]]
    expect(picks).to_be_focused()
    scroll_settled(page)
    expect(picks).to_be_in_viewport()


# Whether the options with id `arg` are taking the tint of a change now (dom/motion.js,
# `backgroundFlash`), rows and all: each row paints its own ground over the box's.
TINTED = """(id) => [document.getElementById(id), ...document.querySelectorAll(`#${id} lf-option`)]
  .every((box) => box.getAnimations().some((played) =>
    played.effect.getKeyframes().some((frame) => "backgroundColor" in frame)))"""


def test_an_undo_tints_what_it_took_back_and_its_notice_waits_for_the_next_input(
    browser, serve
):
    """What ⌘Z took back out of view takes the tint of a change once the page has gone
    to it, and the undo's notice stands until the user's next input rather than for a
    notice's time, the user's choice."""
    url = serve(FAR_CHOICE_PAGE)
    _choose(serve.page_dir)
    page = open_page(clocked(browser), url)
    # The tint runs on the document's own time, which the page's clock does not hold,
    # so a slow host could see it end before the read. Hold it until it is read.
    page.evaluate("() => {" + HOLD_MOTION + "}")
    undo(page)
    expect(page.locator("#picks")).to_be_in_viewport()
    page.wait_for_function(TINTED, arg="picks")
    page.evaluate("() => __lfHeld.slice().forEach(motion => motion.finish())")
    said = "Undone: chose “Keep the mounts”"
    expect_panel_says(page, said)
    page.clock.run_for(render_outbox.notice_ms(page) + 1000)
    expect_panel_says(page, said)
    page.keyboard.press("Shift")
    expect_panel_says(page, said, says=False)


NEAR_CHOICE_PAGE = leaf_page(
    "undo-near",
    """
<h1 id="h">Near</h1>
{before}
<lf-group id="picks-decision" label="Should we keep the mounts?"><h2 id="picks-decision-h">Should we keep the mounts?</h2>
<lf-options id="picks">
  <lf-option id="opt-a">Keep the mounts</lf-option>
  <lf-option id="opt-b" selected>Replace the mounts</lf-option>
</lf-options></lf-group>
{after}
""",
).format(
    before="\n".join(
        f"<p id='p{i}'>Paragraph {i}. " + "Filler. " * 40 + "</p>" for i in range(3)
    ),
    after="\n".join(
        f"<p id='q{i}'>Paragraph {i}. " + "Filler. " * 40 + "</p>" for i in range(30)
    ),
)


def _choose(page_dir, option="opt-a"):
    return append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "picks",
            "verb": "choose",
            "detail": {"value": [option]},
            "answered": True,
        },
    )


def test_undo_as_escape_closes_a_view_over_the_choice_takes_it_where_it_stands(
    browser, serve
):
    """A fast user closes the panel's thread view, which stood over their choice, and
    presses ⌘Z in the frames before the view has gone. The press reads the page the
    closing leaves, so it takes the choice back where it stands and moves nothing,
    rather than travelling to a choice it read as covered."""
    url = serve(NEAR_CHOICE_PAGE)
    question = panel_comment(serve.page_dir, "Can the mounts wait?")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": question,
            "text": "\n\n".join(
                ["A long answer that fills the thread view. " * 5] * 10
            ),
        },
    )
    choice = _choose(serve.page_dir)
    page = open_page(browser, url)
    open_threads(page)
    page.locator(f"{panel_view('threads')} .lf-fp-thread").first.click()
    panel_settled(page, view="thread")
    # The first Escape leaves the reply box for its thread; the second closes the view.
    page.keyboard.press("Escape")
    undo_offered(page)
    with sending(page, "the withdrawal"):
        page.keyboard.press("Escape")
        page.keyboard.press("ControlOrMeta+z")
    assert _undos(serve.page_dir) == [choice["id"]]
    expect(page.locator("lf-option[selected]")).to_have_attribute("id", "opt-b")
    assert page.evaluate("() => [scrollY, location.hash]") == [0, ""]


def test_a_second_undo_while_the_first_is_on_its_way_takes_nothing_more(browser, serve):
    """Two quick presses of ⌘Z take back one gesture: the second finds the first's
    withdrawal still on its way, so the list's head is still the gesture the first
    took, and it waits rather than take the one before it, which the user hasn't seen
    the first press's result to judge."""
    url = serve(NEAR_CHOICE_PAGE)
    _choose(serve.page_dir, "opt-a")
    newer = _choose(serve.page_dir, "opt-b")
    page = open_page(browser, url)
    undo_offered(page)
    held = []

    def hold(route):
        held.append(route)

    page.route("**/api/event", hold)
    page.keyboard.press("ControlOrMeta+z")
    holding(page, held, 1, "the first withdrawal")
    page.keyboard.press("ControlOrMeta+z")
    held[0].continue_()
    round_trip(page)
    assert _undos(serve.page_dir) == [newer["id"]]


def test_undo_takes_a_comment_back_without_opening_its_thread(browser, serve):
    """Taking back a comment nobody has answered removes its thread, so the press
    leaves the user at the passage it was on and never opens the thread it is
    removing."""
    url = serve(LONG_PAGE, anchored=(("p3", "Paragraph 3."),))
    [comment] = [
        e["id"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "comment"
    ]
    page = open_page(browser, url)
    page.evaluate(
        """(id) => {
          window.__lfOpened = false;
          new MutationObserver(() => {
            if (document.querySelector(`.lf-page-thread[data-lf-thread="${id}"]`))
              window.__lfOpened = true;
          }).observe(document.documentElement, {subtree: true, childList: true});
        }""",
        comment,
    )
    undo(page)
    expect(page.locator(".lf-live")).to_contain_text("Undone: commented")
    round_trip(page)
    assert _undos(serve.page_dir) == [comment]
    assert not page.evaluate("() => window.__lfOpened"), (
        "the press opened the thread it was taking back"
    )
    assert page.evaluate("() => [scrollY, location.hash]") == [0, ""]


def test_the_undo_rows_age_follows_the_clock_while_the_page_stays_open(browser, serve):
    """The age Undo's row says, at its end and whole in its hover, is read where the
    menu paints, so a page left open keeps it true: a gesture made just now reads
    minutes old once minutes pass, with no new reading of the log. The agent has
    answered the thread the user resolves, so nothing is owed whose next change the
    page would ask the server about instead."""
    url = serve(UNDO_PAGE, comments=1)
    [comment] = [
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "revision": 1,
            "parent": comment,
            "responds": comment,
            "text": "Done.",
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "resolve",
            "author": "user",
            "thread": comment,
            "ts": datetime.now(UTC).isoformat(),
        },
    )
    page = open_page(primed(browser, lambda page: page.clock.install()), url)
    row = panel_control(page, "command:history.undo")
    expect(row.locator(".lf-fp-value")).to_have_text("just now")
    # Install before navigation so the page's interval belongs to the controlled clock.
    # A paused clock fires no later timer, so only that tick can move the age.
    page.clock.pause_at(datetime.now(UTC) + timedelta(minutes=5))
    expect(row.locator(".lf-fp-value")).to_have_text("5m ago")


def test_undo_puts_a_card_back_where_the_version_had_it(browser, serve):
    """A withdrawal leaves the log holding one gesture and one word taking it back,
    and the page derives the rest. What it derives here is the placement this
    version's markup arrived showing, read before replay first touched the page —
    column *and* index, which is why a position record names the detail field
    carrying the order. Compared, a column is the whole comparison; stated, it puts
    a card back on the right list in the wrong place.

    The card is told where it goes rather than the board being rebuilt around it,
    because that state can be stated: the user watches it travel back, and the
    grip they were located on is still under their hands."""
    page = open_page(browser, live_url(serve(BOARD_PAGE)))
    grip = page.locator("#card-baffle .lf-grip")
    grip.focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Enter")
    round_trip(page)
    expect(page.locator("#col-done #card-baffle")).to_have_count(1)

    undo(page)
    expect(page.locator("#col-todo #card-baffle")).to_have_count(1)
    # Second of the two, as the version wrote it — not merely back on the list.
    assert page.eval_on_selector_all(
        "#col-todo > lf-card", "e => e.map(c => c.id)"
    ) == [
        "card-heater",
        "card-baffle",
    ]
    expect(grip).to_be_focused()
    log = events_model.read_events(serve.page_dir)
    (moved,) = actions(serve.page_dir)
    rank = moved["detail"].pop("rank")
    assert moved["detail"] == {"unit": "card-baffle", "value": "col-done"}
    assert re.fullmatch(RANK, rank)
    assert [(e["kind"], e.get("undoes")) for e in log if e["kind"] == "undo"] == [
        ("undo", moved["id"])
    ]


def test_undo_takes_back_a_move_a_version_wrote_in(browser, serve):
    """A move made on v1 stays the user's to take back on a v2 that writes it in.
    Where a unit has no earlier action, the state a move is taken back to is what
    this version's markup arrived showing, so the press withdraws the move and the
    card stays where v2 authors it."""
    page = open_page(browser, live_url(serve(BOARD_PAGE)))
    page.locator("#card-baffle .lf-grip").focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Enter")
    round_trip(page)
    undo_offered(page)

    d = serve.page_dir
    carried = BOARD_PAGE.replace(
        '<lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>\n',
        "",
    ).replace(
        '<lf-column id="col-done" label="Done">',
        '<lf-column id="col-done" label="Done">'
        '<lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>',
    )
    stamp_page(d, carried, "carried")
    wait_for_revision(page, 2)
    expect(page.locator("#col-done #card-baffle")).to_have_count(1)
    undo_offered(page)
    page.keyboard.press("ControlOrMeta+z")
    told(page)
    # An undo posts no action, so the log holding the withdrawal is what says the
    # press was taken, and the card staying in Done is what that means on the page.
    assert [e["kind"] for e in events_model.read_events(d) if e["kind"] == "undo"] == [
        "undo"
    ]
    expect(page.locator("#col-done #card-baffle")).to_have_count(1)


def test_undo_takes_the_move_the_log_has_not_taken_yet(browser, serve):
    """The walk finds the last thing the user did by reading the log, so while the
    page holds a gesture the log has not taken it would name the gesture *before*
    that one — and take the wrong thing back, with the card they had just moved
    left where it was. The press takes the move still on its way by its attempt
    instead, as a misclick caught at once needs. A machine quick enough closes that
    window before the press can land in it, so the send is stopped in the wire and
    the press made while it is still there."""
    page = open_page(browser, serve(BOARD_PAGE))
    move = ["Enter", "ArrowRight", "Enter"]
    page.locator("#card-heater .lf-grip").focus()
    for key in move:
        page.keyboard.press(key)
    round_trip(page)
    undo_offered(page)

    held = []

    def hold(route):
        # The first send only: what follows has to reach the server, or the press
        # this test is about would be held too and prove nothing.
        if held:
            route.continue_()
        else:
            held.append(route)

    page.route("**/api/event", hold)
    page.locator("#card-baffle .lf-grip").focus()
    for key in move:
        page.keyboard.press(key)
    holding(page, held, 1, "the move it was asked for")
    undo_offered(page)
    page.keyboard.press("ControlOrMeta+z")
    # The press shows its result at once; the undo waits in the ledger behind the move
    # it names.
    expect(page.locator("#col-todo #card-baffle")).to_have_count(1)
    assert _traffic(page).sends == 2, (
        "the press sent a withdrawal before the log had what it withdraws"
    )

    held[0].continue_()
    round_trip(page)
    # The newest move, which is the one the user meant — and the older one still
    # stands, where taking back the wrong gesture would have reversed it.
    expect(page.locator("#col-todo #card-baffle")).to_have_count(1)
    expect(page.locator("#col-done #card-heater")).to_have_count(1)
    assert len(_undos(serve.page_dir)) == 1


def test_an_action_response_accounts_for_its_gesture_without_a_follow_up_poll(
    browser, serve
):
    """The event response is state through the event it accepted. Even when every
    later GET is unavailable, the page can take undo immediately and the press names
    the newest gesture rather than the stale one before it."""
    page = open_page(browser, serve(BOARD_PAGE))
    move = ["Enter", "ArrowRight", "Enter"]
    page.locator("#card-heater .lf-grip").focus()
    for key in move:
        page.keyboard.press(key)
    round_trip(page)
    page.wait_for_function("() => document.body.dataset.lfApplied === '1'")

    page.route("**/api/state*", refuse)
    page.locator("#card-baffle .lf-grip").focus()
    for key in move:
        page.keyboard.press(key)
    round_trip(page)
    # `round_trip` proves delivery, not that the page has applied the state carried by
    # the response. With GETs cut off, coverage reaching two can only come from this
    # POST response; it also puts the key repaint that follows behind us.
    page.wait_for_function("() => document.body.dataset.lfApplied === '2'")

    expect(page.locator("#col-done #card-baffle")).to_have_count(1)
    # The withdrawal entering the wire is the durable edge that proves the press worked.
    with sending(page, "the withdrawal"):
        page.keyboard.press("ControlOrMeta+z")
    page.wait_for_function("() => document.body.dataset.lfApplied === '3'")
    expect(page.locator("#col-todo #card-baffle")).to_have_count(1)
    expect(page.locator("#col-done #card-heater")).to_have_count(1)


def test_one_supplied_attempt_cannot_name_two_queued_actions(browser, serve):
    """Attempt identity includes the gesture it names. Reusing a token while its
    first action is still in the outbox must refuse the second locally; accounting
    the first by token alone would otherwise resolve both callers with the first
    event and silently discard the second payload before it reached the server."""
    page = open_page(browser, serve(BOARD_PAGE))
    taken = render_outbox.move(
        page.locator("#sprint"),
        [["card-heater", "col-done", "0i"], ["card-baffle", "col-done", "0i"]],
        "one-attempt-two-actions",
        False,
    )
    assert taken == [True, False]
    assert render_outbox.moved(page) == ["card-heater"]
    round_trip(page)

    assert [event["detail"]["unit"] for event in actions(serve.page_dir)] == [
        "card-heater"
    ]
    assert _traffic(page).sends == 1
    expect_panel_says(page, "is already in use")


def test_an_accepted_event_is_not_retried_when_its_state_cannot_render(browser, serve):
    """Acceptance and presentation are separate outcomes. A failed response commit
    cannot be repaired by re-posting its accepted attempt, so semantic truth advances
    and the attempt is never posted again. ⌘Z takes the newest action, as that
    action's own Undo would."""
    page = open_page(browser, serve(SUGGESTION_PAGE))
    older = []
    lifted = False

    def hold_older_state(route):
        if lifted:
            route.continue_()
        elif older:
            refuse(route)
        else:
            older.append(route)

    requests = []
    first_attempt = []
    refused = []

    def break_first_state(route):
        event = route.request.post_data_json
        if "attempt" not in event:
            route.continue_()
            return
        requests.append(event)
        if event.get("widget") == "sug-in-card" and not refused:
            refused.append(event["attempt"])
            route.fulfill(
                status=400,
                json={
                    "ok": False,
                    "attempt": event["attempt"],
                    "error": "refused before append",
                    "final": True,
                },
            )
            return
        response, answer = fetch_whole_state(route)
        if not first_attempt:
            first_attempt.append(event["attempt"])
            # An optional widget's fail-soft view is valid presentation. Fail the
            # required reading commit after adoption instead, so the page holds the
            # reading that logs the attempt but never presents it.
            fail_reading_commit(
                page, answer["state"]["reading"], "injected accepted-state commit fault"
            )
        route.fulfill(status=response.status, json=answer)

    with hold_routes(page):
        page.route("**/api/state*", hold_older_state)
        with page.expect_request("**/api/state"):
            nudge(serve.page_dir)
        holding(page, older, 1, "the older state read")
        assert len(older) == 1
        old_route = older[0]
        old_state = old_route.fetch().json()

        suggestion_control(page, "sug-refill", "accept").click()
        round_trip(page)
        undo_offered(page)

        page.route("**/api/event", break_first_state)
        # The injected commit fault is reported once, whichever operation carries it.
        with page.expect_console_message(
            lambda message: (
                message.type == "error"
                and "injected accepted-state commit fault" in message.text
            )
        ) as reported:
            suggestion_control(page, "sug-thistle", "accept").click()
        expect(page.locator("#sug-thistle")).not_to_have_attribute("aria-busy", "true")
        expect(page.locator("#sug-thistle")).to_have_attribute(
            "data-lf-state", "accept"
        )

        old_route.fulfill(json=old_state)
        page.title()  # let the stale response run before reading the undo surface

        # The send succeeded and the semantic root contains it, so the stale response
        # sends nothing again.
        assert first_attempt[0] not in _traffic(page).pending
        # ⌘Z would take the accepted thistle, the gesture the user sees.
        undo_offered(page)

        # A refusal of a later action restores its widget.
        suggestion_control(page, "sug-in-card", "accept").click()
        round_trip(page)
        expect(page.locator("#sug-in-card")).not_to_have_attribute(
            "data-lf-state", "accept"
        )

        # Once reads complete again, the refused action sends under a fresh attempt,
        # whose answer holds both accepted gestures, so ⌘Z takes the newest.
        lifted = True
        told(page)
        undo_offered(page)
        suggestion_control(page, "sug-in-card", "accept").click()
        round_trip(page)

        assert [request["attempt"] for request in requests].count(first_attempt[0]) == 1
        assert len(refused) == 1
        assert [
            (event["widget"], event["detail"].get("outcome", event["verb"]))
            for event in actions(serve.page_dir)
        ] == [
            ("sug-refill", "accept"),
            ("sug-thistle", "accept"),
            ("sug-in-card", "accept"),
        ]

        undo(page)
        expect(page.locator("#sug-refill")).to_have_attribute("data-lf-state", "accept")
        expect(page.locator("#sug-thistle")).to_have_attribute(
            "data-lf-state", "accept"
        )
        expect(page.locator("#sug-in-card")).not_to_have_attribute(
            "data-lf-state", "accept"
        )
        expect(page.locator("#sug-in-card lf-old")).to_be_visible()
    # The expectation can receive the console event before the fixture's separate
    # collector receives its callback. Let that same event reach the collector.
    await_browser_errors(page, lambda errors: console_finding(reported.value) in errors)
    errors = take_browser_errors(page)
    assert [
        error for error in errors if not is_problem(error, http_error_console(400))
    ] == [console_finding(reported.value)], errors


def test_a_failed_background_presentation_keeps_the_new_undo_authority(browser, serve):
    """A timer response publishes accepted events before presenting their views.
    If the required reading commit fails, z still reads the accepted
    history instead of rolling semantic authority back to the older gesture."""
    page = open_page(browser, serve(BOARD_PAGE))
    heater = page.locator("#card-heater .lf-grip")
    heater.focus()
    for key in ["Enter", "ArrowRight", "Enter"]:
        page.keyboard.press(key)
    round_trip(page)
    first = actions(serve.page_dir)[0]

    failed_reads = []

    def fail_first_commit(route):
        if failed_reads:
            refuse(route)
            return
        response, state = fetch_whole_state(route)
        fail_reading_commit(page, state["reading"], "injected background commit fault")
        failed_reads.append(True)
        route.fulfill(status=response.status, json=state)

    # The route before the append: the page is told of an append as it lands and
    # asks at once, so a route registered after it is a route the read has passed.
    page.route("**/api/state*", fail_first_commit)
    with (
        page.expect_console_message(
            lambda message: (
                message.type == "error"
                and "injected background commit fault" in message.text
            )
        ) as reported,
        page.expect_request("**/api/state*"),
    ):
        second = append_command(
            serve.page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "sprint",
                "verb": "move",
                "detail": {"unit": "card-baffle", "value": "col-done", "rank": "0i"},
            },
        )

    round_trip(page)
    commit = render_outbox.readings(page)
    assert commit["committed"] != commit["accepted"], commit
    undo_offered(page)
    with page.expect_response(
        lambda response: (
            "/api/event" in response.url
            and (response.request.post_data_json or {}).get("kind") == "undo"
        )
    ):
        page.keyboard.press("ControlOrMeta+z")
    logged_undo = next(
        event
        for event in reversed(events_model.read_events(serve.page_dir))
        if event["kind"] == "undo"
    )
    assert logged_undo["undoes"] == second["id"]
    assert logged_undo["undoes"] != first["id"]
    expect(page.locator("#col-done #card-heater")).to_have_count(1)
    expect(page.locator("#col-todo #card-baffle")).to_have_count(1)
    assert take_browser_errors(page) == [console_finding(reported.value)]


def test_a_newer_queued_action_survives_an_older_refusal(browser, serve):
    """A later absolute action on the same widget is already painted while an older
    send waits. Refusing the older action must preserve that outbox overlay, including
    while an accepted intermediate answer is older than the newest local gesture. The
    queued state is not a result, so it mints no page-map record before acceptance."""
    page = open_page(browser, serve(BOARD_PAGE))
    page.locator("#card-heater .lf-grip").focus()
    for key in ["Enter", "ArrowRight", "Enter"]:
        page.keyboard.press(key)
    round_trip(page)

    page.route("**/api/state*", refuse)
    held = []

    page.route("**/api/event", lambda route: held.append(route))
    baffle = page.locator("#card-baffle .lf-grip")
    with page.expect_request("**/api/event"):
        baffle.focus()
        for key in ["Enter", "ArrowRight", "Enter"]:
            page.keyboard.press(key)
    holding(page, held, 1, "the first queued action")
    expect(
        page.locator('[data-lf-margin-for="card-baffle"] [data-lf-behavior="status"]')
    ).to_have_count(0)
    assert len(held) == 1
    expect(page.locator("#col-done #card-baffle")).to_have_count(1)

    # Reorder the same card twice while its move waits. Each action is queued locally
    # and describes its placement whole; the newest says Done, before the heater.
    baffle.focus()
    for key in ["Enter", "ArrowDown", "Enter"]:
        page.keyboard.press(key)
    assert page.eval_on_selector_all(
        "#col-done > lf-card", "cards => cards.map(card => card.id)"
    ) == ["card-heater", "card-baffle"]
    assert _traffic(page).sends == 2
    baffle.focus()
    for key in ["Enter", "ArrowUp", "Enter"]:
        page.keyboard.press(key)
    assert page.eval_on_selector_all(
        "#col-done > lf-card", "cards => cards.map(card => card.id)"
    ) == ["card-baffle", "card-heater"]
    assert (
        _traffic(page).sends == 2
    )  # the later two actions are queued, not on the wire

    first_attempt = held[0].request.post_data_json["attempt"]
    with page.expect_request(
        lambda request: (
            "/api/event" in request.url
            and request.post_data_json.get("attempt") != first_attempt
        )
    ) as second_request:
        held[0].fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": first_attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    holding(page, held, 2, "the second queued action")
    assert len(held) == 2
    second_attempt = second_request.value.post_data_json["attempt"]
    with page.expect_request(
        lambda request: (
            "/api/event" in request.url
            and request.post_data_json.get("attempt")
            not in {first_attempt, second_attempt}
        )
    ):
        held[1].continue_()
    holding(page, held, 3, "the third queued action")
    assert len(held) == 3

    # The accepted second response states "after heater", but the third gesture is
    # still unresolved and already painted "before heater". The older refusal and
    # intermediate answer may disturb neither half of that local placement.
    expect(page.locator("#col-done #card-baffle")).to_have_count(1)
    assert page.eval_on_selector_all(
        "#col-done > lf-card", "cards => cards.map(card => card.id)"
    ) == ["card-baffle", "card-heater"]

    held[2].continue_()
    page.unroute("**/api/event")
    round_trip(page)

    heater, below, above = (event["detail"] for event in actions(serve.page_dir))
    assert [(d["unit"], d["value"]) for d in (heater, below, above)] == [
        ("card-heater", "col-done"),
        ("card-baffle", "col-done"),
        ("card-baffle", "col-done"),
    ]
    # Each queued send ranks the baffle on the side of the heater the user put it.
    assert above["rank"] < heater["rank"] < below["rank"]
    assert page.eval_on_selector_all(
        "#col-done > lf-card", "cards => cards.map(card => card.id)"
    ) == ["card-baffle", "card-heater"]

    undo(page)
    assert page.eval_on_selector_all(
        "#col-done > lf-card", "cards => cards.map(card => card.id)"
    ) == ["card-heater", "card-baffle"]
    consume_browser_errors(page, http_error_console(400))


def test_refused_recorded_actions_restore_from_the_log_and_surviving_outbox(
    browser, serve
):
    """Rollback snapshots compose the wrong state: B captures optimistic A, so if
    both are refused, B's snapshot resurrects A. The runtime instead removes each
    action from one overlay and derives the widget from the log plus what survives."""
    page = open_page(browser, serve(BOARD_PAGE))
    page.locator("#card-heater .lf-grip").focus()
    for key in ["Enter", "ArrowRight", "Enter"]:
        page.keyboard.press(key)
    round_trip(page)

    page.route("**/api/state*", refuse)
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    baffle = page.locator("#card-baffle .lf-grip")
    with page.expect_request("**/api/event"):
        baffle.focus()
        for key in ["Enter", "ArrowRight", "Enter"]:
            page.keyboard.press(key)
    baffle.focus()
    for key in ["Enter", "ArrowDown", "Enter"]:
        page.keyboard.press(key)
    baffle.focus()
    for key in ["Enter", "ArrowUp", "Enter"]:
        page.keyboard.press(key)
    assert (
        _traffic(page).sends == 2
    )  # the later two actions are queued, not on the wire

    for at in range(3):
        attempt = held[at].request.post_data_json["attempt"]
        if at < 2:
            with page.expect_request(
                lambda request, attempt=attempt: (
                    "/api/event" in request.url
                    and request.post_data_json.get("attempt") != attempt
                )
            ):
                held[at].fulfill(
                    status=400,
                    json={
                        "ok": False,
                        "attempt": attempt,
                        "error": "refused before append",
                        "final": True,
                    },
                )
            holding(page, held, at + 2, "the next queued action")
        else:
            with page.expect_response(lambda response: "/api/event" in response.url):
                held[at].fulfill(
                    status=400,
                    json={
                        "ok": False,
                        "attempt": attempt,
                        "error": "refused before append",
                        "final": True,
                    },
                )
        if at < 2:
            assert len(held) == at + 2
            assert page.eval_on_selector_all(
                "#col-done > lf-card", "cards => cards.map(card => card.id)"
            ) == ["card-baffle", "card-heater"]

    round_trip(page)
    expect(page.locator("#col-todo #card-baffle")).to_have_count(1)
    expect(page.locator("#col-done #card-heater")).to_have_count(1)
    assert [event["detail"]["unit"] for event in actions(serve.page_dir)] == [
        "card-heater"
    ]
    consume_browser_errors(page, http_error_console(400))


def test_a_refused_position_reconciles_the_logged_order_of_sibling_units(
    browser, serve
):
    """A position unit shares an ordered container with its siblings. Restoring only
    the refused card's authored index can overwrite a different card's logged reorder;
    reconciliation must fold the board whole in action order."""
    page = open_page(browser, serve(BOARD_PAGE), init_script=HOLD_MOTION)
    baffle = page.locator("#card-baffle .lf-grip")
    baffle.focus()
    for key in ["Enter", "ArrowUp", "Enter"]:
        page.keyboard.press(key)
    round_trip(page)
    assert page.eval_on_selector_all(
        "#col-todo > lf-card", "cards => cards.map(card => card.id)"
    ) == ["card-baffle", "card-heater"]
    page.evaluate(
        "() => { for (const a of window.__lfHeld) a.cancel(); window.__lfHeld = []; }"
    )

    page.route("**/api/state*", refuse)
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    with page.expect_request("**/api/event"):
        page.locator("#card-heater .lf-grip").focus()
        for key in ["Enter", "ArrowRight"]:
            page.keyboard.press(key)
        # The drop lands while the card still slides from where it stood, outside the
        # board that shrank under it: a slide held paused carries the user nowhere
        # (readings/user-place.js, `carried`), so it runs, too slowly to end before the refusal.
        page.evaluate(
            "() => __lfHeld.forEach(motion => {"
            " motion.playbackRate = 1e-6; motion.play(); })"
        )
        page.keyboard.press("Enter")
    holding(page, held, 1, "the refused card move")
    attempt = held[0].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held[0].fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    round_trip(page)

    assert page.eval_on_selector_all(
        "#col-todo > lf-card", "cards => cards.map(card => card.id)"
    ) == ["card-baffle", "card-heater"]
    assert [event["detail"]["unit"] for event in actions(serve.page_dir)] == [
        "card-baffle"
    ]
    motions = page.evaluate(
        """() => window.__lfHeld.map(animation => ({
          target: animation.effect.target.id,
          state: animation.playState,
        }))"""
    )
    assert motions and motions[0] == {
        "target": "card-heater",
        "state": "idle",
    }, "the optimistic move was not the cancelled animation positive control"
    active = [motion["target"] for motion in motions if motion["state"] != "idle"]
    assert len(motions) <= 3 and len(active) == len(set(active)), (
        "reconstruction exposed synthetic authored/log placements as gestures: "
        f"{motions}"
    )
    consume_browser_errors(page, http_error_console(400))


def test_a_refused_position_restores_the_complete_sibling_order(browser, serve):
    """Authored indices are one container composition, not per-card snapshots. A
    refused move must derive the complete order from authored siblings and surviving
    winners before moving nodes; the rejected DOM cannot supply that order."""
    three_cards = BOARD_PAGE.replace(
        '<lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>',
        '<lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>\n'
        '    <lf-card id="card-third" label="Third card"><strong>Third card</strong></lf-card>',
    )
    url = serve(three_cards)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "sprint",
            "verb": "move",
            "detail": {"unit": "card-heater", "value": "col-todo", "rank": "k"},
        },
    )
    page = open_page(browser, url)
    cards = "cards => cards.map(card => card.id)"
    assert page.eval_on_selector_all("#col-todo > lf-card", cards) == [
        "card-baffle",
        "card-third",
        "card-heater",
    ]

    page.route("**/api/state*", refuse)
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    with page.expect_request("**/api/event"):
        render_outbox.move(
            page.locator("#sprint"), [["card-baffle", "col-todo", "s"]], None, True
        )
    expect(page.locator("#col-todo > lf-card")).to_have_count(3)
    assert page.eval_on_selector_all("#col-todo > lf-card", cards) == [
        "card-third",
        "card-heater",
        "card-baffle",
    ]

    attempt = held[0].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held[0].fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    round_trip(page)
    assert page.eval_on_selector_all("#col-todo > lf-card", cards) == [
        "card-baffle",
        "card-third",
        "card-heater",
    ]
    assert [event["detail"]["unit"] for event in actions(serve.page_dir)] == [
        "card-heater"
    ]
    consume_browser_errors(page, http_error_console(400))


def test_an_outer_refusal_preserves_a_different_nested_widgets_state(
    browser, serve, tmp_path, monkeypatch
):
    """A recorded container owns only its nearest stateful parts. Projecting a
    project's outer board must not capture cards owned by a nested shipped board merely
    because both record positions within lf-column."""
    monkeypatch.chdir(tmp_path)
    add_test_widget(tmp_path / ".leaf", "lf-outer-board", upgrade=True)
    registry_path = tmp_path / ".leaf" / "registry.json"
    declarations = json.loads(registry_path.read_text())
    outer = declarations["lf-outer-board"]
    outer["attributes"]["properties"]["restated"] = {"type": "boolean"}
    outer["content"] = "members"
    outer["example"] = (
        '<lf-outer-board id="x-outer"><lf-column id="x-col" label="Todo">'
        '<lf-card id="x-card" label="Card"><strong>Card</strong></lf-card></lf-column>'
        "</lf-outer-board>"
    )
    outer["verbs"] = {
        "move": {
            "unit": "unit",
            "record": {
                "kind": "position",
                "within": "lf-column",
            },
        }
    }
    standard = json.loads((schema_model.DEFAULT_PACKAGE / "registry.json").read_text())
    declarations["lf-column"] = standard["lf-column"]
    declarations["lf-column"]["owners"].append("lf-outer-board")
    registry_path.write_text(json.dumps(declarations))
    (tmp_path / ".leaf" / "widgets" / "lf-outer-board.js").write_text(
        """import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import { defineWidget, drawAuthored, widgetProps, drawRoot } from "/runtime/effect-widget.js";

const syncColumns = (state) => {
  const value = state?.move?.value ?? {};
  for (const [id, order] of Object.entries(value)) {
    const column = document.getElementById(id);
    if (!column) continue;
    for (const cardId of order) {
      const card = document.getElementById(cardId);
      if (card && card.parentElement !== column) column.append(card);
    }
  }
};

const SyncColumns = Mount.make(
  "test/OuterBoardSync",
  { args: { state: Schema.Any } },
  (_node, initial, changes) =>
    Effect.sync(() => syncColumns(initial.state)).pipe(
      Effect.andThen(
        Stream.runForEach(Stream.drop(changes, 1), ({ state }) =>
          Effect.sync(() => syncColumns(state)),
        ),
      ),
      Effect.as(Component.noop),
    ),
);

const OuterBoard = Html.component({
  name: "OuterBoard",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) => root.children(h.div
      .style({ display: "contents" })
      .onMount(SyncColumns({ state: h.props.state }))
      .children(drawAuthored(h, h.props.children ?? [])))),
});

export default defineWidget("lf-outer-board", OuterBoard);
"""
    )
    nested = leaf_page(
        "nested owners",
        """
<h1 id="h">Nested owners</h1>
<lf-outer-board id="outer">
  <lf-column id="outer-todo" label="Todo"><lf-card id="outer-card" label="Outer">    <strong>Outer</strong> <lf-board id="inner"><lf-column id="inner-todo" label="Todo">
      <lf-card id="inner-card" label="Inner"><strong>Inner</strong></lf-card></lf-column>
      <lf-column id="inner-done" label="Done"></lf-column></lf-board>
  </lf-card></lf-column><lf-column id="outer-done" label="Done"></lf-column>
</lf-outer-board>""",
    )
    page = open_page(browser, serve(nested, packages=(*EXAMPLE_PACKAGES, "./.leaf")))
    page.route("**/api/state*", refuse)
    held = []
    page.route("**/api/event", lambda route: held.append(route))

    with page.expect_request("**/api/event"):
        render_outbox.move(
            page.locator("#outer"), [["outer-card", "outer-done", "0i"]], None, False
        )
    holding(page, held, 1, "the outer-board move")
    render_outbox.move(
        page.locator("#inner"), [["inner-card", "inner-done", "0i"]], None, False
    )
    expect(page.locator("#inner-done #inner-card")).to_have_count(1)

    outer_attempt = held[0].request.post_data_json["attempt"]
    with page.expect_request(
        lambda request: (
            "/api/event" in request.url
            and request.post_data_json.get("attempt") != outer_attempt
        )
    ):
        held[0].fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": outer_attempt,
                "error": "refused before append",
                "final": True,
            },
        )

    expect(page.locator("#outer-todo > #outer-card")).to_have_count(1)
    expect(page.locator("#inner-done #inner-card")).to_have_count(1)
    held[1].continue_()
    page.unroute("**/api/event")
    round_trip(page)

    expect(page.locator("#inner-done #inner-card")).to_have_count(1)
    assert [
        (event["widget"], event["detail"]["unit"]) for event in actions(serve.page_dir)
    ] == [("inner", "inner-card")]
    consume_browser_errors(page, http_error_console(400))


def test_refusal_does_not_overlay_an_accepted_attempt_already_in_the_log(
    browser, serve
):
    """A move the log accepted stands at its log sequence even when its answer and the
    next read both fail their required commit. If later log events arrive before a
    refusal, a complete read draws it there, not as though it were newest."""
    page = open_page(browser, serve(BOARD_PAGE))

    def hold_read_state(route):
        if lifted:
            route.continue_()
            return
        if failed_reads or held_reads:
            refuse(route)
            return
        held_reads.append(route)

    def fail_event_commit(route):
        if route.request.post_data_json.get("kind") != "action":
            route.continue_()
            return
        response, answer = fetch_whole_state(route)
        fail_reading_commit(
            page, answer["state"]["reading"], "injected chronology event commit fault"
        )
        route.fulfill(status=response.status, json=answer)

    failed_reads = []
    held_reads = []
    lifted = False
    page.route("**/api/state*", hold_read_state)
    page.route("**/api/event", fail_event_commit)
    heater = page.locator("#card-heater .lf-grip")
    # The event answer fails its required commit. The read the append prompts
    # is held meanwhile, so this report can only be the answer's.
    with page.expect_console_message(
        lambda message: (
            message.type == "error"
            and "injected chronology event commit fault" in message.text
        )
    ) as event_failure:
        heater.focus()
        for key in ["Enter", "ArrowRight", "Enter"]:
            page.keyboard.press(key)
    round_trip(page)
    # Fail that read's required commit too, here rather than on a later timer.
    holding(page, held_reads, 1, "the read the move's append prompts")
    held = held_reads.pop()
    response, state = fetch_whole_state(held)
    fail_reading_commit(page, state["reading"], "injected chronology read commit fault")
    failed_reads.append(True)
    with page.expect_console_message(
        lambda message: (
            message.type == "error"
            and "injected chronology read commit fault" in message.text
        )
    ) as read_failure:
        held.fulfill(status=response.status, json=state)
    expect(page.locator("#col-done #card-heater")).to_have_count(1)
    page.unroute("**/api/event")

    with page.expect_request("**/api/state*"):
        append_command(
            serve.page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "sprint",
                "verb": "move",
                "detail": {"unit": "card-baffle", "value": "col-done", "rank": "0i"},
            },
        )

    refused = []

    def refuse_move(route):
        body = route.request.post_data_json or {}
        if body.get("kind") != "action":
            route.continue_()
            return
        attempt = body["attempt"]
        refused.append(attempt)
        route.fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )

    page.route("**/api/event", refuse_move)
    with page.expect_response(
        lambda response: (
            "/api/event" in response.url
            and (response.request.post_data_json or {}).get("kind") == "action"
        )
    ):
        heater.focus()
        for key in ["Enter", "ArrowLeft", "Enter"]:
            page.keyboard.press(key)
    assert len(refused) == 1
    # No read has completed since the log took the baffle move, so the page draws it
    # only once a complete read places it in chronology.
    expect(page.locator("#col-done #card-baffle")).to_have_count(0)
    lifted = True
    with page.expect_response(
        lambda response: "/api/state" in response.url and response.ok
    ):
        nudge(serve.page_dir)
    expect(page.locator("#col-done #card-baffle")).to_have_count(1)
    expect(page.locator("#col-done #card-heater")).to_have_count(1)

    assert page.eval_on_selector_all(
        "#col-done > lf-card", "cards => cards.map(card => card.id)"
    ) == ["card-baffle", "card-heater"]
    assert [event["detail"]["unit"] for event in actions(serve.page_dir)] == [
        "card-heater",
        "card-baffle",
    ]
    errors = consume_browser_errors(
        page,
        "injected chronology event commit fault",
        "injected chronology read commit fault",
        http_error_console(400),
    )
    assert [
        error for error in errors if not is_problem(error, http_error_console(400))
    ] == [
        console_finding(event_failure.value),
        console_finding(read_failure.value),
    ], errors


def test_accounting_an_action_projects_newer_same_widget_news_before_release(
    browser, serve
):
    """A complete poll can account for held A while also carrying newer B. Replay
    skips the widget under A's outbox hold; releasing A must project A+B before that
    hold disappears, or the page offers its next gesture against stale optimistic A.
    Accounting ends A's delivery, so the page abandons A's POST rather than letting
    its older answer land afterwards."""
    page = open_page(browser, serve(BOARD_PAGE))
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    heater = page.locator("#card-heater .lf-grip")
    with page.expect_request("**/api/event"):
        heater.focus()
        for key in ["Enter", "ArrowRight", "Enter"]:
            page.keyboard.press(key)
    holding(page, held, 1, "the accounted action")
    assert len(held) == 1
    # Reads held until B is appended, so one complete state carries A and B: the
    # stream would otherwise have the page read A alone in the time B takes.
    cut = CutOff().hold(page)
    held[0].fetch()  # the server appends A; its response stays held
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "sprint",
            "verb": "move",
            "detail": {"unit": "card-baffle", "value": "col-done", "rank": "0i"},
        },
    )
    cut.restore()
    told(page)  # a complete state accounts A and projects A+B before release
    # The route still holds A's answer, so the trip ends only once the page has ended
    # A's POST without it.
    round_trip(page)
    assert page.eval_on_selector_all(
        "#col-done > lf-card", "cards => cards.map(card => card.id)"
    ) == ["card-baffle", "card-heater"]
    undo_offered(page)
    assert [event["detail"]["unit"] for event in actions(serve.page_dir)] == [
        "card-heater",
        "card-baffle",
    ]


def test_accounting_an_action_also_applies_the_undo_that_arrived_with_it(
    browser, serve
):
    """A complete read may first reveal both optimistic A and another tab's undo of A.
    The outbox entry is not a hold against that same read: the withdrawal must
    restore authored state before accounting releases A, or the sender keeps showing a
    gesture the log and every fresh page have already taken back."""
    page = open_page(browser, serve(BOARD_PAGE))
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    heater = page.locator("#card-heater .lf-grip")
    with page.expect_request("**/api/event"):
        heater.focus()
        for key in ["Enter", "ArrowRight", "Enter"]:
            page.keyboard.press(key)
    holding(page, held, 1, "the action later undone")
    assert len(held) == 1
    # Reads held until the undo is appended, so the first complete read reveals both.
    cut = CutOff().hold(page)
    accepted_answer = held[0].fetch()
    attempt = held[0].request.post_data_json["attempt"]
    accepted = next(
        event
        for event in accepted_answer.json()["state"]["events"]
        if event.get("attempt") == attempt
    )
    append_carried_log_record(
        serve.page_dir,
        {"kind": "undo", "author": "user", "undoes": accepted["id"]},
    )

    cut.restore()
    told(page)
    cut.cut()
    expect(page.locator("#col-todo #card-heater")).to_have_count(1)
    expect(page.locator("#col-done #card-heater")).to_have_count(0)
    undo_offered(page, offered=False)
    held[0].fulfill(response=accepted_answer)
    page.unroute("**/api/event")


@pytest.mark.parametrize(
    "source,control",
    [
        (BOARD_PAGE, "#card-heater .lf-grip"),
        (
            SUGGESTION_PAGE,
            (
                '[data-lf-margin-entry-owner="suggestion:sug-refill"]'
                '[data-lf-margin-entry-key="accept"]:visible'
            ),
        ),
    ],
)
def test_widget_actions_wait_for_the_first_complete_read(
    browser, serve, source, control
):
    """A widget cannot decide from authored state alone while history is unavailable."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    cut = CutOff().hold(page)
    page.goto(serve(source), wait_until="load")
    page.wait_for_function("() => document.body.dataset.lfUpgraded === '1'")
    page.wait_for_function(
        "() => document.body.getAttribute('data-lf-presented') === '1'"
    )
    action = page.locator(control)
    expect(action).to_have_attribute("aria-disabled", "true")

    cut.restore()
    told(page)
    expect(action).not_to_have_attribute("aria-disabled", "true")


def test_a_complete_read_does_not_repaint_an_already_undone_settlement(browser, serve):
    """An optimistic record-less decision still yields to the next complete read.
    If that read contains both the decision and its undo, replay leaves authored markup
    in place. The send continuation must not repaint the withdrawn decision after that
    authoritative read has released it. The live region can retain the admitted
    decision's announcement, so read the suggestion and undo offer themselves.

    A decision waits for the page's first complete read (extending-leaf.md,
    "Connection and Effect lifetimes"), so that read is let through and every later one is
    held until the undo is in the log."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    cut = CutOff(lets_through=1).hold(page)
    page.goto(serve(SUGGESTION_PAGE), wait_until="load")
    page.wait_for_function("() => document.body.dataset.lfUpgraded === '1'")
    page.wait_for_function(
        "() => document.body.getAttribute('data-lf-presented') === '1'"
    )
    accept = suggestion_control(page, "sug-refill", "accept")
    expect(accept).not_to_have_attribute("aria-disabled", "true")

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    with page.expect_request("**/api/event"):
        accept.click()
    holding(page, held, 1, "the suggestion settlement")
    accepted_answer = held[0].fetch()
    attempt = held[0].request.post_data_json["attempt"]
    accepted = next(
        event
        for event in accepted_answer.json()["state"]["events"]
        if event.get("attempt") == attempt
    )
    append_carried_log_record(
        serve.page_dir,
        {"kind": "undo", "author": "user", "undoes": accepted["id"]},
    )

    cut.restore()
    told(page)
    cut.cut()
    expect(page.locator("#sug-refill")).not_to_have_attribute("aria-busy", "true")
    expect(page.locator("#sug-refill")).not_to_have_attribute("data-lf-state", "accept")
    expect(page.locator("#sug-refill lf-old")).to_be_visible()
    undo_offered(page, offered=False)
    held[0].fulfill(response=accepted_answer)
    round_trip(page)
    rendered(page)
    assert page.locator("#sug-refill").get_attribute("data-lf-state") != "accept"
    assert page.locator("#sug-refill lf-old").is_visible()
    undo_offered(page, offered=False)
    page.unroute("**/api/event")


def test_an_older_settlement_cannot_repaint_over_a_newer_decision(browser, serve):
    """A later record-less action on the same declared unit supersedes the first.
    When one complete read accounts the held accept and also replays another tab's
    reject, the older send's answer must not paint accept over that chronology. The
    press announced the accept when it was made, so what the page says isn't read."""
    page = open_page(browser, serve(SUGGESTION_PAGE))
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    with page.expect_request("**/api/event"):
        suggestion_control(page, "sug-refill", "accept").click()
    holding(page, held, 1, "the accepted suggestion")
    # Append the accept while its browser response remains held, with the page's
    # reads held too, so one complete read accounts the accept and replays the reject.
    cut = CutOff().hold(page)
    accepted_answer = held[0].fetch()
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "sug-refill",
            "verb": "decide",
            "detail": {"outcome": "reject"},
            "answered": True,
        },
    )

    cut.restore()
    told(page)
    cut.cut()
    expect(page.locator("#sug-refill")).not_to_have_attribute("aria-busy", "true")
    expect(page.locator("#sug-refill")).to_have_attribute("data-lf-state", "reject")
    expect(page.locator("#sug-refill lf-old")).to_be_visible()
    expect(page.locator("#sug-refill lf-new")).to_be_hidden()
    assert [
        (event["widget"], event["detail"].get("outcome", event["verb"]))
        for event in actions(serve.page_dir)
    ] == [
        ("sug-refill", "accept"),
        ("sug-refill", "reject"),
    ]
    held[0].fulfill(response=accepted_answer)
    round_trip(page)
    rendered(page)
    assert page.locator("#sug-refill").get_attribute("data-lf-state") == "reject"
    assert page.locator("#sug-refill lf-new").is_hidden()
    page.unroute("**/api/event")


def test_a_server_that_cannot_take_a_gesture_yet_says_so_and_keeps_it(browser, serve):
    """`503` is a wait the user is told about, not an answer the page could not read.

    A server that cannot take a gesture yet, as leaf.page's container host while no
    container is free, answers `503` with a plain-text body, and the outbox retries
    through it. What it said meanwhile came from the JSON decode that body fails, which
    reports the page failing to read an answer the server never sent.
    """
    page = open_page(browser, serve(BOARD_PAGE))
    starting = {"busy": True}
    refused = []

    def still_starting(route):
        if not starting["busy"]:
            route.continue_()
            return
        refused.append(route.request.post_data_json["attempt"])
        route.fulfill(
            status=503,
            body="There is no Container instance available at this time.",
            headers={"Content-Type": "text/plain;charset=UTF-8"},
        )

    page.route("**/api/event", still_starting)
    page.locator("#card-baffle .lf-grip").focus()
    for key in ["Enter", "ArrowRight", "Enter"]:
        page.keyboard.press(key)
    holding(page, refused, 2, "the move the server would not take yet")
    expect_panel_says(page, "Update not through yet")
    # The same gesture throughout: a refusal that admits nothing cannot mint a second.
    assert len(set(refused)) == 1

    starting["busy"] = False
    round_trip(page)
    page.unroute("**/api/event")
    assert [event["detail"]["unit"] for event in actions(serve.page_dir)] == [
        "card-baffle"
    ]
    expect(page.locator("#col-done #card-baffle")).to_have_count(1)
    consume_browser_errors(page, http_error_console(503))


def test_poll_proven_acceptance_advances_past_a_hung_post_response(browser, serve):
    """A complete read containing an attempt is authoritative delivery evidence. Once
    it accounts for A, the ordered outbox may send queued B even if A's original browser
    response never finishes; the server append A was already observed before B starts."""
    page = open_page(browser, serve(BOARD_PAGE))
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    with page.expect_request("**/api/event"):
        page.locator("#card-baffle .lf-grip").focus()
        for key in ["Enter", "ArrowRight", "Enter"]:
            page.keyboard.press(key)
    holding(page, held, 1, "the first ordered action")
    assert len(held) == 1
    first_attempt = held[0].request.post_data_json["attempt"]

    # B, queued behind A: the outbox is ordered, and A has not been answered.
    page.locator("#card-heater .lf-grip").focus()
    for key in ["Enter", "ArrowRight", "Enter"]:
        page.keyboard.press(key)
    with page.expect_request(
        lambda request: (
            "/api/event" in request.url
            and request.post_data_json.get("attempt") != first_attempt
        )
    ):
        # Append A on the server and leave its browser response unresolved. The
        # stream tells the page the log moved, the read that prompts accounts for A,
        # and B goes out — within the stream's look, so the listener has to be armed
        # before the append rather than after it.
        first_answer = held[0].fetch()
    holding(page, held, 2, "the second ordered action")

    assert len(held) == 2
    held[0].fulfill(response=first_answer)  # cleanup after B has proved release
    with page.expect_response(
        lambda response: (
            "/api/event" in response.url
            and response.request.post_data_json.get("attempt") != first_attempt
        )
    ):
        held[1].continue_()
    page.unroute("**/api/event")

    assert [event["detail"]["unit"] for event in actions(serve.page_dir)] == [
        "card-baffle",
        "card-heater",
    ]
    expect(page.locator("#col-done #card-baffle")).to_have_count(1)
    expect(page.locator("#col-done #card-heater")).to_have_count(1)


def test_a_refused_action_waits_for_a_live_gesture_before_reconciling(browser, serve):
    """A board grab owns its captured origin until release. A refusal arriving under
    that grab must remain in the outbox, then reconcile after Escape, or the cancel can
    resurrect the move the server refused."""
    page = open_page(browser, serve(BOARD_PAGE))
    page.route("**/api/state*", refuse)
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    baffle = page.locator("#card-baffle .lf-grip")
    with page.expect_request("**/api/event"):
        baffle.focus()
        for key in ["Enter", "ArrowRight", "Enter"]:
            page.keyboard.press(key)
    holding(page, held, 1, "the refused action")

    baffle.focus()
    page.keyboard.press("Enter")
    gestures.drag_is_held.wait(page)
    attempt = held[0].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held[0].fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    round_trip(page)

    # The live gesture still owns the DOM; its origin must not move under it.
    expect(page.locator("#col-done #card-baffle")).to_have_count(1)
    expect(page.locator('[data-lf-behavior="status"]')).to_have_count(0)
    page.keyboard.press("Escape")
    expect(page.locator("#col-todo #card-baffle")).to_have_count(1)
    assert actions(serve.page_dir) == []
    consume_browser_errors(page, http_error_console(400))


def test_a_lost_accepted_response_keeps_later_gestures_in_order(browser, serve):
    """The outbox retries an accepted gesture whose response was lost before it
    sends the next gesture. Both arrive once, in the order the user made them."""
    page = open_page(browser, serve(BOARD_PAGE))
    requests = []
    accepted = []

    def lose_first_answer(route):
        requests.append(route.request.post_data_json)
        if len(requests) == 1:
            accepted.append(route.fetch().status)
            refuse(route)
        else:
            route.continue_()

    page.route("**/api/state*", refuse)
    page.route("**/api/event", lose_first_answer)
    with page.expect_event(
        "requestfailed", predicate=lambda request: "/api/event" in request.url
    ):
        page.locator("#card-baffle .lf-grip").focus()
        for key in ["Enter", "ArrowRight", "Enter"]:
            page.keyboard.press(key)

    first_attempt = requests[0]["attempt"]
    with page.expect_request(
        lambda request: (
            "/api/event" in request.url
            and request.post_data_json.get("attempt") != first_attempt
        )
    ):
        page.locator("#card-heater .lf-grip").focus()
        for key in ["Enter", "ArrowRight", "Enter"]:
            page.keyboard.press(key)
    round_trip(page)

    assert accepted == [200]
    assert [request["detail"]["unit"] for request in requests] == [
        "card-baffle",
        "card-baffle",
        "card-heater",
    ]
    assert requests[0]["attempt"] == requests[1]["attempt"]
    assert requests[2]["attempt"] != first_attempt
    assert [event["detail"]["unit"] for event in actions(serve.page_dir)] == [
        "card-baffle",
        "card-heater",
    ]
    expect(page.locator("#col-done #card-baffle")).to_have_count(1)
    expect(page.locator("#col-done #card-heater")).to_have_count(1)

    undo(page)
    expect(page.locator("#col-done #card-baffle")).to_have_count(1)
    expect(page.locator("#col-todo #card-heater")).to_have_count(1)


def test_a_refused_draft_keeps_newer_authoritative_words_under_its_editor(
    browser, serve
):
    """The centralized projector runs before a refused send resolves. A draft caller
    may reopen the unsent text, but must not restore its stale pre-send body over a newer
    remote edit the projector just applied and marked complete."""
    page = open_page(browser, serve(UNDO_PAGE))
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    draft = page.locator("#note-cli")
    with page.expect_request("**/api/event"):
        draft_control(page, "edit", "note-cli").click()
        write(draft.locator("leaf-text"), "Local C")
        page.keyboard.press("Meta+Enter")
    holding(page, held, 1, "the refused draft")
    expect(draft.locator(".lf-draft-body")).to_have_text("Local C")

    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "note-cli",
            "verb": "edit",
            "detail": {"value": "Remote B"},
            "answered": True,
        },
    )
    told(page)
    expect(draft.locator(".lf-draft-body")).to_have_text("Local C")
    page.route("**/api/state*", refuse)

    attempt = held[0].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held[0].fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    round_trip(page)

    expect(draft.locator("leaf-text")).to_have_js_property("value", "Local C")
    expect(draft.locator(".lf-draft-body")).to_have_text("Remote B")
    press_draft_control(page, "cancel", "note-cli")
    expect(draft.locator("leaf-text")).to_have_count(0)
    expect(draft.locator(".lf-draft-body")).to_have_text("Remote B")
    assert [event["detail"]["value"] for event in actions(serve.page_dir)] == [
        "Remote B"
    ]
    consume_browser_errors(page, http_error_console(400))


def test_a_draft_commit_stages_before_deferred_projection_retries(browser, serve):
    """Closing a deferred editor must let its commit stage before replay runs.

    A remote edit received while the editor is open defers the authoritative projection.
    Commit closes the editor before it enters the outbox; the close notification therefore
    has to wait one microtask, or replay paints the remote words over the new optimistic
    body before the outbox can install its local winner.
    """
    page = open_page(browser, serve(UNDO_PAGE))
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    draft = page.locator("#note-cli")
    draft_control(page, "edit", "note-cli").click()
    write(draft.locator("leaf-text"), "Local C")

    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "note-cli",
            "verb": "edit",
            "detail": {"value": "Remote B"},
            "answered": True,
        },
    )
    told(page)
    expect(draft.locator("leaf-text")).to_have_js_property("value", "Local C")

    page.keyboard.press("Meta+Enter")
    holding(page, held, 1, "the draft commit")
    expect(draft.locator(".lf-draft-body")).to_have_text("Local C")
    assert len(held) == 1

    held[0].continue_()
    round_trip(page)
    expect(draft.locator(".lf-draft-body")).to_have_text("Local C")
    assert [event["detail"]["value"] for event in actions(serve.page_dir)] == [
        "Remote B",
        "Local C",
    ]


def test_undo_walks_back_through_gestures_rather_than_toggling_one(browser, serve):
    """The walk steps past what it has already taken and reaches the gesture before
    it — the edit here, whose authored text comes back with its paragraphs, where
    the state a comparison reads is collapsed. That is what withdrawing buys over
    stating a counter-gesture: a second press would otherwise land on a statement
    the first press had just made and put the user back where they started."""
    page = open_page(browser, serve(UNDO_PAGE))
    body = page.locator("lf-draft .lf-draft-body")
    authored = body.inner_text()
    assert "\n\n" in authored

    draft_control(page, "edit", "note-cli").click()
    write(page.locator("lf-draft leaf-text"), "Rewritten.")
    page.keyboard.press("Meta+Enter")
    round_trip(page)
    expect(body).to_have_text("Rewritten.")
    page.locator("#opt-a").click()
    round_trip(page)
    expect(page.locator("lf-option[selected]")).to_have_attribute("id", "opt-a")

    undo(page)
    expect(page.locator("lf-option[selected]")).to_have_attribute("id", "opt-b")
    undo(page)
    # The arrival first, read the way every assertion after a trip reads it, and then
    # the reading a retry cannot make: `to_have_text` collapses the blank line, which
    # is the very thing the authored text is here to bring back.
    expect(body).to_have_text(authored)
    assert body.inner_text() == authored
    # Two gestures and two words taking them back, newest first: nothing in the log
    # claims the user chose opt-b or typed the authored draft, because they did
    # neither — the page derived both from what still stands.
    log = events_model.read_events(serve.page_dir)
    edit, choose = actions(serve.page_dir)
    assert [(e["verb"], e["detail"]) for e in (edit, choose)] == [
        ("edit", {"value": "Rewritten."}),
        ("choose", {"value": ["opt-a"]}),
    ]
    assert [e["undoes"] for e in log if e["kind"] == "undo"] == [
        choose["id"],
        edit["id"],
    ]


@pytest.mark.parametrize(
    "refusal_first", [True, False], ids=["refusal-first", "poll-first"]
)
def test_an_undo_reveals_the_prior_winner_before_its_send_finishes(
    browser, serve, refusal_first
):
    """Optimistic withdrawal re-folds the coordinate instead of deleting its current
    value. Another tab can withdraw that same action before this send reaches the
    server: the refusal must carry its truth, even while all polls remain held.
    """
    page = open_page(browser, serve(UNDO_PAGE))
    page.locator("#opt-a").click()
    round_trip(page)
    page.locator("#opt-b").click()
    round_trip(page)
    expect(page.locator("lf-option[selected]")).to_have_attribute("id", "opt-b")

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    cut = CutOff().hold(page)
    with page.expect_request("**/api/event"):
        page.keyboard.press("ControlOrMeta+z")
    expect(page.locator("lf-option[selected]")).to_have_attribute("id", "opt-a")
    holding(page, held, 1, "the optimistic withdrawal")
    other_undo = append_command(
        serve.page_dir,
        {
            "kind": "undo",
            "author": "user",
            "undoes": actions(serve.page_dir)[-1]["id"],
            "answered": True,
        },
    )
    response, refusal = fetch_whole_state(held[0])
    assert response.status == 400 and refused_on(refusal).code == "withdrawn-event"
    assert other_undo in refusal["state"]["events"]
    if not refusal_first:
        cut.restore()
        told(page)
        cut.cut()
        assert adopted_state.taken(page) > refusal["state"]["taken"]
    render_outbox.watch_chosen(page.locator("lf-options:has(#opt-a)"))
    held[0].fulfill(response=response)
    page.unroute("**/api/event")
    round_trip(page)

    expect(page.locator("lf-option[selected]")).to_have_attribute("id", "opt-a")
    values = render_outbox.chosen_seen(page)
    assert len(values) > 1 and all(value == ["opt-a"] for value in values), values
    consume_browser_errors(page, http_error_console(400))
    cut.restore()


def test_undo_returns_a_recordless_decision_to_undecided(browser, serve):
    """Withdrawing an accept renders the null decision. The same suggestion regains its
    old passage, its anchored comment marks and its decision controls without replacing
    its subtree, and focus returns to the available decision control."""
    page = open_page(browser, serve(SUGGESTION_PAGE))
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "this one matters",
            "anchor": {"quote": "Refill every feeder each morning."},
        },
    )
    # Parenthesised, because `??` binds looser than a comparison: written
    # `size ?? 0 === 0` the predicate is `size ?? true`, which is 0 — falsy — exactly
    # when the assertion is meant to hold, and the wait runs its timeout out on a
    # page that is doing the right thing.
    marks = "() => (CSS.highlights.get('lf-mark')?.size ?? 0)"
    page.wait_for_function(f"{marks} > 0")
    old = page.locator("#sug-refill lf-old")
    accept = suggestion_control(page, "sug-refill", "accept")
    expect(old).to_be_visible()
    expect_questions_answered(page, "0/3")

    accept.click()
    round_trip(page)
    expect(old).to_be_hidden()
    expect_questions_answered(page, "1/3")
    # The sentence left the page with the decision, so the mark goes with it.
    page.wait_for_function(f"{marks} === 0")
    expect(suggestion_control(page, "sug-refill", "undo")).to_be_focused()

    undo(page)
    # Pending again, in every reading of it: the retired half is back on the page,
    # the control offers the decision rather than recording it, and the page
    # counts the question among the ones still waiting on the user.
    expect(page.locator("#sug-refill lf-old")).to_be_visible()
    expect(suggestion_control(page, "sug-refill", "accept")).to_have_attribute(
        "aria-label", re.compile(r"^Accept the suggested change")
    )
    expect_questions_answered(page, "0/3")
    page.wait_for_function(f"{marks} === 1")
    expect(suggestion_control(page, "sug-refill", "accept")).to_be_focused()
    assert suggestion_control(page, "sug-refill", "accept").count() == 1, (
        "undo left more than one Accept record for the same suggestion"
    )
    (accepted,) = actions(serve.page_dir)
    assert accepted["detail"] == {"outcome": "accept"}
    assert [
        e["undoes"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "undo"
    ] == [accepted["id"]]


def test_a_held_suggestion_delivery_does_not_reclaim_focus(held_events, serve):
    """The replacement keeps the press's place immediately, not after delivery.

    Once the user moves elsewhere, the eventual admission cannot pull them back to the
    Undo control that replaced the decision they pressed.
    """
    browser, held = held_events
    page = open_page(browser, serve(SUGGESTION_PAGE))

    suggestion_control(page, "sug-refill", "accept").click()
    holding(page, held, 1, "the accepted suggestion")
    expect(suggestion_control(page, "sug-refill", "undo")).to_be_focused()

    elsewhere = page.locator(".lf-fp-leaf")
    elsewhere.focus()
    held.pop(0).continue_()
    round_trip(page)
    expect(elsewhere).to_be_focused()


def test_undo_leaves_a_user_located_elsewhere_where_they_are(browser, serve):
    """Undo from elsewhere changes the decision without moving the user's focus."""
    page = open_page(browser, serve(SUGGESTION_PAGE))
    suggestion_control(page, "sug-refill", "accept").click()
    round_trip(page)
    focus.release_focus(page)

    undo(page)
    expect(page.locator("#sug-refill lf-old")).to_be_visible()
    assert page.evaluate("() => document.activeElement === document.body")


def test_a_withdrawal_reaches_a_draft_whose_editor_stands_and_keeps_its_words(
    browser, serve
):
    """A withdrawal another tab makes reaches a tab whose draft editor stands. The
    draft's reading takes it at once, under the editor, and the editor keeps the words
    the user has open: they are the editor's and the draft store's, never the reading's,
    so nothing the log says yanks them out from under the user. Closing the editor shows
    the withdrawn reading, the authored words, with no reload."""
    url = serve(UNDO_PAGE)
    one = open_page(browser, url)
    two = open_page(browser, url)
    body = "lf-draft .lf-draft-body"
    authored = one.locator(body).inner_text()

    draft_control(one, "edit", "note-cli").click()
    write(one.locator("lf-draft leaf-text"), "Rewritten.")
    one.keyboard.press("Meta+Enter")
    round_trip(one)
    expect(two.locator(body)).to_have_text("Rewritten.")
    # The second tab hears the save from the log and the settled edit from its drafts
    # in two reads; an editor opened between them stands on the generation the second
    # read settles, which closes it.
    heard_draft_settled(two, "widget:edit:note-cli")

    draft_control(two, "edit", "note-cli").click()
    editor = two.locator("lf-draft leaf-text")
    expect(editor).to_be_focused()
    undo(one)
    expect(one.locator(body)).to_have_text(authored)

    # told() consumes the poll that carries the withdrawal.
    told(two)
    expect(two.locator(body)).to_have_text(authored)
    expect(editor).to_have_js_property("value", "Rewritten.")
    expect(editor).to_be_focused()

    press_draft_control(two, "cancel", "note-cli")
    expect(editor).to_have_count(0)
    assert two.locator(body).inner_text() == authored


def test_an_editor_opened_before_the_drafts_read_settles_the_save_stays_open(
    browser, serve
):
    """A tab hears another tab's save of a draft edit in two reads: the log's, which
    draws the saved words, and its drafts', which settles the sent generation. An editor
    opened between them opens on the saved words, and the settlement of what was already
    saved takes nothing from it: the editor stays open until the user closes it."""
    url = serve(UNDO_PAGE)
    one = open_page(browser, url)
    two = open_page(browser, url)
    body = "lf-draft .lf-draft-body"

    draft_control(one, "edit", "note-cli").click()
    write(one.locator("lf-draft leaf-text"), "Rewritten.")
    heard_draft(two, "widget:edit:note-cli", "Rewritten.")
    held = []
    two.route("**/api/drafts", held.append)
    one.keyboard.press("Meta+Enter")
    round_trip(one)
    expect(two.locator(body)).to_have_text("Rewritten.")

    draft_control(two, "edit", "note-cli").click()
    editor = two.locator("lf-draft leaf-text")
    expect(editor).to_be_focused()
    two.unroute("**/api/drafts")
    for route in held:
        route.continue_()
    heard_draft_settled(two, "widget:edit:note-cli")
    told(two)
    expect(editor).to_have_count(1)
    expect(editor).to_have_js_property("value", "Rewritten.")
    expect(editor).to_be_focused()


def test_a_withdrawal_is_heard_by_a_tab_reading_a_later_version(browser, serve):
    """Which version a gesture was made against decides whether ⌘Z is *offered*, and
    says nothing about whether an undo must be *heard*. A tab holding an older version
    can still take back its gesture — `?pin` is a URL a user keeps, and a tab
    mid-composition holds its version too — so its undo reaches a tab that has moved
    on, and that tab applied the action being withdrawn (replay takes every action up
    to the version it reads).

    Refusing to hear it there leaves the newer tab showing a gesture the log no longer
    holds, and only until someone reloads it. A pick is the case: a later version may
    leave it to the log, where a later version writes a move in and places the card
    itself, so a move is no longer the user's to take back."""
    url = serve(REPLAYED_PAGE)
    pinned = open_page(browser, url + "&pin")
    moved_on = open_page(browser, live_url(url))

    pinned.locator("#opt-shim").click()
    round_trip(pinned)
    expect(moved_on.locator("lf-option[selected]")).to_have_attribute("id", "opt-shim")

    stamp_page(serve.page_dir, REPLAYED_PAGE, "unchanged")
    wait_for_revision(moved_on, 2)
    expect(moved_on).not_to_have_url(re.compile("/versions/"))
    expect(pinned).to_have_url(re.compile("v1"))
    # Replay carries the v1 pick onto v2, so this tab is showing it.
    expect(moved_on.locator("lf-option[selected]")).to_have_attribute("id", "opt-shim")

    undo(pinned)
    told(moved_on)
    told(moved_on)
    expect(moved_on.locator("lf-option[selected]")).to_have_count(0)


def test_a_move_on_a_version_a_newer_one_replaced_is_refused_and_restored(
    browser, serve
):
    """A move's rank lies among the cards of the version it was made on. A tab still
    holding v1 after v2 added a card to the destination column sees its move refused
    in words meant for it, and the card back where it stood; the log keeps nothing."""
    url = serve(BOARD_PAGE)
    pinned = open_page(browser, url + "&pin")
    stamp_page(
        serve.page_dir,
        BOARD_PAGE.replace(
            '<lf-column id="col-done" label="Done"></lf-column>',
            '<lf-column id="col-done" label="Done">'
            '<lf-card id="card-feeder" label="Feeder"><strong>Feeder</strong></lf-card></lf-column>',
        ),
        "v2",
    )
    expect(pinned).to_have_url(re.compile("v1"))

    pinned.locator("#card-baffle .lf-grip").focus()
    with pinned.expect_response(
        lambda response: "/api/event" in response.url and response.status == 400
    ) as refused:
        for key in ["Enter", "ArrowRight", "Enter"]:
            pinned.keyboard.press(key)
    assert refused.value.json()["error"] == (
        "The page changed while I moved this; move it again."
    )
    round_trip(pinned)
    expect(pinned.locator("#col-todo #card-baffle")).to_have_count(1)
    assert actions(serve.page_dir) == []
    consume_browser_errors(pinned, http_error_console(400))


def test_a_second_tab_takes_the_decision_back_too(browser, serve):
    """A second tab receives the withdrawal from the log, restores the pending suggestion, and lets the user decide again."""
    url = serve(SUGGESTION_PAGE)
    one = open_page(browser, url)
    two = open_page(browser, url)
    marks = """(id) => Object.fromEntries(['lf-sug-del', 'lf-sug-ins'].map(name =>
        [name, [...(CSS.highlights.get(name) ?? [])]
            .filter(r => document.getElementById(id).contains(r.startContainer))
            .length]))"""
    pending = one.evaluate(marks, "sug-refill")
    assert pending["lf-sug-del"] and pending["lf-sug-ins"]

    suggestion_control(one, "sug-refill", "accept").click()
    round_trip(one)
    expect(two.locator("#sug-refill lf-old")).to_be_hidden()

    undo(one)
    expect(two.locator("#sug-refill lf-old")).to_be_visible()
    expect_questions_answered(two, "0/3")
    # Everything the change had when it was pending, including what the theme paints
    # from ranges the module registers — a rebuild that dropped those would leave a
    # proposal on the page with nothing marking what it changes.
    assert one.evaluate(marks, "sug-refill") == pending
    assert (
        one.evaluate(
            "() => document.querySelectorAll('[data-lf-user-override]').length"
        )
        == 0
    )

    unfolded_button(
        suggestion_control(two, "sug-refill", "reject", visible=False)
    ).click()
    round_trip(two)
    expect(one.locator("#sug-refill lf-new")).to_be_hidden()
    assert [
        e["detail"]["outcome"] if e["kind"] == "action" else e["kind"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] in ("action", "undo")
    ] == ["accept", "undo", "reject"]


def test_undo_preserves_the_independent_decision_inside_a_change(browser, serve):
    """Undoing an outer suggestion preserves the nested widget, its selected option, and the user's independent decision."""
    page = open_page(browser, serve(NESTED_SUGGESTION))
    original = page.locator("#sug-thistle lf-options").element_handle()
    page.locator("#blend-mixed").click()
    round_trip(page)
    expect(page.locator("lf-option[selected]")).to_have_attribute("id", "blend-mixed")

    suggestion_control(page, "sug-thistle", "accept").click()
    round_trip(page)
    undo(page)

    expect(page.locator("#sug-thistle lf-old, #sug-thistle lf-new")).to_have_count(1)
    expect(suggestion_control(page, "sug-thistle", "accept")).to_have_attribute(
        "aria-label", re.compile(r"^Accept the suggested change")
    )
    assert original.evaluate(
        "node => node === document.querySelector('#sug-thistle lf-options')"
    )
    expect(page.locator("lf-option[selected]")).to_have_attribute("id", "blend-mixed")


def test_the_anchored_comment_box_never_stands_on_its_own_mark(browser, serve):
    """The mark is the only thing naming the passage the box is about, so a box covering
    all of it is a box about nothing. That is not hypothetical: a restored draft reappears
    near the window's head, and the reading position puts the passage it was made on back
    where it was — which, for a passage that was near the top of a narrow column, is
    exactly there. The box has to move off it.

    Not off every pixel of it. The box has always covered the tail of a long passage and
    that reads fine; what may not happen is every rect hidden at once."""
    filler = "\n".join(
        f"<p id='f{i}'>Filler {i}. " + "Words. " * 20 + "</p>" for i in range(30)
    )
    url = serve(SETTLED_PAGE.replace("</main>", filler + "\n</main>"))
    page = open_page(browser, url)

    page.locator(".lf-settled").click()  # open the settled group, as a user would
    page.wait_for_selector("#opt-strict:visible")
    # A card in the middle column, scrolled near the window's head: narrower than the 320px
    # box and centred on it, which is the geometry the box can swallow whole.
    page.evaluate("""() => {
        const r = document.querySelector('#opt-strict').getBoundingClientRect();
        document.scrollingElement.scrollBy({top: r.top - 60, behavior: 'instant'});
    }""")
    page.locator("#opt-strict").click(click_count=3)
    page.locator(".lf-response-control").click()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "what did the trial actually show?",
    )
    assert mark_shows_beside_anchored_comment_box(page), (
        "the box covered the passage it just opened on"
    )

    page.reload()
    page.wait_for_function(
        "() => document.querySelector('.lf-anchored-comment-box-draft')?.hasAttribute('data-lf-open')"
    )
    page.wait_for_function("() => (CSS.highlights.get('lf-pending')?.size ?? 0) > 0")
    assert mark_shows_beside_anchored_comment_box(page), (
        "the restored box came back on top of its own mark, and with the mark hidden "
        "nothing on screen says what the draft is about"
    )
    assert not anchored_comment_box_quote(page)["shown"], (
        "the mark is showing and the anchored comment box prints the passage as well"
    )


def test_the_comment_field_follows_its_passage_out_of_view(browser, serve):
    """The same native field follows its passage, including beyond the window."""
    page = open_page(browser, serve(LONG_PAGE))
    page.locator("#p30").scroll_into_view_if_needed()
    page.locator("#p30").click(click_count=3)
    page.wait_for_selector(".lf-response-control", state="visible")
    page.locator(".lf-response-control").click()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    before = page.evaluate("""() => {
        const top = (el) => el.getBoundingClientRect().top;
        const anchoredCommentBox = document.querySelector('.lf-anchored-comment-box');
        const passage = document.getElementById('p30');
        const before = { anchoredCommentBox: top(anchoredCommentBox), passage: top(passage) };
        document.scrollingElement.scrollTop += 80;
        return before;
    }""")
    page.wait_for_function(
        """before => {
          const anchoredCommentBox = document.querySelector('.lf-anchored-comment-box').getBoundingClientRect().top;
          const passage = document.getElementById('p30').getBoundingClientRect().top;
          return passage < before.passage
            && anchoredCommentBox - before.anchoredCommentBox === passage - before.passage;
        }""",
        arg=before,
    )
    page.evaluate("document.scrollingElement.scrollTop += 2 * innerHeight")
    page.wait_for_function(
        "() => document.getElementById('p30').getBoundingClientRect().bottom < 0"
    )
    rendered(page)
    expect(page.locator(".lf-anchored-comment-box")).to_have_attribute(
        "data-lf-plane", "page"
    )
    expect(page.locator(".lf-response-control")).to_be_focused()


PANED_LONG_PAGE = leaf_page(
    "paned long",
    """<header><h1 id="t">Paned</h1></header>
<lf-pane id="reading" label="Reading"><div id="reading-body">{paras}</div></lf-pane>
""".format(
        paras="\n".join(
            f"<p id='p{i}'>Paragraph {i}. " + "Filler. " * 20 + "</p>"
            for i in range(60)
        )
    ),
    layout="workspace",
)


# The item field is the one at risk of retiring; the passage field rides the pane.
@pytest.mark.parametrize(
    ("target", "scroller"), [("item", "page"), ("item", "pane"), ("passage", "pane")]
)
def test_a_comment_field_scrolled_away_and_back_is_still_there(
    browser, serve, target, scroller
):
    """Scrolling away from a comment and back returns to the field as the user left
    it: standing beside its target, with their words and their caret in it. Geometry
    says where the field stands, never whether: an item's field that read "the target
    is off screen" as "the target is gone" would put the field away, words and all,
    the moment its item left the window. The field follows out of view without
    retiring its draft; on return it stands beside the target."""
    page = open_page(
        browser, serve(LONG_PAGE if scroller == "page" else PANED_LONG_PAGE)
    )
    resized(page, 1440, 900)
    if scroller == "pane":
        pane_scroll_behavior(page, page.locator("#reading"), "bounded")
    paragraph = page.locator("#p30")
    paragraph.scroll_into_view_if_needed()
    if target == "passage":
        paragraph.click(click_count=3)
        page.locator(".lf-response-control").click()
    else:
        paragraph.click(modifiers=["Alt"])
    field = page.locator(".lf-response-control")
    write(field, "Half a thought")
    expect(field).to_be_focused()
    rendered(page)
    box = page.locator(".lf-anchored-comment-box")
    width = box.bounding_box()["width"]
    # Where the field stands is read against its target: the scroll offset that brings
    # the target back is not the one read here once anything above it reflows, which
    # scroll anchoring then absorbs.
    beside = """box => box.getBoundingClientRect().top
      - document.getElementById('p30').getBoundingClientRect().top"""
    at = box.evaluate(beside)
    away = (
        "document.scrollingElement"
        if scroller == "page"
        else "document.getElementById('reading-body')"
    )
    start = page.evaluate(f"{away}.scrollTop")
    page.evaluate(f"{away}.scrollBy({{top: 2000, behavior: 'instant'}})")
    page.wait_for_function(
        "() => document.getElementById('p30').getBoundingClientRect().bottom < 0"
    )
    scroll_settled(page)
    rendered(page)
    expect(box).to_be_visible()
    expect(box).to_have_attribute("data-lf-plane", "page")
    away_box = box.bounding_box()
    assert away_box["y"] + away_box["height"] < 0, away_box
    assert away_box["width"] == pytest.approx(width, abs=1)
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "Half a thought")
    page.evaluate(f"{away}.scrollTo({{top: {start}, behavior: 'instant'}})")
    scroll_settled(page)
    rendered(page)
    expect(box).to_be_visible()
    expect(field).to_have_js_property("value", "Half a thought")
    expect(field).to_be_focused()
    assert box.evaluate(beside) == pytest.approx(at, abs=1), (
        "the field came back somewhere other than beside its target"
    )
    page.keyboard.type(" more")
    expect(field).to_have_js_property("value", "Half a thought more")


def test_the_comment_field_stands_in_the_margin_beside_the_passage(browser, serve):
    """Where the column leaves room, the field goes into the margin rather than onto
    somebody's words. The passage and its neighbours stay fully readable while the
    user writes about them.

    The window is wide enough for that room to be there wherever this runs. What the
    placement asks is whether the box and its two 8px gaps fit beside the column in
    body's client box, and that box is the window less whatever the platform spends on
    a scrollbar — nothing under macOS's overlay ones, 15px of gutter on the Linux
    runner. At 1440 the question is exact rather than true: the margin fits the box
    with nothing at all to spare under the overlay scrollbars and falls 15px short on
    the Linux runner, so a placement doing precisely what it should reads as a bug."""
    page = open_page(browser, serve(LONG_PAGE))
    resized(page, 1600, 900)
    page.locator("#p30").scroll_into_view_if_needed()
    page.locator("#p30").click(click_count=3)
    page.wait_for_selector(".lf-response-control", state="visible")
    page.locator(".lf-response-control").click()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    placed = page.evaluate("""() => {
        const box = document.querySelector('.lf-anchored-comment-box').getBoundingClientRect();
        const touching = [...document.querySelectorAll('main p, main h1')]
            .filter(el => el.checkVisibility())
            .filter(el => {
                const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
                for (let node = walk.nextNode(); node; node = walk.nextNode()) {
                    const range = document.createRange();
                    range.selectNodeContents(node);
                    if ([...range.getClientRects()].some(r =>
                        r.left < box.right && box.left < r.right
                        && r.top < box.bottom && box.top < r.bottom)) return true;
                }
                return false;
            })
            .map(el => el.id || el.tagName);
        return { touching };
    }""")
    assert placed["touching"] == [], (
        f"the box stands on the page's own text: {placed['touching']}"
    )


def test_opening_the_panel_stands_down_the_field_without_losing_its_draft(
    browser, serve
):
    """Opening Threads in the panel stands the compact field down, so its old absolute
    position cannot be left standing over the page. The words remain the passage's
    draft and return when the user selects that passage again."""
    page = open_page(browser, serve(LONG_PAGE))
    # Start with enough room for the field beside the passage; opening the panel then
    # changes the body's available right edge around that float.
    resized(page, 1600, 900)
    page.locator("#p30").scroll_into_view_if_needed()
    page.locator("#p30").click(click_count=3)
    page.wait_for_selector(".lf-response-control", state="visible")
    page.locator(".lf-response-control").click()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "held open across the panel opening",
    )
    # Opening the panel's Threads takes focus into the panel.
    open_threads(page)
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()
    assert root_overflow(page) == 0

    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    page.locator("#p30").click(click_count=3)
    expect(page.locator(".lf-response-control")).to_be_visible()
    expect(page.locator(".lf-response-control")).not_to_be_focused()
    expect(page.locator(".lf-response-control")).to_have_js_property(
        "value", "held open across the panel opening"
    )


def test_a_pointer_drag_stops_the_line_offering_the_press_it_refuses(browser, serve):
    """A held drag is half of the ⌘Z liveness the runtime declares, and a pointer
    drag is a whole gesture rather than a frame: the focus paint lands on the
    mousedown, `fallbackTolerance` fires the drag's start after it, and on a quiet
    board nothing repaints between the pick-up and the drop. So unpainted, the line
    goes on offering `undo` for as long as the user holds the card, over a press the
    dispatcher is already refusing. The drop is the same gap read backwards: a card
    put down where it was picked up puts the hand down and returns before #send, so
    there is no send downstream to paint in its place."""
    url = serve(BOARD_PAGE)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "sprint",
            "verb": "move",
            "detail": {"unit": "card-heater", "value": "col-done", "rank": "0i"},
        },
    )
    page = open_page(browser, url)
    expect(page.locator("#col-done #card-heater")).to_have_count(1)
    grip = page.locator("#card-heater .lf-grip")
    grip.focus()
    # A box measured across replay's FLIP is a box the card has already left: the press
    # lands on the grip at that instant and the pointer is somewhere else by the
    # mousemove after it, so the drag never starts.
    page.wait_for_function(
        "() => document.getElementById('card-heater').getAnimations().length === 0"
    )
    assert "Mod+z" in available_commands(page).get("history.undo", [])
    sent = _traffic(page).sends

    # The mousedown lands on an already-focused control and fires no focusin, so the
    # paint under test is the only one that could clear the offer. Held inside the
    # column it has to itself, the card reorders nothing and onEnd returns before #send.
    box = grip.bounding_box()
    start = (
        math.floor(box["x"] + box["width"] / 2),
        math.floor(box["y"] + box["height"] / 2),
    )
    page.mouse.move(*start)
    page.mouse.down()
    page.mouse.move(start[0], start[1] + 24, steps=8)  # past fallbackTolerance
    gestures.drag_is_held.wait(page)  # the gesture is live in the page
    # Read once, on the frame the paint coalesces to, rather than through `expect`:
    # a heartbeat two seconds out repaints the line whatever this drag did, so an
    # assertion that re-decisions passes on the poll and says nothing about the edge.
    assert "Mod+z" not in available_commands(page).get("history.undo", []), (
        "⌘Z ran Undo for the length of a drag, which takes nothing back"
    )

    page.mouse.up()
    assert gestures.drag_is_released(page)
    assert "Mod+z" in available_commands(page).get("history.undo", []), (
        "the drop that sent nothing left ⌘Z running no Undo"
    )
    assert _traffic(page).sends == sent, "the drop that moved nothing sent a move"
    expect(page.locator("#col-done #card-heater")).to_have_count(1)


def _serve_preparing_thread(serve, page=SUGGESTION_PAGE):
    return serve(
        page,
        layer_registry={
            "lf-preparation": {
                "description": "A reply whose presentation waits for its content.",
                "attributes": {
                    "properties": {},
                    "required": ["id"],
                },
                "content": "markup",
                "example": '<lf-preparation id="example"><p>Ready</p></lf-preparation>',
            }
        },
        layer_widgets={
            "lf-preparation.js": """
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, drawAuthored, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { PendingTaskEvent } from '/runtime/lib/pending-task.js';

const Prepare = Mount.make(
  'test/Preparation',
  { args: {} },
  (node) =>
    Effect.sync(() => {
      const host = node.closest('lf-preparation');
      if (!host) return Component.noop;
      host.dispatchEvent(new PendingTaskEvent(fetch('/preparation-content').then(() => {
        host.dataset.ready = 'yes';
      })));
      return Component.noop;
    }),
);

const Preparation = Html.component({
  name: 'Preparation',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) => root.children(h.div
      .style({ display: 'contents' })
      .onMount(Prepare({}))
      .children(drawAuthored(h, h.props.children ?? [])))),
});

export default defineWidget('lf-preparation', Preparation);
"""
        },
    )


# A feed bound to page data whose view stands busy over each value it hasn't drawn
# until `/feed-hold` answers, so the data's delivery, and with it the application of
# the reading that brings the value, waits on it (effect-widget.js, `Busy`).
HOLDING_FEED_MODULE = """
import { Html, Mount, Schema, UiSchema, Effect } from '/vendor/effect-ui.js';
import { Busy, defineWidget, drawRoot, widgetProps } from '/runtime/effect-widget.js';

const Fetch = Mount.make('test/HoldFeed', { args: { value: Schema.String } }, () =>
  Effect.promise(() => fetch('/feed-hold')));
const FeedMessage = UiSchema.TaggedEnum({ Drew: { value: Schema.String } });
const Feed = Html.component({
  name: 'HoldingFeed',
  props: Schema.Struct({ ...widgetProps, value: Schema.optional(Schema.Any) }),
  model: Schema.Struct({ drawn: Schema.String }),
  message: FeedMessage,
}).make({
  init: ($) => ({ drawn: JSON.stringify($.props.value ?? null) }),
  update: { Drew: ($, { value }) => $.evolve({ drawn: () => value }) },
  view: (h, model) => {
    const value = JSON.stringify(h.props.value ?? null);
    const waiting = value !== model.drawn;
    return drawRoot(h, (root) => root.children(
      h.output.children(model.drawn),
      waiting
        ? h.span.key(value).onMount(
            Fetch({ value }).pipe(Mount.map(() => FeedMessage.Drew({ value }))),
          )
        : null,
      waiting ? Busy(h, { key: value }) : null,
    ));
  },
});

export default defineWidget('lf-feed', Feed);
"""


def _serve_holding_data(serve):
    """SUGGESTION_PAGE with a feed of the page's `deployments` data that holds each new
    value's drawing (`HOLDING_FEED_MODULE`)."""
    feed = {
        "description": "A project-supplied feed that draws each value once it may.",
        "attributes": {
            "properties": {"source": {"type": "string"}},
            "required": ["id", "source"],
        },
        "content": "empty",
        "inputs": {
            "rows": {
                "contract": "deployment-rows",
                "source": "source",
                "property": "value",
            }
        },
        "example": '<lf-feed id="feed-example" source="deployments"></lf-feed>',
    }
    contract = {
        "description": "Current deployment status rows.",
        "schema": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "key": {"type": "string", "minLength": 1},
                    "value": {"type": "string"},
                },
                "required": ["key", "value"],
                "additionalProperties": False,
            },
        },
    }
    url = serve(
        SUGGESTION_PAGE.replace(
            '<h1 id="h">Feeder notes</h1>',
            '<h1 id="h">Feeder notes</h1>'
            '<lf-feed id="feed" source="deployments"></lf-feed>',
        ),
        layer_registry={
            "lf-feed": feed,
            "$data": {"contracts": {"deployment-rows": contract}},
        },
        layer_widgets={"lf-feed.js": HOLDING_FEED_MODULE},
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "deployments", [{"key": "api", "value": "Ready"}]
    )
    return url


def test_undo_waits_while_the_candidate_is_applying_then_reads_accepted_truth(
    browser, serve
):
    """Undo waits while a reading is applied, its data still being delivered to the
    widgets that draw it, then reads accepted truth after a fault in its readiness
    stamp."""
    url = _serve_holding_data(serve)
    page = open_page(browser, url)
    expect(page.locator("#feed output")).to_contain_text("Ready")
    suggestion_control(page, "sug-refill", "accept").click()
    round_trip(page)
    before = page.locator("body").get_attribute("data-lf-reading")
    held_states = []
    page.route("**/api/state*", lambda route: held_states.append(route))
    drawings = []
    page.route("**/feed-hold", lambda route: drawings.append(route))
    posts = []

    def record_post(route):
        posts.append(route.request.post_data_json)
        route.continue_()

    page.route("**/api/event", record_post)
    page_data_model.cmd_data_set(
        serve.page_dir, "deployments", [{"key": "api", "value": "Draining"}]
    )
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "sug-thistle",
            "verb": "decide",
            "detail": {"outcome": "accept"},
            "answered": True,
        },
    )
    holding(page, held_states, 1, "candidate read")
    _, candidate = fetch_whole_state(held_states[0])
    head = candidate["browser"]["views"]["1"]["undo"][0]
    assert head["event"]["widget"] == "sug-thistle"
    with page.expect_request("**/feed-hold"):
        held_states.pop(0).fulfill(json=candidate)
    holding(page, drawings, 1, "the feed's drawing of the new data")
    focus.release_focus(page)
    page.keyboard.press("ControlOrMeta+z")
    page.title()
    assert not [event for event in posts if event.get("kind") == "undo"]

    # Fail the candidate's readiness stamp once. This is a required DOM write after
    # the data's delivery, so accepted truth is already published even though the
    # application cannot finish.
    fail_reading_commit(page, candidate["reading"], "injected candidate commit fault")
    with page.expect_console_message(
        lambda message: "injected candidate commit fault" in message.text
    ):
        drawings[0].fulfill(status=204)
    expect(page.locator("body")).to_have_attribute("data-lf-reading", before)
    expect(page.locator("#sug-thistle")).to_have_attribute("data-lf-state", "accept")
    assert not [event for event in posts if event.get("kind") == "undo"]

    undo(page)
    expect(page.locator("#sug-thistle")).not_to_have_attribute(
        "data-lf-state", "accept"
    )
    undo_posts = [event for event in posts if event.get("kind") == "undo"]
    assert [event["undoes"] for event in undo_posts] == [head["event"]["id"]]
    page.unroute("**/api/state*")
    for route in held_states:
        route.continue_()
    reported_browser_errors(
        page,
        "leaf: State presentation failed: injected candidate commit fault",
    )


def test_undo_takes_back_the_applied_head_while_a_thread_widget_still_prepares(
    browser, serve
):
    """A reading counts as applied once its state and data stand, whatever its views
    have still to draw (host/state-application.js), so ⌘Z pressed while a widget in a
    thread's new message still prepares takes back the head that reading made, at once,
    with no wait."""
    url = _serve_preparing_thread(serve)
    page = open_page(browser, url)
    suggestion_control(page, "sug-refill", "accept").click()
    round_trip(page)
    long_thread(serve.page_dir, "question", "Please add the supporting detail.")
    told(page)
    open_panel_thread(page, "question")
    held_states = []
    page.route("**/api/state*", lambda route: held_states.append(route))
    preparations = []
    page.route("**/preparation-content", lambda route: preparations.append(route))
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "revision": 1,
            "parent": "question",
            "text": 'Here is the detail.\n\n<lf-preparation id="detail">\n<p>Supporting detail</p></lf-preparation>',
        },
    )
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "sug-thistle",
            "verb": "decide",
            "detail": {"outcome": "accept"},
            "answered": True,
        },
    )
    holding(page, held_states, 1, "candidate read")
    _, candidate = fetch_whole_state(held_states[0])
    head = candidate["browser"]["views"]["1"]["undo"][0]
    assert head["event"]["widget"] == "sug-thistle"
    with page.expect_request("**/preparation-content"):
        held_states.pop(0).fulfill(json=candidate)
    holding(page, preparations, 1, "thread preparation")
    try:
        expect(page.locator("body")).to_have_attribute(
            "data-lf-reading", candidate["reading"], timeout=10000
        )
    except AssertionError:
        # DEBUG: what holds the application on CI.
        info = page.evaluate(
            """() => import('/runtime/check-api.js').then((m) => {
              const app = m.readApplication();
              return {
                pending: [...m.readApplicationPresentation().pending],
                unresolved: app.unresolved.length,
                phase: app.phase,
                busy: [...document.querySelectorAll('[aria-busy=true]')].map((n) => n.tagName + '#' + n.id),
                card: [...document.querySelector('#card-heater')?.attributes ?? []].map((a) => a.name + '=' + a.value),
                unrendered: [...document.querySelectorAll('[data-lf-widget], lf-card, lf-board, lf-column, lf-suggestion, lf-preparation')].filter((n) => !n.hasAttribute('data-lf-rendered')).map((n) => n.tagName + '#' + n.id),
                body: [...document.body.attributes].map((a) => a.name + '=' + a.value),
              };
            })"""
        )
        raise AssertionError(f"DEBUG application held: {info}") from None
    focus.release_focus(page)
    undo(page)
    expect(page.locator("#sug-thistle")).not_to_have_attribute(
        "data-lf-state", "accept"
    )
    assert [
        event["undoes"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "undo"
    ] == [head["event"]["id"]]
    preparations[0].fulfill(status=204)
    page.unroute("**/api/state*")
    for route in held_states:
        route.continue_()


def test_an_optimistic_presentation_fault_does_not_change_delivery_result(
    browser, serve
):
    """A local optimistic paint fault cannot turn an accepted send into a refusal."""
    page = open_page(browser, serve(SUGGESTION_PAGE))
    page.route("**/api/state*", refuse)
    # The fault is raised by the widget's own optimistic paint: the proposed deletion
    # loses its quiet word once the suggestion is decided, which only that paint
    # changes before the log answers.
    page.evaluate(
        """() => {
          const target = document.querySelector('#sug-refill lf-old');
          const removeChild = target.removeChild;
          target.removeChild = function(node) {
            if (node.classList?.contains('lf-quiet')) {
              target.removeChild = removeChild;
              throw new Error('injected optimistic presentation fault');
            }
            return removeChild.call(this, node);
          };
        }"""
    )

    with page.expect_request(
        lambda request: (
            "/api/event" in request.url
            and request.post_data_json.get("kind") == "action"
            and request.post_data_json.get("widget") == "sug-refill"
        ),
    ):
        suggestion_control(page, "sug-refill", "accept").click()
    round_trip(page)

    expect(page.locator("#sug-refill")).to_have_attribute("data-lf-state", "accept")
    undo = suggestion_control(page, "sug-refill", "undo")
    expect(undo).to_be_enabled()
    assert [event["detail"]["outcome"] for event in actions(serve.page_dir)] == [
        "accept"
    ]
    # One fault, one report, from the widget paint that raised it. The gesture's own
    # promise carries the same rejection for a caller that restores a draft from it, and
    # accounts for it no second time.
    reported_browser_errors(
        page,
        'leaf: <lf-suggestion id="sug-refill"> failed: injected optimistic presentation fault',
    )


def test_a_draft_that_outlives_its_passage_returns_with_that_passage(browser, serve):
    """A draft survives the version it was written against even when that version's
    replacement removes its passage. The editor stays available without attaching to
    the rewritten words, and the draft returns to its passage when that version does."""
    url = serve(INLINE_PAGE)
    page = open_page(browser, url)

    page.locator("#p").click(click_count=3)
    page.locator(".lf-response-control").click()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "half-written when the version turned over",
    )
    passage = " ".join(page.locator("#p").inner_text().split())
    assert not anchored_comment_box_quote(page)["shown"], (
        "the passage is right here, and marked"
    )

    # Claude ships a version that rewrites the passage out. The page holds still — a
    # draft is mid-composition — and offers the new version in the Leaf menu, which
    # the user takes.
    d = serve.page_dir
    rewritten = INLINE_PAGE.replace(
        "A paragraph carrying <strong>bold text</strong> and <em>emphasis</em> inside it,\n"
        "so that a selection across the middle of it lands in more than one text node.",
        "Rewritten, with nothing left of the sentence the draft was about.",
    )
    stamp_page(d, rewritten, "two")
    told(page)
    expect_panel_offers(page, "latest")
    panel_control(page, "latest").click()
    wait_for_revision(page, 2)
    expect(page).not_to_have_url(re.compile("/versions/"))
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    expect(page.locator(".lf-response-control")).to_have_js_property(
        "value", "half-written when the version turned over"
    )
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(f"“{passage}”")
    assert pending_text(page) == "", (
        "v2 rewrote the passage and the page marked it anyway"
    )

    # Through the page's own readiness rather than the paragraph's arrival in markup:
    # the restore of an open draft is part of presenting the page, and a gesture made
    # before that is a gesture the user could not have made.
    navigate(page, url)
    page.locator("#p").click(click_count=3)
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(f"“{passage}”")
    expect(page.locator(".lf-response-control")).to_have_js_property(
        "value", "half-written when the version turned over"
    )
    # The words come back; the user's keyboard does not go with them.
    expect(page.locator(".lf-response-control")).not_to_be_focused()
    quote = anchored_comment_box_quote(page)
    assert quote["text"] == f"“{passage}”", f"the quote says {quote['text']!r}"
