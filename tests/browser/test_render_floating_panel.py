"""The floating panel: Leaf's one chrome, a box over the page's foot.

Each test is one journey a user takes through the panel: writing a page comment and replying in the same field, settling the thread, finding
threads and taking in news, answering questions, travelling between versions, and
folding the panel to the Leaf icon in the window's corner and back."""

import base64
import json
import re
from contextlib import contextmanager

import pytest
from click.testing import CliRunner
from in_page import (
    commands_ran,
    render_floating_panel,
    shown_window,
    thread_reading,
    walk_words,
    widget_preparation,
)
from interact_support import (
    WIDGET_FIXTURES,
    append_carried_log_record,
    record_claim,
    working,
    write_handover,
)
from model_folds import leaf_page
from playwright.sync_api import expect
from render_cases_interaction import (
    HOLD_MOTION,
    live_url,
    panel_comment,
)
from render_cases_layout import page_at_rest, solid_png
from render_cases_navigation import UNDO_PAGE, pending_text
from render_cases_widgets import PAGE_DECLARATION, PAGE_WIDGET
from render_harness import (
    EDITOR_ROOTS,
    FAKE_RECOGNITION,
    LONG_PAGE,
    OVERLAID_KEYBOARD,
    PASTE_PNG,
    PREVIEW,
    accessible_tree,
    allow_clipboard,
    clocked,
    close_panel_menu,
    consume_browser_errors,
    expect_design_mode,
    expect_panel_says,
    expect_preview_words,
    field_press,
    holding,
    http_error_console,
    open_page,
    open_threads,
    over_plain_http,
    panel_control,
    panel_menu,
    panel_settled,
    panel_view,
    preferred_rest,
    preview_parts,
    preview_text,
    put_preview_away,
    resized,
    round_trip,
    scroll_settled,
    select_words,
    selection_field,
    sending,
    show_done,
    show_resolved,
    stamp_page,
    tab_onto,
    told,
    undo,
    wait_for_revision,
    with_deck_keys,
    write,
    write_draft_elsewhere,
)
from render_harness import leaf_page as titled_page

from browser.threads import dispatch_paste, paste_image
from leaf.agents import thread as thread_model
from leaf.base import files as files_model
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.log import observation_log as observation_model
from leaf.source.render_probes import one_frame, rendered, wait_until_ready
from leaf_dev import browser as dev_browser
from leaf_dev.browser import (
    devtools,
    open_on_me,
    panel_tab,
)
from leaf_dev.frames import SCRIPT as FRAMES_SCRIPT
from leaf_dev.in_page import raised_errors, threads_in_panel
from leaf_dev.panel_paint import ROUTES, ink_box, mark_colours, near, settled
from leaf_dev.rings import ring_faults, rings_drawn

QUESTION_PAGE = leaf_page(
    "question",
    """<h1 id="t">Ask</h1>
<lf-group id="schema-decision" label="How should the schema migrate?"><h3 id="schema-decision-h">How should the schema migrate?</h3>
<lf-options id="schema">
  <lf-option id="shim" label="Shim the old schema"><strong>Shim the old schema</strong> Fastest to ship.</lf-option>
  <lf-option id="stage" label="Migrate in stages"><strong>Migrate in stages</strong> Table by table.</lf-option>
</lf-options></lf-group>
<lf-group id="queue-decision" label="Which queue takes the retries?"><h3 id="queue-decision-h">Which queue takes the retries?</h3>
<lf-options id="queues">
  <lf-option id="fast" label="The fast queue"><strong>The fast queue</strong> Shared.</lf-option>
  <lf-option id="slow" label="The slow queue"><strong>The slow queue</strong> Its own.</lf-option>
</lf-options></lf-group>""",
)


def floating(browser, url):
    page = open_page(browser, url)
    expect(page.locator(".lf-floating-panel")).to_be_visible()
    return page


def hold_page_motion(page):
    """Hold every animation on the page where it starts, so a test that seeks the
    panel's fold reads the motion at the progress it sets however slow the host is.
    Returns the CDP session, which must stay alive for the hold to last."""
    session = devtools(page)
    session.send("Animation.enable")
    session.send("Animation.setPlaybackRate", {"playbackRate": 0})
    return session


def field(page):
    """The editor standing in the panel's field now: the page's, or a thread's."""
    return page.locator(".lf-fp-field leaf-text")


def lead(page):
    """What stands before an open thread's reply in the field: a walk's pips, whose
    turn it is, then a walk's position where it has no pips."""
    return page.locator(".lf-fp-field .lf-compose-placeholder-lead")


def opening(page):
    """The first message of the thread open in the panel. These threads are untitled,
    so their views' heads read Untitled, and the first message tells them apart."""
    return page.locator(f"{panel_view('thread')} .lf-msg-text").first


def test_one_field_starts_a_thread_takes_its_reply_and_settles_it(browser, serve):
    """The field clicked at rest is the field written in. Sending a page comment opens
    its new thread above the row and leaves the user on it, the same field now holding
    its reply, which `c` enters, and resolving the thread from its controls moves the
    user on to Threads, and ⌘Z takes them back to the thread, open again. The field
    says its word, Reply over the thread, whose name says which, and the key that
    enters it until it is focused. Escape, once the caret has left the field, puts the
    thread away."""
    page = floating(browser, serve(LONG_PAGE))
    write(field(page), "Could the rollback cover the weekend?")
    with sending(page, "the page comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    comment = events_model.read_events(serve.page_dir)[-1]
    assert (comment["kind"], comment["text"]) == (
        "comment",
        "Could the rollback cover the weekend?",
    )
    expect(page.locator(panel_view("thread"))).to_contain_text(
        "Could the rollback cover the weekend?"
    )
    expect(page.locator(panel_view("thread"))).to_be_focused()
    expect(field(page)).to_have_attribute("name", "reply")
    expect(field(page)).to_have_attribute("placeholder", re.compile("^Reply… c"))
    page.keyboard.press("c")
    expect(field(page)).to_be_focused()
    expect(field(page)).to_have_attribute("placeholder", re.compile("^Reply… ⏎"))

    write(field(page), "And the mobile cohort too.")
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    reply = events_model.read_events(serve.page_dir)[-1]
    assert (reply["kind"], reply["parent"]) == ("reply", comment["id"])
    # The reply the user just sent stands in the thread's view, which grew room for it.
    page.wait_for_function(
        """() => {
            const view = document.querySelector('.lf-fp-view[data-lf-route=thread]');
            const sent = [...view.querySelectorAll('.lf-msg')].find(m =>
                m.textContent.includes('And the mobile cohort too.'));
            if (!sent) return false;
            const v = view.getBoundingClientRect(), r = sent.getBoundingClientRect();
            return r.top >= v.top - 1 && r.bottom <= v.bottom + 1;
        }"""
    )
    # The box empties as the reply leaves, and the view's ✕ ends its head line.
    expect(page.locator(".lf-fp-field .lf-compose-submit")).to_be_hidden()
    expect(page.locator(".lf-fp-head .lf-fp-close")).to_be_visible()

    settle = page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)")
    with sending(page, "the resolve"):
        settle.click()
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "resolve"
    # Resolving moves the user on: with no other thread open, back to Threads.
    expect(page.locator(panel_view("threads"))).to_be_visible()
    undo(page)
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "undo"
    expect(page.locator(panel_view("thread"))).to_be_focused()
    expect(page.locator(panel_view("thread"))).to_have_attribute(
        "data-lf-thread", comment["id"]
    )
    expect(settle).to_have_accessible_name("Resolve thread")

    field(page).focus()
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-fp-view")).to_have_count(0)


def test_escape_leaves_the_field_before_it_puts_a_view_away(browser, serve):
    """In an open thread, the caret in the reply field is the innermost thing open, so
    the first Escape returns focus to the thread and leaves the view and draft standing.
    The next Escape puts the view away. The field never swaps its editor under a caret,
    so words typed after an Escape never go somewhere the user did not choose."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    thread = page.locator(panel_view("thread"))
    expect(thread).to_be_visible()
    field(page).click()
    page.keyboard.type("Make it the weekend.")
    page.keyboard.press("Escape")
    expect(thread).to_be_visible()
    expect(thread).to_be_focused()
    expect(field(page)).to_have_attribute("name", "reply")
    expect(field(page)).to_have_js_property("value", "Make it the weekend.")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-fp-view")).to_have_count(0)
    # Putting the view away returns the user to the page.
    assert page.evaluate(
        "() => !document.querySelector('.lf-floating-panel').contains(document.activeElement)"
    )


def test_a_send_moves_the_panel_s_view_as_one_stream(browser, serve):
    """A bare page comment opens its thread view by transitioning `.lf-fp-card`'s
    height from its pre-send size, and a multi-line reply into that open thread grows
    `.lf-fp-card` smoothly from its pre-send height by unfolding the arriving turn
    (`unfoldBlock`) while shrinking `.lf-thread-reply` on the same clock."""
    page = floating(browser, serve(LONG_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    turns = ".lf-fp-view[data-lf-route=thread] .lf-msg"

    def measure_held_height():
        page.wait_for_function(
            "() => __lfHeld.some(a => a.effect?.target?.matches?.('.lf-fp-card')"
            " && a.effect.getKeyframes().some(k => 'height' in k))"
        )
        return page.evaluate(
            """() => {
              const card = document.querySelector('.lf-fp-card');
              const hit = __lfHeld.find(a => a.effect?.target === card
                && a.effect.getKeyframes().some(k => 'height' in k));
              hit.currentTime = 0;
              const start = card.getBoundingClientRect().height;
              hit.finish();
              const end = card.getBoundingClientRect().height;
              return {start, end};
            }"""
        )

    write(field(page), "Could the rollback cover the weekend?")
    hold_panel_height(page)
    with sending(page, "the page comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    page.wait_for_function(f"document.querySelectorAll('{turns}').length === 1")
    opened = measure_held_height()
    assert opened["end"] > opened["start"] + 10, opened
    finish_panel_transitions(page)

    write(field(page), "And the mobile cohort too.\nAnd the weekend shift.")
    rendered(page)
    pre_reply_h = page.locator(".lf-fp-card").bounding_box()["height"]
    hold_panel_height(page)
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    page.wait_for_function(f"document.querySelectorAll('{turns}').length === 2")
    page.wait_for_function(
        """() => {
          const unfold = __lfHeld.some(a => a.effect?.target?.matches?.('.lf-msg')
            && a.effect.getKeyframes().some(k => 'blockSize' in k));
          const shrink = __lfHeld.some(a => a.effect?.target?.matches?.('.lf-thread-reply')
            && a.effect.getKeyframes().some(k => 'height' in k));
          return unfold && shrink;
        }"""
    )
    replied = page.evaluate(
        """() => {
          const card = document.querySelector('.lf-fp-card');
          const cardAnim = __lfHeld.some(a => a.effect?.target === card
            && a.effect.getKeyframes().some(k => 'height' in k));
          __lfHeld.forEach(a => { a.pause(); a.currentTime = 0; });
          const start = card.getBoundingClientRect().height;
          __lfHeld.slice().forEach(a => { if (a.playState !== 'idle') a.finish(); });
          const end = card.getBoundingClientRect().height;
          return {cardAnim, start, end};
        }"""
    )
    assert replied["cardAnim"] is False, replied
    assert replied["start"] == pytest.approx(pre_reply_h, abs=1), (pre_reply_h, replied)
    assert replied["end"] > replied["start"] + 10, replied
    finish_panel_transitions(page)


def test_a_send_into_a_full_thread_view_starts_where_the_view_stood(browser, serve):
    """A two-line reply sent into a thread whose panel is at its cap empties the field,
    holding the box's top steady while the view expands into the room freed below and
    scrolls to the new turn."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Is the window long enough?")
    for turn in range(8):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent" if turn % 2 == 0 else "user",
                **({"agent": "Claude"} if turn % 2 == 0 else {}),
                "parent": root,
                "revision": 1,
                "text": f"Turn {turn}. "
                + "Forty-eight hours covers the first cohort. " * 6,
            },
        )
    page = floating(browser, url)
    page.emulate_media(reduced_motion="no-preference")
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view).to_be_visible()
    assert view.evaluate("box => box.scrollHeight > box.clientHeight + 100")
    write(field(page), "And the mobile cohort too.\nAnd the weekend shift.")
    settled(page)
    stood_top = page.locator(".lf-fp-card").bounding_box()["y"]
    stood_title = page.locator(".lf-fp-title").bounding_box()["y"]
    count = view.locator(".lf-msg").count()
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(view.locator(".lf-msg")).to_have_count(count + 1)
    settled(page)
    assert page.locator(".lf-fp-card").bounding_box()["y"] == pytest.approx(
        stood_top, abs=1
    )
    assert page.locator(".lf-fp-title").bounding_box()["y"] == pytest.approx(
        stood_title, abs=1
    )


def test_a_reaction_in_the_view_stands_as_its_chip_alone(browser, serve):
    """A reaction to the agent's reply shows once in the thread's view, as the pressed
    chip on the reply, as a card in Threads draws it: before the server answers and
    after, the view draws no message of its own for it."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Is the window long enough?")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root,
            "revision": 1,
            "text": "Forty-eight hours covers the first cohort.",
        },
    )
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    thread = page.locator(panel_view("thread"))
    reply = thread.locator(".lf-msg[data-lf-author=agent]")
    reply.click()
    page.keyboard.press("e")
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.keyboard.press("1")
    holding(page, held, 1, "the reaction")
    pressed = reply.locator(".lf-react[aria-pressed=true]")
    expect(pressed).to_have_count(1)
    expect(thread.locator(".lf-msg")).to_have_count(2)
    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    assert events_model.read_events(serve.page_dir)[-1]["emoji"]
    expect(pressed).to_have_count(1)
    expect(thread.locator(".lf-msg")).to_have_count(2)


def test_resolving_a_thread_from_threads_moves_on_to_the_next(browser, serve):
    """Resolving the thread open from Threads moves the user on to the next open
    thread, focused on its view, so a second `r` resolves that one, while the row says
    which thread was resolved, by name, beside the press that matters most next: the
    next open thread, with `t`, while one stands open besides the one the user moved
    on to, none once the user stands on the last, where `t` would leave them, and once
    none stands open, the Undo that takes the Resolve back. A bare "Resolved the
    thread" would read as the thread now open. ⌘Z returns the user to the thread they
    resolved; with none left, the user is back at Threads and the field says that every
    thread is resolved. Escape there puts the view away and returns the user to the
    page."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    panel_comment(serve.page_dir, "Should the mobile cohort wait?")
    panel_comment(serve.page_dir, "Who watches the weekend?")
    page = floating(browser, url)
    open_threads(page)
    page.locator(f"{panel_view('threads')} .lf-fp-thread").first.click()
    # Whichever thread stands open, as `r` moves on to the next.
    thread = page.locator(panel_view("thread"))
    expect(thread).to_be_visible()
    first = opening(page).inner_text()
    thread.focus()
    with sending(page, "the first resolve"):
        page.keyboard.press("r")
    expect(opening(page)).not_to_have_text(first)
    expect(thread).to_be_visible()
    expect(thread).to_be_focused()
    expect(page.locator(".lf-fp-field leaf-text")).to_have_attribute(
        "data-lf-says", "notice"
    )
    # The field says what was resolved, and its end the next open thread and its key,
    # where Comment or Reply and c stand at rest.
    hint = page.locator(".lf-fp-field .lf-compose-placeholder")
    expect(hint.locator(".lf-compose-placeholder-words")).to_have_text(
        f"Resolved “{first}”"
    )
    press = field_press(page)
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next thread")
    expect(press.locator("kbd")).to_have_text("t")
    # A screen reader finds the field's one textbox empty, since its words are its
    # placeholder, and the press as a button beside that textbox rather than in it.
    field = accessible_tree(page.locator(".lf-fp-field leaf-text"))

    def within(node):
        for child in node["children"]:
            yield child
            yield from within(child)

    nodes = [field, *within(field)]
    [textbox] = [node for node in nodes if node["role"] == "textbox"]
    assert not textbox["value"].strip(), field
    assert "button" not in {node["role"] for node in within(textbox)}, field
    [button] = [node for node in nodes if node["role"] == "button"]
    assert button["name"].startswith("Next thread"), field
    second = opening(page).inner_text()
    # Taking the first resolve back returns the user to the thread they resolved.
    undo(page)
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "undo"
    expect(opening(page)).to_have_text(first)
    expect(thread).to_be_focused()
    with sending(page, "the second resolve"):
        page.keyboard.press("r")
    resolved = [
        e for e in events_model.read_events(serve.page_dir) if e["kind"] == "resolve"
    ]
    assert len(resolved) == 2
    expect(opening(page)).to_have_text(second)
    with sending(page, "the third resolve"):
        page.keyboard.press("r")
    # The user moves on to the one open thread left, where `t` would leave them, so the
    # notice offers no press.
    expect(opening(page)).not_to_have_text(second)
    expect(hint.locator(".lf-compose-placeholder-words")).to_have_text(
        f"Resolved “{second}”"
    )
    expect(press).to_have_count(0)
    with sending(page, "the last resolve"):
        page.keyboard.press("r")
    threads = page.locator(panel_view("threads"))
    expect(threads).to_be_visible()
    # The field marks the moment, in Threads' own words.
    expect(hint.locator(".lf-compose-placeholder-words")).to_have_text(
        "All threads resolved"
    )
    # The user stands on the list itself, and nothing in it wears a ring: its only row
    # is the folded Resolved, whose heading is no landing.
    expect(threads).to_be_focused()
    assert rings_drawn(page) == []
    # With no open thread left, the press takes the Resolve back.
    expect(press.locator(".lf-compose-press-word")).to_have_text("Undo")
    # The platform spells undo's chord: ⌘z on a Mac, Ctrl+z elsewhere.
    expect(press.locator("kbd")).to_have_text(re.compile(r"^(⌘z|Ctrl\+z)$"))
    page.keyboard.press("Escape")
    expect(page.locator(".lf-fp-view")).to_have_count(0)
    expect(page.locator(".lf-fp-leaf")).not_to_be_focused()


def test_a_resolve_s_notice_stands_for_that_resolve_alone(browser, serve):
    """The row's notice of a Resolve and its press name one gesture. A Resolve that
    leaves no thread open says so and, once the log has it, offers the Undo that takes
    it back. The log refusing that Resolve takes the notice away with it. The agent
    picking that Resolve up leaves the Undo standing, and once another gesture of the
    user's is the newest, the one ⌘Z would take, the notice keeps its words and offers
    no Undo: a press showing ⌘Z does what ⌘Z does."""
    url = serve(LONG_PAGE)
    roots = {
        text: panel_comment(serve.page_dir, text)
        for text in (
            "Is the window long enough?",
            "Should the mobile cohort wait?",
            "Who signs off the rollout?",
        )
    }
    # The user has resolved two of them already, so the third is the one left open.
    first, *others = roots
    for other in others:
        append_carried_log_record(
            serve.page_dir,
            {"kind": "resolve", "author": "user", "thread": roots[other]},
        )
    page = floating(browser, url)
    open_threads(page)
    page.locator(f"{panel_view('threads')} .lf-fp-thread").first.click()
    thread = page.locator(panel_view("thread"))
    title = page.locator(".lf-fp-head .lf-fp-title")
    expect(thread).to_be_visible()
    expect(title).to_have_text("Untitled")
    expect(opening(page)).to_have_text(first)
    said = page.locator(".lf-fp-field .lf-compose-placeholder-words")
    undo = field_press(page)

    held = []
    page.route(
        "**/api/event",
        lambda route: (
            held.append(route)
            if route.request.post_data_json.get("kind") == "resolve"
            else route.continue_()
        ),
    )
    thread.focus()
    page.keyboard.press("r")
    holding(page, held, 1, "the resolve")
    # ⌘Z takes back no gesture still on its way to the log, so the field's end offers
    # Undo only once the log has the Resolve.
    expect(field(page)).to_have_attribute("placeholder", "All threads resolved")
    expect(undo).to_have_count(0)
    # The refusal arrives as news once the Resolve's motion has ended, which can be
    # well after its rendering settles. Threads goes as the thread comes back, so
    # nothing in it moves as the thread rejoins Open.
    page_at_rest(page)
    held.pop().fulfill(json={"ok": False, "final": True, "error": "Please retry."})
    page.unroute("**/api/event")
    expect(opening(page)).to_have_text(first)
    expect(undo).to_have_count(0)
    rendered(page)

    thread.focus()
    with sending(page, "the resolve"):
        page.keyboard.press("r")
    expect(page.locator(panel_view("threads"))).to_be_visible()
    expect(said).to_have_text("All threads resolved")
    expect(undo).to_contain_text("Undo")
    # The agent picks that Resolve up, and the notice still offers to take it back.
    (resolved,) = (
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "resolve" and event["thread"] == roots[first]
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "pickup",
            "author": "page",
            "events": [resolved],
            "phase": "opened",
            "session": "s1",
            "turn": "t1",
        },
    )
    told(page)
    expect(undo).to_contain_text("Undo")
    # Another tab of the user's reopens one of the others, so ⌘Z would take that.
    append_carried_log_record(
        serve.page_dir,
        {"kind": "reopen", "author": "user", "thread": roots[others[0]]},
    )
    told(page)
    expect(undo).to_have_count(0)
    expect(said).to_have_text("All threads resolved")


def test_resolve_opens_the_next_thread_as_tall_as_it_holds(browser, serve):
    """The next thread Resolve opens is a view of its own, as tall as what it holds, by
    a press on ✓ and by `r` alike: a longer one grows the view to show it whole and a
    shorter one shrinks it, its ✓ standing where that height puts it. Opening at the
    height the resolved one stood at, so ✓ stayed under the pointer, would show a
    longer thread cut off behind a scroll until the user's next turn. Each thread holds
    a reply the user reads as it opens, which gives the reading a new record of the
    thread: Resolve must not go back to Threads there, its thread no longer found among
    the open ones."""
    url = serve(LONG_PAGE)
    roots = [
        panel_comment(serve.page_dir, "Is the window long enough?"),
        panel_comment(
            serve.page_dir,
            "Should the mobile cohort wait? " * 12
            + "\n\nThe last release took a week to reach it, and the one before took two.",
        ),
        panel_comment(serve.page_dir, "Who watches the weekend?"),
    ]
    for root in roots:
        agent_said(serve.page_dir, root, "Noted.")
    page = floating(browser, url)
    open_threads(page)
    page.locator(".lf-fp-thread", has_text="Is the window long enough?").click()
    title = page.locator(".lf-fp-head .lf-fp-title")
    expect(title).to_have_text("Untitled")
    expect(opening(page)).to_have_text("Is the window long enough?")
    thread = page.locator(panel_view("thread"))
    settle = page.locator(".lf-fp-head .lf-resolve")
    fits = "(view) => view.scrollHeight - view.clientHeight < 1"
    settled(page)
    short = thread.bounding_box()["height"]
    with sending(page, "the resolve"):
        settle.click()
    expect(opening(page)).to_contain_text("Should the mobile cohort wait?")
    settled(page)
    assert thread.evaluate(fits)
    assert thread.bounding_box()["height"] > short
    expect(thread).to_be_focused()
    with sending(page, "the second resolve"):
        page.keyboard.press("r")
    expect(opening(page)).to_have_text("Who watches the weekend?")
    settled(page)
    assert thread.evaluate(fits)
    assert thread.bounding_box()["height"] == short


def test_the_field_is_the_thread_s_reply_box(browser, serve):
    """The field a thread opens with is that thread's reply box, as a card's is: a rewrite
    ↑ opens from it is a rung below it, so Escape hands the caret back to the field,
    and Save leaves the user on the thread's view, as a send does; one opened on the
    message itself returns to its Edit control instead. ↑ from the
    empty field opens the rewrite of the user's last message, and ↑ from the start of
    an unchanged rewrite the message before. Resolve leaves the reply as a card's does,
    and the field says how to reopen the thread."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Is the window long enough?")
    for author, text in [
        ("agent", "Forty-eight hours covers the first cohort."),
        ("user", "What about the second cohort?"),
    ]:
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": author,
                **({"agent": "Claude"} if author == "agent" else {}),
                "parent": root,
                "revision": 1,
                "text": text,
            },
        )
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    thread = page.locator(panel_view("thread"))
    expect(thread).to_be_visible()
    rewrite = thread.locator(".lf-msg-editor leaf-text")

    # A rewrite opened on the message itself returns to the message's Edit control.
    second = thread.locator(".lf-msg", has_text="What about the second cohort?")
    second.locator(".lf-msg-body").dblclick()
    expect(rewrite).to_be_focused()
    page.keyboard.press("Escape")
    expect(rewrite).to_have_count(0)
    expect(second.locator(".lf-msg-edit")).to_be_focused()

    field(page).focus()
    page.keyboard.press("ArrowUp")
    expect(rewrite).to_be_focused()
    expect(rewrite).to_have_js_property("value", "What about the second cohort?")
    page.keyboard.press("Home")
    page.keyboard.press("ArrowUp")
    expect(rewrite).to_be_focused()
    expect(rewrite).to_have_js_property("value", "Is the window long enough?")
    page.keyboard.press("Escape")
    expect(rewrite).to_have_count(0)
    expect(field(page)).to_be_focused()
    expect(field(page)).to_have_attribute("name", "reply")

    page.keyboard.press("ArrowUp")
    page.keyboard.press("End")
    page.keyboard.type(" And the third?")
    with sending(page, "the rewrite"):
        page.keyboard.press("Enter")
    edit = events_model.read_events(serve.page_dir)[-1]
    assert (edit["kind"], edit["text"]) == (
        "edit",
        "What about the second cohort? And the third?",
    )
    expect(thread).to_be_focused()

    page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").focus()
    with sending(page, "the resolve"):
        page.keyboard.press("Enter")
    expect(page.locator(panel_view("threads"))).to_be_visible()
    expect(field(page)).to_have_attribute("name", "comment")


def test_a_notice_over_a_thread_s_field_ends_in_reply_and_its_key(browser, serve):
    """A notice offering no press of its own passes over an open thread's field as it
    does over the page's: its words, then Reply and the key that enters the field, as
    the page's field says Comment, rather than the key alone after the notice."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    thread = page.locator(panel_view("thread"))
    expect(thread).to_be_visible()
    thread.focus()
    placeholder = page.locator(".lf-fp-field .lf-compose-placeholder")
    words = placeholder.locator(".lf-compose-placeholder-words")
    enters = placeholder.locator(".lf-compose-placeholder-enters")
    expect(words).to_have_text("")
    expect(enters).to_have_text("Reply…")
    page.keyboard.press("n")
    expect(words).to_have_text("No search to repeat")
    expect(enters).to_have_text("Reply…")
    expect(placeholder.locator(".lf-key-badge")).to_have_text("c")


def test_entering_a_mode_closes_a_panel_thread_while_go_to_keeps_it_open(
    browser, serve
):
    """Entering a page mode from an open panel thread closes the thread and owns the
    row; arming the Go-to leader over an open thread keeps the thread open, makes its
    reply box read-only, and closes Go-to on Escape or ✕ leaving the thread and its
    Reply intact."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    thread = page.locator(panel_view("thread"))
    expect(thread).to_be_visible()
    thread.focus()
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    expect(thread).to_have_count(0)
    name = page.locator(".lf-fp-mode")
    expect(name).to_have_text("Draw")
    assert field(page).evaluate("el => el.readOnly")
    expect(lead(page)).not_to_have_text(re.compile("Draw"))
    leave = page.locator('.lf-fp-row > .lf-fp-exit[aria-label="Exit Draw mode"]')
    named, seat = name.bounding_box(), leave.bounding_box()
    assert named and seat
    assert 0 <= seat["x"] - (named["x"] + named["width"]) < 12, (named, seat)
    page.keyboard.press("Escape")
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(name).to_be_hidden()
    expect(leave).to_have_count(0)
    assert not field(page).evaluate("el => el.readOnly")

    page.locator("body").focus()
    page.keyboard.press("t")
    expect(thread).to_be_visible()
    thread.focus()
    page.keyboard.press("g")
    expect(name).to_have_text("Go to")
    expect(field(page)).to_have_attribute("data-lf-says", "turn")
    expect(field(page)).not_to_have_attribute("placeholder", re.compile("Reply"))
    assert field(page).evaluate("el => el.readOnly")
    page.locator('.lf-fp-row > .lf-fp-exit[aria-label="Close Go to"]').click()
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    expect(thread).to_be_visible()
    expect(field(page)).to_have_attribute("placeholder", re.compile("^Reply"))
    assert not field(page).evaluate("el => el.readOnly")


def test_page_search_from_a_panel_thread_keeps_its_reply_and_words(browser, serve):
    """Page search keeps an open view (dom/page-modes.js, `keepsView`): searching from
    the panel's thread, with a reply half written, leaves the thread and its reply
    standing behind the search, and Escape puts the user back where search opened from,
    with the words they typed still in the reply."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    thread = page.locator(panel_view("thread"))
    expect(thread).to_be_visible()
    reply = field(page)
    expect(reply).to_have_attribute("placeholder", re.compile("^Reply"))
    reply.click()
    page.keyboard.type("Long enough for now")
    # A reply keeps the letters typed in it, `/` among them; Escape steps out to the
    # thread's view, where `/` searches the page.
    page.keyboard.press("Escape")
    expect(thread).to_be_focused()
    page.keyboard.press("/")
    expect(page.locator(".lf-page-search").get_by_role("searchbox")).to_be_focused()
    expect(thread).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator(".lf-page-search")).to_be_hidden()
    expect(thread).to_be_focused()
    expect(reply).to_have_accessible_name("Reply to Is the window long enough?")
    expect(reply).to_have_js_property("value", "Long enough for now")


def test_the_thread_walk_stands_on_each_thread_it_opens(browser, serve):
    """`t` opens the next thread in the panel and stands on it, as the walk stands on a
    card's title in Threads, so `t` and `T` go on walking from there rather than typing
    into its reply; showing an answer waiting below its fold stands on the thread too."""
    url = serve(LONG_PAGE)
    first = panel_comment(serve.page_dir, "Is the window long enough?")
    panel_comment(serve.page_dir, "Should the rollout pause on Fridays?")
    page = floating(browser, url)
    view = page.locator(panel_view("thread"))
    page.locator("body").focus()
    page.keyboard.press("t")
    expect(opening(page)).to_have_text("Is the window long enough?")
    expect(view).to_be_focused()
    page.keyboard.press("t")
    expect(opening(page)).to_have_text("Should the rollout pause on Fridays?")
    expect(view).to_be_focused()
    page.keyboard.press("Shift+t")
    expect(opening(page)).to_have_text("Is the window long enough?")
    expect(view).to_be_focused()

    # An answer too long for the view waits below its fold behind New reply.
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": first,
            "revision": 1,
            "text": "The window covers it. " * 300,
        },
    )
    news = view.locator(".lf-new-reply")
    expect(news).to_be_visible()
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    expect(news).to_be_focused()
    page.keyboard.press("Enter")
    expect(news).to_have_count(0)
    expect(view.get_by_text("The window covers it.").first).to_be_in_viewport()
    expect(view).to_be_focused()


def test_the_on_view_is_titled_by_its_tab_with_that_list_s_done_under_it(
    browser, serve
):
    """The On view has no name of its own: its title is the open tab's, On Me or On
    Claude, which the tabs beside it already show, so the title names the view to
    assistive tech alone. The agent's tab goes by the name the page gives the agent:
    on a page no session holds, the voice that last wrote there, so it says Claude
    where Claude's messages do. Under each list stands what left it, under Done. A
    reply the agent sent leaves its list, so it stands under On Claude's Done, said as
    sent. The On Me tab turns the view back to the user's list, and the ✕ in the mark's
    seat closes it. Done stands folded under its band until the user unfolds it."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Is the window long enough?")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root,
            "responds": root,
            "revision": 1,
            "text": "Forty-eight hours covers the first cohort.",
        },
    )
    page = floating(browser, url)
    # Nothing waits on the user but the agent's unread reply, so the Leaf icon opens
    # Threads, and On Me is its tab.
    page.locator(".lf-fp-leaf").click()
    title = page.locator(".lf-fp-title")
    expect(title).to_have_text("Threads")
    panel_tab(page, "On Me").click()
    expect(title).to_have_text("On Me")
    assert title.bounding_box()["width"] <= 1
    expect(page.locator(".lf-fp-filters button")).to_have_text(
        ["Menu", "On Me 0", "On Claude 0", "Threads 1"]
    )
    expect(page.locator(".lf-fp-on-list > .lf-rows-head")).to_have_count(0)
    page.locator(".lf-fp-filters button", has_text="On Claude").click()
    expect(title).to_have_text("On Claude")
    expect(page.locator(".lf-floating-panel .lf-rows-empty")).to_have_text(
        "Nothing waiting on Claude."
    )
    expect(page.locator(".lf-fp-on-list > .lf-rows-head")).to_have_text(
        re.compile(r"^\s*Done\s*1\s*$")
    )
    expect(page.locator(".lf-fp-on-item")).to_have_count(0)
    sent = show_done(page)
    expect(sent).to_have_count(1)
    expect(sent).to_contain_text("Forty-eight hours covers the first cohort.")
    expect(sent.locator(".lf-fp-on-says > .lf-fp-value")).to_have_text(
        re.compile(r"^Answered")
    )
    # The On Me tab turns the open view back to the user's list, and the ✕ closes it.
    panel_tab(page, "On Me").click()
    expect(title).to_have_text("On Me")
    page.locator(".lf-fp-controls .lf-fp-close").click()
    expect(title).to_have_count(0)


def test_on_shows_a_question_as_its_message_and_reply_comes_back(browser, serve):
    """A question the agent asked in a thread reads in the On view as its message, drawn
    whole as the thread draws it, so what it introduces after a colon is there with it.
    Reply opens its thread with On behind it, where the back link returns to the card
    in its seat, answered in the thread though it is; left for Threads and opened
    again, On Me seats only what still waits, so a question answered meanwhile is gone."""
    url = serve(LONG_PAGE)
    panel_comment(
        serve.page_dir,
        "Which build should ship? These are the candidates:\n\n- #4813 schedule\n"
        "- #4812 manual",
        author="agent",
        question=True,
    )
    day = panel_comment(
        serve.page_dir, "Which day suits the launch?", author="agent", question=True
    )
    page = floating(browser, url)
    page.locator(".lf-fp-leaf").click()
    card = page.locator(".lf-fp-on-item", has_text="Which build should ship?")
    expect(card.locator(".lf-msg")).to_have_count(1)
    expect(card.locator("li")).to_have_count(2)
    expect(card).to_contain_text("#4812 manual")

    card.locator(".lf-fp-on-head .lf-fp-reply").click()
    expect(page.locator(panel_view("thread"))).to_be_visible()
    write(field(page), "Ship #4812.")
    with sending(page, "the answer"):
        page.keyboard.press("ControlOrMeta+Enter")
    round_trip(page)
    back = page.locator(".lf-fp-back")
    expect(back).to_have_attribute("aria-label", "Back to On Me")
    back.click()
    expect(page.locator(panel_view("on-list"))).to_be_visible()
    expect(card).to_contain_text("Which build should ship?")
    panel_tab(page, "Threads").click()
    panel_settled(page, view="threads")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": day,
            "responds": day,
            "revision": 1,
            "text": "Thursday.",
        },
    )
    told(page)
    panel_tab(page, "On Me").click()
    panel_settled(page, view="on-list")
    expect(page.locator(".lf-fp-on-item")).to_have_count(0)


def test_on_me_holds_news_of_a_question_s_thread_behind_its_notice(browser, serve):
    """A question On Me shows as its thread's message keeps the thread as it drew it
    while news joins the thread on screen, and says so in the message's head, as a
    thread's parts do; a press on the notice shows the thread as it stands."""
    url = serve(LONG_PAGE)
    asked = panel_comment(
        serve.page_dir, "Which build should ship?", author="agent", question=True
    )
    page = floating(browser, url)
    page.locator(".lf-fp-leaf").click()
    card = page.locator(".lf-fp-on-item", has_text="Which build should ship?")
    expect(card.locator(".lf-msg")).to_have_count(1)
    notice = card.locator("[data-lf-news]")
    expect(notice).to_have_count(0)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": asked,
            "revision": 1,
            "text": "Either one ships on Friday.",
        },
    )
    told(page)
    expect(notice).to_be_visible()
    expect(card.locator(".lf-msg")).to_have_count(1)
    notice.click()
    expect(notice).to_have_count(0)


def test_on_me_shows_the_question_its_thread_asks_again(browser, serve):
    """A question the agent asks again in its thread after the user answered it takes
    the place of the one On Me showed, though the list held back the thread's news of
    the answer: taking up a message of a thread it draws shows what the thread holds,
    as taking up a thread does."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Ship the release notes today.")
    asked = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root,
            "responds": root,
            "revision": 1,
            "text": "Which build should ship?",
            "question": True,
        },
    )["id"]
    page = floating(browser, url)
    page.locator(".lf-fp-leaf").click()
    item = page.locator(".lf-fp-on-item", has_text="Ship the release notes today.")
    expect(item.locator(".lf-msg", has_text="Which build should ship?")).to_be_visible()
    answer = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": asked,
            "revision": 1,
            "text": "What's the difference?",
        },
    )["id"]
    told(page)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": answer,
            "responds": answer,
            "revision": 1,
            "text": "Which build ships, then?",
            "question": [f"message:{asked}"],
        },
    )
    told(page)
    expect(item.locator(".lf-msg", has_text="Which build ships, then?")).to_be_visible()


def test_clicking_into_the_field_moves_none_of_an_open_thread_s_controls(
    browser, serve
):
    """An open view stands on its controls, and they stand right on the row, with no
    empty band between them. In an open thread, clicking into the reply field shows
    nothing over it, since the keys that send are Send's hover name, and neither do
    words arriving, since the placeholder said where they go before they hid it, so its
    head and Close stay where the pointer may be about to press them."""
    page = floating(browser, serve(LONG_PAGE, comments=3))
    open_threads(page)
    threads = page.locator(panel_view("threads"))
    expect(threads).to_be_visible()
    settled(page)
    row = page.locator(".lf-fp-row")
    stands = threads.bounding_box()
    controls = page.locator(".lf-fp-controls").bounding_box()
    for name, over, under in (
        ("the view and its controls", stands, controls),
        ("the controls and the row", controls, row.bounding_box()),
    ):
        band = under["y"] - (over["y"] + over["height"])
        assert abs(band) < 0.5, f"{band:.0f}px stand between {name}"
    threads.locator(".lf-fp-thread").first.click()
    view = page.locator(panel_view("thread"))
    expect(view).to_be_visible()
    settled(page)
    view_box = view.bounding_box()
    close = page.locator(".lf-fp-close").bounding_box()
    field(page).click()
    settled(page)
    assert page.locator(".lf-fp-close").bounding_box() == close
    page.keyboard.type("Could")
    send_btn = page.locator(".lf-fp-field .lf-compose-submit")
    expect(send_btn).to_be_visible()
    # Send's tooltip names the key that sends from the box.
    send_btn.hover()
    expect(page.locator(".lf-preview")).to_be_visible()
    expect(page.locator(".lf-preview .lf-preview-word")).to_have_text("Send")
    # The key that sends, and where Return sends, the one that makes a new line, each
    # as the register spells it on this platform (dom/keyboard/bindings.js, `spell`), which
    # writes Shift as ⇧ on a Mac and as Shift+ elsewhere.
    send, line = render_floating_panel.spelled(page, ["Enter", "Shift+Enter"])
    expect(page.locator(".lf-preview kbd")).to_have_text([send, line])
    expect(page.locator(".lf-preview .lf-preview-detail")).to_have_text(
        f"New line {line}"
    )
    settled(page)
    assert page.locator(".lf-fp-close").bounding_box() == close
    assert view.bounding_box() == view_box


# Where an open thread's name starts, over its view, and where each of its presses
# stands, on the same head line.
SEATS = """() => {
  const seat = (selector) => {
    const box = document.querySelector(selector)?.getBoundingClientRect();
    return box && [box.left, box.top, box.right, box.bottom];
  };
  const title = seat('.lf-fp-head .lf-fp-title');
  return {
    name: [title[0], title[1]],
    back: seat('.lf-fp-head .lf-fp-back'),
    on: seat('.lf-fp-head .lf-fp-on-page'),
    settle: seat('.lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)'),
    close: seat('.lf-fp-head .lf-fp-close'),
  };
}"""


@contextmanager
def head_held(page, press):
    """Require every frame the page draws from the block's start until its last act
    has settled to show the head line's presses (`SEATS`) and `press`, while it shows,
    where they stood: a press on the head line holds the view's height before the draw
    that grows it, so no frame shows the head carried up (leaf_dev/frames.js reads
    each frame once it has drawn)."""
    page.evaluate(FRAMES_SCRIPT.read_text())
    inputs = page.evaluate("() => lfFrames.inputs()")
    stood = page.evaluate(
        f"""(press) => {{
          const read = () => {{
            const shown = document.querySelector(press);
            return {{
              seats: ({SEATS})(),
              press: shown?.checkVisibility() ? shown.getBoundingClientRect().top : null,
            }};
          }};
          lfFrames.begin(read);
          return read();
        }}""",
        press,
    )
    yield
    settled(page)
    frames = page.evaluate("() => lfFrames.end()")
    assert any(frame["inputs"] > inputs for frame in frames), "no frame drew the press"
    carried = [
        frame["read"]
        for frame in frames
        if frame["read"]["seats"] != stood["seats"]
        or frame["read"]["press"] not in (None, stood["press"])
    ]
    assert not carried, (stood, carried[:3])


def press_on(page, press, by):
    """Press `press` by a pointer, or by Enter with focus on it."""
    if by == "key":
        page.locator(press).focus()
        page.keyboard.press("Enter")
    else:
        page.locator(press).click()


def test_news_in_an_open_thread_moves_none_of_its_controls(browser, serve):
    """A thread's controls each stand where they stood while the thread changes. Retitled
    long or short, the name over the view gives or takes room at its own end, and Back,
    Show on page, Resolve and Close stay put; detached by a revision, Show on page leaves
    the head; resolved by the agent, the thread holds the news, its Resolve and the
    field's words agreeing with it, and shown, Reopen takes Resolve's seat."""
    url = serve(LONG_PAGE, comments=3, anchored=[("p3", "Paragraph 3.")])
    root = events_model.read_events(serve.page_dir)[-1]["id"]
    page = floating(browser, url)
    threads_in_panel.choose(page)
    open_threads(page)
    page.locator(".lf-fp-thread", has_text="About this bit.").click()
    title = page.locator(".lf-fp-head .lf-fp-title")
    expect(title).to_have_text("Untitled")
    settled(page)
    untitled = page.evaluate(SEATS)

    def agent(event):
        append_carried_log_record(
            serve.page_dir, {"author": "agent", "agent": "Claude", **event}
        )
        told(page)

    seats = None
    for name in [
        "Whether the third paragraph's filler should stay in the published draft",
        "Filler",
    ]:
        agent({"kind": "thread_title", "thread": root, "title": name})
        expect(title).to_have_text(name)
        settled(page)
        now = page.evaluate(SEATS)
        # A title showing for the first time moves none of the controls.
        assert {k: v for k, v in now.items() if k != "name"} == {
            k: v for k, v in untitled.items() if k != "name"
        }
        seats = seats or now
        assert all(seats.values()), seats
        assert now == seats

    # A revision that drops the passage detaches the thread: Show on page has nowhere
    # to go and leaves the head (rare path, no empty seat held).
    live = files_model.latest_revision(serve.page_dir)
    assert live is not None
    digest = files_model.revision_name(serve.page_dir, live).partition("-")[2]
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "activation",
            "author": "page",
            "revision": live + 1,
            "activation": f"r{live + 1}-{digest}",
            "moved": {root: None},
        },
    )
    told(page)
    expect(page.locator(".lf-fp-head .lf-fp-on-page")).to_have_count(0)
    settled(page)
    after = page.evaluate(SEATS)
    assert after["on"] is None
    assert {k: v for k, v in after.items() if k != "on"} == {
        k: v for k, v in seats.items() if k != "on"
    }
    seats = after

    # Resolved by the agent while the user reads it, the thread holds the news behind
    # its notice, its Resolve and the field's words saying the thread as it stood, as a
    # card's do; shown, all three change together, and Reopen takes Resolve's seat.
    box = field(page)
    box.focus()
    words = page.locator(".lf-fp-field .lf-compose-placeholder-words")
    expect(words).to_have_text("Reply…")
    agent({"kind": "resolve", "thread": root})
    notice = page.locator(".lf-fp-head .lf-thread-news")
    expect_preview_words(notice, "Resolved")
    expect(page.locator(".lf-fp-head .lf-resolve")).to_be_visible()
    expect(words).to_have_text("Reply…")
    # Off the field, it says the thread's word before Reply, which isn't Resolved yet.
    page.locator(panel_view("thread")).focus()
    expect(lead(page)).not_to_contain_text("Resolved")
    expect(page.locator(".lf-fp-opened")).not_to_have_attribute("data-lf-resolved", "")
    expect(page.locator(".lf-fp-messages > .lf-page-thread")).not_to_have_attribute(
        "data-lf-resolved", ""
    )
    expect(page.locator(".lf-fp-field .lf-compose-placeholder-enters")).to_have_text(
        "Reply…"
    )
    expect(notice).to_be_visible()
    settled(page)
    assert page.evaluate(SEATS) == seats
    notice.click()
    expect(page.locator(".lf-fp-head .lf-reopen")).to_be_visible()
    expect(page.locator(".lf-fp-opened")).to_have_attribute("data-lf-resolved", "")
    expect(page.locator(".lf-floating-panel")).not_to_have_attribute(
        "data-lf-resolved", ""
    )
    expect(page.locator(".lf-fp-messages > .lf-page-thread")).to_have_attribute(
        "data-lf-resolved", ""
    )
    # Who resolved it, which Reopen's name says only to a pointer resting on it, and
    # the field's end offers Reopen R at rest while typing still says Reply to reopen….
    expect(lead(page)).to_contain_text(re.compile(r"Resolved by \w+"))
    reopen_press = page.locator(".lf-fp-field .lf-compose-press")
    expect(reopen_press.locator(".lf-compose-press-word")).to_have_text("Reopen")
    expect(reopen_press.locator("kbd")).to_have_text("R")
    box.focus()
    expect(words).to_have_text("Reply to reopen…")
    settled(page)
    assert page.evaluate(SEATS) == seats
    page.locator(panel_view("thread")).focus()
    expect(reopen_press).to_be_visible()
    with sending(page, "reopening via the field's end press"):
        reopen_press.click()
    expect(page.locator(".lf-fp-head .lf-resolve")).to_be_visible()
    expect(page.locator(".lf-fp-opened")).not_to_have_attribute("data-lf-resolved", "")
    expect(page.locator(".lf-fp-messages > .lf-page-thread")).not_to_have_attribute(
        "data-lf-resolved", ""
    )
    settled(page)
    assert page.evaluate(SEATS) == seats


# What news arriving must leave where it stood: the open thread's message, read word
# by word, and how much of its title the name over the view shows.
HELD_READING = """() => {
  const view = document.querySelector('.lf-fp-view[data-lf-route=thread]');
  const box = (node) => {
    const r = node.getBoundingClientRect();
    return [r.left, r.top, r.right, r.bottom];
  };
  const title = document.createRange();
  title.selectNodeContents(document.querySelector('.lf-fp-head .lf-fp-title'));
  return {
    message: [...view.querySelectorAll('.lf-msg-head > *, .lf-msg-body')].map(box),
    title: box(title),
  };
}"""


# Where a phone's thread stands: the box, the end it stands at, its reply, the subject's
# lines, and how far the page is scrolled.
PHONE_THREAD = """(id) => {
  const box = (node) => {
    const { top, bottom } = node.getBoundingClientRect();
    return { top, bottom };
  };
  const words = document.createRange();
  words.setStart(document.getElementById(id).firstChild, 0);
  words.setEnd(document.getElementById(id).firstChild, id.length + 9);
  const { top } = box(document.querySelector('.lf-fp-card'));
  return {
    end: top < 20 ? 'top' : 'foot',
    card: box(document.querySelector('.lf-fp-card')),
    field: box(document.querySelector('.lf-fp-field leaf-text')),
    subject: box(words),
    scrolled: Math.round(scrollY),
  };
}"""


def phone_threads(page_dir, *ids):
    """A thread on each paragraph's first words, its answer longer than a phone shows."""
    for at in ids:
        root = panel_comment(
            page_dir,
            f"About {at}",
            {"element": at, "quote": f"Paragraph {at[1:]}. "[:-1]},
        )
        agent_said(page_dir, root, "The reports read it. " * 80)


def on_phone(request, engine, url):
    engine = request.getfixturevalue(engine)
    context = engine.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    return open_page(engine, url, context=context, init_script=OVERLAID_KEYBOARD)


def open_on_phone(page, at):
    """Tap the words of `at`'s thread, and wait for the thread to stand."""
    subject = page.evaluate(PHONE_THREAD, at)["subject"]
    page.touchscreen.tap(60, (subject["top"] + subject["bottom"]) / 2)
    expect(opening(page)).to_have_text(f"About {at}")
    panel_settled(page, view="thread")


def clear_of(stands):
    """The thread covers none of its subject."""
    card, subject = stands["card"], stands["subject"]
    return subject["bottom"] <= card["top"] or subject["top"] >= card["bottom"]


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_phone_s_thread_opens_at_the_end_its_subject_isn_t_in(
    request, serve, engine, subtests
):
    """On a phone a thread stands at the window's top where its subject is in the lower
    half and at the foot otherwise, reaching no further than the subject. The page never
    moves for it, and the thread keeps its end, with the reply in view, through the
    keyboard, Safari panning the window behind it and the page's scrolling."""
    url = serve(LONG_PAGE)
    spots = {
        "the page's start": ("p0", 0, "foot"),
        "above the middle": ("p10", 340, "foot"),
        "below the middle": ("p20", 480, "top"),
        "the page's end": ("p59", None, "top"),
    }
    phone_threads(serve.page_dir, *(at for at, _, _ in spots.values()))
    page = on_phone(request, engine, url)
    for spot, (at, y, end) in spots.items():
        with subtests.test(spot):
            top = page.evaluate(PHONE_THREAD, at)["subject"]["top"]
            if y != 0:
                page.evaluate(
                    "(by) => scrollBy(0, by)", 99999 if y is None else top - y
                )
            rendered(page)
            before = page.evaluate("Math.round(scrollY)")
            open_on_phone(page, at)
            stands = page.evaluate(PHONE_THREAD, at)
            assert (stands["end"], stands["scrolled"]) == (end, before), stands
            assert clear_of(stands), stands

            field(page).tap()
            expect(field(page)).to_be_focused()

            def shows_panned(at=at, end=end, before=before):
                # Safari pans the window up as the box takes focus.
                page.evaluate("window.__cover(340, 200)")
                rendered(page)
                panned = page.evaluate(PHONE_THREAD, at)
                assert panned["card"]["top"] >= 200, panned
                assert panned["field"]["bottom"] <= 844 - 140, panned
                assert panned["scrolled"] == before, panned
                if end == "top":
                    assert clear_of(panned), panned
                    assert panned["subject"]["bottom"] <= 844 - 140, panned

            shows_panned()
            page.keyboard.insert_text("A reply long enough to wrap. " * 14)
            shows_panned()
            page.keyboard.press("End")
            page.evaluate("window.__cover(340)")
            rendered(page)
            typing = page.evaluate(PHONE_THREAD, at)
            assert (typing["end"], typing["scrolled"]) == (end, before), typing
            assert typing["card"]["top"] >= 0, typing
            assert typing["field"]["bottom"] <= 844 - 340, typing
            page.evaluate("(by) => scrollBy(0, by)", -300 if y is None else 300)
            rendered(page)
            assert page.evaluate(PHONE_THREAD, at)["end"] == end

            # However long the draft, Close stands clear of it for the tap.
            page.locator(".lf-fp-head .lf-fp-close").tap()
            page.evaluate("window.__cover(0)")
            panel_settled(page, open=False)
            row = page.evaluate(PHONE_THREAD, at)
            assert row["card"]["bottom"] == 844 - 14, row
            page.evaluate("scrollTo(0, 0)")


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_phone_s_thread_opened_from_another_stands_for_its_own_subject(
    request, serve, engine
):
    """Resolve into the next thread leaves the page where it is, and a thread picked from
    the list brings its subject into view clear of it, even where the page ends."""
    url = serve(LONG_PAGE)
    phone_threads(serve.page_dir, "p0", "p6", "p30", "p59")
    page = on_phone(request, engine, url)
    open_on_phone(page, "p0")

    def stands_for(at, end):
        expect(opening(page)).to_have_text(f"About {at}")
        panel_settled(page, view="thread")
        stands = page.evaluate(PHONE_THREAD, at)
        assert stands["end"] == end and clear_of(stands), stands
        return stands

    for at in ("p6", "p30"):
        with sending(page, "the resolution"):
            page.locator(".lf-fp-head .lf-resolve").tap()
        assert stands_for(at, "top")["scrolled"] == 0
    undo(page)
    assert stands_for("p6", "top")["scrolled"] == 0
    for at, end in (("p59", "top"), ("p30", "foot"), ("p59", "top")):
        page.locator(".lf-fp-head .lf-fp-back").tap()
        panel_settled(page, view="threads")
        page.locator(".lf-fp-thread", has_text=f"About {at}").tap()
        subject = stands_for(at, end)["subject"]
        assert 0 <= subject["top"] and subject["bottom"] <= 844, subject


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_phone_s_thread_keeps_its_end_through_its_messages(request, serve, engine):
    """A thread at the window's top stays there as its reply grows line by line, is sent
    and is answered, and as the phone turns, with the words being typed in view and the
    page where it was."""
    url = serve(LONG_PAGE)
    phone_threads(serve.page_dir, "p59")
    page = on_phone(request, engine, url)
    page.evaluate("scrollTo(0, 99999)")
    rendered(page)
    open_on_phone(page, "p59")
    before = page.evaluate(PHONE_THREAD, "p59")
    field(page).tap()

    def holds():
        rendered(page)
        stands = page.evaluate(PHONE_THREAD, "p59")
        assert (stands["end"], stands["scrolled"]) == ("top", before["scrolled"]), (
            stands
        )
        assert stands["field"]["bottom"] <= stands["card"]["bottom"], stands
        assert clear_of(stands), stands

    for _ in range(3):
        page.keyboard.type("Another line of the reply, which wraps in the box. ")
        holds()
    with sending(page, "the reply"):
        page.locator(".lf-fp-field .lf-compose-submit").tap()
    panel_settled(page, view="thread")
    holds()
    root = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    agent_said(serve.page_dir, root, "And the answer. " * 20)
    told(page)
    panel_settled(page, view="thread")
    holds()
    field(page).tap()
    page.keyboard.type("Turned")
    # Wider than 40rem, the thread moves to a card beside its words instead.
    page.set_viewport_size({"width": 568, "height": 320})
    rendered(page)
    turned = page.evaluate(PHONE_THREAD, "p59")
    assert turned["end"] == "top", turned
    assert turned["field"]["bottom"] <= 320, turned


def test_on_a_phone_held_news_gives_way_before_close(browser, serve):
    """On a narrow phone a thread's head line holds its way back, Show on page, Resolve
    and Close beside its name. The name gives way first, and held news arriving there
    says its one count whole without pushing Close past the panel's edge."""
    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir,
        "Which jobs should start first once the export and the reconciler have landed?",
        {"element": "p0"},
        author="agent",
    )
    context = browser.new_context(
        viewport={"width": 300, "height": 700}, has_touch=True
    )
    page = open_page(browser, url, context=context)
    open_threads(page)
    page.locator(".lf-fp-thread", has_text="Which jobs should start first").click()
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_have_count(1)
    expect(page.locator(".lf-fp-head .lf-fp-on-page")).to_be_visible()
    # A tap enters the reply, as a user's finger does, and moves the reply's word from
    # the line's end to its start.
    field(page).tap()
    write(field(page), "I think the export")
    for text in ("The export first.", "Then the reconciler."):
        agent_said(serve.page_dir, root, text)
    told(page)
    notice = page.locator(".lf-fp-head .lf-thread-news")
    expect(notice).to_be_visible()
    settled(page)
    head = page.locator(".lf-fp-head")
    assert head.evaluate("h => h.scrollWidth <= h.clientWidth"), head.evaluate(
        "h => [h.scrollWidth, h.clientWidth]"
    )
    card = page.locator(".lf-fp-card").bounding_box()
    close = page.locator(".lf-fp-head .lf-fp-close").bounding_box()
    assert close["x"] + close["width"] <= card["x"] + card["width"], (close, card)
    # The notice reads its count whole; it is never cut mid-word.
    expect(notice).to_have_text("2 new")
    assert notice.evaluate(
        "node => node.firstElementChild.scrollWidth <= node.firstElementChild.clientWidth + 1"
    )


@pytest.mark.parametrize("width", [260, 402])
def test_on_a_phone_a_thread_s_presses_take_a_line_beside_next_unread(
    browser, serve, width
):
    """On a phone, a thread's head stays on one line whenever its presses fit beside ‹
    (402 px), expanding the title into Next unread's collapsed space without moving the
    presses once read; where the presses alone exceed the line beside ‹ (260 px), they
    wrap together under the name, unobstructed above the transcript."""
    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir,
        "Which jobs should start first once the export has landed?",
        {"element": "p0"},
        author="agent",
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "thread_title",
            "author": "agent",
            "agent": "Claude",
            "thread": root,
            "title": "Reasons for adding and reverting",
        },
    )
    agent_said(
        serve.page_dir, root, "The export first. " + "The reports read it. " * 120
    )
    context = browser.new_context(
        viewport={"width": width, "height": 700}, has_touch=True
    )
    page = open_page(browser, url, context=context)
    open_threads(page)
    page.locator(".lf-fp-thread", has_text="Reasons for adding and reverting").click()
    unread = page.locator(".lf-fp-head .lf-next-unread")
    expect(unread).to_be_visible()
    expect(page.locator(".lf-fp-head .lf-fp-on-page")).to_be_visible()
    settled(page)
    head = page.locator(".lf-fp-head")
    # Nothing in the head stands past its edge, read from the boxes: where a press
    # reaches into the head's end padding, as Linux's wider system font makes the row at
    # 260 px, Firefox's scroll width adds that padding after it and Chromium's stops at
    # the padding's edge.
    past = head.evaluate(
        """h => [...h.querySelectorAll("*")]
          .filter((n) => n.getBoundingClientRect().right > h.getBoundingClientRect().right)
          .map((n) => n.getAttribute("class") ?? n.tagName)"""
    )
    assert past == [], past
    card = page.locator(".lf-fp-card").bounding_box()
    selectors = (
        ".lf-fp-back",
        ".lf-next-unread",
        ".lf-fp-on-page",
        ".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)",
        ".lf-fp-close",
    )
    back, *presses = (
        page.locator(f".lf-fp-head {s}").bounding_box() for s in selectors
    )
    for box in (back, *presses):
        assert (
            card["x"] <= box["x"]
            and box["x"] + box["width"] <= card["x"] + card["width"]
        ), (box, card)
    middles = [box["y"] + box["height"] / 2 for box in presses]
    assert max(middles) - min(middles) < 1, presses
    assert [box["x"] for box in presses] == sorted(box["x"] for box in presses)
    stage = page.locator(".lf-fp-stage").bounding_box()
    head_box = head.bounding_box()
    assert stage["y"] >= head_box["y"] + head_box["height"] - 0.5, (head_box, stage)
    assert stage["y"] >= presses[-1]["y"] + presses[-1]["height"] - 0.5, (
        presses[-1],
        stage,
    )
    assert page.evaluate(
        """() => {
          const close = document.querySelector('.lf-fp-head .lf-fp-close');
          const r = close.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return hit !== null && close.contains(hit);
        }"""
    )
    for icon in (back, *presses[1:]):
        assert icon["width"] == pytest.approx(34, abs=0.5), icon
    if width == 260:
        assert presses[0]["y"] >= back["y"] + back["height"] - 1, (back, presses)
        return
    back_mid = back["y"] + back["height"] / 2
    assert abs(middles[0] - back_mid) < 1, (back, presses)
    title = page.locator(".lf-fp-head .lf-fp-title")
    before_w = title.evaluate("el => el.clientWidth")
    view = page.locator(panel_view("thread"))
    with sending(page, "the reply read"):
        while not view.evaluate(
            "v => v.scrollTop + v.clientHeight >= v.scrollHeight - 1"
        ):
            view.evaluate("v => { v.scrollTop += 160; }")
            page.evaluate(
                "() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))"
            )
    expect(unread).to_be_hidden()
    settled(page)
    assert unread.evaluate("el => getComputedStyle(el).display") == "none"
    after_w = title.evaluate("el => el.clientWidth")
    after_clipped = title.evaluate("el => el.scrollWidth > el.clientWidth")
    assert after_w >= 180 and after_w > before_w, (before_w, after_w)
    assert after_w - before_w >= 100 or not after_clipped, (
        before_w,
        after_w,
        after_clipped,
    )
    for sel, before_box in zip(selectors, (back, *presses), strict=True):
        if sel == ".lf-next-unread":
            continue
        after_box = page.locator(f".lf-fp-head {sel}").bounding_box()
        assert abs(after_box["x"] - before_box["x"]) < 0.5, (sel, before_box, after_box)
        assert abs(after_box["y"] - before_box["y"]) < 0.5, (sel, before_box, after_box)


def test_on_a_phone_turning_on_s_tabs_moves_nothing(browser, serve, subtests):
    """On a phone the On view's four tabs keep their words whole and their horizontal
    padding symmetric, sharing one line with Close at every width and scrolling sideways
    rather than sending Close to a line of its own. Turning between tabs keeps each tab's
    size and vertical position (and its offset inside the strip) fixed, brings a clipped
    tab into view, keeps the aux controls unobstructed, and leaves Close stationary."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, url, context=context)
    page.locator(".lf-fp-leaf").tap()
    strip = page.locator(".lf-fp-controls .lf-fp-filters")
    close = page.locator(".lf-fp-controls .lf-fp-close")
    tabs = """() => {
      const strip = document.querySelector('.lf-fp-controls .lf-fp-filters');
      return [...strip.querySelectorAll('button')].map((el) => {
        const r = el.getBoundingClientRect();
        return [Math.round((r.x + strip.scrollLeft) * 10) / 10, r.y, r.width];
      });
    }"""
    for width in (420, 360):
        with subtests.test(width=width):
            page.set_viewport_size({"width": width, "height": 844})
            stood = closed = None
            for tab, view in (
                ("Menu", "menu"),
                ("On Me", "on-list"),
                ("On Claude", "on-list"),
                ("Threads", "threads"),
                ("Menu", "menu"),
            ):
                panel_tab(page, tab).tap()
                panel_settled(page, view=view)
                # A tapped button stays `:active` for a moment after the tap, scaled
                # by its press feedback; that is not the tab moving, so read once the
                # press lets go.
                page.wait_for_function(
                    "() => !document.querySelector('.lf-fp-controls :active')"
                )
                if width == 420:
                    assert strip.evaluate("el => el.scrollWidth <= el.clientWidth"), tab
                else:
                    assert strip.evaluate("el => el.scrollWidth > el.clientWidth"), tab
                insets = strip.evaluate(
                    """s => [...s.querySelectorAll('.lf-fp-tab')].map((b) => {
                      const br = b.getBoundingClientRect();
                      const wr = b.querySelector('.lf-fp-tab-words').getBoundingClientRect();
                      return [wr.left - br.left, br.right - wr.right];
                    })"""
                )
                assert all(abs(left - right) <= 0.5 for left, right in insets), insets
                now = page.evaluate(tabs)
                assert stood in (None, now), (tab, stood, now)
                stood = now
                box = close.bounding_box()
                assert box["width"] == pytest.approx(34, abs=0.5), box
                assert closed in (None, box), (tab, closed, box)
                closed = box
                line = strip.bounding_box()
                middle = box["y"] + box["height"] / 2
                assert line["y"] <= middle <= line["y"] + line["height"], (
                    f"Close left the tabs' line on {tab}",
                    line,
                    box,
                )
                active_box = panel_tab(page, tab).bounding_box()
                assert line["x"] <= active_box["x"], (tab, line, active_box)
                assert (
                    active_box["x"] + active_box["width"] <= line["x"] + line["width"]
                ), (
                    tab,
                    line,
                    active_box,
                )
            if width == 360:
                # Arrow navigation and direct tap on a clipped tab both reveal it without
                # relying on Playwright's own scroll-into-view, while the leading aux
                # control stays unobstructed beside the overflowing strip.
                expect(strip).to_have_attribute("data-lf-more-after", "")
                panel_tab(page, "Menu").focus()
                page.keyboard.press("ArrowRight")
                panel_settled(page, view="on-list")
                assert page.evaluate(
                    """() => {
                      const aux = document.querySelector('.lf-fp-controls .lf-fp-aux');
                      const first = aux.querySelector('button, .lf-fp-chooser');
                      if (!first || first.classList.contains('lf-fp-close')) return false;
                      const r = first.getBoundingClientRect();
                      const hit = document.elementFromPoint(r.x + 1, r.y + r.height / 2);
                      return hit !== null && aux.contains(hit);
                    }"""
                )
                for _ in range(2):
                    page.keyboard.press("ArrowRight")
                panel_settled(page, view="threads")
                assert strip.evaluate("el => el.scrollLeft > 0")
                line = strip.bounding_box()
                threads_box = panel_tab(page, "Threads").bounding_box()
                assert (
                    threads_box["x"] + threads_box["width"] <= line["x"] + line["width"]
                )
                expect(strip).not_to_have_attribute("data-lf-more-after", "")
                for _ in range(3):
                    page.keyboard.press("ArrowLeft")
                panel_settled(page, view="menu")
                assert strip.evaluate("el => el.scrollLeft === 0")
                # Tap the visible leading slice of clipped Threads directly (360px
                # overflows while still keeping a tappable slice visible past the
                # preceding tabs on both macOS and Linux fonts).
                threads_before = panel_tab(page, "Threads").bounding_box()
                aux_before = page.locator(".lf-fp-controls .lf-fp-aux").bounding_box()
                assert aux_before["width"] == pytest.approx(70, abs=0.5), aux_before
                assert (
                    threads_before["x"] + threads_before["width"]
                    > line["x"] + line["width"]
                )
                tap_x = min(threads_before["x"] + 8, aux_before["x"] - 8)
                assert threads_before["x"] <= tap_x < aux_before["x"], (
                    threads_before,
                    aux_before,
                )
                page.touchscreen.tap(
                    tap_x, threads_before["y"] + threads_before["height"] / 2
                )
                panel_settled(page, view="threads")
                assert strip.evaluate("el => el.scrollLeft > 0")
                threads_after = panel_tab(page, "Threads").bounding_box()
                assert (
                    threads_after["x"] + threads_after["width"]
                    <= line["x"] + line["width"]
                )


@pytest.mark.parametrize("press", ["pointer", "key"])
def test_held_news_reads_whole_among_the_thread_s_controls(browser, serve, press):
    """News arriving while the user writes in an open thread waits behind a notice on
    the view's head line, before its presses. It reads whole, and no press and nothing
    in the messages moves; no message head carries it. Pressing it, by a pointer or by
    Enter, shows what was held inside the view, which holds its height, so in no frame
    do the presses beside the notice move, and the first reply it held comes into
    sight."""
    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir,
        "Which jobs should start first once the export and the reconciler have both "
        "landed on the new cluster?",
        author="agent",
    )
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_have_count(1)
    write(field(page), "I think the export")
    settled(page)
    seats = page.evaluate(SEATS)
    reading = page.evaluate(HELD_READING)

    for text in (
        "The export job first, since the reports read it.",
        "Then the reconciler, once the export has landed.",
    ):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "parent": root,
                "revision": 1,
                "text": text,
            },
        )
    told(page)
    notice = page.locator(".lf-fp-head .lf-thread-news")
    expect(notice).to_have_text("2 new")
    expect(view.locator(".lf-msg")).to_have_count(1)
    settled(page)
    assert notice.evaluate("node => node.scrollWidth <= node.clientWidth")
    assert page.evaluate(SEATS) == seats
    assert page.evaluate(HELD_READING) == reading
    expect(view.locator(".lf-msg-head .lf-thread-news")).to_have_count(0)

    with head_held(page, ".lf-fp-head .lf-thread-news"):
        press_on(page, ".lf-fp-head .lf-thread-news", press)
        expect(view.locator(".lf-msg")).to_have_count(3)
        expect(notice).to_be_hidden()
    assert page.evaluate(SEATS) == seats
    assert view.locator(".lf-msg", has_text="The export job first").evaluate(
        """message => {
            const seen = message.closest('.lf-fp-view').getBoundingClientRect();
            const box = message.getBoundingClientRect();
            return box.top < seen.bottom && box.bottom > seen.top;
        }"""
    )
    expect(field(page)).to_have_js_property("value", "I think the export")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_key_go_to_has_no_use_for_takes_it_down_over_threads(engine, request, serve):
    """Every key is Go-to's while it stands, so ↓ on a row of Threads, which Go-to has
    no use for, takes Go-to down and walks no row; the next ↓ walks to the next row."""
    page = floating(request.getfixturevalue(engine), serve(LONG_PAGE, comments=3))
    open_threads(page)
    rows = page.locator(panel_view("threads")).locator(".lf-fp-thread")
    expect(rows).to_have_count(3)
    rows.first.focus()
    body = page.locator("body")
    page.keyboard.press("g")
    expect(body).to_have_attribute("data-lf-go-to-active", "")
    page.keyboard.press("ArrowDown")
    expect(body).not_to_have_attribute("data-lf-go-to-active", "")
    rendered(page)
    expect(rows.first).to_be_focused()
    page.keyboard.press("ArrowDown")
    expect(rows.nth(1)).to_be_focused()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_down_on_a_row_of_threads_walks_it_and_a_deck_never_hears_it(
    engine, request, serve
):
    """A slide deck's shortcut code on the document turns its slide on ↓, and prevents
    it, whether or not Leaf has answered the key. On a row of Threads, ↓ is Leaf's: it
    walks to the next row, and the deck never hears it."""
    page = floating(
        request.getfixturevalue(engine), serve(with_deck_keys(LONG_PAGE), comments=3)
    )
    open_threads(page)
    rows = page.locator(panel_view("threads")).locator(".lf-fp-thread")
    expect(rows).to_have_count(3)
    rows.first.focus()
    page.evaluate("() => { window.deckHeard = []; }")
    page.keyboard.press("ArrowDown")
    expect(rows.nth(1)).to_be_focused()
    assert page.evaluate("() => window.deckHeard") == []


def test_a_long_status_leaves_each_thread_its_name_on_a_phone(browser, serve):
    """Where one thread's task is on hold for a reason a sentence long, every row of
    Threads still shows its thread's name in at least a third of the phone's width."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough for the export?")
    held = panel_comment(
        serve.page_dir, "Delete the branch a week after the merge", author="agent"
    )
    task = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "task",
            "author": "agent",
            "agent": "Claude",
            "subject": {"kind": "thread", "id": held},
            "title": "Delete the branch",
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "task_status",
            "author": "agent",
            "agent": "Claude",
            "item": task["id"],
            "state": "on_hold",
            "waiting_on": "the merge, then a week with nothing branched from it",
        },
    )
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(browser, url, context=context)
    open_threads(page)
    rows = page.locator(panel_view("threads")).locator(".lf-fp-thread")
    expect(rows).to_have_count(2)
    expect(rows.filter(has_text="Waiting on the merge")).to_have_count(1)
    settled(page)
    boxes = rows.evaluate_all(
        """rows => rows.map((row) => {
          const name = row.querySelector('.lf-row-main').getBoundingClientRect();
          const end = row.querySelector('.lf-row-end').getBoundingClientRect();
          return {name: name.width, clear: end.left - name.right};
        })"""
    )
    assert all(box["name"] > 130 and box["clear"] >= 0 for box in boxes), boxes


def test_threads_is_as_tall_as_the_threads_it_shows(browser, serve):
    """Threads takes the height of what it lists, three open threads and a resolved
    fourth under Resolved, so no blank row stands under the last. Resolved stands
    folded to its heading and count, a row the arrows reach and Enter unfolds."""
    url = serve(LONG_PAGE, comments=3)
    settled_thread = panel_comment(serve.page_dir, "Is the window long enough?")
    append_carried_log_record(
        serve.page_dir, {"kind": "resolve", "author": "user", "thread": settled_thread}
    )
    page = floating(browser, url)
    open_threads(page)
    inventory = page.locator(panel_view("threads"))
    open_rows = inventory.locator(".lf-fp-thread:not([data-lf-resolved])")
    expect(open_rows).to_have_count(3)
    heading = inventory.locator(".lf-fp-settled")
    expect(heading).to_have_attribute("aria-expanded", "false")
    expect(heading).to_have_text(re.compile(r"^\s*Resolved\s*1\s*$"))
    expect(inventory.locator(".lf-fp-thread[data-lf-resolved]")).to_have_count(0)
    open_rows.last.focus()
    page.keyboard.press("ArrowDown")
    expect(heading).to_be_focused()
    page.keyboard.press("Enter")
    expect(heading).to_have_attribute("aria-expanded", "true")
    expect(show_resolved(page)).to_have_count(1)
    settled(page)
    below, row = inventory.evaluate(
        """view => {
          const last = [...view.querySelectorAll('.lf-fp-thread')].at(-1).getBoundingClientRect();
          return [view.getBoundingClientRect().bottom - last.bottom, last.height];
        }"""
    )
    assert below < row, f"{below:.0f}px stand empty under the last thread"


def test_copy_link_is_one_press_in_the_leaf_s_menu(browser, serve):
    """The page's link is copied from a row of the Leaf menu itself, in one press that
    puts the menu away and says in the field that the link was copied; its hover name
    says what the link grants. The rows that copy which Leaf or session runs the page
    stand in About this page alone, so the menu stays short."""
    page = floating(browser, serve(LONG_PAGE))
    allow_clipboard(page.context)
    menu = panel_menu(page)
    row = menu.locator('.lf-fp-item[data-lf-row="share"]')
    expect(row).to_have_text("Copy link")
    assert preview_parts(row)[-1].startswith("Grants access")
    expect(menu.locator('.lf-fp-item[data-lf-row="inspection"]')).to_have_count(1)
    expect(menu.locator('.lf-fp-item[data-lf-row="leaf"]')).to_have_count(0)
    row.click()
    panel_settled(page, open=False)
    expect(field(page)).to_have_attribute("placeholder", re.compile("^Link copied"))
    assert re.match(
        r"^http://.*[?&]t=", page.evaluate("navigator.clipboard.readText()")
    )


def test_a_refused_copy_leaves_the_link_to_select_in_about(browser, serve):
    """A clipboard that refuses the write leaves the user the link all the same: the
    press opens About on the link, as text they can select. The failure remains in Errors when the reader
    leaves About."""
    refuses = (
        "Clipboard.prototype.writeText = () => Promise.reject(new Error('refused'));"
    )
    page = open_page(browser, serve(LONG_PAGE), init_script=refuses)
    panel_menu(page).locator('.lf-fp-item[data-lf-row="share"]').click()
    about = page.get_by_role("dialog", name="About this page", exact=True)
    link = about.get_by_label("Link", exact=True)
    expect(link).to_contain_text(re.compile(r"^http://.*[?&]t="))
    expect(about.get_by_role("button", name="Copy Link", exact=True)).to_be_visible()
    page.keyboard.press("Escape")
    panel_menu(page).locator('[data-lf-row="errors"]').click()
    expect(page.locator(panel_view("errors")).locator(".lf-fp-error")).to_contain_text(
        "Link not copied · select it to copy"
    )


def test_page_search_stands_with_its_controls_at_the_panel(browser, serve):
    """Page search occupies the panel's main field, with an explicit search mode.
    Its up and down arrows
    move the count beside them and leave the query's field focused, so the next letter
    still edits it, and the query stays on the panel's bottom row at every width. A press on the
    marked match selects it."""
    page = floating(browser, serve(LONG_PAGE))
    page.evaluate("""() => {
      document.addEventListener('focusin', event => {
        if (event.target.matches('input[type=search]'))
          window.searchFocusName = event.target.getAttribute('aria-label');
      });
    }""")
    page.locator("body").focus()
    page.keyboard.press("/")
    search = page.locator(".lf-page-search")
    expect(search).to_be_visible()
    expect(search.get_by_role("searchbox")).to_be_focused()
    assert page.evaluate("window.searchFocusName") == "Search page text"
    expect(page.locator('.lf-fp-exit[aria-label="Close search"]')).to_be_visible()
    box = search.bounding_box()
    row = page.locator(".lf-fp-row").bounding_box()
    assert row["y"] <= box["y"] < box["y"] + box["height"] <= row["y"] + row["height"]
    expect(field(page)).to_be_hidden()
    expect(page.locator(".lf-fp-mode")).to_have_text("Search page")

    previous = page.get_by_role("button", name="Previous match")
    following = page.get_by_role("button", name="Next match")
    expect(following).to_have_attribute("aria-disabled", "true")
    # A query that arrives with no key, as a paste or a phone's suggestion does, offers
    # the arrows as soon as it matches.
    search.get_by_role("searchbox").fill("Paragraph 1")
    count = page.locator(".lf-page-search-status")
    expect(count).to_have_text("1 of 11")
    expect(following).not_to_have_attribute("aria-disabled", "true")
    expect(page.locator(".lf-fp-leaf")).to_be_visible()
    for width in (360, 390, 540, 1280):
        page.set_viewport_size({"width": width, "height": 800})
        settled(page)
        query = search.bounding_box()
        actions = page.locator(".lf-fp-actions").bounding_box()
        assert abs(query["y"] + query["height"] - actions["y"] - actions["height"]) < 1
        close = page.locator('.lf-fp-exit[aria-label="Close search"]').bounding_box()
        assert abs(query["y"] + query["height"] - close["y"] - close["height"]) < 1
        assert search.get_by_role("searchbox").bounding_box()["width"] >= 60
    following.click()
    expect(count).to_have_text("2 of 11")
    previous.dblclick()
    expect(count).to_have_text("11 of 11")
    page.keyboard.type("0")
    expect(count).to_have_text("1 of 1")
    # A press on the marked match selects it, as Enter does, even once focus has left
    # the box; a control painted over the words keeps its own press. The press aims at
    # the words, since the mark moves to them a frame after the count changes.
    at = page.evaluate(
        """() => {
          const text = document.querySelector("#p10").firstChild;
          const words = document.createRange();
          words.setStart(text, 0);
          words.setEnd(text, "Paragraph 10".length);
          const box = words.getBoundingClientRect();
          return [box.x + box.width / 2, box.y + box.height / 2];
        }"""
    )
    page.evaluate(
        """([x, y]) => {
          const cover = Object.assign(document.createElement("button"), { id: "cover" });
          Object.assign(cover.style, {
            position: "fixed", left: `${x - 4}px`, top: `${y - 4}px`, width: "8px",
            height: "8px",
          });
          cover.addEventListener("click", () => cover.toggleAttribute("data-pressed"));
          document.body.append(cover);
        }""",
        at,
    )
    page.mouse.click(*at)
    expect(page.locator("#cover")).to_have_attribute("data-pressed", "")
    expect(search).to_be_visible()
    page.locator("#cover").evaluate("el => el.remove()")
    page.mouse.click(*at)
    expect(search).to_be_hidden()
    assert page.evaluate("getSelection().toString()") == "Paragraph 10"


@pytest.mark.parametrize("touch", [False, True])
def test_whatever_the_field_holds_the_row_keeps_its_line(browser, serve, touch):
    """Page search, Threads' search and a thread's reply take turns with the page's
    comment field in one seat, so each stands in the one line the theme reserves for
    the row rather than sizing it. A page search box that brought its vendor's own
    control height would stand the row taller than the comment field it replaced."""
    url = serve(AGENDA_PAGE)
    agenda_threads(serve.page_dir)
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, has_touch=touch
    )
    page = open_page(browser, url, context=context)
    row = page.locator(".lf-fp-row")
    line = page.evaluate("""() => {
      const room = document.createElement('div');
      room.style.height = 'var(--lf-floating-row)';
      document.body.append(room);
      const line = room.getBoundingClientRect().height;
      room.remove();
      return line;
    }""")
    heights = {"rest": row.bounding_box()["height"]}

    page.locator("body").focus()
    page.keyboard.press("/")
    expect(page.locator(".lf-page-search")).to_be_visible()
    shared = page.get_by_role("searchbox", name="Search page text")
    shared.fill("two words ")
    expect(page.locator(".lf-page-search-status")).to_have_attribute(
        "aria-label", "No matches"
    )
    expect(shared).to_have_value("two words ")
    search_field = shared.element_handle()
    heights["page search"] = row.bounding_box()["height"]
    page.keyboard.press("Escape")
    expect(page.locator(".lf-page-search")).to_be_hidden()

    threads_in_panel.choose(page)
    rows = threads_rows(page)
    page.get_by_role("button", name="Find a thread or message").click()
    expect(page.locator("input.lf-fp-search")).to_be_visible()
    thread_search = page.get_by_role("combobox", name="Search threads")
    expect(thread_search).to_have_value("")
    assert thread_search.evaluate("(node, shared) => node === shared", search_field)
    heights["threads search"] = row.bounding_box()["height"]
    page.keyboard.press("Escape")
    expect(page.locator("input.lf-fp-search")).to_be_hidden()

    rows.first.click()
    expect(page.locator(panel_view("thread"))).to_be_visible()
    expect(field(page)).to_be_visible()
    heights["thread reply"] = row.bounding_box()["height"]
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-fp-view")).to_have_count(0)
    heights["rest again"] = row.bounding_box()["height"]

    assert all(h == pytest.approx(line, abs=0.5) for h in heights.values()), (
        line,
        heights,
    )


@pytest.mark.parametrize(
    "destination, opening", [("page", "menu"), ("reply", "keyboard")]
)
def test_search_keeps_the_unfinished_comment_and_its_caret(
    browser, serve, destination, opening
):
    """Searching borrows the field's seat, never the comment's words or Send action.
    Returning keeps the same editor, insertion point and undo history for page comments
    and replies.
    """
    url = serve(LONG_PAGE)
    if destination == "reply":
        panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    if destination == "reply":
        page.keyboard.press("t")
    draft = "Keep this unfinished thought"
    write(field(page), draft)
    page.keyboard.press("Home")
    page.keyboard.press("ArrowRight")
    caret = field(page).evaluate("el => el.selectionStart")
    editor = field(page).element_handle()
    sent_before = [
        e["id"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] in {"comment", "reply"}
    ]
    if opening == "keyboard":
        page.locator(panel_view("thread")).focus()
        page.keyboard.press("/")
    else:
        panel_control(page, "command:page.search.open", at="navigate").click()
    search = page.get_by_role("searchbox", name="Search page text")
    # fill() would focus it too, masking a broken handoff from the unfinished editor.
    expect(search).to_be_focused()
    search.fill("a phrase absent from the document")
    expect(page.locator(".lf-page-search-status")).to_have_attribute(
        "aria-label", "No matches"
    )
    expect(field(page)).to_be_hidden()
    expect(
        page.locator(".lf-fp-row").get_by_role("button", name="Send", exact=True)
    ).to_be_hidden()
    page.keyboard.press("Enter")
    expect(search).to_be_visible()
    if opening == "menu":
        page.get_by_role("button", name="Close search", exact=True).click()
    else:
        page.keyboard.press("Escape")
    expect(search).to_be_hidden()
    expect(field(page)).to_have_js_property("value", draft)
    assert field(page).evaluate("(el, original) => el === original", editor)
    assert field(page).evaluate("el => el.selectionStart") == caret
    # Back into the field by keyboard from wherever the close left focus, stepping back
    # through the panel's row rather than out of the document and round, which Firefox
    # re-enters past a first stop in a shadow tree.
    for _ in range(12):
        if field(page).evaluate("el => el.matches(':focus')"):
            break
        page.keyboard.press("Shift+Tab")
    expect(field(page)).to_be_focused()
    page.keyboard.type("!")
    assert field(page).evaluate("el => el.value") == draft[:caret] + "!" + draft[caret:]
    page.keyboard.press("ControlOrMeta+z")
    expect(field(page)).to_have_js_property("value", draft)
    page.keyboard.press("ControlOrMeta+z")
    expect(field(page)).to_have_js_property("value", "")
    assert [
        e["id"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] in {"comment", "reply"}
    ] == sent_before


def test_threads_grow_in_place_and_hold_news_until_asked(browser, serve):
    """Threads fits the rows it lists, growing from its top edge as the user turns to it
    from On Me, so the Threads tab just pressed and Close, among the controls at its
    foot, stay under the pointer; a thread arriving after that moves none of its rows,
    waiting behind a notice. A reply that arrives while its thread is open
    waits behind the thread's notice."""
    url = serve(LONG_PAGE, comments=3)
    root = panel_comment(serve.page_dir, "Is the window long enough?")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root,
            "revision": 1,
            "text": "Forty-eight hours covers the first cohort.",
        },
    )
    page = floating(browser, url)
    open_threads(page)
    inventory = page.locator(panel_view("threads"))
    panel_tab(page, "On Me").click()
    on_me = page.locator(panel_view("on-list"))
    expect(on_me).to_be_visible()
    settled(page)
    short = on_me.bounding_box()
    threads_tab = panel_tab(page, "Threads")
    close = page.locator(".lf-fp-close")
    before = threads_tab.bounding_box()
    closes = close.bounding_box()
    threads_tab.click()
    expect(inventory.locator(".lf-fp-thread")).to_have_count(4)
    settled(page)
    shown = inventory.bounding_box()
    assert shown["height"] > short["height"] + 40, (short, shown)
    assert shown["y"] + shown["height"] == short["y"] + short["height"]
    assert threads_tab.bounding_box() == before
    assert close.bounding_box() == closes
    rows = inventory.locator(".lf-fp-thread")
    tops = (
        "rows => rows.map(row => [row.dataset.lfKey, row.getBoundingClientRect().top])"
    )
    row_positions = rows.evaluate_all(tops)
    panel_comment(serve.page_dir, "Who watches the weekend?")
    told(page)
    joined = page.locator(".lf-fp-joined .lf-thread-news")
    expect_preview_words(joined, "1 new thread")
    settled(page)
    # The line starts on the words' edge, as the rows' marks do.
    assert page.locator(".lf-fp-joined").evaluate(
        """line => {
          const head = line.parentElement;
          return line.getBoundingClientRect().left - head.getBoundingClientRect().left
            - parseFloat(getComputedStyle(head).paddingLeft);
        }"""
    ) == pytest.approx(0, abs=0.5)
    expect(rows).to_have_count(4)
    assert rows.evaluate_all(tops) == row_positions
    assert threads_tab.bounding_box() == before
    assert close.bounding_box() == closes
    joined.click()
    expect(rows).to_have_count(5)
    expect(rows.filter(has_text="Who watches the weekend?")).to_be_visible()

    inventory.locator(".lf-fp-thread", has_text="Is the window long enough?").click()
    reader = page.locator(panel_view("thread"))
    expect(reader.locator(".lf-msg")).to_have_count(2)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root,
            "revision": 1,
            "text": "The weekend would need someone on call.",
        },
    )
    told(page)
    held = page.locator(".lf-fp-head .lf-thread-news:visible")
    expect(held).to_be_visible()
    expect(reader.locator(".lf-msg")).to_have_count(2)
    held.click()
    expect(reader.locator(".lf-msg")).to_have_count(3)


def test_threads_holds_a_row_that_joins_or_moves_behind_a_notice(browser, serve):
    """A reply reopening a resolved thread would move its row from Resolved to the head
    of the list, a reply in the oldest open thread would move its row up, and a thread
    the agent starts would join among the open rows. None moves a row the user reads:
    the reopened and replied rows keep their places, the new one waits, and a notice
    says what joined or reopened. Enter on it lets the list settle, newest first, and
    lands on the first row it named. Later news holds the rows still behind the notice.
    A tab press draws the list whole, a row it held included."""
    url = serve(LONG_PAGE, comments=3)
    root = panel_comment(serve.page_dir, "Is the opening right?", {"element": "p0"})
    append_carried_log_record(
        serve.page_dir, {"kind": "resolve", "author": "user", "thread": root}
    )
    page = floating(browser, url)
    show_resolved(page)
    rows = page.locator(panel_view("threads")).locator(".lf-fp-thread")
    returned = rows.filter(has_text="Is the opening right?")
    expect(rows).to_have_count(4)
    expect(returned).to_have_attribute("data-lf-resolved", "")
    settled(page)
    tops = (
        "rows => rows.map(row => [row.dataset.lfKey, row.getBoundingClientRect().top])"
    )
    before = rows.evaluate_all(tops)
    notice = page.locator(".lf-fp-joined .lf-thread-news")

    oldest = next(
        e["id"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "comment"
    )

    def agent_reply(parent, text):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "parent": parent,
                "revision": 1,
                "text": text,
            },
        )

    agent_reply(oldest, "The first comment still stands.")
    panel_comment(serve.page_dir, "Should the close name the rollout?", author="agent")
    agent_reply(root, "The opening undersells the retry.")
    told(page)
    expect_preview_words(notice, "1 new thread · 1 thread reopened")
    settled(page)
    assert rows.evaluate_all(tops) == before

    notice.focus()
    page.keyboard.press("Enter")
    expect(notice).to_have_count(0)
    expect(rows.locator(".lf-fp-label")).to_have_text(
        [
            "Is the opening right?",
            "Should the close name the rollout?",
            re.compile("Comment 0"),
            re.compile("Comment 2"),
            re.compile("Comment 1"),
        ]
    )
    expect(returned).to_be_focused()
    expect(page.locator(PREVIEW)).to_have_count(0)
    settled(page)
    landed = rows.evaluate_all(tops)

    append_carried_log_record(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Claude", "thread": root},
    )
    told(page)
    expect_preview_words(notice, "1 thread resolved")
    settled(page)
    assert rows.evaluate_all(tops) == landed
    page.evaluate("() => window.lfShiftsJudged()")
    expect(rows.first).to_have_text(re.compile("Is the opening right?"))
    panel_tab(page, "Threads").click()
    expect(notice).to_have_count(0)
    expect(returned).to_have_attribute("data-lf-resolved", "")
    expect(rows.last).to_have_text(re.compile("Is the opening right?"))


def test_resolved_news_unfolds_resolved_to_land_on_its_row(browser, serve):
    """A thread resolved elsewhere while Threads stands with Resolved folded keeps its
    row in place behind the notice, while the tab counts it out, and Enter on the notice unfolds Resolved, where the row now stands, and lands on
    it."""
    url = serve(LONG_PAGE, comments=2)
    settling = panel_comment(serve.page_dir, "Is the opening right?", {"element": "p0"})
    page = floating(browser, url)
    open_threads(page)
    view = page.locator(panel_view("threads"))
    heading = view.locator(".lf-fp-settled")
    row = view.locator(".lf-fp-thread", has_text="Is the opening right?")
    expect(row).to_be_visible()
    notice = page.locator(".lf-fp-joined .lf-thread-news")

    append_carried_log_record(
        serve.page_dir, {"kind": "resolve", "author": "user", "thread": settling}
    )
    told(page)
    expect_preview_words(notice, "1 thread resolved")
    expect(row).to_be_visible()
    expect(page.locator(".lf-fp-filters button", has_text="Threads")).to_have_text(
        "Threads 2"
    )

    notice.focus()
    page.keyboard.press("Enter")
    expect(notice).to_have_count(0)
    expect(heading).to_have_attribute("aria-expanded", "true")
    expect(heading).to_have_text(re.compile(r"^\s*Resolved\s*1\s*$"))
    expect(row).to_have_attribute("data-lf-resolved", "")
    expect(row).to_be_focused()


AGENDA_PAGE = titled_page(
    "agenda",
    """<h1 id="t">Workshop</h1>
<p id="agenda">The sample agenda has room for one more topic.</p>
<p id="lunch">The schedule leaves an hour at noon for lunch.</p>""",
)


def agenda_threads(page_dir):
    """Three threads in the log in the order they were started: one on the later
    passage, one on the page as a whole, then one on the earlier passage."""
    panel_comment(
        page_dir, "Is lunch provided?", {"element": "lunch", "quote": "schedule leaves"}
    )
    panel_comment(page_dir, "Who signs off?")
    panel_comment(
        page_dir, "Kickoff length", {"element": "agenda", "quote": "one more topic"}
    )


def threads_rows(page):
    open_threads(page)
    return page.locator(f"{panel_view('threads')} .lf-fp-thread")


LIT = "() => [...(CSS.highlights.get('lf-mark-lit') ?? [])].map(String)"
MARKED_ROW = re.compile(r"\blf-mark-hover\b")


def test_a_thread_s_row_and_its_passage_light_each_other(browser, serve):
    """Threads lists its rows newest first rather than in the page's order `t` walks:
    the thread started last, on the earlier passage, leads, and the one started first,
    on the later passage, ends the list. The pointer on a thread's row lights the words
    it is about, as the pointer on those words does, and the pointer on those words, or
    on their margin entry, marks the row. The margin entry lights the words as the row
    does, rather than tracing their block, and the keys on either handle light them as
    the pointer does. The pointer moves nothing and takes no focus."""
    url = serve(AGENDA_PAGE)
    agenda_threads(serve.page_dir)
    page = floating(browser, url)
    rows = threads_rows(page)
    expect(rows.locator(".lf-fp-label")).to_have_text(
        ["Kickoff length", "Who signs off?", "Is lunch provided?"]
    )
    kickoff = rows.filter(has_text="Kickoff length")
    lunch = rows.filter(has_text="Is lunch provided?")
    expect(lunch).to_be_visible()
    settled(page)
    page.evaluate("() => { window.focusBefore = document.activeElement; }")
    boxes = "() => [...document.querySelectorAll('.lf-fp-thread, main p')].map(n => JSON.stringify(n.getBoundingClientRect()))"
    before = page.evaluate(boxes)

    kickoff.hover()
    page.wait_for_function(f"() => ({LIT})().join() === 'one more topic'")
    expect(kickoff).to_have_class(MARKED_ROW)

    words = page.evaluate(
        """() => {
          const range = [...CSS.highlights.get('lf-mark')]
            .find((candidate) => String(candidate) === 'schedule leaves');
          const box = range.getClientRects()[0];
          return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        }"""
    )
    page.mouse.move(words["x"], words["y"])
    expect(lunch).to_have_class(MARKED_ROW)
    expect(kickoff).not_to_have_class(MARKED_ROW)
    page.wait_for_function(f"() => ({LIT})().join() === 'schedule leaves'")

    entry = page.evaluate(
        """() => {
          const passage = document.getElementById('agenda').getBoundingClientRect();
          const entry = [...document.querySelectorAll('.lf-margin-entry')]
            .map((node) => node.getBoundingClientRect())
            .find((box) => box.width && box.top < passage.bottom && box.bottom > passage.top);
          return { x: entry.left + entry.width / 2, y: entry.top + entry.height / 2 };
        }"""
    )
    page.mouse.move(entry["x"], entry["y"])
    expect(kickoff).to_have_class(MARKED_ROW)
    expect(lunch).not_to_have_class(MARKED_ROW)
    page.wait_for_function(f"() => ({LIT})().join() === 'one more topic'")
    expect(page.locator("#agenda")).not_to_have_attribute("data-lf-traced", "")

    page.mouse.move(2, 2)
    expect(rows.and_(page.locator(".lf-mark-hover"))).to_have_count(0)
    page.wait_for_function(f"() => !({LIT})().length")
    assert page.evaluate(boxes) == before
    assert page.evaluate("() => document.activeElement === window.focusBefore")

    # The keys light a thread from either handle as the pointer does: its margin entry
    # and its row in Threads.
    marker = page.locator('[data-lf-margin-for="agenda"] .lf-margin-marker')
    marker.focus()
    page.wait_for_function(f"() => ({LIT})().join() === 'one more topic'")
    expect(kickoff).to_have_class(MARKED_ROW)
    expect(page.locator("#agenda")).not_to_have_attribute("data-lf-traced", "")
    rows.nth(1).focus()
    page.keyboard.press("ArrowDown")
    expect(lunch).to_be_focused()
    page.wait_for_function(f"() => ({LIT})().join() === 'schedule leaves'")

    # Whichever turned to a thread last, the pointer or the keys, lights it: a pointer
    # resting on the margin entry gives way to the keys moving on through Threads.
    marker.hover()
    page.wait_for_function(f"() => ({LIT})().join() === 'one more topic'")
    page.keyboard.press("ArrowUp")
    expect(rows.nth(1)).to_be_focused()
    page.wait_for_function(f"() => !({LIT})().length")
    page.keyboard.press("ArrowDown")
    expect(lunch).to_be_focused()
    page.wait_for_function(f"() => ({LIT})().join() === 'schedule leaves'")


def test_threads_search_finds_a_thread_by_the_words_it_quotes(browser, serve):
    """Searching Threads finds a thread by the words it is about as well as by its
    name and messages: words only the passage holds find the thread on it. The search
    press stays under the pointer as the list's Close waits for the search's ✕."""
    url = serve(AGENDA_PAGE)
    agenda_threads(serve.page_dir)
    page = floating(browser, url)
    write(field(page), "Keep my page comment")
    editor = field(page).element_handle()
    rows = threads_rows(page)
    expect(rows).to_have_count(3)
    find = page.get_by_role("button", name="Find a thread or message")
    settled(page)
    stood = find.bounding_box()
    find.click()
    expect(page.locator(".lf-fp-mode")).to_have_text("Search threads")
    expect(page.locator(".lf-fp-controls .lf-fp-close")).to_be_hidden()
    settled(page)
    assert find.bounding_box() == stood
    expect(field(page)).to_be_hidden()
    page.locator("input.lf-fp-search").fill("schedule leaves")
    expect(rows.locator(".lf-fp-label")).to_have_text(["Is lunch provided?"])
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(field(page)).to_have_js_property("value", "Keep my page comment")
    assert field(page).evaluate("(el, original) => el === original", editor)


def test_threads_search_reads_rendered_messages_and_summaries(browser, serve):
    """Words in formatted prose, embedded questions and a summary find the thread
    that shows them, even before the reader opens it."""
    from browser.threads import summarize_thread

    url = serve(AGENDA_PAGE)
    root = panel_comment(serve.page_dir, "Where should we meet?")
    reply = thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "The **room** photo.\n\n"
        '<lf-group id="crop" label="Should I reshoot it wider?">\n<h3 id="crop-h">Should I reshoot it wider?</h3>'
        '<lf-options id="crop-pick"><lf-option id="crop-wider">Wider</lf-option>'
        '<lf-option id="crop-same">As it is</lf-option></lf-options></lf-group>',
    )
    summarize_thread(serve.page_dir, root, reply["id"], "A **wider** view would help.")
    page = floating(browser, url)
    rows = threads_rows(page)
    page.get_by_role("button", name="Find a thread or message").click()
    search = page.locator("input.lf-fp-search")
    for words in ("room photo", "reshoot", "wider view"):
        search.fill(words)
        expect(rows.locator(".lf-fp-label")).to_have_text(["Where should we meet?"])
    rows.click()
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-summary-text")).to_have_text("A wider view would help.")
    expect(view.locator("#crop h3")).to_have_text("Should I reshoot it wider?")


# Records each value the page writes into one field, as `field.lfValueWrites`.
WATCH_VALUE_WRITES = """field => {
  const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  field.lfValueWrites = [];
  Object.defineProperty(field, "value", {
    configurable: true,
    get() { return own.get.call(this); },
    set(value) { this.lfValueWrites.push(value); own.set.call(this, value); },
  });
}"""


def test_keys_in_threads_act_on_threads(browser, serve):
    """Go to Threads lands on its list's first row, where `/` finds threads and d and u
    page the list rather than the page under it."""
    url = serve(AGENDA_PAGE)
    agenda_threads(serve.page_dir)
    for n in range(12):
        panel_comment(serve.page_dir, f"Question {n} about the room")
    page = floating(browser, url)
    resized(page, 1440, 500)
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    view = page.locator(panel_view("threads"))
    rows = view.locator(".lf-fp-thread")
    expect(rows.first).to_be_focused()
    assert view.evaluate("box => box.scrollHeight > box.clientHeight")
    document = "() => document.scrollingElement.scrollTop"
    before = page.evaluate(document)
    page.keyboard.press("d")
    page.wait_for_function("box => box.scrollTop > 0", arg=view.element_handle())
    page.keyboard.press("u")
    page.wait_for_function("box => box.scrollTop === 0", arg=view.element_handle())
    assert page.evaluate(document) == before

    search = page.get_by_role("combobox", name="Search threads")
    page.keyboard.press("/")
    expect(search).to_be_focused()
    expect(page.locator(".lf-page-search")).to_be_hidden()
    page.keyboard.type("about the room")
    expect(rows).to_have_count(12)
    # Focus stays in the combobox while typing and arrowing; typing auto-highlights the
    # first match, ArrowDown/ArrowUp cycle (wrapping to the bottom row directly above
    # the search box and scrolling it into view), and typing refines the query live.
    expect(search).to_be_focused()
    expect(rows.first).to_have_attribute("aria-selected", "true")
    page.keyboard.press("ArrowDown")
    expect(search).to_be_focused()
    expect(rows.nth(1)).to_have_attribute("aria-selected", "true")
    page.keyboard.press("ArrowUp")
    expect(rows.first).to_have_attribute("aria-selected", "true")
    page.keyboard.press("ArrowUp")
    expect(search).to_be_focused()
    expect(rows.last).to_have_attribute("aria-selected", "true")
    expect(rows.last).to_be_in_viewport()
    page.keyboard.press("ArrowDown")
    expect(rows.first).to_have_attribute("aria-selected", "true")
    # Typing while a stepped row is highlighted refines live without leaving the input.
    # The page writes nothing into the field while the user types: a write of the words
    # from before a keystroke takes its letter off the screen for any frame painted
    # before the next write.
    page.keyboard.press("ArrowDown")
    expect(rows.nth(1)).to_have_attribute("aria-selected", "true")
    search.evaluate(WATCH_VALUE_WRITES)
    page.keyboard.type("s")
    expect(search).to_have_value("about the rooms")
    expect(rows).to_have_count(0)
    page.keyboard.press("Backspace")
    expect(rows).to_have_count(12)
    expect(rows.first).to_have_attribute("aria-selected", "true")
    assert search.evaluate("field => field.lfValueWrites") == []
    page.keyboard.press("Escape")
    expect(search).to_have_value("")
    expect(rows).to_have_count(15)
    expect(view.locator("[aria-selected='true']")).to_have_count(0)
    expect(view.locator(".lf-fp-thread:not([tabindex='-1'])")).to_have_count(0)
    # Escape on empty Threads search closes search and restores browsing in Threads.
    page.keyboard.press("Escape")
    expect(search).to_be_hidden()
    expect(view).to_be_focused()
    expect(view.locator(".lf-fp-thread[tabindex='0']")).to_have_count(1)
    # Enter opens whichever matching thread is currently highlighted (here, its card on
    # the page for an anchored passage).
    page.keyboard.press("/")
    expect(search).to_be_focused()
    page.keyboard.type("schedule leaves")
    expect(rows.locator(".lf-fp-label")).to_have_text(["Is lunch provided?"])
    expect(rows.first).to_have_attribute("aria-selected", "true")
    page.keyboard.press("Enter")
    expect(page.locator(".lf-margin-preview")).to_contain_text("Is lunch provided?")


def test_escape_from_threads_search_returns_to_threads(browser, serve):
    """Escape in Threads' search clears its words, then, with the box empty, closes the
    search and leaves the user in Threads, as a find box returns to its panel, where it
    put Threads away; the next Escape closes Threads."""
    url = serve(AGENDA_PAGE)
    agenda_threads(serve.page_dir)
    page = floating(browser, url)
    rows = threads_rows(page)
    view = page.locator(panel_view("threads"))
    search = page.locator("input.lf-fp-search")
    page.get_by_role("button", name="Find a thread or message").click()
    search.fill("schedule leaves")
    expect(rows).to_have_count(1)
    page.keyboard.press("Escape")
    expect(search).to_have_value("")
    expect(rows).to_have_count(3)
    page.keyboard.press("Escape")
    expect(search).to_be_hidden()
    expect(view).to_be_focused()
    page.keyboard.press("Escape")
    expect(view).to_have_count(0)


THREAD_FIT = """() => {
  const view = document.querySelector('.lf-fp-view[data-lf-route=thread]');
  const box = view.getBoundingClientRect();
  const messages = [...view.querySelectorAll('.lf-msg')];
  return {
    height: box.height,
    scrolls: view.scrollHeight > view.clientHeight + 1,
    below: box.bottom - messages.at(-1).getBoundingClientRect().bottom,
    gap: parseFloat(getComputedStyle(view).getPropertyValue('--lf-msg-gap')),
    first: messages[0].getBoundingClientRect().top,
    panel: document.querySelector('.lf-fp-card').getBoundingClientRect().top,
    window: window.innerHeight,
  };
}"""


def test_a_thread_s_view_is_as_tall_as_its_messages(browser, serve):
    """An opened view is as tall as what it holds. A page comment opens its thread one
    message tall, and a long thread reads in most of the window's height, leaving a band
    of the page above the panel, before it scrolls."""
    url = serve(LONG_PAGE)
    long_root = panel_comment(serve.page_dir, "Walk me through the whole rollout.")
    for step in range(8):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "parent": long_root,
                "revision": 1,
                "text": f"Step {step}. "
                + "The cohort widens once the alarms hold. " * 4,
            },
        )
    page = floating(browser, url)
    write(field(page), "Could the rollback cover the weekend?")
    with sending(page, "the page comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_have_count(1)
    settled(page)
    short = page.evaluate(THREAD_FIT)
    assert not short["scrolls"]
    # Nothing stands under its message but half a message's gap over the field.
    assert short["below"] - short["gap"] / 2 < 10, short

    page.keyboard.press("Escape")
    open_threads(page)
    page.locator(".lf-fp-thread", has_text="Walk me through the whole rollout.").click()
    expect(view.locator(".lf-msg")).to_have_count(9)
    settled(page)
    long = page.evaluate(THREAD_FIT)
    assert long["height"] > 600, long
    assert long["panel"] >= long["window"] * 0.1, long


# The field's place is its words': while the caret is in it, its slot runs out to the
# panel's edges for its ring, and the words stay put (floating-panel.css).
GROWTH = """() => {
  const view = document.querySelector('.lf-fp-view[data-lf-route=thread]');
  const box = (node) => node.getBoundingClientRect();
  const msgs = [...view.querySelectorAll('.lf-msg')];
  const turn = msgs.findLast((msg) => msg.querySelector('.lf-msg-head')?.textContent.includes('Me'));
  const foot = view.querySelector('.lf-awaited');
  return {
    view: box(view).top,
    height: box(view).height,
    card: box(view.closest('.lf-fp-card')).height,
    cap: parseFloat(getComputedStyle(view.closest('.lf-fp-card')).maxHeight),
    bottom: box(view).bottom,
    field: box(document.querySelector('.lf-fp-field leaf-text')).top,
    turn: turn && [box(turn).top - box(view).top - parseFloat(getComputedStyle(view).paddingTop),
                   foot ? box(foot).top - box(turn).bottom : box(view).bottom - box(turn).bottom],
    foot: foot && box(foot).bottom,
  };
}"""


def risen(before, after, by):
    """Whether the thread's head line, its name and its presses (`SEATS`), stands moved
    `by` down the window, rising with a view that grows at its top."""

    def moved(name, seat):
        if name == "name":
            left, top = seat
            return [left, top + by]
        left, top, right, bottom = seat
        return [left, top + by, right, bottom + by]

    return all(
        (seat is None) == (after[name] is None)
        and (
            seat is None
            or all(
                abs(a - b) < 0.5
                for a, b in zip(after[name], moved(name, seat), strict=True)
            )
        )
        for name, seat in before.items()
    )


def test_new_reply_leads_to_the_reply_once_one_follows_the_work(browser, serve):
    """Work under way past the view's cap waits behind New message; the reply
    that follows it takes the press over, which then says New reply and brings the
    reply's start into sight, not the work before it."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_have_count(1)
    settled(page)

    def say(text, **kwargs):
        thread_model.post_reply(serve.page_dir, {"responds": root}, text, **kwargs)
        told(page)

    press = view.locator(".lf-new-reply")
    say("Reading the jobs, the mounts and the frost dates. " * 80, ephemeral=True)
    expect(press).to_have_text("New message")
    say("The mounts come first. " + "They need the frost to lift. " * 120)
    expect(press).to_have_text("New reply")
    press.click()
    expect(press).to_have_count(0)
    settled(page)
    reply = view.locator(".lf-msg", has_text="The mounts come first.")
    shown, box = reply.bounding_box(), view.bounding_box()
    assert box["y"] <= shown["y"] < box["y"] + box["height"] - 40, (shown, box)


def test_a_reply_that_lands_mid_carry_continues_it(browser, serve):
    """A reply that lands while the thread view still carries the work before it
    re-times that carry from where it is drawn; the watch credits the one trajectory
    from the step that began it, so the view's head and messages hold no motion of
    their own. The carry runs long, so the reply lands in it on any machine."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    page = floating(browser, url)
    page.add_style_tag(content=".lf-floating-panel { --lf-motion-box-resize: 1500ms }")
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_have_count(1)
    settled(page)
    press = view.locator(".lf-new-reply")
    for text, kwargs, says in [
        (
            "Reading the jobs, the mounts and the frost dates. " * 80,
            {"ephemeral": True},
            "New message",
        ),
        (
            "The mounts come first. " + "They need the frost to lift. " * 120,
            {},
            "New reply",
        ),
    ]:
        thread_model.post_reply(serve.page_dir, {"responds": root}, text, **kwargs)
        told(page)
        expect(press).to_have_text(says)
    settled(page)


def agent_said(page_dir, root, text, **fields):
    """One agent reply in `root`'s thread, written straight to the log."""
    return append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": root,
            "revision": 1,
            "text": text,
            **fields,
        },
    )["id"]


def test_a_thread_s_view_hides_completed_progress_as_its_card_does(browser, serve):
    """A thread's view draws its messages as the thread's card on the page does
    (records/thread/transcript.js): steps the answer ended stay hidden, and the step on the
    user's follow-up stands as one dim working message at the transcript's foot rather
    than as a reply. What anyone wrote, messages and the working message alike, reads in
    Leaf's sans rather than the page's serif."""
    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir, "Can you check that the workshop fits the afternoon?"
    )
    for step in ("the total practice time", "the break and closing discussion"):
        agent_said(serve.page_dir, root, f"Checking {step}.", ephemeral=True)
    agent_said(
        serve.page_dir,
        root,
        "The workshop fits, including a fifteen-minute break.",
        responds=root,
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": root,
            "text": "Can the closing discussion run past five?",
        },
    )
    agent_said(
        serve.page_dir,
        root,
        "Checking whether the room stays free after five.",
        ephemeral=True,
    )
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    shown = view.locator(".lf-msg:visible")
    expect(shown).to_have_count(3)
    expect(shown.nth(1)).to_contain_text("The workshop fits")
    working = view.locator(".lf-thread-working")
    expect(working).to_be_visible()
    expect(working).to_contain_text("Checking whether the room stays free after five")
    face = "(node) => getComputedStyle(node).fontFamily"
    leaf = page.locator(".lf-fp-head .lf-fp-title").evaluate(face)
    assert leaf != page.evaluate("getComputedStyle(document.body).fontFamily")
    for words in (
        shown.nth(1).locator(".lf-msg-body"),
        working.locator(".lf-thread-working-words"),
    ):
        assert words.evaluate(face) == leaf


def test_a_thread_s_view_opens_on_its_first_unread_reply(browser, serve):
    """A thread's view opens on its first unread reply, as its card does, with that
    reply's head and its New at the view's top rather than above it. A long reply
    shown only in part stays unread, so Next unread is offered; scrolling the view to
    its end shows the rest of it, and every reply then counts as read, so Next unread
    is no longer offered and leaves the line, and New leaves the reply's head without
    moving the head's words, which here say the reply waits on the user."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    agent_said(
        serve.page_dir,
        root,
        "The mounts come first. " + "The frost dates hold them. " * 150,
        responds=root,
        question=True,
    )
    agent_said(serve.page_dir, root, "Then the beds.")
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    long_reply = view.locator(".lf-msg", has_text="The mounts come first.")
    new = long_reply.locator(".lf-msg-head .lf-msg-new")
    unread = re.compile(r"(^|\s)lf-unread(\s|$)")
    expect(new).to_have_text("New")
    expect(new).to_be_in_viewport(ratio=1)
    settled(page)
    # Nothing in the view, such as its head, stands over the reply's New.
    assert new.evaluate(
        """(tag) => {
          const box = tag.getBoundingClientRect();
          return document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)
            .includes(tag);
        }"""
    )
    expect(long_reply).to_have_class(unread)
    press = page.locator(".lf-fp-head .lf-next-unread")
    expect(press).to_have_text("Next unread")
    waits = long_reply.locator(".lf-msg-leaves")
    expect(waits).to_have_text("Waiting on me")
    left = "(words) => words.getBoundingClientRect().left"
    stood_at = waits.evaluate(left)

    # Read tracking needs a reply's whole extent shown (records/thread/read.js), so the wheel
    # steps by less than the view's height and each step draws before the next.
    scroller = view.element_handle()
    view.hover()
    with sending(page, "the replies read"):
        while not view.evaluate(
            "v => v.scrollTop + v.clientHeight >= v.scrollHeight - 1"
        ):
            stood = view.evaluate("v => v.scrollTop")
            page.mouse.wheel(0, 120)
            page.wait_for_function(
                "([v, stood]) => v.scrollTop > stood", arg=[scroller, stood]
            )
            page.evaluate(
                "() => new Promise((done) =>"
                " requestAnimationFrame(() => requestAnimationFrame(done)))"
            )
    expect(long_reply).not_to_have_class(unread)
    assert waits.evaluate(left) == stood_at
    expect(view.locator(".lf-msg", has_text="Then the beds.")).not_to_have_class(unread)
    expect(press).to_be_hidden()
    expect(press).to_be_disabled()


# Where a press and the view's head, the thread's name standing on the view's top edge,
# stand once the frame after it has drawn, so the view's own reading of what the press
# grew has run.
PRESS_AND_HEAD = """(toggle) => new Promise((done) =>
  requestAnimationFrame(() => requestAnimationFrame(() => done({
    toggle: document.querySelector(toggle).getBoundingClientRect().top,
    head: document.querySelector('.lf-fp-head').getBoundingClientRect().top,
    page: scrollY,
  })))
)"""


@pytest.mark.parametrize("press", ["pointer", "key"])
def test_a_fold_pressed_in_a_thread_s_view_stays_under_the_press(browser, serve, press):
    """Opening a summary holds its toggle and the thread's head under the press,
    while earlier messages open inside the view, a key's Enter on the toggle as a
    pointer's press."""
    from browser.threads import summarize_thread

    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir, "Can you check that the workshop fits the afternoon?"
    )
    answered = agent_said(
        serve.page_dir,
        root,
        "The workshop fits, including a fifteen-minute break.",
        responds=root,
    )
    asked = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": root,
            "revision": 1,
            "text": "And the room after five?",
        },
    )["id"]
    said = agent_said(
        serve.page_dir, root, "The room stays free until seven. " * 4, responds=asked
    )
    summarize_thread(
        serve.page_dir, answered, said, "It fits, and the room is free until seven."
    )
    agent_said(serve.page_dir, root, "Booked it for the afternoon.")
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    settled(page)
    toggle = ".lf-fp-view .lf-summary-checkpoint .lf-summary-expand"
    stood = page.evaluate(PRESS_AND_HEAD, toggle)
    press_on(page, toggle, press)
    expect(page.locator(toggle)).to_have_attribute("aria-expanded", "true")
    settled(page)
    assert page.evaluate(PRESS_AND_HEAD, toggle) == pytest.approx(stood, abs=0.5)
    expect(view.locator(".lf-msg:visible")).to_have_count(5)


def test_an_answer_the_user_waits_for_grows_the_view_after_a_press_on_its_words(
    browser, serve
):
    """A press that grows nothing holds nothing: the user clicking a message's words
    while waiting for the agent's answer still sees the answer grow the view, as it
    would without the click."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    agent_said(serve.page_dir, root, "The mounts come first.", responds=root)
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    messages = view.locator(".lf-msg")
    expect(messages).to_have_count(2)
    write(field(page), "And then?")
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(messages).to_have_count(3)
    settled(page)
    messages.first.locator(".lf-msg-text").click()
    page.wait_for_timeout(200)
    settled(page)
    stood = view.bounding_box()["height"]
    agent_said(
        serve.page_dir, root, "Then the beds. " + "The frost dates hold them. " * 4
    )
    told(page)
    expect(messages).to_have_count(4)
    settled(page)
    assert view.bounding_box()["height"] > stood + 40, stood


def test_closing_a_fold_keeps_its_press_and_the_head_in_place(browser, serve):
    """Closing a fold shrinks what the view holds below its press. After the user's turn
    has let go of the height opening it held, the view holds its height again for the
    close, so Collapse and the thread's name stay where they were rather than dropping
    as the view shrinks from its top edge."""
    from browser.threads import summarize_thread

    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which jobs come first?")
    first = agent_said(
        serve.page_dir, root, "The mounts come first. " * 6, responds=root
    )
    then = agent_said(serve.page_dir, root, "Then the beds, once the frost lifts. " * 6)
    summarize_thread(serve.page_dir, first, then, "Mounts, then beds.")
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    toggle = ".lf-fp-view .lf-summary-checkpoint .lf-summary-expand"
    page.locator(toggle).click()
    expect(page.locator(toggle)).to_have_attribute("aria-expanded", "true")
    write(field(page), "And the paths?")
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(view.locator(".lf-msg", has_text="And the paths?")).to_be_visible()
    settled(page)
    view.evaluate("view => view.scrollTop = 0")
    stood = page.evaluate(PRESS_AND_HEAD, toggle)
    page.locator(toggle).click()
    expect(page.locator(toggle)).to_have_attribute("aria-expanded", "false")
    settled(page)
    assert page.evaluate(PRESS_AND_HEAD, toggle) == pytest.approx(stood, abs=0.5)


def test_a_thread_s_view_opens_on_the_summary_holding_its_first_unread_reply(
    browser, serve
):
    """A first unread reply a closed summary folds away is reached through the
    summary, so the view opens on that summary rather than past it, at the long reply
    after it."""
    from browser.threads import summarize_thread

    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which jobs come first?")
    first = agent_said(serve.page_dir, root, "The mounts come first.", responds=root)
    then = agent_said(serve.page_dir, root, "Then the beds, once the frost lifts.")
    summarize_thread(serve.page_dir, first, then, "Mounts, then beds.")
    agent_said(
        serve.page_dir, root, "That is the order. " + "The frost dates hold. " * 150
    )
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    summary = page.locator(".lf-fp-view .lf-summary-checkpoint .lf-summary-header")
    expect(summary).to_be_in_viewport(ratio=1)


@pytest.mark.parametrize("press", ["pointer", "key"])
def test_next_unread_into_a_closed_summary_stays_under_the_press(browser, serve, press):
    """Next unread reaching a reply a closed fold holds opens the fold in the view and
    lands on the reply inside it, by a pointer as by Enter. The press stands on the
    view's head line, which the view's growth would carry, and in no frame do the press
    and the head move while what opened goes on inside the view. The fold is taller
    than the view, since a fold seen whole reads the replies it folds, so the view
    stands at its cap. Back from there leaves the thread's height with the thread:
    Threads stands as tall as the one thread it lists."""
    from browser.threads import summarize_thread

    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which jobs come first?")
    first = agent_said(serve.page_dir, root, "The mounts come first.", responds=root)
    then = agent_said(serve.page_dir, root, "Then the beds, once the frost lifts.")
    summarize_thread(
        serve.page_dir, first, then, "\n\n".join(["The mounts, then the beds."] * 40)
    )
    agent_said(serve.page_dir, root, "That is the order.")
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    unread = ".lf-fp-head .lf-next-unread"
    expect(page.locator(unread)).to_be_visible()
    settled(page)
    reply = page.locator(".lf-fp-view .lf-msg", has_text="The mounts come first.")
    with head_held(page, unread):
        press_on(page, unread, press)
        expect(reply).to_be_focused()
        expect(reply).to_be_in_viewport(ratio=1)

    press_on(page, ".lf-fp-head .lf-fp-back", press)
    listed = page.locator(panel_view("threads"))
    expect(listed.locator(".lf-fp-thread")).to_have_count(1)
    settled(page)
    below, row = listed.evaluate(
        """view => {
          const row = view.querySelector('.lf-fp-thread').getBoundingClientRect();
          return [view.getBoundingClientRect().bottom - row.bottom, row.height];
        }"""
    )
    assert below < row, f"Threads stands {below:.0f}px under its row"


def test_next_unread_never_shows_for_a_reply_the_opening_reads(browser, serve):
    """Opening a thread whose one unread reply is short reads it as the view lands, so
    Next unread never shows on the view's head line, not even for the moment before
    the reply is read."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    agent_said(serve.page_dir, root, "The mounts come first.", responds=root)
    page = floating(browser, url)
    page.evaluate("""() => {
      window.nextUnreadShown = false;
      new MutationObserver(() => {
        window.nextUnreadShown ||= Boolean(
          document.querySelector('.lf-next-unread:not([data-lf-unoffered])'));
      }).observe(document, {subtree: true, childList: true, attributes: true});
    }""")
    reply = page.locator(".lf-fp-view .lf-msg", has_text="The mounts come first.")
    with sending(page, "the reply read"):
        page.locator("body").focus()
        page.keyboard.press("t")
        expect(reply).to_be_visible()
    expect(reply).not_to_have_class(re.compile(r"(^|\s)lf-unread(\s|$)"))
    round_trip(page)
    assert not page.evaluate("() => window.nextUnreadShown")
    expect(page.locator(".lf-next-unread")).to_have_count(0)


FOOT = """([parts, fromEnd]) => {
  const view = document.querySelector('.lf-fp-view');
  const part = [...view.querySelectorAll(parts)].at(-1 - fromEnd).getBoundingClientRect();
  const box = view.getBoundingClientRect();
  const press = view.querySelector('.lf-new-reply')?.getBoundingClientRect();
  return {
    below: box.bottom - part.bottom - parseFloat(getComputedStyle(view).paddingBottom),
    pad: parseFloat(getComputedStyle(view).paddingBottom),
    gap: parseFloat(getComputedStyle(view).getPropertyValue('--lf-msg-gap')),
    press: press && {over: press.top - part.bottom, under: box.bottom - press.bottom},
    said: [...document.querySelectorAll('.lf-fp-peek')]
      .filter((node) => node.checkVisibility())
      .map((node) => node.textContent),
  };
}"""


def test_an_open_view_covers_the_page_beneath_it(browser, serve):
    """The floating panel declares the one box it covers (dom/geometry.js, `declareCover`),
    and what a view open above the row covers is hidden from every reading of what the
    user sees: a paragraph in the band the view stands across reads as unseen while the
    view is open, though part of it stands beside the view, since the user sees it only
    in pieces there; and it reads whole again once the view is put away."""
    page = floating(browser, serve(LONG_PAGE, comments=12))
    open_threads(page)
    expect(page.locator(".lf-fp-thread")).to_have_count(12)
    settled(page)
    # A paragraph standing well inside the band the view stands across.
    reading = page.evaluate("""() => {
      const view = document.querySelector('.lf-fp-view').getBoundingClientRect();
      const paragraphs = [...document.querySelectorAll('main p')];
      const under = paragraphs.findIndex(p => {
        const box = p.getBoundingClientRect();
        return box.top > view.top + 20 && box.bottom < view.bottom - 20;
      });
      const box = paragraphs[under].getBoundingClientRect();
      return {view: {left: view.left, right: view.right}, under,
              box: {left: box.left, right: box.right}};
    }""")
    view, under = reading["view"], reading["box"]
    paragraph = page.locator("main p").nth(reading["under"])
    assert under["left"] < view["left"] or under["right"] > view["right"], reading
    assert render_floating_panel.seen(paragraph)["seen"] is None, reading

    page.keyboard.press("Escape")
    expect(page.locator(".lf-fp-view")).to_have_count(0)
    # The box shrinks to the row after the view goes, and stands over the paragraph
    # for the start of that motion, so the paragraph reads whole once it rests.
    panel_settled(page, open=False)
    shown = render_floating_panel.seen(paragraph)
    seen = shown["seen"]
    assert seen and seen["right"] - seen["left"] >= shown["width"] - 1, shown


def test_a_tab_into_a_popover_over_an_open_view_leaves_the_view_open(browser, serve):
    """The top layer paints over the panel, so a popover standing over an open view is
    in front of the user and the panel's cover takes none of it (dom/geometry.js,
    `covered`): a Tab's arrival there leaves the view open, as it does a stop the view
    stands clear of."""
    popover = (
        '<div id="pop" popover="manual" style="position:fixed;inset:auto 0 120px 0;'
        'margin:0 auto;width:360px"><button id="in-pop">Inside</button></div></main>'
    )
    page = floating(
        browser, serve(LONG_PAGE.replace("</main>", popover, 1), comments=12)
    )
    open_threads(page)
    expect(page.locator(".lf-fp-thread")).to_have_count(12)
    settled(page)
    button = page.locator("#in-pop")
    over = page.evaluate("""() => {
      document.querySelector('#pop').showPopover();
      const view = document.querySelector('.lf-fp-view').getBoundingClientRect();
      const box = document.querySelector('#in-pop').getBoundingClientRect();
      return {over: box.top < view.bottom && box.bottom > view.top
                && box.left < view.right && box.right > view.left};
    }""")
    shown = render_floating_panel.arrive_and_see(button)
    seen = shown["seen"]
    assert over["over"], over
    assert seen and seen["bottom"] - seen["top"] >= shown["height"] - 0.5, shown
    expect(page.locator("#in-pop")).to_be_focused()
    rendered(page)
    expect(page.locator(".lf-fp-view")).to_have_count(1)


def test_an_arrival_the_opening_view_will_cover_puts_it_away(browser, serve):
    """Whether the panel stands over an arrival is read where its box comes to rest, not
    where its motion has drawn it so far (dom/geometry.js, `covered`): a Tab's arrival at a
    stop at the page's foot while Threads is still opening over it puts the view away,
    as it does once the view stands open, and the stop ends in sight."""
    # The Tab leaves a stop the view never covers, above where it comes to rest: a key
    # pressed on a stop the user can't see lets go of it first (panel/page-keys/controller.js).
    foot = (
        '<p><button id="before">Before the foot</button></p>'
        '<div style="height:450px"></div>'
        '<p><button id="foot" style="width:100%">At the foot</button></p></main>'
    )
    page = floating(browser, serve(LONG_PAGE.replace("</main>", foot, 1), comments=12))
    page.evaluate(
        "() => scrollTo({top: document.scrollingElement.scrollHeight,"
        " behavior: 'instant'})"
    )
    scroll_settled(page)
    page.locator(".lf-floating-panel").evaluate(
        """host => {
          for (const motion of ["--lf-motion-disclosure", "--lf-motion-box-resize",
                                "--lf-motion-view-in"])
            host.style.setProperty(motion, "3s");
        }"""
    )
    dev_browser.open_threads(page)
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    expect(page.locator("#foot")).to_be_focused()
    expect(page.locator(".lf-fp-view")).to_have_count(0)
    # Its motions last 3 s here, so wait for the panel to stand closed.
    panel_settled(page, open=False)
    assert render_floating_panel.seen(page.locator("#foot"))["seen"]


def test_a_page_s_own_conversation_reader_takes_the_panel_s_threads(browser, serve):
    """A package that draws the page's conversations itself keeps that place under the
    panel (`PrimaryReader`, `yielded`): the page starts
    without a fault, and a thread opened from the panel's Threads opens in the
    package's reader rather than above the row."""
    from render_cases_interaction import package_workspace

    page = floating(browser, package_workspace(serve))
    workspace = page.locator("#workspace")
    open_threads(page)
    inventory = page.locator(panel_view("threads"))
    inventory.locator(".lf-fp-thread", has_text="Keep it concise.").click()
    expect(workspace.get_by_text("One paragraph.")).to_be_visible()
    expect(page.locator(panel_view("thread"))).to_have_count(0)
    expect(inventory).to_have_count(0)


def _reader_entry(tag):
    return {
        "description": f"Test primary conversation reader <{tag}>.",
        "attributes": {"properties": {}, "required": ["id"]},
        "content": "empty",
        "example": f'<{tag} id="reader"></{tag}>',
    }


# A `PrimaryReader` that draws each thread whole and keeps the reveals asked of it.
WHOLE_READER = (WIDGET_FIXTURES / "whole-reader.js").read_text()


def test_a_conversation_reader_arriving_later_takes_the_open_thread(browser, serve):
    """A page's own reader (`PrimaryReader`) registered while the panel shows a thread
    takes that thread: the panel's view goes and the reader is asked to show it at the
    message the user was located on, and the user goes on standing on the control they
    were on in that message (features/thread-routes.js, passive moves)."""
    url = live_url(
        serve(
            LONG_PAGE,
            layer_registry={"lf-whole-reader": _reader_entry("lf-whole-reader")},
            layer_widgets={"lf-whole-reader.js": WHOLE_READER},
        )
    )
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_contain_text("Is the window long enough?")
    # The user is located on a message, which goes with the panel's reader.
    view.get_by_role("button", name="Edit message").focus()
    stood_on = view.locator(".lf-msg").first.get_attribute("data-lf-message")
    assert stood_on
    stamp_page(
        serve.page_dir,
        LONG_PAGE.replace(
            "</main>",
            '<lf-whole-reader id="late-reader" style="position: fixed; inset: 0 0 auto auto; width: 320px"></lf-whole-reader></main>',
        ),
        "add late conversation reader",
    )
    told(page)
    expect(view).to_have_count(0)
    page.wait_for_function("() => window.revealed?.length === 1")
    asked = page.evaluate(
        "() => ({part: window.revealed[0].part, message: window.revealed[0].message})"
    )
    assert asked == {"part": "message", "message": stood_on}
    expect(
        page.locator(f'#late-reader .lf-msg[data-lf-message="{stood_on}"]').get_by_role(
            "button", name="Edit message"
        )
    ).to_be_focused()


def test_a_package_s_whole_thread_takes_its_notice_where_a_card_does(browser, serve):
    """A package that renders a whole thread (`PrimaryReader` + a `ThreadPart` of `kind: 'thread'`):
    Leaf draws the thread, and news that would move it waits behind the notice beside its
    first message's head, as a card's does, which stands there from its first paint."""
    # Over the page, so drawing it moves none of the page's words.
    url = serve(
        LONG_PAGE.replace(
            "</main>",
            '<lf-whole-reader id="reader" style="position: fixed; inset: 0 0 auto auto; width: 320px"></lf-whole-reader></main>',
        ),
        layer_registry={"lf-whole-reader": _reader_entry("lf-whole-reader")},
        layer_widgets={"lf-whole-reader.js": WHOLE_READER},
    )
    root = panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    reader = page.locator("#reader")
    expect(reader.locator(".lf-msg")).to_contain_text("Is the window long enough?")
    agent_said(serve.page_dir, root, "Forty-eight hours covers the first cohort.")
    told(page)
    expect(reader.locator(".lf-thread-content > .lf-thread-news")).to_have_text("1 new")
    expect(reader.locator(".lf-msg")).to_have_count(1)


# A `PrimaryReader` that switches from whole threads to split parts.
SWITCHING_READER = (WIDGET_FIXTURES / "switching-reader.js").read_text()


def test_a_package_s_places_for_a_thread_s_parts_take_them_as_its_outlet_does(
    browser, serve
):
    """A long quote in the panel clamps to three lines under the label that opens it
    whole; and a package's `PrimaryReader` takes both whole-thread (`kind: 'thread'`)
    and split (`kind: 'message'` + `kind: 'reply'`) parts in the places its view gives
    them, and Reopen lands focus in the reply box."""
    url = live_url(
        serve(
            LONG_PAGE,
            layer_registry={
                "lf-switching-reader": _reader_entry("lf-switching-reader")
            },
            layer_widgets={"lf-switching-reader.js": SWITCHING_READER},
        )
    )
    words = "The earlier plan required a manual review before every rollout. " * 6
    panel_comment(
        serve.page_dir,
        "Is the window long enough?",
        {"element": "gone", "quote": words + "FINAL WORDS"},
    )
    page = floating(browser, url)
    # First verify the 3-line quote clamp & expand control on the panel's thread view.
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    quote = view.locator(".lf-thread-quote")
    expect(quote).to_contain_text("FINAL WORDS")
    assert quote.evaluate("el => getComputedStyle(el).webkitLineClamp") == "3"
    assert quote.evaluate("el => el.scrollHeight > el.clientHeight")
    full = view.locator(".lf-quote-label").get_by_role("button")
    expect(full).to_be_visible()
    full.click()
    expect(full).to_have_attribute("aria-expanded", "true")
    assert quote.evaluate("el => el.scrollHeight <= el.clientHeight + 1")

    # Now mount a package's `PrimaryReader`: whole-thread parts stand where its view
    # places them, and Resolve -> Reopen returns focus to the reply box.
    stamp_page(
        serve.page_dir,
        LONG_PAGE.replace(
            "</main>",
            '<lf-switching-reader id="reader" style="position: fixed; inset: 0 0 auto auto; width: 320px"></lf-switching-reader></main>',
        ),
        "mount package primary reader",
    )
    told(page)
    reader = page.locator("#reader")
    expect(reader.locator(".lf-msg")).to_have_count(1)
    assert page.evaluate(
        """() => ['.lf-resolve', 'leaf-text', '.lf-msg'].map(
          (part) => Boolean(document.querySelector('#reader').querySelector(part)))"""
    ) == [True, True, True]
    with sending(page, "the resolve"):
        reader.locator(".lf-resolve").click()
    with sending(page, "the reopen"):
        reader.locator(".lf-reopen").click()
    expect(reader.locator("leaf-text")).to_be_focused()

    # Switching to split fragment parts (`message` + `reply`) retires the whole-thread
    # place and puts the visible message and reply parts in places of their own.
    reader.locator(".switch-split").click()
    expect(reader.locator(".lf-msg")).to_be_visible()
    expect(reader.locator("leaf-text")).to_be_visible()
    assert page.evaluate(
        """() => {
          const host = document.querySelector('#reader');
          return {
            wholeCount: host.querySelectorAll('.whole-slot').length,
            msgHasTurn: Boolean(host.querySelector('.msg-slot .lf-msg')),
            replyHasField: Boolean(host.querySelector('.reply-slot leaf-text')),
          };
        }"""
    ) == {"wholeCount": 0, "msgHasTurn": True, "replyHasField": True}


def test_a_package_s_reply_part_alone_says_what_its_thread_s_parts_hold(browser, serve):
    """A package's reader drawing a thread's reply part and none of its messages says
    what the thread's parts hold back beside the box, where a message part's head would
    say it, and a press on the notice shows it."""
    url = serve(
        LONG_PAGE.replace(
            "</main>",
            '<lf-switching-reader id="reader" style="position: fixed; inset: 0 0 auto auto; width: 320px"></lf-switching-reader></main>',
        ),
        layer_registry={"lf-switching-reader": _reader_entry("lf-switching-reader")},
        layer_widgets={"lf-switching-reader.js": SWITCHING_READER},
    )
    root = panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    reader = page.locator("#reader")
    reader.locator(".switch-reply").click()
    expect(reader.locator(".reply-slot leaf-text")).to_be_visible()
    expect(reader.locator(".lf-msg")).to_have_count(0)
    rendered(page)
    agent_said(serve.page_dir, root, "Forty-eight hours covers the first cohort.")
    told(page)
    notice = reader.locator(".reply-slot").get_by_role(
        "button", name="1 new", exact=True
    )
    expect(notice).to_be_visible()
    notice.click()
    expect(notice).to_have_count(0)


def test_a_page_drawing_its_own_annotations_shows_its_threads_in_its_reader(
    browser, serve
):
    """A page that draws its own annotations (`data-annotations="page"`) draws no
    margin, and a package's reader (`PrimaryReader`) shows its threads in the page's own
    layout: `t` lands in the reader's card of the thread, and the panel opens no view
    of it."""
    url = serve(
        PAGE_ANNOTATED.replace(
            "</main>", '<lf-whole-reader id="reader"></lf-whole-reader></main>'
        ),
        layer_registry={"lf-whole-reader": _reader_entry("lf-whole-reader")},
        layer_widgets={"lf-whole-reader.js": WHOLE_READER},
    )
    panel_comment(
        serve.page_dir,
        "Should the rollout pause on Fridays?",
        anchor={"element": "p3", "quote": "Paragraph 3."},
    )
    page = floating(browser, url)
    reader = page.locator("#reader")
    expect(reader.locator(".lf-page-thread .lf-msg")).to_contain_text(
        "Should the rollout pause"
    )
    expect(page.locator(".lf-margin-entry")).to_have_count(0)
    page.locator("body").focus()
    page.keyboard.press("t")
    page.wait_for_function("() => window.revealed?.length === 1")
    page.wait_for_function(
        "() => document.querySelector('#reader .lf-page-thread')"
        "?.contains(document.activeElement)"
    )
    expect(page.locator(panel_view("thread"))).to_have_count(0)


# A `PrimaryReader` that offers one thread's parts more than once.
OVERLAPPING_READER = (WIDGET_FIXTURES / "overlapping-reader.js").read_text()


@pytest.mark.parametrize(
    ("layout", "drawn"),
    [
        ("whole-first", {"a": "thread", "b": None}),
        ("message-first", {"a": None, "b": "thread"}),
        ("twice", {"a": "message", "b": "message"}),
    ],
)
def test_a_reader_draws_a_thread_s_parts_where_its_whole_drawing_doesn_t(
    browser, serve, layout, drawn
):
    """A package's reader draws each part where its view offers it, but a whole thread
    draws every part of the thread, so a message of it draws nothing wherever the view
    offers it beside the whole thread."""
    url = serve(
        LONG_PAGE.replace(
            "</main>",
            '<lf-overlapping-reader id="reader" style="position: fixed; inset: 0 0 auto auto; width: 320px"></lf-overlapping-reader></main>',
        ),
        layer_registry={
            "lf-overlapping-reader": _reader_entry("lf-overlapping-reader")
        },
        layer_widgets={"lf-overlapping-reader.js": OVERLAPPING_READER},
    )
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    reader = page.locator("#reader")
    expect(reader.locator(".lf-msg")).to_have_count(1)
    reader.locator(f'[data-layout="{layout}"]').click()
    expect(reader.locator(".lf-msg")).to_have_count(
        len([kind for kind in drawn.values() if kind])
    )
    for at, kind in drawn.items():
        slot = reader.locator(f".slot-{at}")
        expect(slot).to_have_count(1)
        if kind is None:
            expect(slot.locator(".lf-msg")).to_have_count(0)
        elif kind == "thread":
            expect(slot.locator(".lf-page-thread .lf-msg")).to_have_count(1)
            expect(slot.locator(".lf-primary-part")).to_have_count(0)
        else:
            expect(slot.locator(".lf-primary-part .lf-msg")).to_have_count(1)


# A `PrimaryReader` that draws none of a thread's parts.
QUIET_READER = (WIDGET_FIXTURES / "quiet-reader.js").read_text()


def test_a_reader_arriving_later_leaves_focus_the_user_moved_elsewhere(browser, serve):
    """The reader taking the panel's thread takes the user's place in it only where they
    stood in the panel: focus they moved to the page stays there."""
    base = LONG_PAGE.replace(
        '<main class="layout-column">',
        '<main class="layout-column"><input id="elsewhere" style="position: fixed; top: 8px; left: 8px">',
    )
    assert '<input id="elsewhere"' in base
    url = live_url(
        serve(
            base,
            layer_registry={"lf-quiet-reader": _reader_entry("lf-quiet-reader")},
            layer_widgets={"lf-quiet-reader.js": QUIET_READER},
        )
    )
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    expect(page.locator(panel_view("thread"))).to_be_visible()
    page.locator("#elsewhere").focus()
    stamp_page(
        serve.page_dir,
        base.replace(
            "</main>", '<lf-quiet-reader id="quiet-reader"></lf-quiet-reader></main>'
        ),
        "add quiet reader",
    )
    told(page)
    expect(page.locator(panel_view("thread"))).to_have_count(0)
    expect(page.locator("#elsewhere")).to_be_focused()


@pytest.mark.parametrize("shown_by", ["placeholder", "menu", "peek"])
def test_floating_status_records_feedback_only_when_its_words_show(
    browser, serve, request, shown_by
):
    """Authored status words retain their exact source through the native placeholder
    slot, the menu's head and the folded peek. A draft, focus, or folded panel cannot
    claim them visible.
    """
    from browser.threads import claim_for_codex

    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Can we simplify the logging?")
    claim_for_codex(serve.page_dir, request)
    page = floating(browser, url)
    if shown_by != "peek":
        write(field(page), "Keep my unfinished question")
    else:
        page.locator(".lf-fp-leaf").click()
        page.locator(".lf-fp-item", has_text="Fold to the Leaf icon").click()
        page.mouse.move(5, 5)
    progress = thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "Reading the diagnostic transport.",
        ephemeral=True,
        identity={"agent": "Codex", "session": "codex-thread"},
    )
    told(page)

    def batch_has(response, kind):
        return (
            response.url.endswith("/api/interaction")
            and response.ok
            and any(
                entry["type"] == kind
                for entry in response.request.post_data_json["entries"]
            )
        )

    def visible():
        return [
            row
            for row in observation_model.read_observations(serve.page_dir)
            if row["type"] == "reply_visible" and row.get("reply_id") == progress["id"]
        ]

    # A later acknowledged gesture flushes all observations of the hidden words.
    with page.expect_response(lambda response: batch_has(response, "click")):
        page.locator("h1").first.click()
    assert visible() == []
    if shown_by == "placeholder":
        field(page).click()
        page.keyboard.press("ControlOrMeta+a")
        with page.expect_response(lambda response: batch_has(response, "keydown")):
            page.keyboard.press("Backspace")
        expect(field(page)).to_have_attribute("placeholder", re.compile("^Comment"))
        expect(
            field(page).locator(".lf-compose-placeholder > .lf-key-badge")
        ).to_have_text("⏎")
        assert visible() == []
    with page.expect_response(lambda response: batch_has(response, "reply_visible")):
        if shown_by == "placeholder":
            page.locator("h1").first.click()
        elif shown_by == "menu":
            page.locator(".lf-fp-leaf").click()
            expect(page.locator(".lf-fp-summary")).to_contain_text(
                "Reading the diagnostic transport"
            )
        else:
            page.locator(".lf-fp-leaf").hover()
            expect(page.locator(PREVIEW)).to_contain_text(
                "Reading the diagnostic transport"
            )
    rows = visible()
    assert len(rows) == 1
    assert rows[0]["input_id"] == root
    assert rows[0]["presentation_kind"] == "status_words"
    assert rows[0]["surface"] == "panel"
    assert "text" not in rows[0]


def test_only_the_folded_leaf_shows_a_status_peek(browser, serve):
    """The row's status and errors remain inline; its menu carries the full reading.
    The Leaf icon's preview names what it opens and the key that presses it, and says
    the status under that only when the Leaf icon is folded."""
    page = floating(browser, serve(LONG_PAGE))
    peek = page.locator(PREVIEW)
    leaf = page.locator(".lf-fp-leaf")
    seat = page.locator(".lf-fp-field")
    expect(field(page)).to_have_attribute("placeholder", re.compile(r"^No agent\b"))
    assert seat.get_attribute("title") is None
    leaf.hover()
    expect(peek.locator(".lf-preview-word")).to_have_text("Menu")
    expect(peek.locator(".lf-preview-keys")).to_have_text("o")
    expect(peek.locator(".lf-preview-detail")).to_have_count(0)
    seat.hover()
    rendered(page)
    expect(peek).to_be_hidden()

    leaf.click()
    expect(page.locator(panel_view("menu"))).to_contain_text("take over this page")
    expect(peek).to_be_hidden()
    page.keyboard.press("Escape")
    panel_settled(page, open=False)
    # Escape hands the keyboard back to the Leaf icon, where the user didn't go, so it
    # previews nothing that would stand in front of their next Escape.
    expect(leaf).to_be_focused()
    expect(peek).to_be_hidden()
    page.locator("body").click(position={"x": 5, "y": 5})
    raised_errors.raise_all(page, ["Draft not saved"])
    expect(field(page)).to_have_attribute("data-lf-says", "error")
    seat.hover()
    rendered(page)
    expect(peek).to_be_hidden()
    page.locator("body").click(position={"x": 5, "y": 5})
    page.keyboard.press(".")
    # The preview stands by the Leaf icon, so it is read where the Leaf icon comes to
    # rest.
    panel_settled(page, open=False)
    leaf.hover()
    expect(peek).to_be_visible()
    expect(peek).to_contain_text("No agent. Answers and comments are saved.")
    leaf.click()
    expect(peek).to_be_hidden()
    panel_settled(page, open=False)
    # The Leaf icon travels to where the expanded row stands once its layout has
    # settled, and a preview stands by it on its way, so the keyboard reads it once it
    # has arrived.
    rendered(page)
    panel_settled(page, open=False)
    # Tab back onto the Leaf icon in the expanded row: keyboard focus must not repeat
    # the status.
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")
    expect(leaf).to_be_focused()
    expect(peek.locator(".lf-preview-word")).to_have_text("Menu")
    expect(peek.locator(".lf-preview-detail")).to_have_count(0)


# A status longer than the panel's field holds on its one line at any width.
CUT_STATUS = (
    "Editing the README for your 17 comments: cuts, headings, the checks and data"
    " line; checking what Claude Code's idle compaction and cache lifetime do"
)


def assert_sheen_moves_words_only(page, words, *still_locators):
    """Pause every `lf-sheen` animation in the document and the panel field's closed
    shadow root, seek across two phases, and assert that `words` changes while every
    sibling in `still_locators` stays pixel-identical."""
    animations = field(page).evaluate_handle("""host => [
      ...document.getAnimations(),
      ...window.editorRoots.get(host).getAnimations(),
    ].filter(animation => animation.animationName === 'lf-sheen')""")
    assert animations.evaluate(
        "list => list.length > 0 && list.every(a => a.playState === 'running')"
    )
    words_box = words.bounding_box()
    boxes = [loc.bounding_box() for loc in still_locators]
    animations.evaluate("list => list.forEach(a => { a.pause(); a.currentTime = 0; })")
    words_zero = page.screenshot(clip=words_box)
    still_zero = [page.screenshot(clip=box) for box in boxes]
    animations.evaluate("list => list.forEach(a => { a.currentTime = 1000; })")
    assert page.screenshot(clip=words_box) != words_zero, "the status stands still"
    for loc, before, box in zip(still_locators, still_zero, boxes, strict=True):
        assert page.screenshot(clip=box) == before, (
            f"{loc} animated alongside the status"
        )
    animations.evaluate("list => list.forEach(a => a.play())")
    animations.dispose()


def test_the_empty_field_says_the_agent_s_status_until_the_caret_is_in(browser, serve):
    """At rest the empty field says what the agent is doing, in the status's words and
    dimmer than anything written there, and while the work runs it carries the one sheen
    that marks work under way, standing still under reduced motion and once the work
    ends, and never hiding the words under forced colours. Entry hints (`Comment…` and
    its key cap) stay still while the status animates. Clicking in gives the
    placeholder to where the words go; words in the field need no additional line. It never names who reads them, since every word here goes
    to the one agent."""
    url = serve(LONG_PAGE)
    record_claim(serve.page_dir)
    working(serve.page_dir, "Drafting the rollout")
    page = open_page(browser, url, init_script=EDITOR_ROOTS)
    status = re.compile(r"Drafting the rollout")
    expect(field(page)).to_have_attribute("placeholder", status)
    words = page.locator(".lf-fp-field .lf-compose-placeholder-words")
    enters = page.locator(".lf-fp-field .lf-compose-placeholder-enters")
    key = page.locator(".lf-fp-field .lf-compose-placeholder > kbd")
    ink = """node => getComputedStyle(node).color"""

    def sheen(running):
        page.wait_for_function(
            """running => {
              const words = document.querySelector(
                '.lf-fp-field .lf-compose-placeholder-words'
              );
              return Boolean(words)
                && (getComputedStyle(words).maskImage !== 'none') === running;
            }""",
            arg=running,
        )

    sheen(True)
    assert_sheen_moves_words_only(page, words, enters, key)
    # Still under reduced motion, in a face well short of the ink words are written in.
    page.emulate_media(reduced_motion="reduce")
    sheen(False)
    match = re.search(r"/\s*([\d.]+)\)$", words.evaluate(ink))
    assert match is not None
    alpha = float(match.group(1))
    assert alpha < 0.7, f"the resting status reads at {alpha:.0%} of ink"
    page.emulate_media(reduced_motion="no-preference")
    sheen(True)
    # Forced colours drop the mask but keep the animation, so the words stay whole. The
    # page opens under them, as a user's does: Firefox keeps a running animation's
    # keyframes when a change of media changes which `@keyframes` apply, so a sheen
    # already running takes the forced face only when it next starts.
    page.emulate_media(forced_colors="active")
    page.reload()
    wait_until_ready(page)
    page.wait_for_function(
        """() => document
          .querySelector('.lf-fp-field .lf-compose-placeholder-words')
          ?.getAnimations()
          .some((a) => a.animationName === 'lf-sheen' && a.playState === 'running')"""
    )
    assert words.evaluate("node => getComputedStyle(node).maskImage") == "none"
    page.emulate_media(forced_colors="none")
    page.reload()
    wait_until_ready(page)
    sheen(True)
    # The running sheen takes the new scheme's ink as the scheme changes: Chromium
    # resolved a keyframe's `light-dark()` ink once, leaving dark words on the dark panel.
    handle = words.element_handle()
    for scheme, pale in (("dark", True), ("light", False)):
        page.emulate_media(color_scheme=scheme)
        page.wait_for_function(
            """([node, pale]) =>
              (Number(getComputedStyle(node).color.match(/\\d+/)[0]) > 128) === pale""",
            arg=[handle, pale],
        )
        sheen(True)
    handle.dispose()

    field(page).click()
    expect(field(page)).to_have_attribute("placeholder", re.compile("^Comment… ⏎"))
    sheen(False)
    page.keyboard.type("Could")
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.press("Backspace")

    page.mouse.click(5, 5)
    expect(field(page)).to_have_attribute("placeholder", status)
    sheen(True)
    write_handover(serve.page_dir)
    told(page)
    expect(field(page)).not_to_have_attribute("placeholder", status)
    sheen(False)


def test_the_working_sheen_leaves_field_end_controls_and_walk_pips_still(
    browser, serve
):
    """While the agent works, the status sheen stays on the status words and never
    bleeds onto the field-end control (`Next On Me` in `slot="end"`) or walk pips
    (`slot="start"`)."""
    url = serve(QUESTION_PAGE)
    record_claim(serve.page_dir)
    working(serve.page_dir, "Drafting the rollout")
    page = open_page(browser, url, init_script=EDITOR_ROOTS)
    expect(page.locator(".lf-floating-panel")).to_be_visible()
    words = page.locator(".lf-fp-field .lf-compose-placeholder-words")
    press = page.locator(".lf-fp-field .lf-compose-press")
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next On Me")
    page.wait_for_function(
        """() => {
          const host = document.querySelector('.lf-fp-field leaf-text');
          return Boolean(host) && [
            ...document.getAnimations(),
            ...window.editorRoots.get(host).getAnimations(),
          ].some(a => a.animationName === 'lf-sheen' && a.playState === 'running');
        }"""
    )
    assert_sheen_moves_words_only(page, words, press)

    # Walking On Me adds interactive walk pips in `slot="start"` beside the status;
    # both the pips and `Next On Me` stay still across sheen phases.
    page.locator("body").focus()
    page.keyboard.press("m")
    stops = page.locator(".lf-fp-field .lf-stops")
    expect(stops).to_be_visible()
    settled(page)
    assert_sheen_moves_words_only(page, words, stops, press)


def test_a_refused_key_is_an_error_the_field_says(browser, serve):
    """A report reads dimly in the field. A refused key asks the user to act, so
    the field says it as an error and the menu keeps the full status. Focus leaves
    the error in the field until the user writes."""
    url = serve(LONG_PAGE)
    record_claim(serve.page_dir)
    working(serve.page_dir, "Drafting the rollout")
    page = floating(browser, url)
    words = page.locator(".lf-fp-field .lf-compose-placeholder-words")
    peek = page.locator(".lf-fp-peek")

    def alpha():
        color = words.evaluate("node => getComputedStyle(node).color")
        found = re.search(r"/\s*([\d.]+)\)$", color)
        return float(found.group(1)) if found else 1.0

    expect(field(page)).to_have_attribute(
        "placeholder", re.compile("^Drafting the rollout")
    )
    page.locator(".lf-fp-field").hover()
    expect(peek).to_be_hidden()

    page.route("**/api/state*", lambda route: route.fulfill(status=401, body="{}"))
    write_handover(serve.page_dir)
    expect(field(page)).to_have_attribute("data-lf-says", "error")
    expect(field(page)).to_have_attribute(
        "placeholder", re.compile("^This tab lost access")
    )
    assert alpha() > 0.6, "the refused key reads as dim as a report"
    expect(peek).to_be_hidden()
    page.locator(".lf-fp-leaf").click()
    expect(page.locator(panel_view("menu"))).to_contain_text(
        "This tab lost access — open its link in a new tab"
    )
    page.keyboard.press("Escape")
    field(page).click()
    expect(field(page)).to_have_attribute("data-lf-says", "error")
    expect(peek).to_be_hidden()
    # The refused reads recur on the page's clock until it closes.
    page.close()
    consume_browser_errors(page, http_error_console(401))


def test_nothing_passing_interrupts_the_user_writing(browser, serve):
    """A passing notice is said in the empty field's place. A draft keeps the field
    without opening a second line, whether or not it has focus. While writing:
    news goes unsaid but for the live region, there and over an open view, where the
    Leaf icon's peek stays down. On a folded panel the peek says any notice."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    peek = page.locator(".lf-fp-peek")
    render_floating_panel.notice(page, "Saved for later")
    expect(field(page)).to_have_attribute(
        "placeholder", re.compile(r"^Saved for later")
    )
    field(page).click()
    expect(field(page)).to_have_attribute("placeholder", re.compile(r"^Comment… ⏎"))
    write(field(page), "Could the rollback cover the weekend?")
    render_floating_panel.notice(page, "Saved for later")
    page.mouse.click(5, 5)
    expect(field(page)).to_have_js_property(
        "value", "Could the rollback cover the weekend?"
    )

    page.locator("body").focus()
    page.keyboard.press("t")
    expect(page.locator(panel_view("thread"))).to_be_visible()
    write(field(page), "And the weekend?")
    render_floating_panel.notice(page, "2 agent messages in 2 threads")
    expect(peek).to_be_hidden()
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")

    # Folded to the Leaf icon, the panel has no field, and the Leaf icon's peek says it.
    page.locator("body").focus()
    page.keyboard.press(".")
    expect(page.locator(".lf-floating-panel")).to_have_attribute("data-lf-rest", "mark")
    render_floating_panel.notice(page, "Reconnected")
    expect(peek).to_be_visible()
    expect(peek).to_have_text("Reconnected")


# An error's own Dismiss, beside the copy that names the same error.
DISMISS = re.compile(r"^Dismiss: ")


def test_an_error_stands_in_the_field_until_edited_then_waits_in_the_menu(
    browser, serve
):
    """An error the page raises stands in the field's status place while the field can
    say it: about its editor, or about nothing while the editor is empty, the newest of
    them. The user's first edit passes every error the field could say to Errors in the
    Leaf menu, where a dot on the Leaf icon and on the menu's Errors marks each the
    field doesn't say until the list is opened, and each can be dismissed. Over
    words its editor holds, an error covers them until the first key there: an edit
    or a caret move lands in those words, and Enter only uncovers them, so nothing
    sends them unseen.
    An error the field cannot say, such as one about nothing while the user has words
    there, goes straight to the list."""
    url = serve(LONG_PAGE)
    page = floating(browser, url)
    panel = page.locator(".lf-floating-panel")
    cover = page.locator(".lf-fp-field .lf-compose-error")
    dot = page.locator(".lf-fp-leaf .lf-fp-error-dot")
    value = "node => node.value"
    render_floating_panel.raise_error(page, "v1 not loaded", False)
    expect(field(page)).to_have_attribute("data-lf-says", "error")
    expect(dot).to_be_hidden()
    # A newer one takes the field, and the one it covers waits under the Leaf icon's
    # dot.
    render_floating_panel.raise_error(
        page, "That reaction target is no longer available", False
    )
    expect(field(page)).to_have_attribute(
        "placeholder", re.compile(r"^That reaction target is no longer available")
    )
    expect(dot).to_be_visible()
    # Clicking in is no edit: the errors stay until the user writes, and the first
    # key passes both of them.
    field(page).click()
    expect(field(page)).to_have_attribute("data-lf-says", "error")
    page.keyboard.type("Could")
    expect(field(page)).to_have_attribute("data-lf-says", "destination")
    expect(dot).to_be_visible()

    # Over words its editor holds, an error covers them, and Enter only uncovers
    # them, sending nothing, with the caret at their end for the next key.
    render_floating_panel.raise_error(page, "Image not added — disk full", True)
    expect(cover).to_have_text("Image not added — disk full")
    assert field(page).evaluate(value) == "Could"
    sent = len(events_model.read_events(serve.page_dir))
    page.keyboard.press("Enter")
    expect(cover).to_be_hidden()
    assert field(page).evaluate(value) == "Could"
    page.keyboard.type(" it")
    assert field(page).evaluate(value) == "Could it"
    # A caret key uncovers them too, moving the caret as it would.
    render_floating_panel.raise_error(page, "Image not added — disk full", True)
    expect(cover).to_be_visible()
    page.keyboard.press("ArrowLeft")
    expect(cover).to_be_hidden()
    assert field(page).evaluate("node => node.selectionStart") == len("Could i")
    assert len(events_model.read_events(serve.page_dir)) == sent
    # One about nothing while the user has words goes straight to the list.
    render_floating_panel.raise_error(
        page, "Draw on or beside something on the page.", False
    )
    expect(cover).to_be_hidden()
    expect(field(page)).to_have_attribute("data-lf-says", "destination")

    # The menu's Errors wears the Leaf icon's dot, so the row the dot leads to is plain.
    errors = panel_menu(page).locator('[data-lf-row="errors"]')
    expect(errors).to_contain_text("5")
    expect(errors.locator(".lf-fp-error-dot")).to_be_visible()
    errors.click()
    listed = page.locator(panel_view("errors")).locator(".lf-fp-error")
    expect(listed).to_have_count(5)
    expect(listed.first).to_contain_text("Draw on or beside something")
    expect(dot).to_be_hidden()
    listed.first.get_by_role("button", name=DISMISS).click()
    expect(listed).to_have_count(4)
    expect(listed.first.get_by_role("button", name=DISMISS)).to_be_focused()
    # News waits until the list is opened again, leaving the error being read and
    # its focused Dismiss in place. Only errors actually shown lose their dot.
    settled(page)
    reading = listed.first.get_by_role("button", name=DISMISS).element_handle()
    before = reading.bounding_box()
    one_frame(page)
    render_floating_panel.raise_error(
        page, "Another image could not be attached", False
    )
    one_frame(page)
    assert reading.bounding_box() == before
    assert reading.evaluate("node => node === document.activeElement")
    expect(listed).to_have_count(4)
    expect(dot).to_be_visible()
    page.keyboard.press("Escape")
    panel_settled(page, view="menu")
    panel_menu(page).locator('[data-lf-row="errors"]').click()
    expect(listed).to_have_count(5)
    expect(listed.first).to_contain_text("Another image could not be attached")
    expect(dot).to_be_hidden()

    # A condition that ends clears its words immediately but keeps their space,
    # so the next error's Dismiss does not move under the reader.
    settled(page)
    reading = listed.nth(1).get_by_role("button", name=DISMISS).element_handle()
    reading.focus()
    before = reading.bounding_box()
    render_floating_panel.clear_error(page, "Another image could not be attached")
    one_frame(page)
    expect(listed.first).to_be_hidden()
    assert reading.bounding_box() == before
    assert reading.evaluate("node => node === document.activeElement")
    # Clearing the focused error hands focus on from its copy press too, to the next
    # live error's, on the button in the copy control's own tree, which keys press.
    copy = re.compile(r"^Copy with page")
    listed.nth(1).get_by_role("button", name=copy).focus()
    render_floating_panel.clear_error(page, "Image not added — disk full")
    expect(listed.nth(1)).to_be_hidden()
    expect(listed.nth(2).get_by_role("button", name=copy)).to_be_focused()
    listed.nth(2).get_by_role("button", name=DISMISS).click()
    expect(listed.nth(2).get_by_role("button", name=DISMISS)).to_be_focused()
    # Escape steps back to the menu, and from it puts the view away.
    page.keyboard.press("Escape")
    panel_settled(page, view="menu")
    page.keyboard.press("Escape")
    panel_settled(page, open=False)
    expect(dot).to_be_hidden()

    # Folded, the panel says no error; the Leaf icon's dot marks one raised there.
    page.locator("body").focus()
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    render_floating_panel.raise_error(
        page, "That selected passage is unavailable", False
    )
    expect(dot).to_be_visible()


def test_an_error_copies_with_where_it_was_raised_and_which_leaf_ran(browser, serve):
    """Each error in the menu's Errors list copies itself with what a person or an
    agent needs to look into it: its words, when, on which revision and from which
    code it was raised, however the page has moved on since, and which Leaf runs the
    page, but never the page's link, which grants access."""
    url = serve(LONG_PAGE)
    page = floating(browser, live_url(url))
    allow_clipboard(page.context)
    render_floating_panel.raised_from(page)
    field(page).click()
    page.keyboard.type("x")
    stamp_page(
        serve.page_dir, LONG_PAGE.replace("Paragraph 0.", "Paragraph zero."), "2"
    )
    wait_for_revision(page, 2)
    panel_menu(page).locator('[data-lf-row="errors"]').click()
    listed = page.locator(panel_view("errors")).locator(".lf-fp-error")
    listed.get_by_role(
        "button", name=re.compile(r"^Copy with page details: Draft kept")
    ).click()
    expect(field(page)).to_have_attribute("placeholder", re.compile("^Error copied"))
    raised, *details = page.evaluate("navigator.clipboard.readText()").split("\n\n")
    assert raised.startswith("Leaf error: Draft kept; can't be edited here\nraised: ")
    assert "\nrevision: r1\n" in raised
    assert "raisedFrom" in raised
    shown = next(block for block in details if block.startswith("Page version\n"))
    assert "\nrevision: r2\n" in shown
    assert any(block.startswith("Leaf version\n") for block in details)
    assert not any(re.search(r"[?&]t=", block) for block in [raised, *details])


def test_a_walk_shows_its_position_in_the_panel(browser, serve):
    """A walk's position stands where the panel says whatever passes, not against the
    window: On Me's, a pip per stop named by the position's words, at the start of the
    empty field. The room the page shows (dom/geometry.js, `shownWindow`) runs from the
    window's head to the panel's row whether or not a walk is under way. The pips leave
    the field while the user writes in it, since it then says where the words go. The
    position goes once the comment's thread opens over the row and the send leaves the
    user on it: from the line over the field, and from the Leaf icon's peek, which would
    lie on the thread's last words."""
    heading = "<h3>How should the schema migrate?</h3>"
    tall = "<p>The old schema has three tables, each a year of records.</p>" * 30
    page = floating(browser, serve(QUESTION_PAGE.replace(heading, heading + tall)))
    foot = page.locator(".lf-fp-row").bounding_box()["y"]
    before = shown_window.bounds(page, 0)
    assert before["bottom"] == pytest.approx(foot, abs=1)

    page.keyboard.press("o")
    page.locator(".lf-fp-on-item").first.locator(".lf-fp-show").click()
    expect(page.locator("#schema-decision")).to_be_focused()
    pips = page.locator(".lf-fp-field .lf-stops")
    expect(pips).to_have_attribute("aria-label", "1 of 2 waiting on me")
    expect(pips.locator(".lf-stop")).to_have_count(2)
    panel_settled(page, open=False)
    assert shown_window.bounds(page, 0) == before

    # Once the landing's scroll has stopped, the question is the block being read.
    page.wait_for_function(
        """() => new Promise((done) => {
          const y = scrollY;
          requestAnimationFrame(() => requestAnimationFrame(() => done(scrollY === y)));
        })"""
    )
    field(page).click()
    expect(pips).to_have_count(0)
    write(field(page), "Is this the one?")
    page.keyboard.press("Enter")
    expect(page.locator(panel_view("thread"))).to_be_focused()
    expect(field(page)).to_have_attribute("placeholder", re.compile("^Reply… c"))
    expect(pips).to_have_count(0)
    expect(page.locator(".lf-fp-peek")).to_be_hidden()


def test_a_walk_s_pips_stand_beside_the_status(browser, serve):
    """A walk's pips stand while the walk stands where it landed, past its step's
    moment, and the field goes on saying the agent's status after them, so the agent's
    updates show while the user reads there. Each step moves the stop the user is at
    along the pips, and an item that comes to wait on the user while the walk stands
    joins them, the words after them reflowing along the field's line."""
    page = floating(clocked(browser), serve(QUESTION_PAGE))
    pips = page.locator(".lf-fp-field .lf-stops")
    at = pips.locator(".lf-stop[data-lf-current]")
    page.locator("body").focus()
    page.keyboard.press("m")
    expect(pips).to_have_attribute("aria-label", "1 of 2 waiting on me")
    expect(pips.locator(".lf-stop")).to_have_count(2)
    expect(pips.locator('.lf-stop[data-lf-stop="user"]')).to_have_count(2)
    expect(at).to_have_count(1)
    assert (
        at.evaluate(
            "pip => [...pip.closest('.lf-stops').querySelectorAll('.lf-stop')].indexOf(pip)"
        )
        == 0
    )
    expect(field(page)).to_have_attribute("data-lf-says", "status")
    expect(field(page)).not_to_have_attribute("placeholder", re.compile("waiting on"))
    rendered(page)
    page.clock.run_for(render_floating_panel.notice_ms(page))
    expect(pips).to_have_attribute("aria-label", "1 of 2 waiting on me")
    page.keyboard.press("m")
    expect(pips).to_have_attribute("aria-label", "2 of 2 waiting on me")
    assert (
        at.evaluate(
            "pip => [...pip.closest('.lf-stops').querySelectorAll('.lf-stop')].indexOf(pip)"
        )
        == 1
    )
    # Clicking the first pip jumps back to stop 1 without focusing the comment editor.
    pips.locator(".lf-stop-press").first.click()
    expect(pips).to_have_attribute("aria-label", "1 of 2 waiting on me")
    expect(field(page)).not_to_be_focused()
    panel_comment(
        serve.page_dir, "Which day suits the launch?", author="agent", question=True
    )
    told(page)
    expect(pips.locator(".lf-stop")).to_have_count(3)
    expect(pips).to_have_attribute("aria-label", re.compile(" of 3 waiting on me$"))


def say_place(page, stop, position, ends, total=3):
    """Stand a widget's step's walk stop on the paragraph `stop` of the long page, at
    `position` of `total` stops whose first and last are the paragraphs `ends` names
    by id (`render_floating_panel.say_place`)."""
    render_floating_panel.say_place(page.locator(f"#{stop}"), position, ends, total)


def test_a_widget_s_place_goes_with_its_moment_or_the_user_s_next_step(browser, serve):
    """The field's pips show the place a widget's walk stop says for the step's moment,
    plain since a widget's stops have no standing, and none stand after the moment. A
    next step that says none, its stops all standing in view, takes the last step's
    place with it rather than leaving it over a stop the user has left."""
    page = floating(clocked(browser), serve(LONG_PAGE))
    pips = page.locator(".lf-fp-field .lf-stops")
    say_place(page, "p0", 1, ["p0", "p59"])
    expect(pips).to_have_attribute("aria-label", "Stop 1 of 3")
    expect(pips.locator('.lf-stop[data-lf-stop="plain"]')).to_have_count(3)
    say_place(page, "p1", 2, ["p0", "p1"])
    # Read at once: the first step's moment, which would also end its place, runs on.
    assert walk_words.position(page) is None
    expect(pips).to_have_count(0)

    say_place(page, "p0", 1, ["p0", "p59"])
    expect(pips).to_have_attribute("aria-label", "Stop 1 of 3")
    rendered(page)
    page.clock.run_for(render_floating_panel.notice_ms(page))
    expect(pips).to_have_count(0)
    assert walk_words.position(page) is None


def test_a_walk_too_long_for_pips_draws_a_track_with_its_place_in_figures(
    browser, serve
):
    """A walk of more stops than the strip draws a pip each for draws one track
    coloured by its stops' marks, with the stop the user is at on it and the place in
    figures after it, since a step moves that stop by less than a pixel. A mark with no
    ink of its own would void the track's whole fill, so the fill is read as drawn."""
    page = floating(clocked(browser), serve(LONG_PAGE))
    pips = page.locator(".lf-fp-field .lf-stops")
    say_place(page, "p0", 37, ["p0", "p59"], 240)
    expect(pips).to_have_attribute("aria-label", "Stop 37 of 240")
    expect(pips.locator(".lf-stops-place")).to_have_text("37 of 240")
    track = pips.locator(".lf-stops-track")
    expect(track.locator(".lf-stop[data-lf-current]")).to_have_count(1)
    expect(pips.locator(".lf-stop")).to_have_count(1)
    fill = track.evaluate("t => getComputedStyle(t, '::before').backgroundImage")
    assert fill.startswith("linear-gradient"), fill


def test_a_thread_s_field_says_its_reply_beside_the_walk_s_position(browser, serve):
    """A thread open in the panel keeps saying that its field takes the reply, with the
    key that enters it, when the thread walk stands on it: the walk's pips stand
    before the reply, beside the Leaf icon, and Reply and its key stand at the field's
    end, where `c` writes."""
    page = floating(browser, serve(LONG_PAGE))
    write(field(page), "Could the rollback cover the weekend?")
    with sending(page, "the page comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    view = page.locator(panel_view("thread"))
    expect(view).to_be_visible()
    view.focus()
    page.keyboard.press("t")
    pips = page.locator(".lf-fp-field .lf-stops")
    expect(pips).to_have_attribute("aria-label", "Thread 1 of 1")
    expect(field(page)).to_have_attribute("data-lf-says", "turn")
    expect(field(page)).to_have_attribute("placeholder", re.compile(r"^Reply\b.* c$"))
    key = page.locator(".lf-fp-field .lf-compose-placeholder kbd")
    expect(key).to_have_text("c")
    expect(key).to_be_visible()
    hint = page.locator(".lf-fp-field .lf-compose-placeholder").bounding_box()
    assert key.bounding_box()["x"] > hint["x"] + hint["width"] / 2, (
        "Reply ends the field"
    )
    page.keyboard.press("c")
    expect(field(page)).to_be_focused()
    expect(pips).to_have_count(0)


def test_an_open_thread_s_reply_stands_only_while_its_key_enters_the_field(
    browser, serve
):
    """An open thread's field ends in Reply and the key that enters it only while that
    key enters it, as the page's field ends in Comment and its key: once a walk goes on
    to a stop the thread's view leaves in sight, `c` writes there, and Reply goes with
    its key, leaving the walk's place alone beside the Leaf icon."""
    url = serve(QUESTION_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view).to_be_visible()
    placeholder = page.locator(".lf-fp-field .lf-compose-placeholder")
    reply = placeholder.locator(".lf-compose-placeholder-enters")
    key = placeholder.locator("kbd")
    expect(reply).to_have_text("Reply…")
    expect(key).to_have_text("c")
    expect(field(page)).to_have_attribute("placeholder", "Reply… c")

    page.keyboard.press("m")
    expect(page.locator(".lf-fp-field .lf-stops")).to_have_attribute(
        "aria-label", "1 of 2 waiting on me"
    )
    expect(view).to_be_visible()
    expect(placeholder).not_to_contain_text("Reply")
    expect(key).to_have_text("")
    expect(field(page)).not_to_have_attribute("placeholder", re.compile("Reply"))

    view.focus()
    expect(reply).to_have_text("Reply…")
    expect(key).to_have_text("c")


def test_thread_walk_pips_stay_through_resolving_and_switching(browser, serve):
    """Once the user walks threads with `t`, the panel's pips stay through resolving a
    multi-thread card, stepping with the card's Next button, toggling Open in panel /
    Show on page (including over the notice), resolving a sole-thread card (remaining
    pips stay at rest until stepping or clicking a pip), and resolving a panel thread
    that advances to another thread; resolving the final thread retires the strip."""
    url = serve(
        leaf_page(
            "thread walk",
            '<h1 id="t">Thread walk</h1>'
            '<p id="p0">First passage under review.</p>'
            '<p id="p1">Second passage under review.</p>',
        )
    )
    for section, text in [
        ("p0", "First on p0"),
        ("p0", "Second on p0"),
        ("p1", "Sole on p1"),
    ]:
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "anchor": {"element": section},
                "text": text,
            },
        )
    panel_comment(serve.page_dir, "General thread")
    page = floating(browser, url)
    pips = page.locator(".lf-fp-field .lf-stops")
    current_pip = pips.locator(".lf-stop[data-lf-current]")

    # `t` lands on the first thread; clicking the card's Next button keeps the walk live.
    page.locator("body").focus()
    page.keyboard.press("t")
    expect(pips).to_have_attribute("aria-label", "Thread 1 of 4")
    page.locator('.lf-margin-preview button[aria-label="Next thread"]').click()
    expect(pips).to_have_attribute("aria-label", "Thread 2 of 4")

    # Resolving one of two threads on p0 advances the card to the sibling and keeps pips.
    page.keyboard.press("Escape")
    with sending(page, "resolve second on p0"):
        page.keyboard.press("r")
    expect(pips).to_have_attribute("aria-label", "Thread 1 of 3")

    # Switching a walked thread into the panel keeps pips even over the notice.
    page.keyboard.press("p")
    expect(page.locator(panel_view("thread"))).to_be_visible()
    expect(pips).to_have_attribute("aria-label", "Thread 1 of 3")
    page.keyboard.press("p")
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    expect(pips).to_have_attribute("aria-label", "Thread 1 of 3")

    # Resolving a sole-thread card closes it to the page while keeping remaining pips at
    # rest; clicking a pip resumes on a thread.
    page.keyboard.press("t")
    expect(pips).to_have_attribute("aria-label", "Thread 2 of 3")
    with sending(page, "resolve sole on p1"):
        page.keyboard.press("r")
    expect(pips).to_have_attribute("aria-label", "2 threads")
    expect(current_pip).to_have_count(0)
    pips.locator(".lf-stop-press").last.click()
    expect(page.locator(panel_view("thread"))).to_be_visible()
    expect(pips).to_have_attribute("aria-label", "Thread 2 of 2")

    # Resolving the panel thread advances to the remaining card with pips intact;
    # resolving the final thread retires the strip cleanly.
    with sending(page, "resolve general thread"):
        page.keyboard.press("r")
    expect(pips).to_have_attribute("aria-label", "Thread 1 of 1")
    with sending(page, "resolve final"):
        page.keyboard.press("r")
    expect(pips).to_have_count(0)


def test_pressing_a_pip_never_opens_the_stop_that_takes_its_place(browser, serve):
    questions = "".join(
        f'<lf-group id="g{i}" label="Day {i}?"><h3 id="h{i}">Day {i}?</h3>'
        f'<lf-options id="day{i}"><lf-option id="yes{i}">Yes</lf-option>'
        f'<lf-option id="no{i}">No</lf-option></lf-options></lf-group>'
        for i in range(1, 4)
    )
    page = floating(browser, serve(leaf_page("Days", questions)))
    buttons = page.locator(".lf-stop-press")
    page.keyboard.press("m")
    expect(buttons).to_have_count(3)
    # As the first question leaves, the pointer stays over the second slot.
    buttons.nth(1).hover(position={"x": 4, "y": 10})
    page.mouse.down()
    with sending(page, "answer Day 1"):
        page.keyboard.press("1")
    expect(buttons).to_have_count(2)
    page.mouse.up()
    rendered(page)
    expect(page.locator(".lf-stop-press:hover")).to_have_attribute(
        "aria-label", "2 of 2 · Day 3?"
    )
    expect(page.locator("#g1")).to_be_focused()
    buttons.first.click()
    expect(page.locator("#g2")).to_be_focused()


def test_on_me_walk_pips_stay_between_answered_questions_until_leaving(browser, serve):
    """Answering the question an `m` walk stands on keeps the remaining On Me pips at
    rest while staying in or parked beside that question so `m` or a pip click carries
    on; clicking elsewhere on the page retires the strip."""
    page = floating(browser, serve(QUESTION_PAGE))
    pips = page.locator(".lf-fp-field .lf-stops")
    current_pip = pips.locator(".lf-stop[data-lf-current]")

    page.locator("body").focus()
    page.keyboard.press("m")
    expect(pips).to_have_attribute("aria-label", "1 of 2 waiting on me")
    with sending(page, "answer first question"):
        page.keyboard.press("1")
    expect(pips).to_have_attribute("aria-label", "1 waiting on me")
    expect(current_pip).to_have_count(0)

    # Moving within the answered question or parking with Escape keeps pips at rest;
    # clicking elsewhere on the page retires the parked walk.
    page.keyboard.press("ArrowDown")
    expect(pips).to_have_attribute("aria-label", "1 waiting on me")
    page.keyboard.press("Escape")
    expect(pips).to_have_attribute("aria-label", "1 waiting on me")
    page.locator("h1").click()
    expect(pips).to_have_count(0)

    # Stepping with `m` resumes onto the remaining stop, and answering it retires the strip.
    page.keyboard.press("m")
    expect(pips).to_have_attribute("aria-label", "1 of 1 waiting on me")
    with sending(page, "answer second question"):
        page.keyboard.press("1")
    expect(pips).to_have_count(0)


END_KEY = """() => {
  const press = document.querySelector('.lf-fp-field .lf-compose-press');
  if (press && press.checkVisibility({ visibilityProperty: true }))
    return press.getBoundingClientRect().right;
  const keys = [...document.querySelectorAll('.lf-fp-field kbd')].filter(
    (k) => k.textContent && k.checkVisibility({ visibilityProperty: true }));
  return keys.length ? keys.at(-1).getBoundingClientRect().right : null;
}"""


def test_the_field_s_end_press_stands_one_place_beside_the_leaf(browser, serve):
    """The empty field's end press, its word and key, stands as far from the Leaf icon
    in an open thread as on the page, and as far once the user has written in the
    thread's reply and stepped out of it: the field keeps the room of its corner only
    while Dictate or Send stands there, which is never beside the end press."""
    url = serve(QUESTION_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    page.locator("body").focus()
    on_page = page.evaluate(END_KEY)
    assert on_page is not None, "the page's field ends in a press and its key"
    page.keyboard.press("t")
    expect(field(page)).to_have_attribute("placeholder", "Reply… c")
    # Either engine moves a box by at least its layout unit (1/64 px in Chromium, 1/60 px
    # in Firefox), but Firefox reads an edge through float32, so an edge that holds still
    # can read a hundred-thousandth of a pixel off.
    assert page.evaluate(END_KEY) == pytest.approx(on_page, abs=0.01), (
        "Reply stands where the page's press does"
    )
    page.keyboard.press("c")
    expect(field(page)).to_be_focused()
    page.keyboard.press("Shift+Tab")
    expect(field(page)).not_to_be_focused()
    expect(field(page)).to_have_attribute("placeholder", "Reply… c")
    assert page.evaluate(END_KEY) == pytest.approx(on_page, abs=0.01), (
        "Reply stands there once the user has stepped out of the reply"
    )


def test_the_leaf_s_menu_stays_in_the_window_over_a_tall_view(browser, serve):
    """The Leaf icon opens its menu in the place of the view open above the row, however
    tall that stood, above the Leaf icon, and within a short window it keeps every row
    reachable."""
    page = floating(browser, serve(LONG_PAGE, comments=20))
    page.set_viewport_size({"width": 1280, "height": 360})
    open_threads(page)
    expect(page.locator(panel_view("threads"))).to_be_visible()
    settled(page)
    menu = panel_menu(page)
    expect(menu.locator(".lf-fp-item").first).to_be_visible()
    box = menu.bounding_box()
    leaf = page.locator(".lf-fp-leaf").bounding_box()
    assert box["y"] >= 0, f"the menu's top stands {-box['y']:.0f}px above the window"
    assert box["y"] + box["height"] <= leaf["y"], "the menu covers the Leaf icon"
    last = menu.locator(".lf-fp-item").last
    last.scroll_into_view_if_needed()
    expect(last).to_be_in_viewport()


def test_a_toggle_s_notice_shows_only_where_no_standing_words_say_it(browser, serve):
    """Annotations hidden is where the user stands, which the page field's standing
    words say at once. Hiding them offers Show annotations, the press that brings them
    back, which those words don't, so its notice shows there too, with the press and
    its key at the field's end, and a click on the press shows them; showing them
    again only undoes what the field said, so the field leaves its notice to them.
    Folded, the Leaf icon's peek says no standing words, so it shows both."""
    page = floating(browser, serve(LONG_PAGE, comments=1))
    hidden = page.locator(".lf-chrome[data-lf-annotations-hidden]")
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    expect_panel_says(page, "Annotations hidden · Show annotations g H")
    expect(page.locator(".lf-live")).to_have_text("Annotations hidden")
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    # Read once the press has drawn, while its notice's moment still stands.
    rendered(page)
    assert field(page).get_attribute("data-lf-says") == "status"
    assert "Annotations" not in (field(page).get_attribute("placeholder") or "")
    expect(page.locator(".lf-live")).to_have_text("Annotations shown")
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    expect(hidden).to_have_count(1)
    page.locator(".lf-fp-field .lf-compose-press").click()
    expect(hidden).to_have_count(0)
    page.keyboard.press(".")
    expect(page.locator(".lf-floating-panel")).to_have_attribute("data-lf-rest", "mark")
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    expect_panel_says(page, "Annotations hidden")
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    expect_panel_says(page, "Annotations shown")


def test_on_a_touchscreen_hiding_annotations_keeps_show_annotations_clickable(
    browser, serve
):
    """A touchscreen shows no key badges, while keeping external field-end controls
    clickable: hiding annotations from the menu offers Show annotations without a key
    badge, and tapping it restores annotations."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, serve(LONG_PAGE, comments=1), context=context)
    page.locator(".lf-fp-leaf").tap()
    panel_tab(page, "Menu").tap()
    page.locator(".lf-fp-item", has_text="Annotations").first.tap()
    page.locator(".lf-fp-item", has_text="Hide annotations").tap()
    expect(page.locator(".lf-chrome[data-lf-annotations-hidden]")).to_have_count(1)
    press = page.locator(".lf-fp-field .lf-compose-press")
    expect(press.locator(".lf-compose-press-word")).to_have_text("Show annotations")
    expect(press.locator("kbd")).to_have_count(0)
    press.tap()
    expect(page.locator(".lf-chrome[data-lf-annotations-hidden]")).to_have_count(0)


def test_a_gesture_s_notice_with_a_press_stays_until_the_next_input(browser, serve):
    """Hiding the annotations answers the user's own gesture with a press, Show
    annotations, so its notice stands its time and then until the user's next input:
    an input within its time leaves it standing, and the first one after takes it."""
    page = floating(clocked(browser), serve(LONG_PAGE, comments=1))
    offered = page.locator(
        ".lf-fp-field .lf-compose-press", has_text="Show annotations"
    )
    moment = render_floating_panel.notice_ms(page)
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    expect(offered).to_have_count(1)
    page.keyboard.press("ArrowDown")
    page.clock.run_for(moment * 2)
    rendered(page)
    expect(field(page)).to_have_attribute("data-lf-says", "notice")
    expect(offered).to_have_count(1)
    page.keyboard.press("ArrowDown")
    expect(offered).to_have_count(0)


def test_a_refused_resolve_takes_next_thread_from_under_the_pointer(held_events, serve):
    """A Resolve's notice stands no longer than its gesture does. A Resolve the log
    refuses puts the user back on its thread, so Next thread, which would walk them
    away from it, leaves the field's end, though the pointer rests on the panel."""
    browser, held = held_events
    url = serve(LONG_PAGE)
    for words in (
        "Is the window long enough?",
        "Who watches the weekend?",
        "Should the mobile cohort wait?",
    ):
        agent_said(serve.page_dir, panel_comment(serve.page_dir, words), "Noted.")
    page = floating(browser, url)
    open_threads(page)
    page.locator(".lf-fp-thread", has_text="Is the window long enough?").click()
    next_thread = page.locator(".lf-fp-field .lf-compose-press", has_text="Next thread")
    with page.expect_request("**/api/event"):
        page.locator(".lf-fp-head .lf-resolve").click()
    expect(next_thread).to_have_count(1)
    [resolve] = [r for r in held if r.request.post_data_json["kind"] == "resolve"]
    resolve.fulfill(json={"ok": False, "final": True, "error": "Please retry."})
    expect_panel_says(page, "Please retry")
    expect(next_thread).to_have_count(0)


def test_the_panel_folds_to_the_leaf_and_stays_folded(browser, serve):
    """Folding to the Leaf icon, from the Leaf menu or its key, is a choice the panel
    keeps across a reload, until the Leaf icon is pressed again; `c` still reaches the
    page's field, and Go-to's Threads door opens the panel's own Threads. Folded, the
    Leaf icon stands as far from the window's right edge as from its foot."""
    url = serve(LONG_PAGE, comments=1)
    page = floating(browser, url)
    page.locator(".lf-fp-leaf").click()
    page.locator(".lf-fp-item", has_text="Fold to the Leaf icon").click()
    panel = page.locator(".lf-floating-panel")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    expect(page.locator(".lf-fp-field")).to_be_hidden()
    settled(page)
    leaf = page.locator(".lf-fp-leaf").bounding_box()
    window = page.viewport_size
    right = window["width"] - (leaf["x"] + leaf["width"])
    foot = window["height"] - (leaf["y"] + leaf["height"])
    assert right == pytest.approx(foot, abs=0.5), (right, foot)

    page.reload()
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    page.locator(".lf-fp-leaf").click()
    expect(panel).to_have_attribute("data-lf-rest", "row")
    expect(panel).not_to_have_attribute("data-lf-open", re.compile("."))

    page.locator("body").focus()
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    page.keyboard.press("c")
    expect(field(page)).to_be_focused()
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    expect(page.locator(panel_view("threads"))).to_be_visible()

    # When On Me waits on the user, clicking the badged Leaf icon of the folded panel
    # opens On Me in one click.
    page.keyboard.press("Escape")
    panel_comment(serve.page_dir, "Ready to ship?", author="agent", question=True)
    told(page)
    page.locator("body").focus()
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    leaf_button = page.locator(".lf-fp-leaf")
    expect(leaf_button).to_have_accessible_name(re.compile(r"^On Me\b"))
    leaf_button.click()
    expect(panel).to_have_attribute("data-lf-rest", "row")
    expect(page.locator(panel_view("on-list"))).to_be_visible()


def test_a_thread_picked_from_the_list_over_its_card_leaves_the_row(browser, serve):
    """A thread picked from Threads can open its card where the list still stands. The
    list goes, and the row it opened from stays, since it hides none of the card."""
    row = "Some words of the row run on so that it fills the page and wraps, as prose does. "
    url = serve(
        titled_page(
            "Wide rows",
            "<style>main { max-width: none; width: 1300px }"
            " main p { max-width: none }</style>"
            + "".join(f"<p id=row{n}>{row * 3}</p>" for n in range(60)),
        ),
        comments=12,
    )
    thread = panel_comment(
        serve.page_dir,
        "Should every row run this wide? " * 40,
        {"element": "row9", "quote": "as prose does. Some words of the row run"},
    )
    page = open_page(browser, url)
    resized(page, 1512, 860)
    page.locator("#row9").evaluate(
        "row => scrollBy({top: row.getBoundingClientRect().top - 600,"
        " behavior: 'instant'})"
    )
    scroll_settled(page)
    open_threads(page)
    view = page.locator(panel_view("threads"))
    listed = view.bounding_box()
    view.locator(f'.lf-fp-thread[data-lf-key="{thread}"]').click()
    reply = page.locator(".lf-margin-preview leaf-text")
    expect(reply).to_be_focused()
    expect(view).to_have_count(0)
    box = reply.bounding_box()
    assert listed["y"] < box["y"] < listed["y"] + listed["height"], (listed, box)
    assert box["x"] < listed["x"] + listed["width"], (listed, box)
    assert listed["x"] < box["x"] + box["width"], (listed, box)
    expect(page.locator(".lf-floating-panel")).to_have_attribute("data-lf-rest", "row")


def test_on_me_opened_from_the_folded_icon_closes_to_it(browser, serve):
    """Looking at On Me from the folded Leaf icon leaves the panel folded, however the
    user puts it away and whichever tab they turned to, and changes nothing about the
    rest saved for every page. `.` folds the open view away too, and focus that lands
    under it takes it off the page. A view opened from the row still closes to the row."""
    page = floating(browser, serve(QUESTION_PAGE))
    panel = page.locator(".lf-floating-panel")
    leaf = page.locator(".lf-fp-leaf")
    on_me = page.locator(panel_view("on-list"))

    def look():
        leaf.click()
        expect(on_me).to_be_visible()
        # The view opens from the icon's corner, so where it stands is read at rest.
        settled(page)

    page.locator("body").focus()
    if panel.get_attribute("data-lf-rest") != "mark":
        page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    rest = preferred_rest(page)
    puts_away = {
        "the icon again": leaf.click,
        "Escape": lambda: page.keyboard.press("Escape"),
        "Escape from Threads": lambda: (
            page.locator(".lf-fp-tab", has_text="Threads").click(),
            expect(page.locator(panel_view("threads"))).to_be_visible(),
            page.keyboard.press("Escape"),
            expect(page.locator(".lf-fp-view")).to_have_count(0),
        ),
        "its close": page.locator(".lf-fp-close").click,
        "a press beside it": lambda: page.mouse.click(5, 5),
        "the fold key": lambda: page.keyboard.press("."),
        "a page's key taking focus under it": lambda: (
            page.evaluate(
                """() => {
                  const view = document.querySelector('.lf-fp-view');
                  const under = view.getBoundingClientRect();
                  const link = document.createElement('a');
                  link.href = '#t';
                  link.textContent = 'Under the view';
                  link.style.cssText = `position: fixed; left: ${under.left + 40}px;`
                    + ` top: ${under.top + 60}px; width: 90px; height: 20px`;
                  document.querySelector('main').append(link);
                  document.addEventListener('keydown', (event) => {
                    if (event.key === 'F8') link.focus();
                  });
                }"""
            ),
            page.keyboard.press("F8"),
        ),
    }
    for name, put_away in puts_away.items():
        look()
        put_away()
        expect(on_me, name).to_have_count(0)
        expect(panel, name).to_have_attribute("data-lf-rest", "mark")
        expect(leaf, name).to_have_attribute("aria-expanded", "false")
        assert preferred_rest(page) == rest, name

    page.locator("body").focus()
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    look()
    page.keyboard.press("Escape")
    expect(on_me).to_have_count(0)
    expect(panel).to_have_attribute("data-lf-rest", "row")


def test_folding_from_the_menu_draws_the_panel_folded_at_once(browser, serve):
    """The menu's Fold row folds as `.` does, and the Leaf icon's dot is written once:
    the menu's put-away stands the empty field in the row, which says an error about
    nothing in the dot's place, and the fold then gives the dot back, so a press that
    drew the row's posture at each step would take the dot away and put it back. The
    browser fixture fails the test on that restated write (write_watch.js)."""
    page = floating(browser, serve(LONG_PAGE))
    raised_errors.raise_all(page, ["Link not copied"])
    expect(field(page)).to_have_attribute("data-lf-says", "error")
    dot = page.locator(".lf-fp-leaf .lf-fp-error-dot")
    expect(dot).to_be_hidden()
    page.locator(".lf-fp-leaf").click()
    expect(dot).to_be_visible()
    panel_menu(page).locator(".lf-fp-item", has_text="Fold to the Leaf icon").click()
    expect(page.locator(".lf-floating-panel")).to_have_attribute("data-lf-rest", "mark")
    expect(dot).to_be_visible()


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_the_leaf_travels_with_its_fold_and_reverses_from_where_it_stands(
    browser, serve, scheme
):
    """The mark rides the box into its corner and back, while the row's words come out
    of the box's leading edge clear of it; its button receives focus at once. Reversing starts from where it
    is drawn, and reduced motion takes the endpoint."""
    from io import BytesIO

    from PIL import Image

    page = floating(browser, serve(LONG_PAGE, comments=1))
    resized(page, 675, 898)
    page.emulate_media(reduced_motion="no-preference", color_scheme=scheme)
    field(page).click()
    # A picture wide enough to reach beyond the unfolding box's horizontal cut
    # exercises whether its top can hang above that box throughout the reveal.
    paste_image(field(page), solid_png(240, 120, (255, 128, 64)))
    shelf = page.locator(".lf-fp-box .lf-compose-media-item")
    expect(shelf).to_have_count(1)
    expect(shelf.locator("img")).to_have_js_property("complete", True)
    page.keyboard.press("Escape")
    settled(page)
    panel = page.locator(".lf-floating-panel")
    leaf = page.locator(".lf-fp-leaf")
    mark = panel.locator(".lf-fp-leaf > svg[data-lf-icon=leaf]")

    def reading():
        return mark.evaluate("""node => {
          const box = node.getBoundingClientRect();
          let opacity = 1;
          for (let at = node; at; at = at.parentElement)
            opacity *= Number(getComputedStyle(at).opacity);
          return {x: box.x + box.width / 2, y: box.y + box.height / 2, opacity};
        }""")

    def seek(progress):
        page.evaluate(
            """progress => document.querySelector('.lf-floating-panel')
              .getAnimations({subtree: true})
              .filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime))
              .forEach(a => {
                a.pause();
                const dur = Number(a.effect.getTiming().duration);
                if (progress >= 1) a.finish();
                else a.currentTime = dur * progress;
              })""",
            progress,
        )
        one_frame(page)
        return reading()

    def paints():
        pixels = Image.open(BytesIO(page.screenshot(clip=mark.bounding_box()))).convert(
            "L"
        )
        low, high = pixels.getextrema()
        assert isinstance(low, (int, float)) and isinstance(high, (int, float))
        assert high - low > 32, (low, high)

    _held = hold_page_motion(page)
    row = reading()
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    first = seek(0)
    assert first == pytest.approx(row, abs=1)
    middle = seek(0.3)
    paints()
    folded = seek(1)
    target = leaf.bounding_box()
    assert row["x"] < middle["x"] < folded["x"]
    assert middle["opacity"] == folded["opacity"] == 1
    assert folded["x"] == pytest.approx(target["x"] + target["width"] / 2, abs=0.5)

    leaf.focus()
    page.keyboard.press("Enter")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    assert seek(0) == pytest.approx(folded, abs=1)
    paints()
    mid_open = seek(0.3)
    assert row["x"] < mid_open["x"] < folded["x"]
    assert seek(1) == pytest.approx(row, abs=1)
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    # Turn back before arrival. Native CSS transition retargets smoothly from the
    # current mid-flight position while focus takes its new target.
    middle = seek(0.3)
    leaf.focus()
    page.keyboard.press("Enter")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    assert seek(0) == pytest.approx(middle, abs=1)
    paints()
    expect(leaf).to_be_focused()
    back = seek(0.3)
    paints()
    assert row["x"] < back["x"] < middle["x"]
    assert back["opacity"] == 1
    assert seek(1) == pytest.approx(row, abs=1)

    settled(page)
    expect(shelf).to_be_visible()
    page.emulate_media(reduced_motion="reduce")
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    one_frame(page)
    target = leaf.bounding_box()
    assert reading()["x"] == pytest.approx(target["x"] + target["width"] / 2, abs=0.5)
    assert not page.evaluate(
        "() => document.querySelector('.lf-floating-panel')"
        ".getAnimations({subtree: true}).length"
    )


def test_the_folded_leaf_keeps_its_badge_and_face_through_motion(browser, serve):
    """The count travels as part of the Leaf icon, including a reversed fold, and
    finishing the motion does not replace the Leaf icon's contour with a different
    resting shape."""
    from io import BytesIO

    from PIL import Image, ImageChops

    page = floating(browser, serve(QUESTION_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    leaf = page.locator(".lf-fp-leaf")
    write(
        field(page),
        "A tall draft\nwith several\nlines to keep\nwhile the panel\nfolds away.",
    )
    # Tab walks from the field past its presses to the Leaf icon at the row's end.
    for _ in range(4):
        page.keyboard.press("Tab")
        if leaf.evaluate("node => node === document.activeElement"):
            break
    expect(leaf).to_be_focused()
    # The Tab opened the Leaf icon's tooltip, which would follow the Leaf icon through
    # the fold; what this reads is the Leaf icon.
    put_preview_away(page)
    settled(page)

    def shape():
        return page.evaluate("""() => ({
          surface: document.querySelector('.lf-fp-card').getBoundingClientRect().toJSON(),
          leaf: document.querySelector('.lf-fp-leaf').getBoundingClientRect().toJSON(),
        })""")

    def seek(progress):
        page.evaluate(
            """progress => document.querySelector('.lf-floating-panel')
              .getAnimations({subtree: true})
              .filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime))
              .forEach(a => {
                a.pause();
                a.currentTime = Number(a.effect.getTiming().duration) * progress;
              })""",
            progress,
        )
        one_frame(page)

    def attachment():
        return page.locator(".lf-fp-badge").evaluate("""badge => {
          const mark = document.querySelector('.lf-fp-leaf').getBoundingClientRect();
          const count = badge.getBoundingClientRect();
          return {x: count.right - mark.right, y: count.top - mark.top};
        }""")

    _held = hold_page_motion(page)
    page.keyboard.press(".")
    expect(page.locator(".lf-fp-badge")).to_have_text("2")
    seek(0.2)
    offset = attachment()
    first = leaf.bounding_box()["x"]
    sample = shape()
    for edge in ("left", "top"):
        assert sample["leaf"][edge] >= sample["surface"][edge] - 0.5, sample
    for edge in ("right", "bottom"):
        assert sample["leaf"][edge] <= sample["surface"][edge] + 0.5, sample
    seek(0.8)
    assert attachment() == pytest.approx(offset, abs=0.25)
    assert leaf.bounding_box()["x"] > first
    page.keyboard.press("Enter")
    seek(0.3)
    page.keyboard.press(".")
    seek(0.2)
    assert attachment() == pytest.approx(offset, abs=0.25)
    seek(1 - 1e-4)
    assert attachment() == pytest.approx(offset, abs=0.25)
    clip = leaf.bounding_box()
    before = Image.open(BytesIO(page.screenshot(clip=clip))).convert("RGB")
    page.evaluate(
        "() => document.querySelector('.lf-floating-panel')"
        ".getAnimations({subtree: true}).forEach(a => a.finish())"
    )
    settled(page)
    after = Image.open(BytesIO(page.screenshot(clip=clip))).convert("RGB")
    difference = ImageChops.difference(before, after)
    extrema = difference.getextrema()
    assert all(isinstance(channel, tuple) for channel in extrema)
    assert max(channel[1] for channel in extrema if isinstance(channel, tuple)) <= 8


def control_ink(shot, box, colour, inset):
    """`colour`'s ink box in the screenshot `shot` among the pixels of the control at
    `box` that lie `inset` px inside its edges (outside, where negative)."""
    left, top = box["x"] + inset, box["y"] + inset
    right = box["x"] + box["width"] - inset
    bottom = box["y"] + box["height"] - inset
    found = ink_box(shot.crop((left, top, right, bottom)), near(colour))
    return found and (found[0] + left, found[1] + top, found[2] + left, found[3] + top)


def test_the_leaf_paints_inside_its_focus_ring_after_folding(browser, serve):
    """Pointer and keyboard folds finish with a visible mark at the control's
    centre, inside its keyboard ring. Motion sampling is a probe journey
    (`leaf_dev.panel_paint`); receiving an intermediate screencast frame is not a
    functional guarantee."""
    from io import BytesIO

    from PIL import Image

    page = floating(browser, serve(leaf_page("fold", '<h1 id="title">Fold</h1>')))
    page.emulate_media(reduced_motion="no-preference")
    leaf = page.locator(".lf-fp-leaf")
    colours = mark_colours(leaf)

    for route, action in ROUTES:
        if action == ".lf-fp-minimize":
            card = page.locator(".lf-fp-card").bounding_box()
            page.mouse.move(card["x"] + 20, card["y"] + card["height"] - 6)
        if route == "keyboard" and action == ".":
            field(page).click()
            # Past the field's control in its corner, to the row's end.
            page.keyboard.press("Tab")
            page.keyboard.press("Tab")
            expect(leaf).to_be_focused()
            colours["ring"] = mark_colours(leaf)["ring"]
        if route == "keyboard":
            page.keyboard.press(action)
        else:
            page.locator(action).click()
        settled(page)
        expect(leaf).to_be_focused()
        expect(page.locator(".lf-floating-panel")).to_have_attribute(
            "data-lf-rest", "mark" if action in (".", ".lf-fp-minimize") else "row"
        )
        box = leaf.bounding_box()
        shot = Image.open(BytesIO(page.screenshot())).convert("RGB")
        # Only the control's own pixels count. The row's words beside it, and the
        # ring's anti-aliased edge, can share the mark's colour, as they do while no
        # session holds the page and the mark has no tone. The ring stands on the
        # control's edge (`--lf-ring-at`), the mark well inside it.
        mark = control_ink(shot, box, colours["mark"], 4)
        assert mark is not None, (route, action)
        mark_center = ((mark[0] + mark[2]) / 2, (mark[1] + mark[3]) / 2)
        assert mark_center == pytest.approx(
            (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2), abs=2
        ), (route, action, mark, box)
        if route == "keyboard":
            ring = control_ink(shot, box, colours["ring"], -8)
            assert ring is not None, action
            assert ring[0] <= mark[0] < mark[2] <= ring[2], (action, mark, ring)
            assert ring[1] <= mark[1] < mark[3] <= ring[3], (action, mark, ring)
            ring_center = ((ring[0] + ring[2]) / 2, (ring[1] + ring[3]) / 2)
            assert mark_center == pytest.approx(ring_center, abs=2), (
                action,
                mark,
                ring,
            )


def test_a_new_line_past_the_field_s_height_scrolls_into_view(browser, serve):
    """Shift+Enter at the field's height limit scrolls the new, empty line into view,
    as typing a character does, rather than leaving the caret below the field."""
    page = floating(browser, serve(LONG_PAGE))
    box = field(page)
    box.click()
    page.keyboard.type("line")
    for _ in range(20):
        page.keyboard.press("Shift+Enter")
    page.wait_for_function(
        # Within a line of the end: the reveal keeps the field's scroll padding.
        """box => box.scrollHeight > box.clientHeight
            && box.scrollTop + box.clientHeight >= box.scrollHeight - 10""",
        arg=box.element_handle(),
    )


def test_a_pointer_folds_the_panel_from_its_corner(browser, serve):
    """A round button on the box's bottom-left corner folds the panel on both the row
    and open views, shown only while the pointer is near that corner, so the resting
    panel and the row under a pointer passing over the field carry no extra control; it
    takes no Tab stop, since the menu's row and `.` fold from the keyboard."""
    page = floating(browser, serve(LONG_PAGE, comments=1))
    minimize = page.locator(".lf-fp-minimize")
    page.mouse.move(5, 5)
    expect(minimize).to_be_hidden()
    expect(minimize).to_have_attribute("tabindex", "-1")
    card = page.locator(".lf-fp-card").bounding_box()
    page.mouse.move(card["x"] + card["width"] / 2, card["y"] + card["height"] / 2)
    expect(minimize).to_be_hidden()
    # Neither on the Leaf icon nor at top-left.
    page.locator(".lf-fp-leaf").hover()
    expect(minimize).to_be_hidden()
    page.mouse.move(card["x"] + 20, card["y"] + 6)
    expect(minimize).to_be_hidden()
    page.mouse.move(card["x"] + 20, card["y"] + card["height"] - 6)
    expect(page.get_by_role("button", name="Fold to the Leaf icon")).to_be_visible()
    button = minimize.bounding_box()
    # It rides the bottom-left corner, standing out past it as every corner mark does.
    overhang = page.evaluate(
        "parseFloat(getComputedStyle(document.documentElement)"
        ".getPropertyValue('--lf-mark-overhang'))"
    )
    assert button["x"] == pytest.approx(card["x"] - overhang, abs=1)
    assert button["y"] + button["height"] == pytest.approx(
        card["y"] + card["height"] + overhang, abs=1
    )
    # Opening a view grows upward from the same bottom edge, so the mark stays under the
    # still pointer and stays clear of the open view's top-left head controls.
    page.locator("body").focus()
    for keys in ("g", "Shift+t"):
        page.keyboard.press(keys)
    expect(page.locator(".lf-fp-view")).to_have_attribute("data-lf-route", "threads")
    expect(minimize).to_be_visible()
    assert minimize.bounding_box() == button
    open_card = page.locator(".lf-fp-card").bounding_box()
    page.mouse.move(open_card["x"] + 20, open_card["y"] + 6)
    expect(minimize).to_be_hidden()
    page.mouse.move(open_card["x"] + 20, open_card["y"] + open_card["height"] - 6)
    expect(minimize).to_be_visible()
    # Clicking it from an open view folds straight to the Leaf icon and runs the fold
    # command, as the menu's row does, so the press is announced and logged like any
    # other.
    commands_ran.record(page)
    minimize.click()
    expect(page.locator(".lf-floating-panel")).to_have_attribute("data-lf-rest", "mark")
    expect(page.locator(".lf-fp-view")).to_have_count(0)
    expect(minimize).to_be_hidden()
    assert commands_ran.ids(page) == ["panel.floating.fold"]


def test_enter_in_the_menu_s_search_says_once_which_command_it_ran(browser, serve):
    """Enter in the menu's search presses the first row it found, which hands the user
    back the place they had and runs its command: one gesture, said once, as the row's
    command under Enter."""
    page = floating(browser, serve(LONG_PAGE, comments=1))
    panel_menu(page)
    commands_ran.record(page)
    page.keyboard.type("Capture area")
    rendered(page)
    page.keyboard.press("Enter")
    expect(page.locator("html")).to_have_attribute("data-lf-capture-area", "")
    assert commands_ran.said(page) == [["capture.area.open", "Enter"]]
    page.keyboard.press("Escape")
    expect(page.locator("html")).not_to_have_attribute("data-lf-capture-area", "")


def test_questions_are_answered_where_they_are_read_on_me(browser, serve):
    """On Me lists what waits on the user, and each question takes its answer there, by the
    widget's own choice: the event is the widget's action. The answered card keeps its
    place and height, so the next question does not move under the pointer, and
    Undo takes the answer back."""
    page = floating(browser, serve(QUESTION_PAGE))
    leaf = page.locator(".lf-fp-leaf")
    expect(leaf.locator(".lf-fp-badge")).to_have_text("2")
    leaf.click()
    view = page.locator(panel_view("on-list"))
    # While the view stands, its On Me tab carries the count the Leaf icon does.
    owed = panel_tab(page, "On Me").locator(".lf-fp-count")
    expect(owed).to_have_text("2")
    cards = view.locator(".lf-fp-on-item")
    expect(cards).to_have_count(2)
    expect(cards.first).to_contain_text("How should the schema migrate?")
    settled(page)
    first, second = cards.first.bounding_box(), cards.nth(1).bounding_box()
    show = cards.first.locator(".lf-fp-show")
    shown = show.bounding_box()
    with sending(page, "the answer"):
        cards.first.locator(".lf-fp-answer", has_text="Shim").click()
    answer = events_model.read_events(serve.page_dir)[-1]
    assert (answer["kind"], answer["widget"]) == ("action", "schema")
    expect(cards.first.locator(".lf-fp-said")).to_have_text(
        re.compile(r"^Answered: Shim the old schema")
    )
    expect(owed).to_have_text("1")
    assert cards.first.bounding_box() == first
    assert cards.nth(1).bounding_box() == second
    assert show.bounding_box() == shown

    with sending(page, "the undo"):
        cards.first.get_by_role("button", name="Undo").click()
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "undo"
    expect(cards.first.locator(".lf-fp-answer", has_text="Shim")).to_be_visible()
    expect(owed).to_have_text("2")
    assert show.bounding_box() == shown
    # The pressed Undo is gone, and Escape still puts the view away.
    page.keyboard.press("Escape")
    expect(view).to_have_count(0)


def test_on_me_groups_by_goal_and_on_claude_shows_its_steps_by_state(browser, serve):
    """While an open goal gives the user a step, On Me groups by goal until the user picks
    another grouping: under each goal's band what the agent asked for it, and what stands
    under no goal last. On Claude lists work by state, without the goal, which only waits
    on its steps. The plan above it shows each open goal's steps in order, and takes the
    user to On Me for a step that needs them."""
    url = serve(QUESTION_PAGE)

    def leaf(*args) -> dict:
        written = CliRunner().invoke(cli_model.cli, [*args], input=None)
        assert written.exit_code == 0, written.output
        return json.loads(written.output.splitlines()[-1])

    page_dir = str(serve.page_dir)

    def task(title, *flags) -> str:
        return leaf("task", "create", page_dir, "page", "--title", title, *flags)["id"]

    goal = task("Ship the migration")
    under = ("--parent", goal)
    reading, asking = task("Read the old schema", *under), task("Ask the DBA", *under)
    leaf(
        *("thread", "create", page_dir, "--element", "schema-decision", *under),
        *("--title", "Downtime", "--question", "--text", "How long may writes stop?"),
    )
    task("Write the note", "--status", "later", *under)
    tidying = task("Tidy the changelog")
    sorting = task("Sort the entries", "--parent", tidying)
    noted = "Notes in " + "https://example.com/schema/" * 4
    leaf("task", "status", page_dir, reading, "done", "--text", noted)
    leaf("task", "status", page_dir, asking, "dropped", "--text", "Not needed")
    leaf("task", "status", page_dir, sorting, "done")
    leaf("task", "status", page_dir, tidying, "done", "--text", "In the changelog")
    page = floating(browser, url)
    page.locator(".lf-fp-leaf").click()
    view = page.locator(panel_view("on-list"))
    expect(page.get_by_role("combobox", name="Group On Me")).to_have_value("plan")
    # A question about one the page asks shares its row, which stands under the goal.
    expect(view.locator(".lf-fp-on-list > .lf-rows-head")).to_have_text(
        [
            re.compile(r"^\s*Ship the migration\s*$"),
            re.compile(r"^\s*Not in the plan\s*$"),
        ]
    )

    tabs = page.locator(".lf-fp-filters button")
    expect(tabs).to_have_text(["Menu", "On Me 2", "On Claude 1", "Threads 1"])
    page.keyboard.press("g")
    page.keyboard.press("Shift+a")
    expect(page.locator(".lf-fp-title")).to_have_text("On Claude")
    expect(view.locator(".lf-fp-on-line .lf-fp-label")).to_have_text(["Write the note"])
    expect(view.locator(".lf-fp-latest")).to_contain_text("In the changelog")
    # A finished goal is among what the agent has done rather than in the plan.
    outline = view.locator(".lf-fp-settled", has_text="Plan")
    expect(outline).to_have_text(re.compile(r"^\s*Plan · Ship the migration\s*1 of 3$"))
    expect(outline).to_have_attribute("aria-expanded", "false")
    expect(view.locator(".lf-fp-on-line")).to_be_focused()
    page.keyboard.press("ArrowUp")
    expect(outline).to_be_focused()
    page.keyboard.press("Enter")
    expect(outline).to_have_text(re.compile(r"^\s*Plan$"))
    expect(page.locator(".lf-fp-plan-goal")).to_have_text(
        re.compile(r"Ship the migration\s*1 of 3")
    )
    plan_steps = page.locator(".lf-fp-plan").first.locator(
        ":scope > .lf-fp-plan-steps > .lf-fp-plan-step"
    )
    expect(plan_steps).to_have_count(4)
    expect(plan_steps.nth(0).get_by_role("img")).to_have_accessible_name("Done")
    # The words a step's end gave read whole.
    detail = plan_steps.nth(0).locator(".lf-fp-plan-detail")
    expect(detail).to_have_text(noted)
    assert detail.evaluate("el => el.scrollWidth <= el.clientWidth")
    plan_steps.nth(2).locator(".lf-fp-plan-tag").click()
    expect(page.locator(".lf-fp-title")).to_have_text("On Me")
    expect(panel_tab(page, "On Me")).to_be_focused()
    panel_tab(page, "On Claude").click()
    expect(outline).to_have_attribute("aria-expanded", "true")
    expect(detail).to_be_visible()
    expect(show_done(page)).to_have_count(4)


def test_only_an_open_thread_says_new_in_threads(browser, serve):
    """Threads marks the row with the news dot, which says New to assistive tech, only
    on an open thread the user hasn't read, as the Leaf icon's dot counts: a resolved
    thread's unread message, under the Resolved heading, says nothing new."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?", author="agent")
    closed = panel_comment(serve.page_dir, "Is the room booked?", author="agent")
    thread_model.cmd_resolve(serve.page_dir, closed)
    page = floating(browser, url)
    open_threads(page)
    view = page.locator(panel_view("threads"))
    open_row = view.locator(".lf-fp-thread:not([data-lf-resolved])")
    expect(open_row.locator(".lf-fp-news-mark")).to_have_text("New")
    expect(open_row).to_have_attribute("data-lf-unread", "")
    resolved = show_resolved(page)
    expect(resolved).to_contain_text("Is the room booked?")
    expect(resolved.locator(".lf-fp-news-mark")).to_have_text("")
    expect(resolved).not_to_have_attribute("data-lf-unread", "")


def test_on_claude_lists_its_work_in_hand_queued_and_done_or_says_it(
    browser, serve, monkeypatch
):
    """On Claude is the agent's work list: what it has running, what stalled, what is
    up next, what is deferred to later, what is on hold, and what it finished, a line
    each with its stage and how long it has stood there, and under the running work,
    what its running step wrote. The chooser at its foot shows the same work as a
    summary instead, a choice the browser keeps across a reload."""
    from leaf.base import sessions as sessions_model

    url = serve(LONG_PAGE)
    page_dir = serve.page_dir
    claim = record_claim(page_dir)
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", claim["id"])

    def task(*args):
        done = CliRunner().invoke(cli_model.cli, ["task", *args])
        assert done.exit_code == 0, done.output
        return json.loads(done.output.strip().splitlines()[-1])

    drafting = task(
        "create", str(page_dir), "page", "--title", "Draft the release note"
    )
    stalled = task("create", str(page_dir), "page", "--title", "Replay the trace")
    task("create", str(page_dir), "page", "--title", "Check the rollout")
    task(
        "create",
        str(page_dir),
        "page",
        "--title",
        "Polish the docs",
        "--status",
        "later",
    )
    task(
        "create",
        str(page_dir),
        "page",
        "--title",
        "Merge the release",
        "--status",
        "on_hold",
        "--text",
        "its review",
    )
    tidied = task("create", str(page_dir), "page", "--title", "Tidy the wording")
    task("status", str(page_dir), tidied["id"], "done")
    # A start holds while the generation that wrote it lives, so start `stalled` in a
    # generation that then ends, and `drafting` in the one that takes the claim up
    # after: `stalled` lands in the `Stalled` band and `drafting` in `Running`.
    task(
        "status",
        str(page_dir),
        stalled["id"],
        "running",
        "--text",
        "Replaying the trace",
    )
    sessions_model.end_session(claim["id"])
    record_claim(page_dir, turn="turn-after-restart")
    task(
        "status",
        str(page_dir),
        drafting["id"],
        "running",
        "--text",
        "Drafting the note's first line",
    )
    page = floating(browser, url)
    open_on_me(page)
    page.locator(".lf-fp-filters button", has_text="On Claude").click()
    view = page.locator(panel_view("on-list"))
    show_done(page)
    expect(view.locator(".lf-fp-on-list > .lf-rows-head")).to_have_text(
        [
            re.compile(r"^\s*Running\s*$"),
            re.compile(r"^\s*Stalled\s*$"),
            re.compile(r"^\s*Up next\s*$"),
            re.compile(r"^\s*Later\s*$"),
            re.compile(r"^\s*On hold\s*$"),
            re.compile(r"^\s*Done\s*1\s*$"),
        ]
    )
    lines = view.locator(".lf-fp-on-line")
    expect(lines.locator(".lf-fp-label")).to_have_text(
        [
            "Draft the release note",
            "Replay the trace",
            "Check the rollout",
            "Polish the docs",
            "Merge the release",
            "Tidy the wording",
        ]
    )
    expect(lines.locator(".lf-fp-on-says > .lf-fp-value")).to_have_text(
        [
            re.compile(r"^\s*\S+$"),
            re.compile(r"^Stopped \S+$"),
            "Waiting on its review",
            re.compile(r"^Done \S+$"),
        ]
    )
    # Started work (running or stalled) says what its step wrote under its name, and its
    # card opened shows that line rather than a second copy.
    expect(lines.locator(".lf-fp-running")).to_have_text(
        ["Drafting the note's first line", "Replaying the trace"]
    )
    lines.first.click()
    expect(view.locator(".lf-fp-on-item[data-lf-open] .lf-fp-running")).to_have_text(
        "Drafting the note's first line"
    )
    expect(view.locator(".lf-fp-answers .lf-fp-said")).to_have_count(0)

    chooser = page.get_by_role("combobox", name="Show On Claude as")
    expect(chooser).to_have_value("list")
    chooser.select_option("summary")
    summary = view.locator(".lf-fp-work-summary")
    # Leaf says the summary, and the agent's own words, its line and a task's title,
    # stand in its own face within it.
    expect(summary).to_contain_text(
        "Working on 1; 1 stalled, 1 up next, 1 later, 1 on hold. Now: Drafting the note's first line."
    )
    expect(summary.locator(".lf-fp-latest")).to_contain_text("Tidy the wording")
    # Its age is a time, which says when to a pointer, as every age the panel shows:
    # its weekday, date, year, time of day and zone, as the browser writes them.
    assert re.fullmatch(
        r"\w{3},? .+ \d{4}, \d{1,2}:\d{2}.* .+",
        preview_text(summary.locator("time")),
    )
    expect(summary.locator('[data-lf-voice="agent"]')).to_have_text(
        ["Drafting the note's first line", "Done"]
    )
    expect(view.locator(".lf-fp-on-line")).to_have_count(0)

    page.reload()
    wait_until_ready(page)
    open_on_me(page)
    page.locator(".lf-fp-filters button", has_text="On Claude").click()
    expect(page.get_by_role("combobox", name="Show On Claude as")).to_have_value(
        "summary"
    )
    expect(view.locator(".lf-fp-work-summary")).to_be_visible()


def test_versions_travel_opens_in_the_panel(browser, serve):
    """Version travel opens Versions over the Leaf menu, whatever route asks for it:
    the menu's row, which names the key as keys, apart from its value, once focus
    leaves the menu's search, and that key. It lists each version with its note, marks
    the one shown, and travels to another."""
    url = serve(LONG_PAGE)
    stamp_page(
        serve.page_dir, LONG_PAGE.replace("Paragraph 0.", "Paragraph zero."), "two"
    )
    page = floating(browser, url)
    view = page.locator(panel_view("versions"))
    menu = panel_menu(page)
    row = menu.locator('.lf-fp-item[data-lf-row="versions"]')
    expect(row.locator(".lf-fp-value")).to_have_text(re.compile(r"^v\d+$"))
    page.keyboard.press("Shift+Tab")
    keys = row.locator(".lf-binding-sequence")
    expect(keys.locator("kbd.lf-key-badge")).to_have_text(["g", "V"])
    expect(keys).to_have_attribute("aria-label", "g then V")
    # Versions has an arrow after its shortcut; direct actions do not. Both
    # shortcuts end in one column, with copy icons and arrows in the next one.
    ends = menu.locator(".lf-binding-sequence:visible").evaluate_all(
        "nodes => nodes.map(node => node.getBoundingClientRect().right)"
    )
    assert len(ends) >= 2
    assert max(ends) - min(ends) <= 0.5, ends
    icons = menu.locator(
        ".lf-fp-end > :is(.lf-fp-chevron, .lf-fp-copy-icon):visible"
    ).evaluate_all(
        "nodes => nodes.map(node => {const box = node.getBoundingClientRect(); "
        "return box.x + box.width / 2;})"
    )
    assert len(icons) >= 2
    assert max(icons) - min(icons) <= 0.5, icons
    row.click()
    expect(view).to_be_visible()
    expect(page.locator(".lf-fp-head .lf-fp-back")).to_have_accessible_name(
        "Back to Menu"
    )
    page.keyboard.press("Escape")
    panel_settled(page, view="menu")
    page.keyboard.press("Escape")
    panel_settled(page, open=False)
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    expect(view).to_be_visible()
    expect(view.locator(".lf-fp-version")).to_have_count(2)
    expect(view.locator(".lf-fp-version[data-lf-current]")).to_contain_text("Showing")
    # Each version says the note its stamp gave it after its name, whole on hover, and a
    # listener hears the name and the note as two words, the note once.
    expect(view.locator(".lf-fp-note")).to_have_text(["two", "t"])
    first = view.locator(".lf-fp-version .lf-fp-item").first
    expect(first).to_have_accessible_name("v2 (latest) two")
    expect(first).to_have_accessible_description("")
    # Opened by its key, the view stands on the version the page shows, the tab's v1,
    # wherever pressed; its list is one stop for Tab, which the arrows walk.
    versions = view.locator(".lf-fp-version > .lf-fp-item")
    expect(versions.nth(1)).to_be_focused()
    page.keyboard.press("ArrowUp")
    expect(versions.first).to_be_focused()
    page.keyboard.press("End")
    expect(versions.nth(1)).to_be_focused()
    expect(view.locator("[tabindex='0']")).to_have_count(1)

    # Clicking the latest version returns to the live root URL rather than pinning it.
    other = view.locator(".lf-fp-version:not([data-lf-current]) .lf-fp-label")
    other.click()
    expect(page).to_have_url(re.compile(r"^https?://[^/]+/[0-9a-f]{16}/$"))


def test_a_finger_reads_a_version_s_note_whole(browser, serve):
    """A row cuts a version's note to its end, whole on hover, which a finger never
    has, so under one each note stands whole on the lines under its version's name."""
    url = serve(LONG_PAGE)
    note = (
        "Moved the rollout decision into its own section and reordered shutdown so "
        "cleanup runs after the supervisor collects output"
    )
    stamp_page(
        serve.page_dir, LONG_PAGE.replace("Paragraph 0.", "Paragraph zero."), note
    )
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, url, context=context)
    words = panel_menu(page, "versions", touch=True).locator(
        ".lf-fp-note", has_text="supervisor"
    )
    expect(words).to_have_text(note)
    assert words.evaluate("""note => {
      const row = note.closest('.lf-fp-label').getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(note);
      return [...range.getClientRects()].every(
        (line) => line.right <= row.right + 0.5 && line.bottom <= row.bottom + 0.5);
    }""")


def test_versions_takes_a_version_s_number(browser, serve):
    """A version's number shows that version, not the row in that place, and `?` lists
    the numbers among the panel's keys. The page's other keys answer in Versions as
    they do in Threads."""
    url = serve(LONG_PAGE)
    for words, note in (("Paragraph zero.", "two"), ("Paragraph nought.", "three")):
        stamp_page(serve.page_dir, LONG_PAGE.replace("Paragraph 0.", words), note)
    page = floating(browser, url)
    view = page.locator(panel_view("versions"))
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    expect(view.locator(".lf-fp-version")).to_have_count(3)
    # The tab shows v1, the last row, which the key stands on.
    shown = view.locator(".lf-fp-version[data-lf-current] > .lf-fp-item")
    expect(shown).to_have_accessible_name(re.compile(r"^v1\b"))
    expect(shown).to_be_focused()

    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(
        reference.locator(
            '[role=option][data-lf-command="panel.floating.versions.pick"] kbd'
        )
    ).to_have_text(["1–3"])
    page.keyboard.press("Escape")
    expect(reference).to_be_hidden()

    # The reference closes back onto Versions, which stood under it, and the number
    # names the version, not the row in that place.
    expect(shown).to_be_focused()
    page.keyboard.press("1")
    expect(page).to_have_url(re.compile(r"/versions/v1\b"))


def test_a_failed_save_is_an_error_until_the_next_valid_one(browser, serve):
    """When the agent's latest save fails its check, the page keeps the last one that
    passed, and that stands as an error: the field says it and Errors in the Leaf
    menu lists it, and Versions says what the check found. It leaves both with the next
    valid save."""
    first = titled_page("Save status", '<p id="saved-text">First valid save.</p>')
    second = first.replace("First valid save.", "Next valid save.")
    page = open_page(browser, live_url(serve(first)))
    (serve.page_dir / "index.html").write_text(second.replace("</main>", ""))
    told(page)
    expect(field(page)).to_have_attribute("data-lf-says", "error")
    expect(page.locator("#saved-text")).to_have_text("First valid save.")
    expect(field(page)).to_have_attribute(
        "placeholder", re.compile(r"^Latest edit not shown")
    )
    menu = panel_menu(page)
    expect(menu.locator('[data-lf-row="errors"]')).to_contain_text("1")
    menu.locator('.lf-fp-item[data-lf-row="versions"]').click()
    failed = page.locator(panel_view("versions")).locator(".lf-fp-failed")
    expect(failed).to_contain_text("Latest edit couldn't be shown")
    expect(failed.locator(".lf-fp-failed-error")).not_to_be_empty()
    page.keyboard.press("Escape")
    panel_settled(page, view="menu")
    page.keyboard.press("Escape")
    panel_settled(page, open=False)
    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page.locator("#saved-text")).to_have_text("Next valid save.")
    expect(field(page)).not_to_have_attribute("data-lf-says", "error")
    expect(panel_menu(page).locator('[data-lf-row="errors"]')).to_have_count(0)


def test_a_hosted_copies_agent_is_on_call(browser, serve):
    """On a host that answers every comment itself, as Leaf's website does, the agent
    is on call: the Leaf icon wears the ready tone and the field says the host's agent
    awaits."""
    page = floating(
        browser,
        serve(
            leaf_page("Website example", "<h1>Website example</h1>"),
            website_publication={"agent": "Leaf guide"},
        ),
    )
    expect(field(page)).to_have_attribute(
        "placeholder", re.compile("^Leaf guide awaits")
    )
    expect(page.locator(".lf-fp-leaf")).to_have_attribute("data-lf-tone", "ready")


def test_a_mode_entered_from_the_panel_owns_the_row(browser, serve):
    """Annotations, a row of the Leaf menu, opens a list whose Draw mode takes the
    row: the field says the status and takes no words, its end offers Close and esc,
    the mode's way out, rather than Next On Me, and its mode chip names the mode in a
    word beside the ✕, which stands a symbol wide at the field's end, as far off the
    Leaf icon as the field stood, the Leaf icon keeping its place; the ✕ leaves the
    mode. A press on the field leaves the caret where it was and moves neither the field
    nor its ✕, and `c`, which would write there, leaves it too. Opening Threads exits
    the mode cleanly (`leavePageModes`). Annotations
    also lists Select mode for a mouse, with the `s` that reaches it from the keyboard,
    since selecting words picks no widget or picture. The row previews nothing: it
    shows its words and key whole, and how the mode works is the command reference's
    to say."""
    page = floating(browser, serve(LONG_PAGE, comments=1))
    settled(page)
    leaf = page.locator(".lf-fp-leaf").bounding_box()
    at_rest = page.locator(".lf-fp-field").bounding_box()
    gutter = leaf["x"] - (at_rest["x"] + at_rest["width"])
    annotations = panel_menu(page, "annotate")
    expect(annotations.locator(".lf-fp-item", has_text="Capture area")).to_be_visible()
    pick = annotations.locator('.lf-fp-item[data-lf-row="command:select.mode.open"]')
    expect(pick).to_contain_text("Select mode")
    expect(pick.locator("kbd")).to_have_text("s")
    tab_onto(pick)
    rendered(page)
    assert not page.locator(PREVIEW).is_visible(), page.locator(PREVIEW).inner_text()
    annotations.locator(".lf-fp-item", has_text="Draw mode").click()
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    expect(field(page)).to_have_attribute("data-lf-says", "status")
    expect(field(page)).not_to_have_attribute("placeholder", re.compile("Draw|Next"))
    close = field_press(page)
    expect(close.locator(".lf-compose-press-word")).to_have_text("Close")
    expect(close.locator("kbd")).to_have_text("esc")
    assert field(page).evaluate("el => el.readOnly")
    expect(page.locator(".lf-fp-mode")).to_have_text("Draw")
    exit_step = page.locator('.lf-fp-row > .lf-fp-exit[aria-label="Exit Draw mode"]')
    expect(exit_step).to_be_visible()
    settled(page)
    assert page.locator(".lf-fp-leaf").bounding_box() == leaf
    way_out = exit_step.bounding_box()
    assert (way_out["y"], way_out["height"]) == (leaf["y"], leaf["height"])
    box = page.locator(".lf-fp-field").bounding_box()
    assert leaf["x"] - (way_out["x"] + way_out["width"]) == pytest.approx(
        gutter, abs=0.5
    )
    assert way_out["x"] > box["x"] + box["width"]
    assert way_out["width"] == pytest.approx(way_out["height"], abs=0.5)
    stood = [box, way_out]
    field(page).click()
    expect(field(page)).not_to_be_focused()
    settled(page)
    assert [
        page.locator(".lf-fp-field").bounding_box(),
        exit_step.bounding_box(),
    ] == stood

    page.locator("body").focus()
    page.keyboard.press("c")
    rendered(page)
    expect(field(page)).not_to_be_focused()
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    expect(page.locator(panel_view("threads"))).to_be_visible()
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(exit_step).to_have_count(0)
    page.keyboard.press("Escape")
    expect(page.locator(panel_view("threads"))).to_have_count(0)
    expect(field(page)).to_have_attribute("data-lf-says", "status")
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    expect(close.locator("kbd")).to_have_text("esc")
    exit_step.click()
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(exit_step).to_have_count(0)
    expect(field(page)).to_have_attribute("data-lf-says", "status")


STRAY_LETTERS_PAGE = leaf_page(
    "stray letters",
    """<h1 id="t">Notes</h1>
<p id="lede">Your agent gives every plan, review and design an interface of its own,
which you explore, question and decide on.</p>
<p><a id="on" href="#later">Read on</a></p>
<h2 id="later">Later</h2>
<p>The rest of the notes.</p>""",
)


def test_a_mode_stays_named_until_escape_leaves_it(browser, serve):
    """A question typed over a selection runs as Leaf's keys. `w` enters Draw mode,
    which shows the row of a panel folded to the Leaf icon so the row can name it, and
    `o` opens the menu over it, whose search takes the rest. The row names Draw beside
    its ✕ while the menu stands, so each Escape closes a step the user can see: the
    search's words, the menu, then Draw mode, after which the panel folds again and a
    click follows a link."""
    page = floating(browser, serve(STRAY_LETTERS_PAGE))
    panel = page.locator(".lf-floating-panel")
    chip = page.locator(".lf-fp-mode")
    page.locator("body").focus()
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    select_words(page, "#lede")
    page.keyboard.type("w")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    expect(chip).to_have_text("Draw")
    page.keyboard.type("hat about data analyses? I work in notebooks")
    search = page.get_by_role("combobox", name="Search menu")
    expect(search).to_have_value("ut data analyses? I work in notebooks")
    expect(chip).to_have_text("Draw")
    expect(page.locator(".lf-fp-row > .lf-fp-exit")).to_have_accessible_name(
        "Exit Draw mode"
    )
    page.keyboard.press("Escape")
    expect(search).to_have_value("")
    expect(chip).to_have_text("Draw")
    page.keyboard.press("Escape")
    expect(page.locator(panel_view("menu"))).to_have_count(0)
    expect(chip).to_have_text("Draw")
    page.keyboard.press("Escape")
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    page.locator("#on").click()
    expect(page).to_have_url(re.compile(r"#later$"))


def test_the_leaf_s_menu_marks_what_opens_a_list_and_includes_navigate_routes(
    browser, serve
):
    """The row holds the field and the Leaf icon, and the Leaf menu holds the rest. A
    menu row that opens a list of its own ends in a chevron, one of Leaf's icons like
    any other: drawn in the row's muted ink rather than filled in the browser's black,
    and at one size whatever its row ends with, so the chevrons stand in one column.
    Navigate lists every navigation route on desktop too (Search page, Page Map,
    Resume writing, Align current item at top) so mouse users can discover them
    without knowing their keys."""
    page = floating(browser, serve(LONG_PAGE, comments=1))
    expect(page.locator(".lf-fp-row > button")).to_have_count(1)
    menu = panel_menu(page)
    drawn = menu.locator(".lf-fp-chevron").evaluate_all(
        """chevrons => chevrons.map(c => {
            const style = getComputedStyle(c), box = c.getBoundingClientRect();
            return {fill: style.fill, stroke: style.stroke, width: box.width,
                    right: Math.round(box.right)};
        })"""
    )
    assert len(drawn) >= 3, drawn
    assert all(c["fill"] == "none" and c["stroke"] != "none" for c in drawn), drawn
    assert {(c["width"], c["right"]) for c in drawn} == {(12, drawn[0]["right"])}, drawn
    for opens in ("Navigate", "Annotations"):
        expect(
            menu.locator(".lf-fp-item[data-lf-opens]", has_text=opens)
        ).to_have_count(1)
    expect(
        menu.locator(".lf-fp-item[data-lf-opens]", has_text="Keyboard shortcuts")
    ).to_have_count(0)
    listed = panel_menu(page, "navigate").locator(".lf-fp-item .lf-fp-label")
    expect(listed.filter(has_text="Search page")).to_have_count(1)
    expect(listed.filter(has_text="Align current item at top")).to_have_count(1)
    expect(listed.filter(has_text="Resume writing")).to_have_count(1)
    expect(listed.filter(has_text="Restore selection")).to_have_count(1)


def test_menu_comment_on_the_page_taps_into_field_without_key_badge(browser, serve):
    """On a touch viewport, Menu offers `Comment on the page` without a key badge, and
    tapping it closes Menu and focuses the page comment editor."""
    touch_ctx = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    touch_page = open_page(browser, serve(LONG_PAGE), context=touch_ctx)
    touch_menu = panel_menu(touch_page, touch=True)
    touch_row = touch_menu.locator('.lf-fp-item[data-lf-row="command:comment.page"]')
    expect(touch_row.locator(".lf-fp-label")).to_have_text("Comment on the page")
    expect(touch_row.locator("kbd.lf-key-badge")).to_have_count(0)
    touch_row.tap()
    panel_settled(touch_page, open=False)
    expect(field(touch_page)).to_be_focused()


def test_words_a_finger_selects_unfold_the_folded_panel(browser, serve):
    """A page with no Layout starts folded, and the panel's field is a finger's only way
    to comment on selected words, so the panel unfolds to offer them and folds again
    once they are let go or the comment box takes them. Folding it by hand leaves them
    selected and stays folded until other words are, or the same ones afresh."""
    html = leaf_page(
        "ferry",
        '<h1 id="title">Harbour notes</h1><p id="passage">The ferry leaves at noon.</p>'
        '<p id="other">The tide turns at four.</p>',
        layout=None,
    )
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, serve(html), context=context)
    panel = page.locator(".lf-floating-panel")
    selected = "() => getSelection().toString()"
    # A finger's hold selects no words under emulation, so the tap's click does.
    page.locator("main").evaluate(
        """main => main.querySelectorAll('p').forEach(node =>
          node.addEventListener('click', () =>
            getSelection().selectAllChildren(node)))"""
    )

    def select(paragraph, words):
        page.locator(paragraph).tap()
        expect(panel).to_have_attribute("data-lf-rest", "row")
        expect(selection_field(page)).to_have_attribute(
            "placeholder", f"Comment on “{words}”"
        )
        assert page.evaluate(selected) == words

    expect(panel).to_have_attribute("data-lf-rest", "mark")
    select("#passage", "The ferry leaves at noon.")

    page.locator("#title").tap()
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    select("#passage", "The ferry leaves at noon.")
    panel_menu(page, touch=True).locator(
        '[data-lf-row="command:panel.floating.fold"]'
    ).tap()
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    rendered(page)
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    assert page.evaluate(selected) == "The ferry leaves at noon."

    page.locator("#title").tap()
    select("#passage", "The ferry leaves at noon.")
    select("#other", "The tide turns at four.")
    selection_field(page).tap()
    expect(page.locator(".lf-response-control")).to_be_focused()
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    assert pending_text(page) == "The tide turns at four."


@pytest.mark.parametrize("over", ["on me", "words Safari drops"])
def test_the_menu_unfolds_a_panel_that_rests_folded_under_it(browser, serve, over):
    """The menu can stand over a panel that rests folded, reached from On Me or from the
    row that offered words Safari on an iPhone then drops for a press. The Leaf icon opens
    On Me while something waits there, so the menu's row is a finger's only way to unfold
    the panel. Pressed again, the row folds it."""
    question = (
        '<lf-group id="sailing" label="Which sailing?"><h2 id="sailing-h">Which sailing?</h2>'
        '<lf-options id="sailing-pick"><lf-option id="noon">Noon</lf-option>'
        '<lf-option id="four">Four</lf-option></lf-options></lf-group>'
    )
    html = leaf_page(
        "ferry",
        '<p id="passage">The ferry leaves at noon.</p>'
        + (question if over == "on me" else ""),
        layout=None,
    )
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, serve(html), context=context)
    panel = page.locator(".lf-floating-panel")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    if over != "on me":
        passage = page.locator("#passage")
        # A finger's hold selects no words under emulation, so the tap's click does.
        passage.evaluate(
            "node => node.addEventListener('click', () => getSelection().selectAllChildren(node))"
        )
        passage.tap()
        expect(panel).to_have_attribute("data-lf-rest", "row")
    menu = panel_menu(page, touch=True)
    if over != "on me":
        page.evaluate("getSelection().removeAllRanges()")
        rendered(page)
    fold = menu.locator('[data-lf-row="command:panel.floating.fold"]')
    expect(fold).to_contain_text("Unfold the panel")
    fold.tap()
    expect(panel).to_have_attribute("data-lf-rest", "row")
    rendered(page)
    expect(panel).to_have_attribute("data-lf-rest", "row")

    panel_menu(page, touch=True)
    expect(fold).to_contain_text("Fold to the Leaf icon")
    fold.tap()
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    rendered(page)
    expect(panel).to_have_attribute("data-lf-rest", "mark")


def test_the_folded_panel_never_unfolds_over_the_words_a_finger_selects(browser, serve):
    """Words at the window's foot, where the row would open over them and the handles
    being dragged, leave the panel folded. A press on the Leaf icon offers them, and
    folding the panel again keeps them selected."""
    lines = "".join(f'<p id="line-{i}">Harbour note {i}.</p>' for i in range(60))
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(
        browser, serve(leaf_page("harbour", lines, layout=None)), context=context
    )
    panel = page.locator(".lf-floating-panel")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    words = page.locator("#line-30")
    # A finger's hold selects no words under emulation, so the tap's click does.
    words.evaluate(
        "node => node.addEventListener('click', () => getSelection().selectAllChildren(node))"
    )
    page.evaluate(
        """top => scrollBy({
          top: document.querySelector('#line-30').getBoundingClientRect().top - top,
          behavior: 'instant' })""",
        # Just clear of the row, where its handles are not.
        panel.bounding_box()["y"] - words.bounding_box()["height"] - 8,
    )
    scroll_settled(page)

    words.tap()
    rendered(page)
    assert page.evaluate("getSelection().toString()") == "Harbour note 30."
    expect(selection_field(page)).to_have_count(1)
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    page.locator(".lf-fp-leaf").tap()
    expect(panel).to_have_attribute("data-lf-rest", "row")
    expect(selection_field(page)).to_have_attribute(
        "placeholder", "Comment on “Harbour note 30.”"
    )

    panel_menu(page, touch=True).locator(
        '[data-lf-row="command:panel.floating.fold"]'
    ).tap()
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    rendered(page)
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    assert page.evaluate("getSelection().toString()") == "Harbour note 30."


def test_a_folded_draft_stays_folded_as_a_finger_selects_words(browser, serve):
    """The row unfolds as tall as the draft in its field, so with one it stays folded
    rather than open over the words."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    html = leaf_page("harbour", '<p id="passage">Harbour note.</p>', layout=None)
    page = open_page(browser, serve(html), context=context)
    panel = page.locator(".lf-floating-panel")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    page.locator(".lf-fp-leaf").tap()
    field(page).tap()
    page.keyboard.type("Ask about the tide")
    panel_menu(page, touch=True).locator(
        '[data-lf-row="command:panel.floating.fold"]'
    ).tap()
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    passage = page.locator("#passage")
    # A finger's hold selects no words under emulation, so the tap's click does.
    passage.evaluate(
        "node => node.addEventListener('click', () => getSelection().selectAllChildren(node))"
    )
    passage.tap()
    rendered(page)
    expect(selection_field(page)).to_have_count(1)
    expect(panel).to_have_attribute("data-lf-rest", "mark")


def test_a_list_the_menu_leads_to_opens_over_it_and_goes_back(browser, serve):
    """A menu row that opens a list opens it as a view over the menu, with its way back
    to Menu, a ‹ before its name, where every view's way back stands; it
    returns to the menu. Opened by a key, the list stands the user on its first row;
    Escape steps back to the menu's search with the row that opened the list in view in
    a window too short to show the whole menu, and from the menu back to the Leaf icon,
    putting the view away. A row's press takes its row away with
    the menu, so the user is located on the Leaf icon that opened it: a row in a list
    the menu turned to does too, and folding stands on the Leaf icon of the folded
    panel."""
    page = floating(browser, serve(LONG_PAGE, comments=1))
    view = page.locator(panel_view("group"))
    back = page.locator(".lf-fp-head .lf-fp-back")
    search = page.get_by_role("combobox", name="Search menu")
    annotations = page.locator(panel_view("menu")).locator(
        ".lf-fp-item[data-lf-row='group:annotate']"
    )
    panel_menu(page, "annotate")
    expect(page.locator(".lf-fp-head .lf-fp-title")).to_have_text("Annotations")
    expect(back).to_have_accessible_name("Back to Menu")
    expect(view.locator(".lf-fp-item", has_text="Draw mode")).to_be_visible()
    # A group holds its own rows alone, with no rule and no command search under them.
    expect(view.locator("hr")).to_have_count(0)
    expect(view.locator(".lf-fp-item", has_text="Search commands")).to_have_count(0)
    back.click()
    panel_settled(page, view="menu")
    expect(annotations).to_be_visible()

    page.set_viewport_size({"width": 800, "height": 400})
    # Open Annotations from the menu's combobox search; Escape returns to search with
    # the Annotations row scrolled into view.
    expect(search).to_be_focused()
    while annotations.get_attribute("aria-selected") != "true":
        page.keyboard.press("ArrowDown")
    page.keyboard.press("Enter")
    panel_settled(page, view="group")
    expect(view.locator(".lf-fp-item").first).to_be_focused()
    page.keyboard.press("Escape")
    panel_settled(page, view="menu")
    expect(search).to_be_focused()
    expect(annotations).to_be_in_viewport(ratio=1)
    page.set_viewport_size({"width": 1200, "height": 900})
    page.keyboard.press("Escape")
    panel_settled(page, open=False)
    leaf = page.locator(".lf-fp-leaf")
    expect(leaf).to_be_focused()

    panel_menu(page, "annotate").locator(
        ".lf-fp-item[data-lf-row='command:design.mode.enter']"
    ).click()
    panel_settled(page, open=False)
    expect(leaf).to_be_focused()

    # The fold waits while a page mode holds the row up to name it.
    page.keyboard.press("Escape")
    expect_design_mode(page, on=False)
    panel_menu(page).locator(".lf-fp-item", has_text="Fold to the Leaf icon").click()
    expect(page.locator(".lf-floating-panel")).to_have_attribute("data-lf-rest", "mark")
    expect(leaf).to_be_focused()


# Scrolls the panel's view holding `at` so `at` stands at the view's middle, as a row
# the user reads a list down to, and returns how far the view then stands scrolled.
CENTRE = """at => {
  const view = at.closest('.lf-fp-view');
  const box = at.getBoundingClientRect(), room = view.getBoundingClientRect();
  view.scrollBy({top: box.top + box.height / 2 - (room.top + room.height / 2),
                 behavior: 'instant'});
  return view.scrollTop;
}"""


def test_back_returns_a_list_as_the_user_left_it(browser, serve):
    """Back from a thread opened from a list the user scrolled returns the list scrolled
    as far, standing on the row that opened the thread, Threads' row and On Me's card
    alike. A reply carries its thread to the head of Threads, so Back after one brings
    the row into view there."""
    url = serve(LONG_PAGE, comments=14)
    for n in range(8):
        panel_comment(
            serve.page_dir,
            f"Which build ships on day {n}?",
            author="agent",
            question=True,
        )
    page = floating(browser, url)
    page.set_viewport_size({"width": 1200, "height": 560})
    back = page.locator(".lf-fp-head .lf-fp-back")

    open_threads(page)
    threads = page.locator(panel_view("threads"))
    key = threads.locator(".lf-fp-thread").nth(12).get_attribute("data-lf-key")
    row = threads.locator(f'.lf-fp-thread[data-lf-key="{key}"]')
    read = row.evaluate(CENTRE)
    assert read > 0
    settled(page)
    row.click()
    expect(page.locator(panel_view("thread"))).to_be_visible()
    back.click()
    expect(row).to_be_focused()
    expect(threads).to_have_js_property("scrollTop", read)
    row.click()
    write(field(page), "Still open.")
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    back.click()
    expect(row).to_be_focused()
    expect(row).to_be_in_viewport(ratio=1)

    panel_tab(page, "On Me").click()
    on_me = page.locator(panel_view("on-list"))
    card = on_me.locator(".lf-fp-on-item").nth(4)
    reply = card.locator(".lf-fp-on-head .lf-fp-reply")
    read = reply.evaluate(CENTRE)
    assert read > 0
    settled(page)
    reply.click()
    expect(page.locator(panel_view("thread"))).to_be_visible()
    back.click()
    expect(card).to_be_focused()
    expect(on_me).to_have_js_property("scrollTop", read)


def test_a_double_click_on_the_way_back_goes_back_once(browser, serve):
    """The menu is taller than a list over it, so the ‹ at the list's head stands where
    one of the menu's rows comes; a triple click's second and third clicks on it press
    nothing there, Undo included, nor take focus from the menu's search, so the next
    Enter can't undo either, and the user's choice stands."""
    page = floating(browser, serve(UNDO_PAGE))
    with sending(page, "the pick"):
        page.locator("#opt-a").click()
    panel_menu(page, "annotate")
    box = page.locator(".lf-fp-head .lf-fp-back").bounding_box()
    point = (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.click(*point, click_count=3)
    panel_settled(page, view="menu")
    assert page.evaluate(
        "([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.lf-fp-item'))",
        list(point),
    ), "the double-click must aim at a menu row once it goes back"
    expect(page.get_by_role("combobox", name="Search menu")).to_be_focused()
    expect(page.locator("lf-option[selected]")).to_have_attribute("id", "opt-a")
    assert events_model.read_events(serve.page_dir)[-1]["kind"] != "undo"


def test_back_does_not_pass_a_triple_click_to_the_page(browser, serve):
    """Back shrinks the panel between presses. The rest of the click run
    neither selects the newly exposed paragraph nor dismisses Threads."""
    words = "The review asks whether the second option is the right one. "
    url = serve(leaf_page("review", f'<p id="copy">{words * 150}</p>'))
    panel_comment(serve.page_dir, words * 25, author="agent")
    page = floating(browser, url)
    open_threads(page)
    row = page.locator(".lf-fp-thread")
    row.click()
    panel_settled(page, view="thread")
    box = page.locator(".lf-fp-head .lf-fp-back").bounding_box()
    point = (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.click(*point)
    panel_settled(page, view="threads")
    assert (
        page.evaluate("([x,y]) => document.elementFromPoint(x,y).id", point) == "copy"
    )
    for count in (2, 3):
        page.mouse.down(click_count=count)
        page.mouse.up(click_count=count)
    assert not page.evaluate("getSelection().toString()")
    expect(row).to_be_focused()
    # A fresh run on the same spot belongs to the page.
    page.mouse.click(*point, click_count=3)
    assert page.evaluate("getSelection().toString()").startswith(words)
    expect(row).to_be_hidden()


def test_the_menu_s_search_finds_rows_threads_and_commands(browser, serve):
    """While the menu stands the field is its combobox search. Words narrow the menu to
    the rows they name, a list's rows included, and the threads they name, ending in a
    press that hands them to the command reference. Focus stays in the search input as
    ↑ and ↓ cycle the highlighted match, typing keeps refining live, Enter activates the
    highlighted row, and Escape clears the words, then puts the menu away. A thread
    found opens over the menu, its way back returning to the words."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?", author="agent")
    page = floating(browser, url)
    search = page.get_by_role("combobox", name="Search menu")
    menu = panel_menu(page)
    expect(page.locator(".lf-floating-panel")).to_have_attribute(
        "data-lf-search", "menu"
    )
    # The agent's comment is news, so the Leaf icon opened Threads and the Menu tab,
    # which keeps the user on it, turned the view to the menu.
    search.click()
    expect(search).to_be_focused()
    annotations = menu.locator('.lf-fp-item[data-lf-row="group:annotate"]')
    expect(annotations).to_be_visible()
    page.keyboard.type("draw")
    draw = menu.locator('.lf-fp-item[data-lf-row="command:draw.mode.enter"]')
    expect(draw).to_be_visible()
    expect(annotations).to_have_count(0)
    expect(menu.locator(".lf-fp-item").last).to_have_text("Search commands for “draw”")
    expect(
        menu.locator(".lf-fp-item:not(:disabled):not([tabindex='-1'])")
    ).to_have_count(0)
    expect(draw).to_have_attribute("aria-selected", "true")
    page.keyboard.press("ArrowDown")
    expect(search).to_be_focused()
    expect(menu.locator(".lf-fp-item").last).to_have_attribute("aria-selected", "true")
    page.keyboard.press("ArrowUp")
    expect(search).to_be_focused()
    expect(draw).to_have_attribute("aria-selected", "true")
    page.keyboard.press("ArrowUp")
    expect(search).to_be_focused()
    expect(menu.locator(".lf-fp-item").last).to_have_attribute("aria-selected", "true")
    # Typing while a stepped row is highlighted refines the query directly.
    page.keyboard.type("s")
    expect(search).to_have_value("draws")
    expect(menu.locator(".lf-fp-item").last).to_have_text("Ask Claude “draws”")
    expect(menu.locator(".lf-fp-item").last).to_have_attribute("aria-selected", "true")
    for words, last in (
        ("F7", "Search commands for “F7”"),
        ("g t", "Search commands for “g t”"),
        ("esc", "Ask Claude “esc”"),
    ):
        search.fill(words)
        expect(menu.locator(".lf-fp-item")).to_have_text([last])
    page.keyboard.press("Escape")
    expect(search).to_be_focused()
    expect(search).to_have_value("")
    expect(annotations).to_be_visible()
    search.fill("annotations")
    expect(menu.locator(".lf-fp-item").first).to_have_attribute(
        "data-lf-row", "group:annotate"
    )
    expect(menu.locator(".lf-fp-item").first).to_have_attribute("aria-selected", "true")
    page.keyboard.press("Escape")
    expect(search).to_have_value("")
    expect(annotations).to_be_visible()
    page.keyboard.press("Escape")
    panel_settled(page, open=False)

    panel_menu(page)
    search.click()
    page.keyboard.type("window long")
    expect(menu.locator(".lf-fp-item").first).to_contain_text("Is the window long")
    page.keyboard.press("Enter")
    panel_settled(page, view="thread")
    back = page.locator(".lf-fp-head .lf-fp-back")
    expect(back).to_have_accessible_name("Back to Menu")
    back.click()
    panel_settled(page, view="menu")
    expect(search).to_have_value("window long")
    close_panel_menu(page)

    # Stepping to a non-first match and pressing Enter activates that highlighted row.
    panel_menu(page)
    page.keyboard.type("undo")
    page.keyboard.press("ArrowUp")
    expect(menu.locator(".lf-fp-item").last).to_have_attribute("aria-selected", "true")
    page.keyboard.press("Enter")
    expect(page.get_by_role("combobox", name="Search commands")).to_have_value("undo")


def test_a_comment_s_words_find_its_thread_and_not_its_undo(browser, serve):
    """The menu's Undo row quotes the comment it would take back. A search for those
    words opens the thread, whatever the agent named it, and "undo" finds the row."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Is the window long enough?")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "thread_title",
            "author": "agent",
            "agent": "Claude",
            "thread": root,
            "title": "Reading span",
        },
    )
    page = floating(browser, url)
    menu = panel_menu(page)
    undo = menu.locator('.lf-fp-item[data-lf-row="command:history.undo"]')
    expect(undo).to_contain_text("Is the window long enough?")
    page.get_by_role("combobox", name="Search menu").click()
    page.keyboard.type("undo")
    expect(undo).to_have_attribute("aria-selected", "true")
    page.keyboard.press("Escape")
    page.keyboard.type("window long")
    expect(undo).to_have_count(0)
    page.keyboard.press("Enter")
    panel_settled(page, view="thread")
    expect(page.locator(".lf-fp-card .lf-page-thread")).to_contain_text(
        "Is the window long enough?"
    )


def test_the_menu_s_search_hands_the_agent_words_that_match_nothing(browser, serve):
    """Words that name no row, thread, version or command go to the page's comment box
    on Enter, with the caret after them and nothing sent. A draft the box held is saved
    among Threads' drafts."""
    url = serve(LONG_PAGE)
    page = floating(browser, url)
    box = field(page)
    for typed in ("dark mode", "dark"):
        menu = panel_menu(page)
        page.get_by_role("combobox", name="Search menu").click()
        page.keyboard.type(typed)
        expect(menu.locator(".lf-fp-item")).to_have_text([f"Ask Claude “{typed}”"])
        page.keyboard.press("Enter")
        expect(box).to_be_focused()
        expect(box).to_have_js_property("value", typed)
        assert box.evaluate("el => [el.selectionStart, el.selectionEnd]") == [
            len(typed),
            len(typed),
        ]
        page.keyboard.press("ControlOrMeta+Home")
        page.keyboard.press("Escape")
        expect(box).to_have_js_property("value", typed)
    panel_menu(page)
    page.get_by_role("button", name="Threads 0", exact=True).click()
    expect(page.locator(".lf-fp-draft")).to_contain_text("dark mode")
    round_trip(page)
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]


def test_the_menu_s_search_finds_a_version_and_shows_it(browser, serve):
    """The menu's search finds a version by its name or its note, says which it is, and
    a press of it shows that version, as its row in Versions does."""
    url = live_url(serve(LONG_PAGE))
    page = floating(browser, url)
    stamp_page(
        serve.page_dir, LONG_PAGE.replace("Paragraph 0.", "Reworded."), "tightened"
    )
    wait_for_revision(page, 2)
    expect(page.locator("#p0")).to_contain_text("Reworded.")
    menu = panel_menu(page)
    search = page.get_by_role("combobox", name="Search menu")
    search.fill("tightened")
    found = menu.locator(".lf-fp-item[data-lf-row^='version:']")
    expect(found).to_have_count(1)
    expect(found).to_contain_text("tightened")
    expect(found).to_contain_text("Version")
    expect(menu.get_by_text("Nothing matches.")).to_have_count(0)
    search.fill("v1")
    expect(found).to_have_count(1)
    found.click()
    expect(page.locator("#p0")).to_contain_text("Paragraph 0.")


@pytest.mark.parametrize("reduce_motion", [False, True])
def test_the_leaf_s_menu_is_one_tab_stop_its_keys_walk(browser, serve, reduce_motion):
    """Opened by a press or `o`, the Leaf menu stands the user in its combobox search,
    where ↑ and ↓ highlight rows while keeping focus in the input, empty ← and → turn
    tabs, and rows stay out of the tab order. On the Leaf icon, as Escape leaves the
    user, the page's two-key Go-to still answers."""
    page = floating(browser, serve(LONG_PAGE, comments=1))
    page.emulate_media(reduced_motion="reduce" if reduce_motion else "no-preference")
    leaf = page.locator(".lf-fp-leaf")
    leaf.click()
    search = page.get_by_role("combobox", name="Search menu")
    expect(search).to_be_focused()
    menu = page.locator(panel_view("menu"))
    rows = menu.locator(".lf-fp-item:not(:disabled)")
    expect(
        menu.locator(".lf-fp-item:not(:disabled):not([tabindex='-1'])")
    ).to_have_count(0)
    page.keyboard.press("ArrowDown")
    expect(search).to_be_focused()
    expect(rows.first).to_have_attribute("aria-selected", "true")
    page.keyboard.press("ArrowUp")
    expect(rows.last).to_have_attribute("aria-selected", "true")
    page.keyboard.press("ArrowRight")
    expect(panel_tab(page, "On Me")).to_have_attribute("aria-pressed", "true")
    page.keyboard.press("ArrowLeft")
    expect(search).to_be_focused()
    page.keyboard.press("Escape")
    panel_settled(page, open=False)
    expect(leaf).to_be_focused()

    # Opening the menu by keyboard (`o`) lands in its combobox search too; typing
    # narrows it immediately, and Escape clears then closes it.
    page.locator("body").focus()
    page.keyboard.press("o")
    expect(search).to_be_focused()
    page.keyboard.type("ver")
    expect(search).to_have_value("ver")
    page.keyboard.press("Escape")
    expect(search).to_have_value("")
    page.keyboard.press("Escape")
    panel_settled(page, open=False)

    threads = page.locator(panel_view("threads"))
    leaf.focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    expect(threads).to_be_visible()
    page.keyboard.press("Escape")
    expect(threads).to_have_count(0)


def test_the_leaf_s_menu_says_the_agent_s_state_once(browser, serve):
    """The menu's head says the agent's state in its one line, and under that only what
    the status's disclosure adds to the line: while the agent works, the disclosure's
    sentence restates the line, so it adds nothing. What waits on each side is counted
    on the tabs at the menu's foot, so the head leaves it out. The line names the state
    itself, so no word for it stands above, and a line that only reports, as work under
    way does, reads in ink, as the row's status does."""
    url = serve(QUESTION_PAGE)
    record_claim(serve.page_dir)
    working(serve.page_dir, "Drafting the rollout")
    page = floating(browser, url)
    line = re.compile(r"^Drafting the rollout")
    head = panel_menu(page).locator(".lf-fp-state")
    summary = head.locator("> .lf-fp-summary")
    expect(summary).to_have_text(line)
    expect(panel_tab(page, "On Me").locator(".lf-fp-count")).to_have_text("2")
    expect(panel_tab(page, "On Claude").locator(".lf-fp-count")).to_have_text("1")
    expect(head.locator("> *")).to_have_count(1)
    assert summary.evaluate(
        """line => {
          const ink = document.createElement('span');
          ink.hidden = true;
          ink.style.color = 'var(--lf-ink)';
          line.append(ink);
          const worn = getComputedStyle(ink).color === getComputedStyle(line).color;
          ink.remove();
          return worn;
        }"""
    )


def test_news_under_the_open_menu_moves_nothing_in_it(browser, serve):
    """The Leaf menu grows upward from the row, so while it stands it holds what it
    showed: a status that wraps to more lines, or fewer, re-wraps inside the lines its
    head first took, and a row a revision offers joins at the next opening, so neither
    the head's words nor the rows move. The shift watch holds the words; the boxes are
    read here."""
    url = serve(LONG_PAGE)
    record_claim(
        serve.page_dir,
        turn_opened="2026-01-01T00:00:00+00:00",
        turn_closed="2026-01-01T00:00:00+00:00",
    )
    page = floating(browser, url)
    menu = panel_menu(page)
    head = menu.locator(".lf-fp-state")
    expect(head.locator(".lf-fp-summary")).to_have_text("Away")
    settled(page)
    boxes = (
        "() => [...document.querySelectorAll('.lf-fp-menu > .lf-fp-state, .lf-fp-menu .lf-fp-item, .lf-fp-menu .lf-fp-rule')]"
        ".map(n => { const r = n.getBoundingClientRect(); return [r.top, r.height]; })"
    )
    before = page.evaluate(boxes)
    for line in (
        "Drafting the rollout plan for the schema migration across every cluster",
        "Checking",
    ):
        working(serve.page_dir, line)
        expect(head.locator("span").first).to_contain_text(line)
        assert page.evaluate(boxes) == before

    source = (serve.page_dir / "index.html").read_text()
    stamp_page(serve.page_dir, source.replace("Filler.", "Filler!", 1), "revised")
    newer = re.compile("Open latest · v2")
    told(page)
    assert page.evaluate(boxes) == before
    close_panel_menu(page)
    expect(panel_menu(page).locator(".lf-fp-item", has_text=newer)).to_be_visible()


def test_each_view_s_list_is_one_tab_stop_its_keys_walk(browser, serve):
    """Threads and On are walked as the Leaf menu is: one stop for Tab, which the
    arrows, Home and End move, and from the view the Leaf icon's press or Go-to opened,
    ↓ enters its first row. Threads' rows leave out the open state every row there
    shares, its tab counts the open threads, and the Leaf icon that opens On names what
    it opens and what it counts."""
    url = serve(QUESTION_PAGE)
    for text in ("Is the window long enough?", "Who watches the weekend?"):
        panel_comment(serve.page_dir, text)
    page = floating(browser, url)
    on_mark = page.locator(".lf-fp-leaf")
    expect(on_mark).to_have_attribute(
        "aria-label", re.compile(r"^On Me · 2 waiting on me · ")
    )

    on_mark.click()
    on_me = page.locator(panel_view("on-list"))
    expect(on_me).to_be_focused()
    # Each tab is named by the words it shows: its list and its count.
    expect(page.get_by_role("button", name="On Me 2", exact=True)).to_be_visible()
    threads = page.get_by_role("button", name="Threads 2", exact=True)
    expect(threads.locator(".lf-fp-count")).to_have_text("2")
    cards = on_me.locator(".lf-fp-on-item")
    expect(cards).to_have_count(2)
    page.keyboard.press("ArrowDown")
    expect(cards.first).to_be_focused()
    page.keyboard.press("ArrowDown")
    expect(cards.nth(1)).to_be_focused()
    expect(cards.first).to_have_attribute("tabindex", "-1")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-fp-view")).to_have_count(0)

    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    view = page.locator(panel_view("threads"))
    rows = view.locator(".lf-fp-thread")
    expect(rows).to_have_count(2)
    expect(view.locator(".lf-fp-value", has_text="Open")).to_have_count(0)
    expect(rows.first).to_be_focused()
    page.keyboard.press("End")
    expect(rows.last).to_be_focused()
    page.keyboard.press("Home")
    expect(rows.first).to_be_focused()
    page.keyboard.press("ArrowDown")
    expect(rows.nth(1)).to_be_focused()
    expect(view.locator("[tabindex='0']")).to_have_count(1)
    expect(rows.nth(1)).to_have_attribute("tabindex", "0")


def test_threads_arrows_move_on_from_a_row_scrolled_out_of_the_list(browser, serve):
    """Wheeling Threads' list until its focused row leaves the list's view doesn't take
    the user off that row, though keys skip a place scrolled off screen: the panel still
    shows the list, so ↓ moves on to the next row and brings it into view."""
    page = floating(browser, serve(LONG_PAGE, comments=30))
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    panel_settled(page, view="threads")
    rows = page.locator(panel_view("threads")).locator(".lf-fp-thread")
    expect(rows.first).to_be_focused()
    box = rows.nth(3).bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.wheel(0, 3000)
    scroll_settled(page)
    expect(rows.first).not_to_be_in_viewport()
    page.keyboard.press("ArrowDown")
    expect(rows.nth(1)).to_be_focused()
    expect(rows.nth(1)).to_be_in_viewport()


def test_a_layer_a_menu_row_opened_closes_back_to_the_leaf(browser, serve):
    """The command reference a menu row opens records the Leaf icon as where it was
    opened from, since the row went with the menu, so Escape returns the user there. The
    menu took the place of the thread open under it, whose unfinished reply waits in the
    thread for the user's return."""
    page = floating(browser, serve(LONG_PAGE, comments=1))
    page.keyboard.press("t")
    write(field(page), "An unfinished reply")
    panel_menu(page).locator('.lf-fp-item[data-lf-row="keyboard"]').click()
    reference = page.locator(".lf-command-reference")
    expect(reference).to_be_visible()
    page.keyboard.press("Escape")
    expect(reference).to_be_hidden()
    expect(page.locator(".lf-fp-leaf")).to_be_focused()
    page.keyboard.press("t")
    expect(page.locator(panel_view("thread"))).to_be_visible()
    expect(field(page)).to_have_js_property("value", "An unfinished reply")


def test_tab_from_the_field_reaches_dictate(browser, serve):
    """Dictate stands beside the field while the user writes in it and is gone at rest,
    and Tab from the field lands on it rather than hiding it as the field lets go.
    """
    page = floating(browser, serve(LONG_PAGE))
    dictate = page.locator(".lf-fp-box .lf-compose-dictate")
    expect(dictate).to_be_hidden()
    field(page).click()
    expect(dictate).to_be_visible()
    page.keyboard.press("Tab")
    # The field's letting go repaints the box a frame later; Dictate is still there.
    page.evaluate(
        "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))"
    )
    expect(dictate).to_be_visible()
    expect(dictate).to_be_focused()


def test_stop_stands_while_its_dictation_runs(browser, serve):
    """A dictation running in the field is writing there, wherever focus goes on to:
    its Stop keeps the corner, and the field keeps saying where the words go rather
    than offering a press at its end beside Stop."""
    page = open_page(browser, serve(LONG_PAGE), init_script=FAKE_RECOGNITION)
    dictate = page.locator(".lf-fp-field .lf-compose-dictate")
    field(page).click()
    page.keyboard.press("Tab")
    expect(dictate).to_be_focused()
    page.keyboard.press("Enter")
    expect(dictate).to_have_attribute("aria-pressed", "true")
    in_panel = "() => document.querySelector('.lf-floating-panel').contains(document.activeElement)"
    for _ in range(4):
        page.keyboard.press("Tab")
        if not page.evaluate(in_panel):
            break
    assert not page.evaluate(in_panel), "Tab took focus out of the panel"
    expect(dictate).to_be_visible()
    expect(dictate).to_have_attribute("aria-pressed", "true")
    expect(field(page)).to_have_attribute("data-lf-says", "destination")


def test_words_another_tab_writes_bring_no_send_under_a_resting_pointer(browser, serve):
    """Words another tab writes in the page's empty field bring no Send into its corner,
    where a pointer may rest, until the user's own move: a press there places the caret
    in the words rather than sending them (browser/AGENTS.md, "Controls stay where the
    user aims"), and Send stands once they write there."""
    url = serve(LONG_PAGE)
    page = floating(browser, url)
    other = floating(browser, url)
    box = field(page).bounding_box()
    page.mouse.move(box["x"] + box["width"] - 12, box["y"] + box["height"] / 2)
    write(field(other), "Written in the other tab")
    expect(field(page)).to_have_js_property("value", "Written in the other tab")
    send = page.locator(".lf-fp-field .lf-compose-submit")
    expect(send).to_be_hidden()
    page.mouse.down()
    page.mouse.up()
    expect(field(page)).to_be_focused()
    expect(field(page)).to_have_js_property("value", "Written in the other tab")
    expect(page.locator(".lf-fp-opened")).to_be_hidden()
    expect(send).to_be_visible()


def test_closing_a_view_leaves_dictate_beside_the_caret(browser, serve):
    """Clicking the page comment field closes an open On Me view while leaving the
    caret in the field, so Dictate stands beside it in its corner."""
    page = open_page(browser, serve(QUESTION_PAGE), init_script=FAKE_RECOGNITION)
    dictate = page.locator(".lf-fp-field .lf-compose-dictate")
    page.locator("body").focus()
    page.keyboard.press("o")
    close = page.locator(".lf-fp-close").first
    expect(close).to_be_visible()
    field(page).click()
    expect(close).to_be_hidden()
    expect(field(page)).to_be_focused()
    expect(dictate).to_be_visible()


ROW_CENTRES = """() => {
  const centre = (selector) => {
    const node = document.querySelector(selector);
    if (!node || !node.getClientRects().length) return null;
    const box = node.getBoundingClientRect();
    return (box.top + box.bottom) / 2;
  };
  const text = document.querySelector('.lf-fp-field leaf-text').getBoundingClientRect();
  return {
    leaf: centre('.lf-fp-leaf > svg[data-lf-icon=leaf]'),
    line: text.bottom - 16,
    dictate: centre('.lf-fp-field .lf-compose-dictate svg'),
    send: centre('.lf-fp-field .lf-compose-submit svg'),
    field: text.right,
    press: document.querySelector('.lf-fp-field .lf-compose-submit')
      ?.getBoundingClientRect().toJSON(),
  };
}"""


def test_a_long_draft_leaves_an_open_view_its_head(browser, serve):
    """A long draft and an open view share the window: the view takes what the field
    leaves and scrolls inside it, so its name, over it, stays in the window, and its
    controls stand between it and the field. Stacked at their own full heights, the
    two would put the view's head above the window's top."""
    url = serve(LONG_PAGE)
    for n in range(30):
        panel_comment(serve.page_dir, f"Page comment {n}")
    page = floating(browser, url)
    page.set_viewport_size({"width": 1440, "height": 900})
    field(page).click()
    page.keyboard.insert_text("".join(f"Line {n} of a long draft\n" for n in range(40)))
    page.get_by_role("button", name="More room to write", exact=True).click()
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    view = page.locator(panel_view("threads"))
    expect(view).to_be_visible()
    settled(page)
    head = page.locator(".lf-fp-head").bounding_box()
    shown = view.bounding_box()
    controls = page.locator(".lf-fp-controls").bounding_box()
    words = page.locator(".lf-fp-field").bounding_box()
    assert head["y"] >= 0, head
    assert shown["y"] + shown["height"] <= controls["y"] + 0.5, (shown, controls)
    assert controls["y"] + controls["height"] <= words["y"] + 0.5, (controls, words)
    assert view.evaluate("v => v.scrollHeight > v.clientHeight")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_wheel_as_the_thread_gives_up_room_moves_it_as_far_as_without(
    engine, request, serve
):
    """A wheel up the open thread's view, as the view gives up room at its top in the
    same moment, as it does to a reply that gains a line or to a draft from another tab,
    moves the thread as far as the wheel moves it alone, and the view gives way too
    (dom/scrolling.js, `keepFoot`). Firefox applies the wheel's scroll a frame or more after
    the wheel, and the view's own move made meanwhile cancelled it: with 100px of room
    taken from 300, a wheel of 200px up left the view 100px further down the thread
    rather than 100px further up it."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    thread_model.post_reply(
        serve.page_dir, {"responds": root}, "The mounts come first. " * 120
    )
    page = floating(request.getfixturevalue(engine), url)
    # The view opens 300px tall, so the room it gives up below is a share of its own.
    page.add_style_tag(
        content="leaf-floating-panel .lf-fp-view[data-lf-route='thread']"
        " { max-height: 300px }"
    )
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_have_count(2)
    assert view.evaluate("v => v.clientHeight") == 300
    # The room the view gives up stands in for a reply's new line, taken as the wheel
    # is heard, before the browser applies its scroll.
    view.evaluate("""v => v.addEventListener('wheel', () => {
      if (v.dataset.giving) v.style.maxHeight = `${v.clientHeight - 100}px`;
    }, {passive: true})""")
    settled(page)
    view.hover()
    moved = {}
    for giving in (False, True):
        view.evaluate("v => { v.scrollTop = 400; }")
        settled(page)
        # The wheel's scroll ends once, the move the view owes made at that end.
        stood = view.evaluate(
            """(v, giving) => {
              if (giving) v.dataset.giving = '1';
              return v.scrollTop; }""",
            giving,
        )
        render_floating_panel.watch_scroll_end(view)
        page.mouse.wheel(0, -200)
        render_floating_panel.scroll_ended.wait(page)
        if not render_floating_panel.scrolls_heard(page):
            # The box's sequence ended with no scroll heard in it: the quiet spell ran
            # out before the browser applied the wheel, as a Firefox starved of CPU
            # does, and the move the view owed, made at that end, cancelled the wheel.
            # That loss is accepted as a corner case (dom/arrivals.js, `SETTLE_MS`): no
            # event says the browser won't scroll. The move this test guards against,
            # made at the wheel, scrolls the box before its sequence ends.
            pytest.xfail("the browser applied the wheel after the reader's wait ended")
        moved[giving] = stood - view.evaluate("v => v.scrollTop")
    assert moved[False] > 100, moved
    assert moved[True] == pytest.approx(moved[False] - 100, abs=2), moved


@pytest.mark.parametrize("touch", [False, True])
def test_the_panel_s_foot_room_is_as_tall_as_the_row_stands_up(browser, serve, touch):
    """The room the panel's row takes at the window's foot (`--lf-foot-room`), which
    caps how tall a view opens and pads a block sample below its last block, is the
    row with the gap it stands above the window's edge again above it, and no more. A
    room stated as a number of its own can stand taller than the row, under a mouse and
    under a finger alike."""
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, has_touch=touch
    )
    page = open_page(browser, serve(LONG_PAGE), context=context)
    assert page.evaluate("() => matchMedia('(pointer: coarse)').matches") == touch
    at = page.evaluate("""() => {
      const room = document.createElement('div');
      room.style.height = 'var(--lf-foot-room)';
      document.body.append(room);
      const foot = room.getBoundingClientRect().height;
      room.remove();
      const row = document.querySelector('.lf-fp-row').getBoundingClientRect();
      return {foot, row: row.height, below: innerHeight - row.bottom};
    }""")
    assert at["foot"] == pytest.approx(at["row"] + 2 * at["below"], abs=0.5), at


@pytest.mark.parametrize("touch", [False, True])
def test_a_press_arriving_in_a_line_of_answers_moves_nothing(browser, serve, touch):
    """A line of answers holding only words is already a press tall, so the Undo a
    reading brings later moves nothing beside it. Under a finger the panel's presses
    are the row's 34px line, so a line keeping the mouse's 28px would grow as a press
    arrived."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Should the rollout wait?")
    thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "Which week suits?\n\n"
        '<lf-group id="week" label="Which week?">\n<h3 id="week-h">Which week?</h3><lf-options id="week-choice">'
        '<lf-option id="this">This week</lf-option>'
        '<lf-option id="next">Next week</lf-option></lf-options></lf-group>',
    )
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, has_touch=touch
    )
    page = open_page(browser, url, context=context)
    page.locator(".lf-fp-leaf").click()
    answers = page.locator(f"{panel_view('on-list')} .lf-fp-answers").first
    expect(answers).to_be_visible()
    heights = answers.evaluate("""line => {
      line.replaceChildren('Answered.');
      const words = line.getBoundingClientRect().height;
      const press = document.createElement('button');
      press.type = 'button';
      press.className = 'lf-btn lf-fp-reply lf-ui lf-ui-face';
      press.dataset.lfOffer = 'button';
      press.textContent = 'Undo';
      line.append(press);
      return [words, line.getBoundingClientRect().height];
    }""")
    assert heights[1] == pytest.approx(heights[0], abs=0.5), heights


def test_a_count_arriving_moves_no_mark_under_a_finger(browser, serve):
    """The Leaf icon's count stands on a badge over its corner, under a finger as under
    a mouse, so a question arriving in a reply shows On Me's count there and moves
    nothing beside it."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Should the rollout wait?")
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, has_touch=True
    )
    page = open_page(browser, url, context=context)
    assert page.evaluate("() => matchMedia('(pointer: coarse)').matches")
    field_box = page.locator(".lf-fp-field")
    on_me = page.locator(".lf-fp-leaf")
    expect(on_me.locator(".lf-fp-badge")).to_have_text("")
    before = [box.bounding_box() for box in (field_box, on_me)]
    thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "Which week suits?\n\n"
        '<lf-group id="week" label="Which week?">\n<h3 id="week-h">Which week?</h3><lf-options id="week-choice">'
        '<lf-option id="this">This week</lf-option>'
        '<lf-option id="next">Next week</lf-option></lf-options></lf-group>',
    )
    told(page)
    expect(on_me.locator(".lf-fp-badge")).to_have_text("1")
    assert [box.bounding_box() for box in (field_box, on_me)] == before


def test_a_finger_finds_the_keyboard_s_conveniences_under_navigate(browser, serve):
    """Where no keyboard is there to reach them, the conveniences the desk's menu leaves
    to their keys stand under Navigate, so a finger keeps a way to each."""
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, has_touch=True
    )
    page = open_page(browser, serve(LONG_PAGE, comments=1), context=context)
    assert page.evaluate("() => matchMedia('(pointer: coarse)').matches")
    listed = panel_menu(page, "navigate").locator(".lf-fp-item .lf-fp-label")
    expect(listed.filter(has_text="Search page")).to_have_count(1)
    expect(listed.filter(has_text="Align current item at top")).to_have_count(1)


def test_copy_link_is_one_press_over_plain_http(browser, serve):
    """A page another machine reads over plain HTTP has no Clipboard API, and the Leaf
    menu still offers Copy link there, since the copy control copies through the
    browser's selection command (transport/copy-control.js, `canCopy`)."""
    local_url = live_url(serve(LONG_PAGE))
    context, remote_url = over_plain_http(browser, local_url)
    page = open_page(browser, remote_url, context=context)
    assert page.evaluate("!isSecureContext && navigator.clipboard === undefined")
    row = panel_menu(page).locator('.lf-fp-item[data-lf-row="share"]')
    expect(row).to_have_text("Copy link")
    row.click()
    panel_settled(page, open=False)
    expect(field(page)).to_have_attribute("placeholder", re.compile("^Link copied"))
    page.goto(local_url)
    assert re.match(
        r"^http://.*[?&]t=", page.evaluate("navigator.clipboard.readText()")
    )


PAGE_ANNOTATED = LONG_PAGE.replace("<body>", '<body data-annotations="page">', 1)


def test_a_thread_the_page_draws_nowhere_opens_in_the_panel(browser, serve):
    """On a page that draws no margin (`data-annotations="page"`), a thread about a
    passage has nowhere on the page to open, so the panel is its home: `m` arrives at
    the agent's question there, as `t` does at a thread, drawn by Leaf's reader in the
    panel's thread view."""
    url = serve(PAGE_ANNOTATED)
    panel_comment(
        serve.page_dir,
        "Should the rollout pause on Fridays?",
        anchor={"element": "p3", "quote": "Paragraph 3."},
        author="agent",
        question=True,
    )
    page = floating(browser, url)
    reader = page.locator(panel_view("thread"))
    page.locator("body").focus()
    page.keyboard.press("m")
    expect(reader.locator(".lf-msg")).to_contain_text("Should the rollout pause")
    page.keyboard.press("Escape")
    expect(reader).to_have_count(0)
    page.locator("body").focus()
    page.keyboard.press("t")
    expect(reader.locator(".lf-msg")).to_contain_text("Should the rollout pause")


def test_a_reply_s_widget_stands_in_its_card(browser, serve):
    """A thread's card beside its passage draws a reply carrying a widget whole, widget
    and all, and the panel stays shut."""
    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir,
        "Which job should come first?",
        {"element": "p3", "quote": "Paragraph 3."},
    )
    thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "Choose the first job.\n\n"
        '<lf-group id="first-job-decision" label="Which job first?">\n<h3 id="first-job-decision-h">Which job first?</h3>'
        '<lf-options id="first-job">'
        '<lf-option id="mounts">Put the mounts back</lf-option>'
        '<lf-option id="camera">Install the camera</lf-option>'
        "</lf-options></lf-group>",
    )
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    expect(page.locator(".lf-margin-preview #first-job")).to_be_visible()
    expect(page.locator(panel_view("thread"))).to_have_count(0)


def test_a_thread_s_messages_read_alike_in_its_card_and_the_panel(browser, serve):
    """What anyone wrote in a thread reads in one face wherever the thread stands, its
    card beside the passage and its view in the panel, and a rewrite types in it."""
    url = serve(LONG_PAGE)
    panel_comment(
        serve.page_dir,
        "Which job should come first?",
        {"element": "p3", "quote": "Paragraph 3."},
    )
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    face = "(node) => getComputedStyle(node).font"
    card = page.locator(".lf-margin-thread-body .lf-msg")
    expect(card).to_contain_text("Which job should come first?")
    message = card.locator(".lf-msg-body").evaluate(face)
    card.locator(".lf-msg-edit").click()
    assert card.locator(".lf-msg-editor leaf-text").evaluate(face) == message
    card.locator(".lf-msg-edit-cancel").click()
    page.locator(".lf-margin-preview").get_by_role(
        "button", name="Open in panel"
    ).click()
    reader = page.locator(f"{panel_view('thread')} .lf-msg")
    expect(reader).to_contain_text("Which job should come first?")
    assert reader.locator(".lf-msg-body").evaluate(face) == message


def test_a_refused_page_comment_hands_its_words_back_to_the_field(browser, serve):
    """A page comment the server refuses takes back the thread its send opened in the
    panel, which the server never held, so the field stands for the page again with
    the words in it and the caret in them, ready to send again."""
    page = floating(browser, serve(LONG_PAGE))

    def refuse(route):
        attempt = route.request.post_data_json["attempt"]
        route.fulfill(
            status=400,
            json={"ok": False, "attempt": attempt, "error": "refused", "final": True},
        )

    page.route("**/api/event", refuse)
    write(field(page), "Is the window long enough?")
    page.keyboard.press("Enter")
    expect(page.locator(".lf-fp-view")).to_have_count(0)
    expect(field(page)).to_have_js_property("value", "Is the window long enough?")
    expect(field(page)).to_be_focused()
    consume_browser_errors(page, http_error_console(400))


def test_a_thread_whose_words_are_gone_keeps_its_quotation_in_the_panel(browser, serve):
    """A thread about words the page no longer holds opens in the panel, where the
    quotation it kept stands over its messages in three lines, under the word that
    says the page has no place for it, which a finger reads as a pointer does; Full
    quote shows the rest, as a card's head does."""
    url = serve(LONG_PAGE)
    words = "The earlier plan required a manual review before every rollout. " * 6
    panel_comment(
        serve.page_dir,
        "Does this still apply?",
        {"element": "gone", "quote": words + "FINAL WORDS"},
    )
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_contain_text("Does this still apply?")
    quote = view.locator(".lf-thread-quote")
    expect(quote).to_contain_text("FINAL WORDS")
    expect(view.locator(".lf-thread-quote-head")).to_have_attribute(
        "data-lf-detached", ""
    )
    assert quote.evaluate("el => el.scrollHeight > el.clientHeight")
    status = view.locator(".lf-quote-label .lf-anchor-status")
    expect(status).to_have_text("Not found")
    expect(status).to_be_visible()
    disclosure = view.locator(".lf-quote-label").get_by_role("button")
    expect(disclosure).to_be_visible()
    disclosure.click()
    expect(disclosure).to_have_attribute("aria-expanded", "true")
    assert quote.evaluate("el => el.scrollHeight <= el.clientHeight + 1")


def test_a_thread_s_words_start_on_its_head_s_edge(browser, serve):
    """In a thread's view the quote's words and each message's start on one edge, the
    quote's rule standing left of it, and the way back on the head line stands on the
    rule's edge, the thread's name after it. A rewrite's frame reaches back only as far
    as that rule, so its words keep the message's and its frame stays clear of the
    panel's edge."""
    url = serve(PAGE_ANNOTATED)
    root = panel_comment(
        serve.page_dir,
        "Is the window long enough?",
        anchor={"element": "p3", "quote": "Paragraph 3."},
    )
    # An untitled thread's head reads Untitled; measure an actual thread title.
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "thread_title",
            "author": "agent",
            "agent": "Claude",
            "thread": root,
            "title": "Window length",
        },
    )
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_contain_text("Is the window long enough?")
    expect(page.locator(".lf-fp-head .lf-fp-title")).to_be_visible()
    settled(page)
    starts = """() => {
      const edge = document.querySelector('.lf-fp-card').getBoundingClientRect().left;
      const words = (node) => {
        const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
          acceptNode: (t) => (t.textContent.trim() ? 1 : 3),
        }).nextNode();
        const range = document.createRange();
        range.selectNodeContents(text);
        return range.getClientRects()[0].left - edge;
      };
      const view = document.querySelector('.lf-fp-view[data-lf-route=thread]');
      const quote = view.querySelector('.lf-thread-quote');
      const frame = view.querySelector('.lf-msg-editor .lf-compose-field');
      const text = frame?.querySelector('leaf-text');
      const back = document.querySelector('.lf-fp-head .lf-fp-back').getBoundingClientRect();
      return {
        head: words(document.querySelector('.lf-fp-head .lf-fp-title')),
        back: back.left - edge,
        backEnd: back.right - edge,
        quote: words(quote),
        message: words(view.querySelector('.lf-msg')),
        rule: quote.getBoundingClientRect().left - edge,
        frame: frame && frame.getBoundingClientRect().left - edge,
        rewrite: text && text.getBoundingClientRect().left - edge
          + parseFloat(getComputedStyle(text).paddingLeft),
      };
    }"""
    at = page.evaluate(starts)
    assert at["message"] == pytest.approx(at["quote"], abs=0.5), at
    assert 0 < at["rule"] < at["quote"] - 4, at
    assert at["back"] == pytest.approx(at["rule"], abs=0.5), at
    assert at["backEnd"] <= at["head"], at

    view.locator(".lf-msg-body").dblclick()
    expect(view.locator(".lf-msg-editor leaf-text")).to_be_focused()
    at = page.evaluate(starts)
    assert at["rewrite"] == pytest.approx(at["message"], abs=0.5), at
    assert at["frame"] == pytest.approx(at["rule"], abs=0.5), at


def test_the_go_to_doors_open_the_panel_s_views(browser, serve):
    """`g T` and `g M` open Threads and On Me in the panel, and the same keys put them
    away again."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    view = page.locator(".lf-fp-view")
    page.locator("body").focus()
    for keys, shown in (("Shift+t", "threads"), ("Shift+m", "on-list")):
        page.keyboard.press("g")
        page.keyboard.press(keys)
        expect(view).to_have_attribute("data-lf-route", shown)
        page.keyboard.press("g")
        page.keyboard.press(keys)
        expect(view).to_have_count(0)


def test_a_comment_on_words_where_the_page_draws_no_margin_is_written_in_the_row(
    browser, serve
):
    """On a page that draws its own annotations and gives the comment box no seat, the
    box for a comment on selected words stands in the field's place in the panel's row
    while it is open, holding the caret. Its
    comment sent, the panel opens the thread it started, which the page draws
    nowhere, and the field is back in the row."""
    page = open_page(browser, serve(PAGE_ANNOTATED), init_script=FAKE_RECOGNITION)
    response = page.locator(".lf-fp-response")
    row = page.locator(".lf-fp-row")
    rest = row.bounding_box()["height"]
    select_words(page, "#p3")
    page.keyboard.press("c")
    box = response.locator("leaf-text")
    expect(box).to_be_visible()
    expect(box).to_be_focused()
    assert row.bounding_box()["height"] == pytest.approx(rest, abs=0.5)
    expect(page.locator(".lf-fp-field")).to_be_hidden()
    # The box keeps its own corner, Dictate while it is empty, as every comment box
    # does, rather than the panel field's.
    expect(response.locator(".lf-compose-dictate")).to_be_visible()
    page.keyboard.type("Is this paragraph needed?")
    # Send stands in the field's end corner, as in every comment box, not on a line
    # of its own under the field.
    send = response.locator(".lf-compose-submit").bounding_box()
    words = box.bounding_box()
    assert words["y"] <= send["y"] and send["y"] + send["height"] <= (
        words["y"] + words["height"]
    ), (send, words)
    assert words["x"] + words["width"] / 2 < send["x"], (send, words)
    assert send["x"] + send["width"] <= words["x"] + words["width"], (send, words)
    # An image it is given hangs over the panel as the field's does, so the box and
    # its words stay where they are.
    card = page.locator(".lf-fp-card")
    before = (card.bounding_box(), box.bounding_box())
    paste_image(box, solid_png(40, 30, (255, 128, 64)))
    picture = response.locator(".lf-compose-media-open")
    expect(picture).to_have_count(1)
    assert (card.bounding_box(), box.bounding_box()) == before
    tile = picture.bounding_box()
    assert tile["y"] + tile["height"] <= before[0]["y"], (tile, before)
    page.keyboard.press("Enter")
    reader = page.locator(panel_view("thread"))
    expect(reader.locator(".lf-msg")).to_contain_text("Is this paragraph needed?")
    expect(response).to_be_hidden()


def test_an_image_pasted_in_the_page_s_field_hangs_above_the_panel(browser, serve):
    """An image pasted into the page's field hangs just over the panel's top edge from
    its start edge, outside its box, so attaching grows the panel by nothing and leaves
    the field its width; its thumbnail is the paste's result, so no notice says it was
    added. A view opening gives it a band over the box, which a search closes."""
    page = floating(browser, serve(LONG_PAGE))
    field(page).click()
    card = page.locator(".lf-fp-card")
    before = card.bounding_box()
    paste_image(field(page), solid_png(40, 30, (255, 128, 64)))
    shelf = page.locator(".lf-fp-box .lf-compose-media-item")
    expect(shelf).to_have_count(1)
    assert card.bounding_box() == before
    assert field(page).bounding_box()["width"] > 300
    tile = shelf.bounding_box()
    assert tile["y"] + tile["height"] <= before["y"], (tile, before)
    assert tile["x"] == pytest.approx(before["x"], abs=1), (tile, before)
    expect(field(page)).not_to_have_attribute("placeholder", re.compile("Image added"))
    # With a view open the panel opens a band for the picture, and closes it while a
    # search takes the field's place and so hides the picture.
    open_threads(page)
    row = page.locator(".lf-fp-row")
    expect(shelf).to_be_visible()
    expect(row).not_to_have_css("margin-top", "0px")
    page.get_by_role("button", name="Find a thread or message").click()
    expect(page.locator("input.lf-fp-search")).to_be_visible()
    expect(shelf).to_be_hidden()
    expect(row).to_have_css("margin-top", "0px")


@pytest.mark.parametrize("by", ["key", "menu", "menu-after-send"])
def test_an_image_pasted_in_an_open_thread_stands_between_the_thread_and_the_box(
    browser, serve, by
):
    """With a thread open, an image pasted into its reply stands where the page's field
    stands one, just over the box from the panel's start edge, in a band the panel opens
    between the thread's view and the box: it covers neither, the box stays where the
    user types, and the thread's last message stays beside the reply throughout, though
    the panel already reached the window's top and the band takes its room from the
    view. That holds for a paste from a menu too, which comes with no key: the band
    then reads as news, which leaves the thread's messages where its scroll puts them,
    since it changed none of them, even just after a reply the user sent rode into the
    view, whose ride a reading may have caught mid-way."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Walk me through the whole rollout.")
    for step in range(8):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "parent": root,
                "revision": 1,
                "text": f"Step {step}. "
                + "The cohort widens once the alarms hold. " * 4,
            },
        )
    page = floating(browser, url)
    open_threads(page)
    page.locator(".lf-fp-thread", has_text="Walk me through the whole rollout.").click()
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_have_count(9)
    # The user answers the last message, so the view stands at its end.
    view.evaluate("view => { view.scrollTop = view.scrollHeight; }")
    field(page).click()
    settled(page)
    if by == "menu-after-send":
        page.emulate_media(reduced_motion="no-preference")
        count = view.locator(".lf-msg").count()
        page.keyboard.insert_text("And the weekend?")
        with sending(page, "the reply"):
            page.keyboard.press("Enter")
        expect(view.locator(".lf-msg")).to_have_count(count + 1)
        settled(page)
    last = view.locator(".lf-msg").last

    def foot():
        """How far the last message stands above the view's foot, and the view's height."""
        shown, message = view.bounding_box(), last.bounding_box()
        return (
            shown["y"] + shown["height"] - message["y"] - message["height"],
            shown["height"],
        )

    before = foot()
    assert before[0] >= 0, before
    words = field(page).bounding_box()
    page.emulate_media(reduced_motion="no-preference")
    picture = solid_png(240, 120, (255, 128, 64))
    if by == "key":
        # The user's paste key hands the field the picture after the watches have
        # heard the key, as the browser's paste comes after its listeners, so the
        # upload and the thumbnail are that key's rendering.
        page.evaluate(
            f"""encoded => document.addEventListener('keydown', function paste(event) {{
              if (event.key !== 'v') return;
              document.removeEventListener('keydown', paste, true);
              event.preventDefault();
              ({PASTE_PNG})(document.querySelector('.lf-fp-field leaf-text'), {{encoded}});
            }}, true)""",
            base64.b64encode(picture).decode(),
        )
        with page.expect_response(lambda response: response.url.endswith("/api/media")):
            page.keyboard.press("ControlOrMeta+v")
    else:
        paste_image(field(page), picture)
    shelf = page.locator(".lf-fp-field .lf-compose-media-item")
    expect(shelf).to_have_count(1)
    expect(shelf.locator("img")).to_have_js_property("complete", True)
    settled(page)
    tile, shown = shelf.bounding_box(), view.bounding_box()
    card = page.locator(".lf-fp-card").bounding_box()
    row = page.locator(".lf-fp-row").bounding_box()
    assert field(page).bounding_box() == words
    assert shown["y"] + shown["height"] <= tile["y"], (shown, tile)
    assert tile["y"] + tile["height"] <= row["y"], (tile, row)
    assert tile["x"] == pytest.approx(card["x"], abs=1), (tile, card)
    after = foot()
    assert after[1] < before[1], "the fixture must take the band from the view"
    assert after[0] == pytest.approx(before[0], abs=1), (before, after)


def test_a_picture_uploading_into_the_page_field_lets_the_page_settle_under_a_thread(
    browser, serve
):
    """An open thread's view takes the page field's place, and the page's box goes. A
    picture still uploading into it when the thread opens ends the rendering it holds as
    its upload ends, so the page settles rather than waiting for the user to come back
    to the page's field."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    held = []
    page.route("**/api/media", lambda route: held.append(route))
    field(page).click()
    dispatch_paste(field(page), solid_png(40, 30, (255, 128, 64)))
    holding(page, held, 1, "the pasted image")
    page.locator("body").focus()
    page.keyboard.press("t")
    expect(page.locator(panel_view("thread"))).to_be_visible()
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        held.pop().continue_()
    rendered(page)


# What the fake recognizer hears next (`FAKE_RECOGNITION`), as its whole transcript.
HEARD = """words => window.lfRecognizers[0].onresult({
  results: [[{ transcript: words }]],
})"""


def dictating_under_a_thread(browser, serve):
    """A page whose user dictates "Keep the" into the page's field and opens a
    thread, whose view takes the field's place while the dictation goes on."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = open_page(browser, url, init_script=FAKE_RECOGNITION)
    field(page).click()
    page.locator(".lf-fp-field .lf-compose-dictate").click()
    page.wait_for_function("() => window.lfRecognizers.length === 1")
    page.evaluate(HEARD, "Keep the")
    expect(field(page)).to_have_js_property("value", "Keep the")
    page.locator("body").focus()
    page.keyboard.press("t")
    expect(page.locator(panel_view("thread"))).to_be_visible()
    return url, page


def test_words_dictated_under_a_thread_come_back_as_one_undo_step(browser, serve):
    """Words the dictation hears while a thread holds the panel's field go into the
    page's draft, and stand in the page's box as it comes back, where the dictation
    goes on writing; Undo there takes back each of its words in turn, those it heard
    under the thread as one step, as it would had the box shown them as they came."""
    _url, page = dictating_under_a_thread(browser, serve)
    page.evaluate(HEARD, "Keep the reaper")
    page.keyboard.press("Escape")
    expect(page.locator(panel_view("thread"))).to_be_hidden()
    expect(field(page)).to_have_js_property("value", "Keep the reaper")
    page.evaluate(HEARD, "Keep the reaper running")
    expect(field(page)).to_have_js_property("value", "Keep the reaper running")
    assert page.evaluate("() => window.lfRecognizers.map(r => r.aborted)") == [False]
    field(page).click()
    page.keyboard.press("ControlOrMeta+z")
    expect(field(page)).to_have_js_property("value", "Keep the reaper")
    page.keyboard.press("ControlOrMeta+z")
    expect(field(page)).to_have_js_property("value", "Keep the")


def test_words_written_elsewhere_under_a_thread_stop_the_dictation(browser, serve):
    """Words another writer puts in the page's draft while a thread holds the field, as
    another tab's arriving, stand when the page's box comes back, and the dictation
    stops there rather than write what it hears next over them."""
    _url, page = dictating_under_a_thread(browser, serve)
    write_draft_elsewhere(page, "general", "Written elsewhere")
    told(page)
    page.keyboard.press("Escape")
    expect(page.locator(panel_view("thread"))).to_be_hidden()
    expect(field(page)).to_have_js_property("value", "Written elsewhere")
    page.evaluate(HEARD, "Keep the reaper")
    rendered(page)
    expect(field(page)).to_have_js_property("value", "Written elsewhere")


def test_a_pasted_image_s_thumbnail_arrives_at_its_picture_s_size(browser, serve):
    """A pasted image's thumbnail is drawn first at its picture's own size, however
    late the picture's bytes come back, so the shelf above the panel never steps as
    the picture decodes."""
    page = floating(browser, serve(LONG_PAGE))
    held = []
    page.route(re.compile(r"/media/[^/]+\.png$"), lambda route: held.append(route))
    page.evaluate(
        """() => {
          // Each frame's size of the thumbnail, from the frame it is first drawn.
          window.tileSizes = [];
          const SELECTOR = '.lf-fp-box .lf-compose-media-item > .lf-compose-media-open';
          const find = (root) => {
            const found = root.querySelector(SELECTOR);
            if (found) return found;
            for (const host of root.querySelectorAll('*'))
              if (host.shadowRoot) {
                const inner = find(host.shadowRoot);
                if (inner) return inner;
              }
            return null;
          };
          const read = () => {
            const tile = find(document);
            if (tile) {
              const {width, height} = tile.getBoundingClientRect();
              const last = tileSizes.at(-1);
              if (!last || last[0] !== width || last[1] !== height)
                tileSizes.push([width, height]);
            }
            requestAnimationFrame(read);
          };
          requestAnimationFrame(read);
        }"""
    )
    field(page).click()
    dispatch_paste(field(page), solid_png(40, 30, (255, 128, 64)))
    holding(page, held, 1, "the picture's bytes")
    page.evaluate(
        "() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))"
    )
    for route in held:
        route.continue_()
    expect(field(page)).not_to_have_attribute("aria-busy", "true")
    shelf = page.locator(".lf-fp-box .lf-compose-media-item")
    expect(shelf).to_have_count(1)
    settled(page)
    assert page.evaluate("tileSizes") == [[40, 30]]


def test_more_room_carries_the_attachment_shelf_with_the_box_s_top_edge(browser, serve):
    """Toggling More room / Less room moves the panel's top edge over the floating box
    tween, and what sits on that edge rides it rather than jumping ahead: the tween's
    first frame draws the edge, attachment and words where they stood, and midway both
    keep their distance from the edge. Removing a line by typing lands in one frame with
    no tween, keeping that same gap."""
    page = open_page(browser, serve(LONG_PAGE), init_script=EDITOR_ROOTS)
    page.emulate_media(reduced_motion="no-preference")
    field(page).click()
    page.keyboard.type("A first line")
    for line in ("second", "third", "fourth"):
        page.keyboard.press("Shift+Enter")
        page.keyboard.type(line)
    paste_image(field(page), solid_png(40, 30, (255, 128, 64)))
    shelf = page.locator(".lf-fp-box .lf-compose-media-item")
    expect(shelf).to_have_count(1)
    # The thumbnail takes its picture's width once the picture decodes, a frame after
    # which the box reads it.
    expect(shelf.locator("img")).to_have_js_property("complete", True)
    page.evaluate(
        "() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))"
    )
    settled(page)
    drawn = r"""() => {
      const edge = document.querySelector('.lf-fp-card').getBoundingClientRect().top;
      const tile = document.querySelector('.lf-fp-box .lf-compose-media-item')
        .getBoundingClientRect().top;
      const host = document.querySelector('.lf-fp-field leaf-text');
      const words = window.editorRoots.get(host).querySelector('.cm-line')
        .getBoundingClientRect().top;
      return { edge, shelf: tile, words };
    }"""

    def gaps(sample):
        return [sample["shelf"] - sample["edge"], sample["words"] - sample["edge"]]

    resting = gaps(page.evaluate(drawn))
    # More room opens, then Less room shrinks the box via its height animation.
    page.locator(".lf-fp-expand").click()
    settled(page)
    card = page.locator(".lf-fp-card").bounding_box()
    stood = page.evaluate(drawn)
    hold_panel_height(page)
    page.locator(".lf-fp-expand").click()
    pause_panel_transitions(page)
    first = page.evaluate(drawn)
    assert [first["edge"], first["shelf"], first["words"]] == pytest.approx(
        [stood["edge"], stood["shelf"], stood["words"]], abs=1
    ), (stood, first)
    page.evaluate(
        "() => document.querySelector('.lf-floating-panel')"
        ".getAnimations({subtree: true}).forEach(motion => {"
        " motion.pause(); motion.currentTime = Number(motion.effect.getTiming().duration) / 2; })"
    )
    mid = page.evaluate(drawn)
    assert mid["edge"] > stood["edge"] + 1, (stood, mid)
    assert gaps(mid) == pytest.approx(resting, abs=1), (resting, mid)
    finish_panel_transitions(page)
    assert page.locator(".lf-fp-card").bounding_box()["height"] < card["height"] - 15
    assert gaps(page.evaluate(drawn)) == pytest.approx(resting, abs=1)
    # Removing a line by typing lands immediately without a transition, keeping the gap.
    field(page).click()
    page.keyboard.press("Shift+Enter")
    settled(page)
    before_bs = page.locator(".lf-fp-card").bounding_box()
    page.keyboard.press("Backspace")
    page.wait_for_function(
        "h => document.querySelector('.lf-fp-card').getBoundingClientRect().height < h - 10",
        arg=before_bs["height"],
    )
    assert not has_css_height_transition(page)
    assert gaps(page.evaluate(drawn)) == pytest.approx(resting, abs=1)


def test_a_ring_the_field_comes_back_to_mid_tween_waits_for_its_end(browser, serve):
    """The panel's field wears its ring on its ::after (floating-panel.css), which moves
    with the real box during container transitions. Focus leaving and returning
    mid-transition shows the focus ring immediately on the moving box with no ghost."""
    page = floating(browser, serve(LONG_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    field(page).click()
    page.keyboard.type("A first line")
    for line in ("second", "third", "fourth"):
        page.keyboard.press("Shift+Enter")
        page.keyboard.type(line)
    settled(page)
    box = page.locator(".lf-fp-field")
    ring = "node => getComputedStyle(node, '::after').outlineColor"
    content = "node => getComputedStyle(node, '::after').content"
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")
    expect(field(page)).to_be_focused()
    worn = box.evaluate(ring)
    assert box.evaluate(content) != "none"
    assert worn != "rgba(0, 0, 0, 0)", worn
    hold_panel_height(page)
    page.locator(".lf-fp-expand").click()
    pause_panel_transitions(page)
    page.locator(".lf-fp-leaf").focus()
    expect(field(page)).not_to_be_focused()
    assert box.evaluate(content) == "none"
    page.keyboard.press("c")
    expect(field(page)).to_be_focused()
    assert box.evaluate(ring) == worn
    finish_panel_transitions(page)
    assert box.evaluate(ring) == worn


# How far the field's first line of words and the more-room mark stand below the box's
# top edge as drawn, and whether the mark is offered.
BELOW_THE_EDGE = r"""() => {
  const edge = document.querySelector('.lf-fp-card').getBoundingClientRect().top;
  const host = document.querySelector('.lf-fp-field leaf-text');
  const words = window.editorRoots.get(host).querySelector('.cm-line');
  const mark = document.querySelector('.lf-fp-expand');
  return {
    words: words.getBoundingClientRect().top - edge,
    mark: mark.getBoundingClientRect().top - edge,
    offered: getComputedStyle(mark).visibility === 'visible',
  };
}"""


def has_css_height_transition(page):
    """Whether `.lf-fp-card` currently has an active height animation."""
    return page.evaluate(
        "() => document.querySelector('.lf-fp-card').getAnimations()"
        ".some(a => a.effect?.getKeyframes?.().some(k => 'height' in k))"
    )


def hold_panel_height(page):
    """Intercept `Element.prototype.animate` so `.lf-fp-card`'s next height animation
    pauses deterministically at frame 0 (no race on slow CI runners)."""
    page.evaluate(
        "() => { if (!window.__lfAnimate) window.__lfAnimate = Element.prototype.animate;"
        + HOLD_MOTION
        + "}"
    )


def pause_panel_transitions(page):
    """Wait for `.lf-fp-card`'s height animation (held via `hold_panel_height`) and
    pause any concurrent CSS transitions on the panel at frame 0."""
    page.wait_for_function(
        "() => document.querySelector('.lf-fp-card').getAnimations()"
        ".some(a => a.effect?.getKeyframes?.().some(k => 'height' in k))"
    )
    page.evaluate(
        "() => document.querySelector('.lf-floating-panel')"
        ".getAnimations({subtree: true}).forEach(a => { a.pause(); a.currentTime = 0; })"
    )


def finish_panel_transitions(page):
    """Restore `Element.prototype.animate`, finish held/paused panel animations, and
    wait for the panel to settle."""
    page.evaluate(
        """() => {
          if (window.__lfAnimate) {
            Element.prototype.animate = window.__lfAnimate;
            delete window.__lfAnimate;
          }
          (window.__lfHeld ?? []).splice(0).forEach(a => {
            if (a.playState !== 'idle') a.finish();
          });
          document.querySelector('.lf-floating-panel')
            .getAnimations({subtree: true}).forEach(a => a.finish());
        }"""
    )
    settled(page)


def test_closing_a_view_keeps_the_bottom_row_still(browser, serve):
    """Closing an open view shrinks `.lf-fp-card`'s top edge down to the row while
    keeping `.lf-fp-row` and `.lf-fp-leaf` pinned to the card's bottom edge across
    every frame (never bouncing up to the old view's top edge)."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    page.emulate_media(reduced_motion="no-preference")
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_contain_text("Is the window long enough?")
    settled(page)

    measure = """() => ({
      cardTop: document.querySelector('.lf-fp-card').getBoundingClientRect().top,
      rowTop: document.querySelector('.lf-fp-row').getBoundingClientRect().top,
      leafTop: document.querySelector('.lf-fp-leaf').getBoundingClientRect().top,
    })"""
    stood = page.evaluate(measure)

    hold_panel_height(page)
    page.locator(".lf-fp-head .lf-fp-close").click()
    pause_panel_transitions(page)
    frame0 = page.evaluate(measure)
    assert [frame0["rowTop"], frame0["leafTop"]] == pytest.approx(
        [stood["rowTop"], stood["leafTop"]], abs=1
    ), (stood, frame0)

    page.evaluate(
        "() => document.querySelector('.lf-floating-panel')"
        ".getAnimations({subtree: true}).forEach(motion => {"
        " motion.pause(); motion.currentTime = Number(motion.effect.getTiming().duration) / 2; })"
    )
    mid = page.evaluate(measure)
    assert mid["cardTop"] > stood["cardTop"] + 5, (stood, mid)
    assert [mid["rowTop"], mid["leafTop"]] == pytest.approx(
        [stood["rowTop"], stood["leafTop"]], abs=1
    ), (stood, mid)

    finish_panel_transitions(page)
    rest = page.evaluate(measure)
    assert [rest["rowTop"], rest["leafTop"]] == pytest.approx(
        [stood["rowTop"], stood["leafTop"]], abs=1
    ), (stood, rest)


def test_the_field_s_words_and_mark_keep_to_its_top_edge_both_ways(browser, serve):
    """In the bottom-anchored panel, both adding a line and removing one move the box's
    top edge, words and more-room mark together in the frame the key lands with no
    transition. Narrowing the page menu by typing in its search lands in one frame too.
    The more-room mark fades in with the fourth line and hides at once when the offer
    ends."""
    page = open_page(browser, serve(LONG_PAGE), init_script=EDITOR_ROOTS)
    page.emulate_media(reduced_motion="no-preference")
    field(page).click()
    page.keyboard.type("The first line of a draft")
    for line in ("and its second line", "and its third"):
        page.keyboard.press("Shift+Enter")
        page.keyboard.type(line)
    settled(page)
    three = page.evaluate(BELOW_THE_EDGE)
    assert not three["offered"], three
    top = page.locator(".lf-fp-field").bounding_box()["y"]
    page.keyboard.press("Shift+Enter")
    page.wait_for_function(
        "top => document.querySelector('.lf-fp-field').getBoundingClientRect().top"
        " < top - 10",
        arg=top,
    )
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => r()))")
    assert not has_css_height_transition(page)
    drawn = page.evaluate(BELOW_THE_EDGE)
    assert [drawn["words"], drawn["mark"]] == pytest.approx(
        [three["words"], three["mark"]], abs=1
    ), drawn
    settled(page)
    assert page.evaluate(BELOW_THE_EDGE)["offered"]
    four_top = page.locator(".lf-fp-field").bounding_box()["y"]
    page.keyboard.press("Backspace")
    page.wait_for_function(
        "top => document.querySelector('.lf-fp-field').getBoundingClientRect().top"
        " > top + 10",
        arg=four_top,
    )
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => r()))")
    assert not has_css_height_transition(page)
    drawn = page.evaluate(BELOW_THE_EDGE)
    assert [drawn["words"], drawn["mark"]] == pytest.approx(
        [three["words"], three["mark"]], abs=1
    ), drawn
    assert not drawn["offered"], drawn
    settled(page)
    rest = page.evaluate(BELOW_THE_EDGE)
    assert [rest["words"], rest["mark"]] == pytest.approx(
        [three["words"], three["mark"]], abs=1
    ), rest
    assert not rest["offered"], rest
    # Typing in Menu search shrinks the list in one frame with no transition too.
    page.locator(".lf-fp-leaf").click()
    settled(page)
    search = page.locator("input.lf-fp-search")
    expect(search).to_be_visible()
    search.click()
    before_search = page.locator(".lf-fp-card").bounding_box()["height"]
    page.keyboard.type("z")
    page.wait_for_function(
        "h => document.querySelector('.lf-fp-card').getBoundingClientRect().height < h - 20",
        arg=before_search,
    )
    assert not has_css_height_transition(page)
    settled(page)


def test_more_room_keeps_short_draft_lines_unclipped_and_hides_mark_on_send(
    browser, serve
):
    """Opening More room over a draft shorter than its 6-line min-height keeps every
    line inside the editor's overflow box on frame 1, and sending from More room hides
    the expand mark at once with no exit transition."""
    page = open_page(browser, serve(LONG_PAGE), init_script=EDITOR_ROOTS)
    page.emulate_media(reduced_motion="no-preference")
    field(page).click()
    page.keyboard.type("Line 1")
    for line in ("Line 2", "Line 3", "Line 4"):
        page.keyboard.press("Shift+Enter")
        page.keyboard.type(line)
    settled(page)
    hold_panel_height(page)
    page.locator(".lf-fp-expand").click()
    pause_panel_transitions(page)
    frame = page.evaluate("""() => {
      const host = document.querySelector('.lf-fp-field leaf-text');
      const root = window.editorRoots.get(host);
      const inner = root.querySelector('.lf-field');
      const lines = [...root.querySelectorAll('.cm-line')];
      const lastLine = lines.at(-1).getBoundingClientRect();
      const innerRect = inner.getBoundingClientRect();
      const margin = parseFloat(getComputedStyle(inner).overflowClipMargin) || 0;
      return {
        lineCount: lines.length,
        lastLineBottom: lastLine.bottom,
        overflowBottom: innerRect.bottom + margin,
      };
    }""")
    assert frame["lineCount"] == 4, frame
    assert frame["lastLineBottom"] <= frame["overflowBottom"] + 0.5, frame
    finish_panel_transitions(page)
    page.locator(".lf-fp-expand").hover()
    expect(page.locator(".lf-fp-expand")).to_have_css("opacity", "1")
    field(page).focus()
    hold_panel_height(page)
    page.keyboard.press("Enter")
    pause_panel_transitions(page)
    mark = page.evaluate("""() => {
      const el = document.querySelector('.lf-fp-expand');
      const style = getComputedStyle(el);
      return {
        visibility: style.visibility,
        transitions: el.getAnimations().filter(a => a instanceof CSSTransition).length,
      };
    }""")
    assert mark == {"visibility": "hidden", "transitions": 0}, mark
    finish_panel_transitions(page)


def test_less_room_keeps_the_end_of_a_long_draft_in_view(browser, serve):
    """Less room over a draft taller than the field's cap keeps the caret at the draft's
    end in view in every frame, from the first, so the words never drop and jump back. The
    bounds the motion lifts end with it, before the field is laid out at the height of the
    whole draft, which would scroll it to its top."""
    page = open_page(browser, serve(LONG_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    field(page).click()
    page.keyboard.type("Line 1")
    while not field(page).evaluate("box => box.scrollTop > 100"):
        page.keyboard.press("Shift+Enter")
        page.keyboard.type("Another line")
    settled(page)
    expand = page.locator(".lf-fp-expand")
    expand.click()
    settled(page)
    assert field(page).evaluate("box => box.scrollTop") == 0
    page.evaluate("""() => {
      const panel = document.querySelector('.lf-floating-panel');
      const box = panel.querySelector('.lf-fp-field leaf-text');
      new MutationObserver(() => {
        if (!panel.hasAttribute('data-lf-expand-motion')) window.landed = box.scrollTop;
      }).observe(panel, {attributeFilter: ['data-lf-expand-motion']});
      // Hears each size after the field's own observer, as the frame is about to paint.
      window.hidden = 0;
      new ResizeObserver(() => {
        const below = box.scrollHeight - box.clientHeight - box.scrollTop;
        window.hidden = Math.max(window.hidden, below);
      }).observe(box);
    }""")
    expand.click()
    settled(page)
    assert page.evaluate("hidden") <= 1
    assert page.evaluate("landed") > 90
    assert field(page).evaluate("box => box.scrollTop") > 90


def test_a_send_s_reply_field_takes_the_row_s_seat_where_it_stands(browser, serve):
    """Sending a page comment of several lines opens its thread above the row, and the
    thread's reply field takes the page field's seat in the row from the transition's
    first frame."""
    page = floating(browser, serve(LONG_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    field(page).click()
    page.keyboard.type("A comment")
    for line in ("that opens", "its thread"):
        page.keyboard.press("Shift+Enter")
        page.keyboard.type(line)
    settled(page)
    hold_panel_height(page)
    page.keyboard.press("Enter")
    pause_panel_transitions(page)
    reply = page.locator(".lf-fp-reply-outlet")
    drawn = (
        "reply => [reply.getBoundingClientRect().top, getComputedStyle(reply).clipPath]"
    )
    first = reply.evaluate(drawn)
    finish_panel_transitions(page)
    assert first == reply.evaluate(drawn), first


def test_looking_at_an_attached_image_keeps_the_draft_where_it_stands(browser, serve):
    """The image viewer opened from a draft's attachment stands over the panel, and
    Escape hands the user back to the attachment: they never left what they were
    writing, so the page's field keeps Send in its corner and the counts aside, behind
    the viewer, after it and as they press back into the words, and a rewrite keeps
    its thread view's height."""
    page = floating(browser, serve(LONG_PAGE))
    viewer = page.locator("dialog.lf-media-viewer")

    def look_at(picture):
        # Its foot's start, clear of the removal mark on its top corner.
        picture.click(position={"x": 3, "y": picture.bounding_box()["height"] - 3})
        expect(viewer).to_be_visible()
        page.keyboard.press("Escape")
        expect(viewer).to_be_hidden()
        expect(picture).to_be_focused()

    write(field(page), "A draft long enough to wrap once the counts stand beside it")
    paste_image(field(page), solid_png(40, 30, (255, 128, 64)))
    send = page.locator(".lf-fp-field .lf-compose-submit")
    expect(send).to_be_visible()
    words = field(page).bounding_box()
    picture = page.locator(".lf-fp-box .lf-compose-media-open")
    look_at(picture)
    expect(send).to_be_visible()
    assert field(page).bounding_box() == words
    field(page).click()
    assert field(page).bounding_box() == words

    page.keyboard.press("Enter")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_contain_text("A draft long enough")
    settled(page)
    view.locator(".lf-msg-body").dblclick()
    rewrite = view.locator(".lf-msg-editor leaf-text")
    expect(rewrite).to_be_focused()
    paste_image(rewrite, solid_png(40, 30, (64, 128, 255)))
    settled(page)
    stood = view.bounding_box()
    look_at(view.locator(".lf-msg-editor .lf-media-open").last)
    settled(page)
    assert view.bounding_box() == stood


def test_a_draft_draws_a_list_as_the_message_will(browser, serve):
    """A draft's list items stand where the sent message's do: their words at the same
    inset and height, a wrapped line under the words, under the same platform marker,
    nested as the message nests it, and the message as tall as the draft, a line apart
    only where the draft left a blank line and a code block's fences keeping their
    room. An item's source marker shows instead while the caret touches it, and its
    words stay where they stood."""
    page = open_page(browser, serve(LONG_PAGE), init_script=EDITOR_ROOTS)
    field(page).click()
    # The first item wraps to two lines both in the field and in the sent message's
    # wider column, so the two hold the same lines.
    page.keyboard.insert_text(
        "Notes:\n- "
        + "an item long enough to wrap in the field " * 2
        + "\n- parent\n      deeper\n    - child\n\n1. one\n\n       indented"
        + "\n\n```\ncode\n```\nend"
    )
    # The field grows to hold the draft; let it come to rest before reading it.
    settled(page)
    # Where a word stands in a box: "deeper", on a line continuing the parent's, and
    # "indented", the code an item holds.
    seen = """(box, word) => {
      const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const at = walk.currentNode.data.indexOf(word);
        if (at < 0) continue;
        const words = document.createRange();
        words.setStart(walk.currentNode, at);
        words.setEnd(walk.currentNode, at + word.length);
        return Math.round(words.getBoundingClientRect().left - box.getBoundingClientRect().left);
      }
    }"""
    words = ("deeper", "indented")

    def drafted():
        return field(page).evaluate(
            """host => {
              const root = window.editorRoots.get(host);
              const content = root.querySelector('.cm-content').getBoundingClientRect();
              const items = root.querySelectorAll('.cm-line:has(.lf-md-marker)');
              return [...items].map((line) => {
                const mark = line.querySelector('.lf-md-marker');
                // The words' text nodes, as the message's are read: a range bounded
                // by the marker's element gets a rect for the marker's box too in
                // Firefox, a line tall at the marker's end.
                const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
                const texts = [];
                while (walk.nextNode())
                  if (mark.compareDocumentPosition(walk.currentNode)
                      & Node.DOCUMENT_POSITION_FOLLOWING && !mark.contains(walk.currentNode))
                    texts.push(walk.currentNode);
                const words = document.createRange();
                words.setStart(texts[0], 0);
                words.setEnd(texts.at(-1), texts.at(-1).length);
                const rows = [...words.getClientRects()];
                // The marker is the item's box's, the nearest list item holding the line.
                let item = line;
                while (item && getComputedStyle(item).display !== 'list-item')
                  item = item.parentElement?.closest('.cm-content *') ?? null;
                const style = item && getComputedStyle(item);
                return {
                  words: rows[0].left - content.left,
                  top: rows[0].top - content.top,
                  wrapped: rows.at(-1).left - content.left,
                  marker: style && style.listStyleType !== 'none' ? style.listStyleType : null,
                  source: getComputedStyle(mark).webkitTextFillColor !== 'rgba(0, 0, 0, 0)',
                  height: content.height,
                };
              });
            }"""
        )

    away = drafted()
    drafted_words = [
        field(page).evaluate(
            f"(host, word) => ({seen})("
            "window.editorRoots.get(host).querySelector('.cm-content'), word)",
            word,
        )
        for word in words
    ]
    assert [item["marker"] for item in away] == ["disc", "disc", "circle", "decimal"]
    assert not any(item["source"] for item in away), away
    assert away[0]["wrapped"] == away[0]["words"], away
    # Down lands before the item's words, and Home goes on to the line's start.
    page.keyboard.press("ControlOrMeta+Home")
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Home")
    near = drafted()
    assert (near[0]["marker"], near[0]["source"]) == (None, True), near
    assert near[0]["words"] == away[0]["words"]

    page.keyboard.press("ControlOrMeta+Enter")
    sent = page.locator(f"{panel_view('thread')} .lf-msg-text")
    expect(sent.locator("li")).to_have_count(4)
    shown = sent.evaluate(
        """text => {
          const box = text.getBoundingClientRect();
          return [...text.querySelectorAll('li')].map((li) => {
            const words = document.createRange();
            const walk = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
            while (walk.nextNode() && !walk.currentNode.data.trim());
            words.selectNodeContents(walk.currentNode);
            const row = words.getClientRects()[0];
            return {
              words: row.left - box.left,
              top: row.top - box.top,
              marker: getComputedStyle(li).listStyleType,
              height: box.height,
            };
          });
        }"""
    )

    def placed(items):
        return [
            {key: round(item[key]) if key != "marker" else item[key] for key in keys}
            for item in items
        ]

    keys = ("words", "top", "marker", "height")
    assert placed(away) == placed(shown)
    assert drafted_words == [sent.evaluate(seen, word) for word in words]
    assert drafted_words[0] == round(away[1]["words"])


def test_send_stands_in_the_field_s_corner_while_the_field_holds_a_draft(
    browser, serve
):
    """Opening the field moves nothing in the row, so the field's end and the corner's
    action stand where typing will leave them, the Leaf icon beside them; typing puts
    Send in that corner, wearing every comment box's accent arrow rather than the
    panel's own press face, and the field runs to the room the Leaf icon's badges hang
    into; a line break is a draft as a word is. A press
    that takes the caret away leaves the draft as it stands, Send and every line in
    place, and so does a press back into it."""
    page = floating(browser, serve(LONG_PAGE))
    leaf = page.locator(".lf-fp-leaf")
    settled(page)
    beside = leaf.bounding_box()
    field(page).click()
    settled(page)
    assert leaf.bounding_box() == beside
    opened = field(page).bounding_box()
    send = page.locator(".lf-fp-send")
    page.keyboard.press("Shift+Enter")
    page.keyboard.press("Backspace")
    settled(page)
    assert field(page).bounding_box() == opened
    page.keyboard.type("Could the rollback cover the weekend, and the Monday after it?")
    expect(send).to_be_visible()
    accent = page.evaluate(
        "() => { const probe = document.createElement('span'); probe.style.color = 'var(--lf-accent)';"
        " document.body.append(probe); const seen = getComputedStyle(probe).color;"
        " probe.remove(); return seen; }"
    )
    expect(send).to_have_css("color", accent)
    settled(page)
    short = page.evaluate(
        "() => document.querySelector('.lf-fp-leaf').getBoundingClientRect().left"
        " - document.querySelector('.lf-fp-field').getBoundingClientRect().right"
    )
    assert short <= 8, f"the drafted field stops {short}px short of the Leaf icon"
    assert leaf.bounding_box() == beside
    words = field(page).bounding_box()
    page.mouse.click(5, 5)
    expect(field(page)).not_to_be_focused()
    settled(page)
    expect(send).to_be_visible()
    assert field(page).bounding_box() == words
    field(page).click()
    settled(page)
    assert field(page).bounding_box() == words
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.press("Backspace")
    page.mouse.click(5, 5)
    settled(page)
    assert leaf.bounding_box() == beside


def test_writing_reaches_the_field_however_the_panel_stands(browser, serve):
    """Asking to write reaches the panel's field from any state it stands in: `c`
    unfolds a panel folded to the Leaf icon and makes the field the box the words go in,
    out to the panel's top, left and bottom edges with its ring just inside them and a
    ground lighter than the panel's, so the move shows; and Resume writing comes back to
    a reply left unsent in a thread the user has since closed, in the same field."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    page.locator(".lf-fp-leaf").click()
    page.locator(".lf-fp-item", has_text="Fold to the Leaf icon").click()
    panel = page.locator(".lf-floating-panel")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    settled(page)
    page.locator("body").focus()
    page.keyboard.press("c")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    expect(field(page)).to_be_focused()
    settled(page)
    face = page.locator(".lf-fp-field").evaluate(
        """box => {
          const ring = getComputedStyle(box, '::after');
          const card = document.querySelector('.lf-fp-card');
          const at = box.getBoundingClientRect(), edge = card.getBoundingClientRect();
          return [ring.outlineStyle, ring.outlineWidth, ring.outlineOffset,
            getComputedStyle(box).backgroundColor !== getComputedStyle(card).backgroundColor,
            [at.top - edge.top, at.left - edge.left, edge.bottom - at.bottom]
              .map(Math.round)];
        }"""
    )
    assert face == ["solid", "2px", "-2px", True, [0, 0, 0]], (
        f"the field holding the caret wears {face}"
    )
    page.keyboard.press("Escape")

    page.locator("body").focus()
    page.keyboard.press("t")
    expect(page.locator(panel_view("thread"))).to_be_visible()
    field(page).click()
    page.keyboard.type("Make it the weekend.")
    page.locator(".lf-fp-close").click()
    expect(page.locator(".lf-fp-view")).to_have_count(0)
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(page.locator(panel_view("thread"))).to_be_visible()
    expect(field(page)).to_be_focused()
    expect(field(page)).to_have_js_property("value", "Make it the weekend.")
    # The resume has drawn whatever it decided, an error included.
    rendered(page)
    expect(page.get_by_text("Draft kept")).to_have_count(0)


def test_the_field_s_ring_stands_over_what_covers_its_words(browser, serve):
    """The ring the field wears while it holds the caret stands one band inside the
    box's edge, where Send stands, so what paints the field's paper over the words
    leaves it whole: Send shown over words that run under its corner, under a resting
    pointer, and an error about the field."""
    page = floating(browser, serve(LONG_PAGE))
    page.locator("body").focus()
    page.keyboard.press("c")
    expect(field(page)).to_be_focused()
    for word in ("the words run on toward the corner where Send stands " * 4).split():
        page.keyboard.insert_text(f"{word} ")
        rendered(page)
        if field(page).evaluate("(node) => node.matches(':state(corner-taken)')"):
            break
    else:
        raise AssertionError("the words never reached Send's corner")
    send = page.locator(".lf-fp-field .lf-compose-submit").bounding_box()
    assert send is not None
    page.mouse.move(send["x"] + send["width"] / 2, send["y"] + send["height"] / 2)
    expect(page.locator(".lf-fp-field .lf-compose-field")).to_have_attribute(
        "data-lf-send-armed", ""
    )
    rendered(page)
    assert not (faults := ring_faults(rings_drawn(page), "with Send over the words")), (
        "\n".join(faults)
    )

    raised_errors.raise_about(field(page), "Draft kept; can't be edited here")
    expect(page.locator(".lf-fp-field .lf-compose-error")).to_be_visible()
    rendered(page)
    assert not (faults := ring_faults(rings_drawn(page), "under an error")), "\n".join(
        faults
    )


def test_a_press_inside_the_field_s_ring_keeps_its_words_focused(browser, serve):
    """Holding the caret, the field's slot runs to the panel's edges and wears the ring
    one band inside them, so a press between the ring and the words' box is a press on
    the field, and the words keep the focus."""
    page = floating(browser, serve(LONG_PAGE))
    page.locator("body").focus()
    page.keyboard.press("c")
    expect(field(page)).to_be_focused()
    page.keyboard.insert_text("A comment being written")
    slot = page.locator(".lf-fp-field").bounding_box()
    words = page.locator(".lf-fp-field .lf-compose-field").bounding_box()
    assert slot is not None and words is not None
    # The band the slot's padding holds, beside the words' box and above and below it.
    for x, y in (
        (slot["x"] + 3, slot["y"] + slot["height"] / 2),
        (words["x"] + words["width"] / 2, slot["y"] + 3),
        (words["x"] + words["width"] / 2, slot["y"] + slot["height"] - 3),
    ):
        assert words["x"] > x or y < words["y"] or y > words["y"] + words["height"]
        page.mouse.click(x, y)
        expect(field(page)).to_be_focused()


def test_a_drag_on_the_panel_s_head_leaves_the_caret_in_the_reply(browser, serve):
    """The panel's head, beside its name and its presses, is nothing to go to, so a press
    or a drag there leaves the user writing the reply they had begun."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Is the window long enough?")
    page = floating(browser, url)
    open_threads(page)
    page.locator(".lf-fp-thread").click()
    reply = page.locator('.lf-fp-field leaf-text[name="reply"]')
    expect(reply).to_be_focused()
    page.keyboard.type("Make it")
    head = page.locator(".lf-fp-head").bounding_box()
    page.mouse.move(head["x"] + head["width"] / 2, head["y"] + 3)
    page.mouse.down()
    page.mouse.move(head["x"] + head["width"] / 2 - 60, head["y"] + 6, steps=4)
    page.mouse.up()
    expect(reply).to_be_focused()
    page.keyboard.type(" longer")
    expect(reply).to_have_js_property("value", "Make it longer")


def test_the_comment_box_seated_in_the_row_keeps_its_line(browser, serve):
    """The comment box that stands in the field's place on a page drawing its own
    annotations takes turns with the field, so it is the row's line tall too. Its own
    resting height, the pointer's floor, would stand the row taller under a
    finger."""
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, has_touch=True
    )
    page = open_page(browser, serve(PAGE_ANNOTATED), context=context)
    row = page.locator(".lf-fp-row")
    rest = row.bounding_box()["height"]
    select_words(page, "#p3")
    page.keyboard.press("c")
    expect(page.locator(".lf-fp-response leaf-text")).to_be_focused()
    assert row.bounding_box()["height"] == pytest.approx(rest, abs=0.5)


def test_an_answer_superseded_during_widget_preparation_keeps_its_arrival(
    browser, serve
):
    """An answer painted while its widget prepares is still arriving when another
    publication supersedes that paint; accepting it must offer its overflowing words."""
    url = serve(
        LONG_PAGE,
        page_files={
            "registry.json": json.dumps(PAGE_DECLARATION),
            "widgets/lf-local.js": PAGE_WIDGET,
        },
    )
    root = panel_comment(serve.page_dir, "Plan the jobs.")
    # A thread holding an HTML block keeps a scrollbar's room (surfaces.css). This one
    # holds one before the answer does, so the room stands before the answer arrives.
    for author, text in (
        ("agent", "<p>Three jobs are queued.</p>"),
        ("user", "Which job comes first?"),
    ):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": author,
                "revision": 1,
                "parent": root,
                "text": text,
            },
        )
    page = floating(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_have_count(3)
    settled(page)
    widget_preparation.prepare_on_mount(page, "thread-local", "the answer's widget")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "revision": 1,
            "parent": root,
            "text": "The mounts come first.\n\n<p>"
            + "The mounts come first. " * 300
            + "</p>"
            '<lf-local id="thread-local" choice="idle"></lf-local>',
        },
    )
    render_floating_panel.answer_preparing.wait(page, "thread-local")
    # The answer is already drawn: its geometry must not wait on widget preparation.
    expect(view.locator(".lf-new-reply")).to_have_text("New reply")
    # The feed waits for presentation before reading again, but a local gesture
    # publishes immediately while this answer's widget is still preparing.
    render_floating_panel.post_comment(page, "Another question.")
    widget_preparation.finish(page, "the answer's widget")
    told(page)
    press = view.locator(".lf-new-reply")
    expect(press).to_have_text("New reply")
    settled(page)
    press.click()
    expect(press).to_have_count(0)
    settled(page)
    shown, box = view.locator(".lf-msg").last.bounding_box(), view.bounding_box()
    assert box["y"] <= shown["y"] < box["y"] + box["height"] - 40, (shown, box)


def test_a_tall_thread_view_expands_from_its_head_and_collapses_from_its_height(
    browser, serve
):
    """Widening a headroom-capped thread keeps its head button inside the card from
    frame 0 instead of slicing it off the top, and collapsing starts from the wide
    height instead of clamping to narrow headroom on frame 0."""
    url = serve(LONG_PAGE)
    thread_id = panel_comment(
        serve.page_dir, "Opening turn in a tall thread.", anchor={"element": "p0"}
    )
    for i in range(18):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "parent": thread_id,
                "author": "agent",
                "agent": "Claude",
                "revision": 1,
                "text": f"Turn {i}.",
            },
        )
    page = open_page(
        browser,
        url,
        context=browser.new_context(viewport={"width": 1280, "height": 800}),
    )
    page.emulate_media(reduced_motion="no-preference")
    threads_in_panel.choose(page)
    open_threads(page)
    page.locator(".lf-fp-thread").first.click()
    expect(page.locator(panel_view("thread"))).to_be_visible()
    settled(page)

    head_expand = page.locator(".lf-fp-head-expand")
    card = page.locator(".lf-fp-card")
    narrow = card.bounding_box()

    hold_panel_height(page)
    head_expand.click()
    pause_panel_transitions(page)
    frame0_expand = page.evaluate(
        """() => {
          const c = document.querySelector('.lf-fp-card').getBoundingClientRect();
          const e = document.querySelector('.lf-fp-head-expand').getBoundingClientRect();
          return { cardTop: c.top, cardHeight: c.height, headTop: e.top };
        }"""
    )
    assert frame0_expand["headTop"] >= frame0_expand["cardTop"] - 1, frame0_expand
    finish_panel_transitions(page)
    wide = card.bounding_box()
    assert wide["height"] > narrow["height"] + 40, (narrow, wide)

    hold_panel_height(page)
    head_expand.click()
    pause_panel_transitions(page)
    frame0_collapse = page.evaluate(
        """() => {
          const c = document.querySelector('.lf-fp-card').getBoundingClientRect();
          const e = document.querySelector('.lf-fp-head-expand').getBoundingClientRect();
          return { cardTop: c.top, cardHeight: c.height, headTop: e.top };
        }"""
    )
    assert frame0_collapse["cardHeight"] > narrow["height"] + 40, frame0_collapse
    assert frame0_collapse["headTop"] >= frame0_collapse["cardTop"] - 1, frame0_collapse
    finish_panel_transitions(page)


def test_sending_in_panel_keeps_header_unclipped_across_growth(browser, serve):
    """Switching panel list tabs keeps `.lf-fp-controls` pinned above `.lf-fp-row`
    without clipping, a bare page comment unveils its new thread drawer upward from the
    bar while holding `.lf-fp-row` at the card's foot, and replying inside an open
    panel thread unfolds the new turn via `unfoldBlock` while keeping `.lf-fp-head`,
    earlier turns, and `.lf-fp-row` unclipped from frame 0 to rest."""
    url = serve(LONG_PAGE, comments=6)
    page = open_page(
        browser,
        url,
        context=browser.new_context(viewport={"width": 1280, "height": 800}),
    )
    page.emulate_media(reduced_motion="no-preference")

    # Switching list tabs (Menu <-> Threads of different heights) must keep the foot tab
    # row pinned above `.lf-fp-row` and unclipped throughout the card height tween.
    open_threads(page)
    expect(page.locator(panel_view("threads"))).to_be_visible()
    rendered(page)
    tabs_before = page.locator(".lf-fp-controls").bounding_box()
    hold_panel_height(page)
    panel_tab(page, "Menu").click()
    expect(page.locator(panel_view("menu"))).to_be_visible()
    pause_panel_transitions(page)
    for ms in (0, 50, 120):
        page.evaluate(
            "ms => document.querySelector('.lf-floating-panel')"
            ".getAnimations({subtree: true}).forEach(a => { a.pause(); a.currentTime = ms; })",
            ms,
        )
        tab_reading = page.evaluate("""() => {
          const card = document.querySelector('.lf-fp-card').getBoundingClientRect();
          const row = document.querySelector('.lf-fp-row').getBoundingClientRect();
          const controls = document.querySelector('.lf-fp-controls').getBoundingClientRect();
          return {
            cardTop: card.top,
            rowTop: row.top,
            controlsTop: controls.top,
            controlsBottom: controls.bottom,
          };
        }""")
        assert tab_reading["controlsTop"] >= tab_reading["cardTop"] - 1, (
            ms,
            tab_reading,
        )
        assert tab_reading["controlsBottom"] <= tab_reading["rowTop"] + 1, (
            ms,
            tab_reading,
        )
        assert tab_reading["controlsTop"] == pytest.approx(tabs_before["y"], abs=1.5), (
            ms,
            tabs_before,
            tab_reading,
        )
    finish_panel_transitions(page)
    page.keyboard.press("Escape")
    expect(page.locator(".lf-fp-view")).to_have_count(0)

    # Bare page comment: closed panel unveils a thread drawer upward from the bar's
    # height while keeping `.lf-fp-row` anchored at the card's foot.
    field = page.locator(".lf-fp-field leaf-text")
    field.click()
    write(field, "Opening a page thread from the panel bar.")
    rendered(page)
    bare_before = page.locator(".lf-fp-card").bounding_box()["height"]

    hold_panel_height(page)
    with sending(page, "bare page comment"):
        page.keyboard.press("Enter")
    expect(page.locator(".lf-floating-panel .lf-msg")).to_have_count(1)
    pause_panel_transitions(page)
    for ms in (0, 50):
        page.evaluate(
            "ms => document.querySelector('.lf-floating-panel')"
            ".getAnimations({subtree: true}).forEach(a => { a.pause(); a.currentTime = ms; })",
            ms,
        )
        reading = page.evaluate("""() => {
          const card = document.querySelector('.lf-fp-card').getBoundingClientRect();
          const row = document.querySelector('.lf-fp-row').getBoundingClientRect();
          return {
            cardBottom: card.bottom,
            cardHeight: card.height,
            rowBottom: row.bottom,
          };
        }""")
        assert reading["rowBottom"] <= reading["cardBottom"] + 1, (ms, reading)
        if ms == 0:
            assert reading["cardHeight"] == pytest.approx(bare_before, abs=1), reading
    finish_panel_transitions(page)
    settled_bare = page.evaluate("""() => {
      const card = document.querySelector('.lf-fp-card').getBoundingClientRect();
      const head = document.querySelector('.lf-fp-head').getBoundingClientRect();
      return { cardTop: card.top, headTop: head.top };
    }""")
    assert settled_bare["headTop"] >= settled_bare["cardTop"] - 1, settled_bare

    # Reply inside the open thread: unfolds the new message while keeping head & turn 1 unclipped.
    reply_field = page.locator(".lf-fp-field leaf-text")
    reply_field.click()
    write(reply_field, "Second turn unfolding below turn one.")
    rendered(page)
    reply_before = page.locator(".lf-fp-card").bounding_box()["height"]

    hold_panel_height(page)
    with sending(page, "panel reply"):
        page.keyboard.press("Enter")
    expect(page.locator(".lf-floating-panel .lf-msg")).to_have_count(2)
    page.wait_for_function(
        "() => document.querySelectorAll('.lf-floating-panel .lf-msg')[1]"
        ".getAnimations().some(a => a.effect?.getKeyframes?.().some(k => 'blockSize' in k))"
    )
    for ms in (0, 50):
        page.evaluate(
            "ms => document.querySelector('.lf-floating-panel')"
            ".getAnimations({subtree: true}).forEach(a => { a.pause(); a.currentTime = ms; })",
            ms,
        )
        reading = page.evaluate("""() => {
          const card = document.querySelector('.lf-fp-card').getBoundingClientRect();
          const view = document.querySelector('.lf-fp-view[data-lf-route=thread]').getBoundingClientRect();
          const head = document.querySelector('.lf-fp-head').getBoundingClientRect();
          const msgs = document.querySelectorAll('.lf-floating-panel .lf-msg');
          const first = msgs[0].getBoundingClientRect();
          const second = msgs[1];
          const secondRect = second.getBoundingClientRect();
          const row = document.querySelector('.lf-fp-row').getBoundingClientRect();
          return {
            cardTop: card.top,
            cardBottom: card.bottom,
            cardHeight: card.height,
            viewBottom: view.bottom,
            headTop: head.top,
            headBottom: head.bottom,
            firstTop: first.top,
            firstBottom: first.bottom,
            secondTop: secondRect.top,
            secondBottom: secondRect.bottom,
            secondHeight: secondRect.height,
            secondBorderImage: getComputedStyle(second).borderImageSource,
            rowBottom: row.bottom,
          };
        }""")
        assert reading["headTop"] >= reading["cardTop"] - 1, (ms, reading)
        assert reading["firstTop"] >= reading["headBottom"] - 1, (ms, reading)
        assert reading["rowBottom"] <= reading["cardBottom"] + 1, (ms, reading)
        # Each message owns its band as real box padding (no border-image outset), so
        # Turn 2 never overlaps Turn 1 and stays flush against the view foot on every frame.
        assert reading["secondBorderImage"] == "none", (ms, reading)
        assert reading["secondTop"] == pytest.approx(reading["firstBottom"], abs=0.5), (
            ms,
            reading,
        )
        assert reading["secondBottom"] == pytest.approx(
            reading["viewBottom"], abs=0.5
        ), (ms, reading)
        if ms == 0:
            assert reading["cardHeight"] == pytest.approx(reply_before, abs=1), reading
            assert reading["secondHeight"] == pytest.approx(0, abs=0.5), reading
    finish_panel_transitions(page)
    settled_boxes = page.evaluate("""() => {
      const view = document.querySelector('.lf-fp-view[data-lf-route=thread]').getBoundingClientRect();
      const msgs = document.querySelectorAll('.lf-floating-panel .lf-msg');
      return {
        firstBottom: msgs[0].getBoundingClientRect().bottom,
        secondTop: msgs[1].getBoundingClientRect().top,
        secondBottom: msgs[1].getBoundingClientRect().bottom,
        viewBottom: view.bottom,
      };
    }""")
    assert settled_boxes["secondTop"] == pytest.approx(
        settled_boxes["firstBottom"], abs=0.5
    ), settled_boxes
    assert settled_boxes["secondBottom"] == pytest.approx(
        settled_boxes["viewBottom"], abs=0.5
    ), settled_boxes
    assert page.locator(".lf-fp-card").bounding_box()["height"] > reply_before + 30


def test_the_panel_follows_the_reading_column_and_falls_back_to_viewport_centre(
    browser, serve
):
    """On a reading column the floating panel and its resting box centre under the
    shifted prose axis (`--lf-column`). Switching to a workspace view hides that anchor
    and falls back to the viewport centre."""
    source = titled_page(
        "Panel axis",
        """<header><h1>Panel axis</h1></header>
        <lf-tabs id="views" list="side">
          <lf-tab id="col-tab" label="Column">
            <article class="layout-column">
              <h2>Column</h2>
              <p id="col-prose">Prose on the column spine.</p>
            </article>
          </lf-tab>
          <lf-tab id="ws-tab" label="Workspace">
            <div class="layout-workspace">
              <header><h2>Workspace</h2></header>
              <lf-pane id="pane" label="Pane"><p>Workspace content.</p></lf-pane>
            </div>
          </lf-tab>
        </lf-tabs>""",
        layout=None,
    )
    page = floating(browser, serve(source))
    resized(page, 1440, 900)
    # Unfold into resting row mode.
    page.keyboard.press("c")
    page.keyboard.press("Escape")
    panel_settled(page, open=False)
    read = """() => {
      const box = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, width: r.width, centre: (r.left + r.right) / 2 };
      };
      return {
        vw: innerWidth,
        prose: box('#col-prose'),
        panel: box('.lf-floating-panel'),
        restBox: box('.lf-fp-rest-box'),
      };
    }"""
    on_col = page.evaluate(read)
    assert on_col["panel"]["centre"] == pytest.approx(
        on_col["prose"]["centre"], abs=1
    ), on_col
    assert on_col["restBox"]["left"] == pytest.approx(on_col["panel"]["left"], abs=1), (
        on_col
    )
    # Switching to the workspace tab hides `--lf-column`, falling back to 50% viewport centre.
    page.get_by_role("tab", name="Workspace").click()
    rendered(page)
    on_ws = page.evaluate(read)
    assert on_ws["panel"]["centre"] == pytest.approx(on_ws["vw"] / 2, abs=1), on_ws
    assert on_ws["restBox"]["left"] == pytest.approx(on_ws["panel"]["left"], abs=1), (
        on_ws
    )
    # Switching back to the column tab restores prose-axis centering.
    page.get_by_role("tab", name="Column").click()
    rendered(page)
    back = page.evaluate(read)
    assert back["panel"]["centre"] == pytest.approx(back["prose"]["centre"], abs=1), (
        back
    )


def test_on_me_card_comment_button_opens_anchored_anchored_comment_box(browser, serve):
    """Pressing Comment beside Show on a floating-panel On Me card travels to the
    question, closes the panel, and opens the anchored comment box anchored to its group."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Panel comment",
                """<h1>Panel comment</h1>
                <lf-group id="ship-q">
                  <h2>Ship the fix?</h2>
                  <lf-options id="ship-choice">
                    <lf-option id="ship-yes">Ship it</lf-option>
                    <lf-option id="ship-wait">Wait</lf-option>
                  </lf-options>
                </lf-group>""",
            )
        ),
    )
    page.locator(".lf-fp-leaf").click()
    card = page.locator(panel_view("on-list")).locator(".lf-fp-on-item").first
    comment_btn = card.locator(".lf-fp-comment")
    show_btn = card.locator(".lf-fp-show")
    expect(comment_btn).to_be_visible()
    expect(show_btn).to_be_visible()
    comment_box = comment_btn.bounding_box()
    show_box = show_btn.bounding_box()
    assert comment_box and show_box
    assert comment_box["x"] + comment_box["width"] <= show_box["x"] + 1
    assert abs(comment_box["y"] - show_box["y"]) <= 2

    comment_btn.click()
    editor = page.locator(".lf-response-control")
    expect(editor).to_be_focused()
    composing = thread_reading.composing_about(page)
    assert composing and composing["element"] == "ship-q", composing
    editor.press("Escape")


def test_focusing_page_field_closes_open_on_view_and_reply_symbol_sits_in_head(
    browser, serve
):
    """Entering the page comment field (by click or Tab) closes an open On view or
    Threads view so the bare Comment field stands alone over the page, while pressing
    Next On Me keeps On Me open; on a message question card, Reply stands beside Show
    in the card head on the same line."""
    url = serve(LONG_PAGE)
    panel_comment(
        serve.page_dir,
        "Does paragraph zero need revision?",
        anchor={"element": "p0"},
        author="agent",
        question=True,
    )
    panel_comment(
        serve.page_dir,
        "Which build should ship?\n\n"
        + "\n".join(f"- Candidate {i}" for i in range(12)),
        author="agent",
        question=True,
    )
    page = floating(browser, url)
    page.locator(".lf-fp-leaf").click()
    on_view = page.locator(panel_view("on-list"))
    expect(on_view).to_be_visible()

    # Reply stands beside Show on the same line in `.lf-fp-on-head`, above the fold.
    card = on_view.locator(".lf-fp-on-item", has_text="Which build should ship?")
    reply_btn = card.locator(".lf-fp-on-head .lf-fp-reply")
    show_btn = card.locator(".lf-fp-on-head .lf-fp-show")
    expect(reply_btn).to_be_visible()
    reply_box = reply_btn.bounding_box()
    show_box = show_btn.bounding_box()
    assert reply_box and show_box
    assert reply_box["x"] + reply_box["width"] <= show_box["x"] + 1
    assert abs(reply_box["y"] - show_box["y"]) <= 2

    # Pressing Next On Me (on an anchored stop) walks on the page and leaves On Me open.
    field_press(page).click()
    expect(on_view).to_be_visible()

    # Clicking the page comment field closes the On view and keeps focus in the field.
    field(page).click()
    expect(on_view).to_have_count(0)
    expect(field(page)).to_be_focused()
    expect(field(page)).to_have_attribute("name", "comment")

    # Reopening On Me and Tabbing from the controls strip onto the field closes On Me.
    page.locator(".lf-fp-leaf").click()
    expect(on_view).to_be_visible()
    page.locator(".lf-fp-close").focus()
    page.keyboard.press("Tab")
    expect(on_view).to_have_count(0)
    expect(field(page)).to_be_focused()

    # Opening Threads and clicking the page comment field closes Threads too; pointer-
    # opened Threads advertises `/` on the panel while it stands.
    page.locator(".lf-fp-leaf").click()
    panel_tab(page, "Threads").click()
    threads = page.locator(panel_view("threads"))
    expect(threads).to_be_visible()
    expect(page.locator(".lf-floating-panel")).to_have_attribute(
        "aria-keyshortcuts", re.compile(r"(^| )/( |$)")
    )
    field(page).click()
    expect(threads).to_have_count(0)
    expect(field(page)).to_be_focused()


import pytest
from render_harness import (
    LONG_PAGE,
)
