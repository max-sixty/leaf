"""Resolving and reopening threads: the immediate response to the press, refusals, where
focus goes, the fold that gives a resolved thread's room back, and resolutions made
elsewhere."""

import re
from collections.abc import Callable
from typing import NamedTuple

import pytest
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import (
    OBLIGATION_PAGE,
    PANEL_PAGE,
    SEAT,
    SEATED_OBLIGATION_LAYER,
    SEATED_OBLIGATION_PAGE,
    SEATED_OBLIGATION_WIDGETS,
    answered_comment,
    package_workspace,
    panel_comment,
)
from render_harness import (
    LONG_PAGE,
    OPEN_THREAD_COUNT,
    PANEL,
    expect_open_threads,
    holding,
    leaf_page,
    open_page,
    panel_settled,
    resized,
    round_trip,
    scroll_settled,
    sending,
    told,
    undo,
)

from browser.threads import (
    PANEL_NEWS,
    PANEL_REPLY,
    open_panel_thread,
)
from leaf.log import event_log as events_model
from leaf.source.render_checks import rendered
from leaf_dev.browser import PANEL_THREAD

pytestmark = pytest.mark.shifts_unsurveyed


def test_inline_settlement_retains_focus_when_its_controls_are_replaced(browser, serve):
    """A page seat keeps focus through settlement when its controls are replaced."""
    url = serve(
        leaf_page(
            "Inline settlement",
            '<h1>Review the plan</h1><lf-group id="proposal-q" label="Should these jobs share a visit?">'
            '<lf-verdict id="proposal" asks>'
            "Should these jobs share a visit?</lf-verdict></lf-group>"
            '<label>Another thought <input id="later"></label>',
        ),
        layer_registry=SEATED_OBLIGATION_LAYER,
        layer_widgets=SEATED_OBLIGATION_WIDGETS,
    )
    root = panel_comment(
        serve.page_dir, "Please combine the jobs.", {"section": "proposal"}
    )
    page = open_page(browser, url)
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    destination = thread.locator("leaf-text")
    expect(destination).to_have_count(1)
    thread.get_by_role("button", name="Resolve thread", exact=True).focus()
    page.keyboard.press("Enter")
    round_trip(page)
    # The resolved thread folds into the seat's Resolved disclosure, and the user with
    # it onto the disclosure's summary, which opens to its Reopen.
    summary = page.locator("#proposal .lf-resolved-summary")
    expect(summary).to_be_focused()
    page.keyboard.press("Enter")
    expect(thread.get_by_role("button", name="Reopen")).to_be_visible()
    thread.get_by_role("button", name="Reopen").click()
    round_trip(page)
    expect(destination).to_be_focused()

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    for action, optimistic in (
        ("Resolve thread", "Reopen"),
        ("Reopen", "Resolve thread"),
    ):
        if action == "Reopen":
            summary.click()
        with page.expect_request("**/api/event"):
            thread.get_by_role("button", name=action, exact=True).click()
        expect(
            thread.get_by_role(
                "button", name=optimistic, exact=True, include_hidden=True
            )
        ).to_be_attached()
        page.locator("#later").fill("Keep my later focus here.")
        held.pop().continue_()
        round_trip(page)
        expect(page.locator("#later")).to_be_focused()
    page.unroute("**/api/event")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("existing_neighbors", [False, True])
def test_inline_retirement_is_resolved_before_its_pixels_finish(
    engine, request, serve, existing_neighbors
):
    """The outgoing room is inert; open, undo and refusal interrupt it immediately.
    Firefox, without intrinsic-size interpolation, starts from the same room."""
    url = serve(
        SEATED_OBLIGATION_PAGE.replace(
            "</main>", '<label>Later thought <input id="later"></label></main>'
        ),
        layer_registry=SEATED_OBLIGATION_LAYER,
        layer_widgets=SEATED_OBLIGATION_WIDGETS,
    )

    def comment(text):
        return append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "anchor": {"section": "jobs"},
                "text": text,
            },
        )["id"]

    if existing_neighbors:
        comment("Check the earlier job's timing.")
    root = comment("These jobs can share one visit.")
    if existing_neighbors:
        comment("Check the later job's timing.")
        settled = comment("The access arrangements are settled.")
        append_carried_log_record(
            serve.page_dir, {"kind": "resolve", "author": "user", "parent": settled}
        )
    page = open_page(request.getfixturevalue(engine), url)
    page.emulate_media(reduced_motion="no-preference")
    thread = page.locator(f'#jobs .lf-page-thread[data-lf-thread="{root}"]')
    summary = page.locator("#jobs .lf-resolved-summary")
    # Freeze the actual retirement when it becomes inert, so assertions cover the
    # interval before its natural finish without racing a wall-clock duration. It is
    # the fold, not the tint an undo of the last Resolve may still be fading.
    thread.evaluate("""node => new MutationObserver(() => {
        if (!node.inert) return;
        const animation = node.getAnimations().find((played) =>
            played.effect.getKeyframes().some((frame) => "blockSize" in frame));
        if (!animation || animation === window.retirement) return;
        window.retirement = animation;
        animation.pause();
        animation.currentTime = 0;
    }).observe(node, {attributeFilter: ['inert']})""")

    def resolve():
        if summary.count() and summary.evaluate("node => node.parentElement.open"):
            summary.press("Enter")
        thread.get_by_role("button", name="Resolve thread", exact=True).focus()
        before = thread.locator("..").bounding_box()["height"]
        page.keyboard.press("Enter")
        expect(thread).to_have_attribute("data-lf-resolved", "true")
        expect(thread).to_have_attribute("inert", "")
        expect(summary).to_be_focused()
        expect(summary).to_contain_text(
            "Resolved · 2 · " if existing_neighbors else "Resolved · These jobs"
        )
        expect(summary).to_contain_text("These jobs can share one visit")
        assert thread.evaluate("node => node.parentElement.matches('.lf-test-threads')")
        assert page.evaluate("window.retirement.effect.getTiming().duration") == 220
        assert abs(thread.locator("..").bounding_box()["height"] - before) < 1

    resolve()
    round_trip(page)
    expect_open_threads(page, 2 if existing_neighbors else 0)
    # The summary can reveal the real card while its old room is still departing.
    summary.press("Enter")
    expect(thread).not_to_have_attribute("inert", "")
    expect(thread.get_by_role("button", name="Reopen", exact=True)).to_be_visible()
    thread.get_by_role("button", name="Reopen", exact=True).click()
    round_trip(page)
    resolve()
    round_trip(page)
    undo(page)
    round_trip(page)
    expect(thread).not_to_have_attribute("inert", "")
    expect(
        thread.get_by_role("button", name="Resolve thread", exact=True)
    ).to_be_visible()
    assert page.evaluate("window.retirement.playState") == "idle"
    assert thread.evaluate("node => node.contains(document.activeElement)")

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    with page.expect_request("**/api/event"):
        resolve()
    held.pop().fulfill(json={"ok": False, "final": True, "error": "Please retry."})
    expect(thread).not_to_have_attribute("inert", "")
    # The refusal returns the user to the thread in its seat, not to another surface.
    page.wait_for_function(
        "node => node.contains(document.activeElement)", arg=thread.element_handle()
    )
    expect(
        thread.get_by_role("button", name="Resolve thread", exact=True)
    ).to_be_enabled()
    assert page.evaluate("window.retirement.playState") == "idle"
    page.unroute("**/api/event")

    resolve()
    round_trip(page)
    # Finishing the pixels must not reclaim focus from a subsequent user move.
    page.locator("#later").fill("Keep this thought here.")
    page.evaluate("window.retirement.currentTime = 219")
    before_finish = page.locator("#later").bounding_box()["y"]
    page.evaluate("window.retirement.play()")
    expect(thread).to_be_hidden()
    assert abs(page.locator("#later").bounding_box()["y"] - before_finish) < 1
    expect(thread).not_to_have_attribute("inert", "")
    expect(page.locator("#later")).to_be_focused()


def test_resolve_acknowledges_the_press_and_recovers_a_refusal(held_events, serve):
    """A thread's card resolves immediately and restores a refused request."""
    browser, held = held_events
    page = open_page(
        browser,
        serve(
            OBLIGATION_PAGE,
            events=[
                {
                    "kind": "comment",
                    "author": "user",
                    "revision": 1,
                    "text": "Check whether these jobs can share one visit.",
                    "anchor": {"section": "bracket"},
                }
            ],
        ),
    )
    root = events_model.read_events(serve.page_dir)[0]["id"]
    resized(page, 1440, 900)
    page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
    thread = page.locator(".lf-margin-thread")
    resolve = thread.get_by_role("button", name="Resolve thread", exact=True)
    expect(resolve).to_be_visible()
    resolve.scroll_into_view_if_needed()
    entries = page.evaluate("history.length")
    with page.expect_request("**/api/event"):
        resolve.click()
    expect_open_threads(page, 0)
    expect(thread.get_by_role("button", name="Resolve thread")).to_have_count(0)
    expect(page.locator("#bracket")).to_be_focused()
    assert not any(
        event["kind"] == "resolve" for event in events_model.read_events(serve.page_dir)
    )
    held.pop().fulfill(
        json={"ok": False, "final": True, "error": "Please retry."},
    )
    expect_open_threads(page, 1)
    # The margin card the resolve closed opens again, with the user back in it: a
    # return, which adds no Back step.
    thread = page.locator(".lf-margin-thread")
    expect(thread.locator(".lf-page-thread")).to_be_focused()
    assert page.evaluate("history.length") == entries
    resolve = thread.get_by_role("button", name="Resolve thread", exact=True)
    expect(resolve).to_be_enabled()
    expect(resolve).not_to_have_attribute("aria-keyshortcuts", re.compile(r".*x.*"))
    resolve.focus()
    with page.expect_request("**/api/event"):
        page.keyboard.press("Enter")
    expect_open_threads(page, 0)
    held.pop().continue_()
    page.unroute("**/api/event")
    round_trip(page)
    assert [
        event["parent"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "resolve"
    ] == [root]
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile("."))
    expect(page.locator("#bracket")).to_be_focused()


# Where focus stands, followed into shadow roots: inside `node`, or on it.
FOCUS_IN = """node => {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  for (let at = active; at; at = at.parentNode ?? at.host) if (at === node) return true;
  return false;
}"""


def expect_focus_in(page, locator):
    page.wait_for_function(FOCUS_IN, arg=locator.element_handle())


# The ways back from a settlement (records/undo.js header; folding.js): ⌘Z right after its
# landing; ⌘Z where its place is in view after the user did something else; the
# notice's Undo; the log refusing it; and ⌘Z where the user has left its place.
# "away" runs last on a shared page, since it leaves the page scrolled and a disclosure
# open.
WAYS_BACK = ("landing", "seen", "notice", "refusal", "away")


class Surface(NamedTuple):
    """A place a thread is settled on, with the user's moves around it."""

    page: object
    # Puts the user on the thread there, where the settlement is made.
    enter: Callable[[], None]
    # The press that resolves or reopens the thread.
    settle: Callable[[], None]
    # An input that leaves the thread's place in view.
    aside: Callable[[], None]
    # Inputs that take the thread's place out of view.
    away: Callable[[], None]
    # The user back on the thread there, with no other surface showing it.
    returned: Callable[[], None]
    # The ways back the settlement leaves the user no route to.
    unreachable: frozenset = frozenset()


# A Reopen lands the caret in the thread's reply, which keeps ⌘Z for its words, so
# neither ⌘Z nor the notice's Undo, which stands only while ⌘Z would make it, takes
# the Reopen back there.
REOPENED_IN_THE_BOX = frozenset({"landing", "notice"})

FILLER = "".join(
    f"<p id='f{i}'>Filler {i}. " + "Words. " * 30 + "</p>" for i in range(30)
)


def anchored_long_page(serve, gesture):
    url = serve(LONG_PAGE, anchored=(("p55", "Paragraph 55."),))
    root = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    if gesture == "reopen":
        append_carried_log_record(
            serve.page_dir, {"kind": "resolve", "author": "user", "parent": root}
        )
    return url, root


def press_r(page):
    return lambda: page.keyboard.press("r")


def card_surface(browser, serve, gesture):
    """A margin card beside the thread's passage. No card draws a resolved thread, so
    only a Resolve is made there."""
    url, root = anchored_long_page(serve, gesture)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    card = page.locator(f'.lf-margin-thread .lf-page-thread[data-lf-thread="{root}"]')
    passage = page.locator("#p55")

    def enter():
        if not (card.count() and page.evaluate(FOCUS_IN, card.element_handle())):
            page.keyboard.press("Shift+t")
        expect(card).to_be_focused()
        # The card takes focus before the page has scrolled to it.
        expect(passage).to_be_in_viewport()
        scroll_settled(page)

    def away():
        page.keyboard.press("Home")
        scroll_settled(page)
        expect(passage).not_to_be_in_viewport()

    def returned():
        expect(card).to_be_focused()
        expect(page.locator(PANEL_THREAD)).to_have_count(0)

    return Surface(
        page,
        enter,
        press_r(page),
        lambda: page.locator("#p54").click(),
        away,
        returned,
    )


def panel_surface(browser, serve, gesture):
    """The floating panel's view of a thread about a passage, where the user chose the
    panel for threads (`open_panel_thread`). A Reopen there lands in the panel's field,
    which keeps the notice out of sight while the caret stands in it."""
    url, root = anchored_long_page(serve, gesture)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    view = page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')

    def aside():
        page.locator("#p55").scroll_into_view_if_needed()
        page.locator("#p54").click()

    def away():
        page.locator(".lf-fp-close").click()
        panel_settled(page, open=False)
        page.locator("h1").first.click()
        expect(page.locator("#p55")).not_to_be_in_viewport()

    def returned():
        expect(view).to_be_visible()
        expect_focus_in(page, view)
        expect(page.locator(".lf-margin-preview")).to_be_hidden()

    return Surface(
        page,
        lambda: open_panel_thread(page, root).focus(),
        press_r(page),
        aside,
        away,
        returned,
        REOPENED_IN_THE_BOX if gesture == "reopen" else frozenset(),
    )


def seat_surface(browser, serve, gesture):
    """A widget's seat on the page, which folds a resolved thread into its Resolved
    disclosure, and the user with it onto the disclosure's summary, unless the user
    is writing in the thread."""
    url = serve(SEATED_OBLIGATION_PAGE.replace("</main>", FILLER + "</main>"))
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"section": "jobs"},
            "text": "These jobs can share one visit.",
        },
    )["id"]
    if gesture == "reopen":
        append_carried_log_record(
            serve.page_dir, {"kind": "resolve", "author": "user", "parent": root}
        )
    page = open_page(browser, url)
    resized(page, 1920, 900)
    seat = page.locator(f"#jobs > {SEAT}")
    seated = seat.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    reopen = seated.get_by_role("button", name="Reopen", exact=True)

    def enter():
        if gesture == "resolve":
            # A walk to the thread lands in its seat, not in a card beside it.
            if not page.evaluate(FOCUS_IN, seated.element_handle()):
                page.keyboard.press("Shift+t")
            expect(seated).to_be_focused()
        else:
            # Reopen still shows while the way back before folds the thread into the
            # closed disclosure, so it is read once the seat's motion has ended.
            page.wait_for_function(
                "seat => document.getAnimations()"
                ".every((motion) => !seat.contains(motion.effect?.target ?? null))",
                arg=seat.element_handle(),
            )
            if not reopen.is_visible():
                seat.locator(".lf-resolved-summary").click()

    def settle():
        if gesture == "resolve":
            page.keyboard.press("r")
        else:
            reopen.click()

    def away():
        page.locator("#f20").click()
        # End rather than a wheel: a wheel's glide aimed past the page's end runs on
        # while the page stands at its end, which reads as settled, and takes back the
        # scroll the next landing makes.
        page.keyboard.press("End")
        page.wait_for_function("() => scrollY > 1500")
        scroll_settled(page)
        expect(seat).not_to_be_in_viewport()

    def returned():
        expect_focus_in(page, seated if gesture == "resolve" else seat)
        expect(page.locator(PANEL_THREAD)).to_have_count(0)
        expect(page.locator(".lf-margin-preview")).to_be_hidden()

    return Surface(
        page,
        enter,
        settle,
        lambda: page.locator("#h").click(),
        away,
        returned,
        REOPENED_IN_THE_BOX if gesture == "reopen" else frozenset(),
    )


def reader_surface(browser, serve, gesture):
    """A package's primary reader, which draws the thread as a seat does. Its workspace
    holds other open threads, so a Resolve there offers the next one, not its Undo, in
    the notice (records/thread/folding.js, `nextStep`)."""
    url = package_workspace(serve, before_reader=FILLER)
    if gesture == "reopen":
        append_carried_log_record(
            serve.page_dir, {"kind": "resolve", "author": "user", "parent": "opening"}
        )
    page = open_page(browser, url)
    resized(page, 1440, 900)
    workspace = page.locator("#workspace")
    workspace.get_by_role("button", name="Keep it concise.", exact=True).click()
    thread = workspace.locator('.lf-page-thread[data-lf-thread="opening"]')
    expect(thread).to_be_visible()

    def settle():
        name = "Resolve thread" if gesture == "resolve" else "Reopen"
        thread.get_by_role("button", name=name, exact=True).focus()
        page.keyboard.press("Enter")

    def away():
        page.locator("h1").first.click()
        page.keyboard.press("Home")
        page.wait_for_function("() => scrollY === 0")
        scroll_settled(page)
        expect(workspace).not_to_be_in_viewport()

    def returned():
        expect(thread).to_have_attribute(
            "data-lf-resolved", "false" if gesture == "resolve" else "true"
        )
        expect_focus_in(page, thread)
        expect(page.locator(PANEL_THREAD)).to_have_count(0)

    return Surface(
        page,
        lambda: None,
        settle,
        lambda: workspace.locator("h4").first.click(),
        away,
        returned,
        REOPENED_IN_THE_BOX if gesture == "reopen" else frozenset({"notice"}),
    )


@pytest.mark.parametrize(
    ("surface", "gesture"),
    [
        (card_surface, "resolve"),
        (panel_surface, "resolve"),
        (panel_surface, "reopen"),
        (seat_surface, "resolve"),
        (seat_surface, "reopen"),
        (reader_surface, "resolve"),
        (reader_surface, "reopen"),
    ],
    ids=lambda value: getattr(value, "__name__", value),
)
def test_every_way_back_from_a_settlement_returns_the_user_where_they_made_it(
    browser, serve, subtests, surface, gesture
):
    """A settlement takes the user's view of its thread away, and every way back gives
    that view back on the surface the user had it on: ⌘Z pressed on it, beside it or
    away from it, the notice's Undo and the log's refusal (records/undo.js, folding.js). Each
    way back opens the thread by the route every opening takes, so a card, the panel
    the user chose for threads, a seat and a package's reader each come back as the
    route draws the thread once the withdrawal stands."""
    s = surface(browser, serve, gesture)
    page = s.page
    page.evaluate(OPEN_THREAD_COUNT)
    before = page.evaluate("() => window.__lfOpenThreads()")
    after = before - 1 if gesture == "resolve" else before + 1
    held = []
    for way in WAYS_BACK:
        if way in s.unreachable:
            continue
        with subtests.test(way=way):
            s.enter()
            if way == "refusal":
                page.route("**/api/event", lambda route: held.append(route))
                s.settle()
                holding(page, held, 1, f"the {gesture}")
                held.pop().fulfill(
                    json={"ok": False, "final": True, "error": "Please retry."}
                )
                page.unroute("**/api/event")
            else:
                with sending(page, f"the {gesture}"):
                    s.settle()
                expect_open_threads(page, after)
                if way == "seen":
                    s.aside()
                elif way == "away":
                    s.away()
                if way == "notice":
                    with sending(page, "the notice's Undo"):
                        page.locator(".lf-fp-field .lf-compose-press").click()
                else:
                    undo(page)
            round_trip(page)
            expect_open_threads(page, before)
            s.returned()


def test_resolving_one_of_two_threads_leaves_the_user_in_the_card(browser, serve):
    """Resolving a thread the card outlives keeps focus in the card.

    Only the last thread at an anchor closes its margin card, and only that closure hands
    focus back to the anchor. With a second thread present, the card stays up showing
    it, so the user stays in the card rather than being carried out to the text.
    """
    comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "anchor": {"section": "bracket"},
    }
    page = open_page(
        browser,
        serve(
            OBLIGATION_PAGE,
            events=[
                {**comment, "text": "Check whether these jobs can share one visit."},
                {**comment, "text": "And whether the second visit needs a permit."},
            ],
        ),
    )
    resized(page, 1440, 900)
    page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
    card = page.locator(".lf-margin-preview")
    resolve = card.get_by_role("button", name="Resolve thread", exact=True)
    expect(resolve).to_be_visible()
    resolve.focus()
    with sending(page, "the resolve"):
        page.keyboard.press("Enter")
    expect_open_threads(page, 1)
    expect(card).to_be_visible()
    expect(
        card.get_by_role("button", name="Resolve thread", exact=True)
    ).to_be_visible()
    focus = page.evaluate(
        """() => {
          const active = document.activeElement;
          return {
            inCard: document.getElementById("lf-margin-preview").contains(active),
            on: active?.outerHTML.slice(0, 80),
          };
        }"""
    )
    assert focus["inCard"], (
        f"resolving a thread the card outlives left focus on {focus}"
    )


def test_resolve_in_a_card_moves_on_to_the_next_thread_at_its_passage(browser, serve):
    """Resolve in a card shows the thread after the resolved one at the same passage,
    else the one before, standing the user on it, and the page doesn't move; ⌘Z brings
    the thread back where it was resolved (thread-preview.js, the user's choice)."""
    comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "anchor": {"section": "bracket"},
    }
    said = (
        "First: can these jobs share one visit?",
        "Second: does the second visit need a permit?",
        "Third: who holds the keys?",
    )
    page = open_page(
        browser,
        serve(OBLIGATION_PAGE, events=[{**comment, "text": text} for text in said]),
    )
    resized(page, 1440, 900)
    card = page.locator(".lf-margin-preview")
    position = card.locator(".lf-margin-preview-position")
    thread = card.locator(".lf-page-thread")
    marker = page.locator('.lf-margin-marker[data-lf-kinds="comment"]')
    marker.focus()
    page.keyboard.press("Enter")
    expect(thread).to_be_focused()
    card.get_by_role("button", name="Next thread").focus()
    page.keyboard.press("Enter")
    expect(position).to_have_text("2/3")
    expect(thread).to_be_focused()
    scroll_settled(page)
    scrolled = page.evaluate("scrollY")

    with sending(page, "the resolve"):
        page.keyboard.press("r")
    expect(position).to_have_text("2/2")
    expect(card).to_contain_text(said[2])
    expect(thread).to_be_focused()
    assert page.evaluate("scrollY") == scrolled

    undo(page)
    expect(position).to_have_text("2/3")
    expect(card).to_contain_text(said[1])
    expect(thread).to_be_focused()

    # The last thread's place goes to the one before it, by a pointer's Resolve too.
    card.get_by_role("button", name="Next thread").click()
    expect(position).to_have_text("3/3")
    with sending(page, "the second resolve"):
        card.get_by_role("button", name="Resolve thread", exact=True).click()
    expect(position).to_have_text("2/2")
    expect(card).to_contain_text(said[1])
    expect(thread).to_be_focused()
    assert page.evaluate("scrollY") == scrolled


def test_resolve_in_a_card_moves_on_across_the_passages_of_its_target(browser, serve):
    """A thread on a whole paragraph and one on a phrase in it stand in two margin rows,
    but are one place to the user. Resolving the first moves the card on to the second,
    the thread a keyboard arrival at the paragraph shows, and stands the user on it, as
    Resolve does within a row; the page doesn't move (margin-projection.js,
    `showNextAtTarget`)."""
    comment = {"kind": "comment", "author": "user", "revision": 1}
    page = open_page(
        browser,
        serve(
            OBLIGATION_PAGE,
            events=[
                {
                    **comment,
                    "text": "Is one mount enough?",
                    "anchor": {"section": "mounts-p"},
                },
                {
                    **comment,
                    "text": "Which January?",
                    "anchor": {"section": "mounts-p", "quote": "January"},
                },
            ],
        ),
    )
    resized(page, 1440, 900)
    card = page.locator(".lf-margin-preview")
    thread = card.locator(".lf-page-thread")
    page.keyboard.press("t")
    expect(card).to_contain_text("Is one mount enough?")
    expect(thread).to_be_focused()
    scroll_settled(page)
    scrolled = page.evaluate("scrollY")

    with sending(page, "the resolve"):
        page.keyboard.press("r")
    expect(card).to_contain_text("Which January?")
    expect(thread).to_be_focused()
    # The card's face draws the ring the user sees (test_threads.py,
    # `test_an_inline_thread_rings_its_card_for_keyboard_focus`).
    expect(card.locator(".lf-margin-preview-card")).to_have_css(
        "outline-style", "solid"
    )
    assert page.evaluate("scrollY") == scrolled


def test_a_card_repaint_keeps_the_user_on_the_control_they_reached(browser, serve):
    """A repaint of an open card leaves the user's press where they aimed it.

    An open margin card redraws its whole thread on every reading of it, as when the
    agent's reply lands while the user rests on the card's Resolve. Nothing in that
    render is a reason to take the user off the control they have reached, so the
    control they were about to press has to still be the one the next key reaches.
    """
    page = open_page(
        browser,
        serve(
            OBLIGATION_PAGE,
            events=[
                {
                    "kind": "comment",
                    "author": "user",
                    "revision": 1,
                    "text": "Check whether these jobs can share one visit.",
                    "anchor": {"section": "bracket"},
                }
            ],
        ),
    )
    root = events_model.read_events(serve.page_dir)[0]["id"]
    resized(page, 1440, 900)
    page.evaluate(
        """() => {
          const insertBefore = Node.prototype.insertBefore;
          Node.prototype.insertBefore = function(node, before) {
            if (
              this.matches?.('.lf-margin-preview-list') &&
              node.matches?.('.lf-margin-thread')
            ) {
                  window.__lfDetachedThread = Boolean(
                    node.querySelector('.lf-page-thread')
                  );
            }
            return insertBefore.call(this, node, before);
          };
        }"""
    )
    page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
    assert page.evaluate("() => window.__lfDetachedThread"), (
        "the detached margin card reached display before its thread rendered"
    )
    card = page.locator(".lf-margin-thread")
    resolve = card.get_by_role("button", name="Resolve thread", exact=True)
    expect(resolve).to_be_visible()
    resolve.focus()
    expect(resolve).to_be_focused()
    answer = "Both jobs fit one visit."
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "revision": 1,
            "parent": root,
            "text": answer,
        },
    )
    told(page)
    expect(card).to_contain_text(answer)
    expect(resolve).to_be_focused()
    with sending(page, "the resolve the repaint could have unseated"):
        page.keyboard.press("Enter")
    round_trip(page)
    assert [
        event["parent"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "resolve"
    ] == [root]


def test_a_settlement_in_flight_leaves_its_opposite_live(held_events, serve):
    """While a Resolve travels, the Reopen it leaves is live at once: it wears no busy
    or unavailable face, and a press sends the unresolve after the resolve, as the
    ledger orders them, rather than being swallowed."""
    browser, held = held_events
    url = serve(SEATED_OBLIGATION_PAGE)
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"section": "jobs"},
            "text": "Resolve this and change my mind before the page answers.",
        },
    )["id"]
    page = open_page(browser, url)
    resized(page, 1920, 900)
    inline = page.locator(f'#jobs .lf-page-thread[data-lf-thread="{root}"]')

    with page.expect_request("**/api/event"):
        inline.get_by_role("button", name="Resolve thread", exact=True).click()
    holding(page, held, 1, "the resolve")
    page.locator("#jobs .lf-resolved-summary").click()
    reopen = inline.get_by_role("button", name="Reopen", exact=True)
    expect(reopen).to_be_enabled()
    expect(reopen).not_to_have_attribute("aria-busy", "true")
    reopen.click()
    resolve = inline.get_by_role("button", name="Resolve thread", exact=True)
    expect(resolve).to_be_enabled()
    expect(resolve).not_to_have_attribute("aria-busy", "true")

    with page.expect_request("**/api/event"):
        held.pop().continue_()
    holding(page, held, 1, "the unresolve sent after the resolve")
    held.pop().continue_()
    page.unroute("**/api/event")
    round_trip(page)
    assert [
        event["kind"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("parent") == root
    ] == ["resolve", "unresolve"]
    expect(resolve).to_be_visible()


def test_taking_back_a_resolve_is_the_users_own_gesture(browser, serve):
    """⌘Z after the user's own Resolve reopens the thread at once, as the Resolve
    closed it: an undo stands in the thread of the gesture it takes back, so it is no
    news to hold behind a notice."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Keep the discussion here.")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "revision": 1,
            "parent": root,
            "text": "An answer.",
        },
    )
    page = open_page(browser, url)
    open_panel_thread(page, root)
    with sending(page, "the resolve"):
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click()
    expect_open_threads(page, 0)
    undo(page)
    told(page)
    expect_open_threads(page, 1)
    expect(page.locator(PANEL_NEWS)).to_be_hidden()


def test_a_resolved_thread_can_be_reopened(browser, serve):
    """Reopening is a logged transition: the thread returns to the open list with
    its reply and resolve controls, and the caret in its reply, so what the user types
    next is their reply."""
    page = open_page(browser, serve(LONG_PAGE, comments=18))
    comment = next(
        e["id"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "comment"
    )
    open_panel_thread(page, comment)
    with sending(page, "the resolve"):
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click()
    expect_open_threads(page, 17)
    view = open_panel_thread(page, comment)
    settle = page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)")
    expect(settle).to_have_accessible_name("Reopen")
    with sending(page, "the reopen"):
        settle.click()
    expect(view).to_be_visible()
    expect(settle).to_have_accessible_name("Resolve thread")
    reply = page.locator(PANEL_REPLY)
    expect(reply).to_be_focused()
    page.keyboard.type("Back to this.")
    expect(reply).to_have_js_property("value", "Back to this.")
    expect_open_threads(page, 18)
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "unresolve"


def test_a_reply_in_a_resolved_thread_reopens_it(browser, serve):
    """A resolved thread opened in the floating panel keeps its reply box, and the
    user's reply there reopens the thread, with no Reopen first."""
    url = serve(LONG_PAGE, comments=1)
    root = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    append_carried_log_record(
        serve.page_dir, {"kind": "resolve", "author": "user", "parent": root}
    )
    page = open_page(browser, url)
    expect_open_threads(page, 0)
    open_panel_thread(page, root)
    expect(
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)")
    ).to_have_accessible_name("Reopen")
    reply = page.locator(PANEL_REPLY)
    reply.click()
    page.keyboard.type("One more thing.")
    with sending(page, "the reply"):
        page.keyboard.press("Enter")
    expect(
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)")
    ).to_have_accessible_name("Resolve thread")
    expect_open_threads(page, 1)
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "reply"


def test_a_reply_in_a_seat_s_resolved_thread_reopens_it(browser, serve):
    """A resolved thread in a seat's Resolved disclosure keeps its reply box, which
    says a reply reopens it. The thread stays in the disclosure while the user writes,
    so the box doesn't move under them, and their reply brings it back among the open
    ones."""
    url = serve(SEATED_OBLIGATION_PAGE)
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"section": "jobs"},
            "text": "Is the retry budget per job?",
        },
    )["id"]
    append_carried_log_record(
        serve.page_dir, {"kind": "resolve", "author": "user", "parent": root}
    )
    page = open_page(browser, url)
    resized(page, 1920, 900)
    page.locator("#jobs .lf-resolved-summary").click()
    thread = page.locator(f'#jobs .lf-page-thread[data-lf-thread="{root}"]')
    folded = page.locator(
        f'#jobs .lf-resolved-threads .lf-page-thread[data-lf-thread="{root}"]'
    )
    box = folded.locator(":scope > .lf-thread-reply leaf-text")
    expect(box).to_be_visible()
    expect(box).to_have_attribute("placeholder", re.compile("^Reply to reopen"))
    box.click()
    page.keyboard.type("Per attempt, then.")
    rendered(page)
    expect(folded).to_be_visible()
    expect(box).to_be_focused()
    with sending(page, "the reply"):
        page.keyboard.press("Enter")
    expect(thread).to_have_attribute("data-lf-resolved", "false")
    expect(folded).to_have_count(0)
    expect(thread.locator(".lf-msg", has_text="Per attempt, then.")).to_be_visible()
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "reply"


def test_a_late_reply_reopens_its_resolved_thread(browser, serve):
    """New spoken content returns to Open Threads, including after a reload."""
    url = serve(LONG_PAGE, comments=1)
    root = next(
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    append_carried_log_record(
        serve.page_dir, {"kind": "resolve", "author": "user", "parent": root["id"]}
    )
    page = open_page(browser, url)
    expect_open_threads(page, 0)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "revision": 1,
            "parent": root["id"],
            "responds": root["id"],
            "text": "This arrived after resolution.",
        },
    )
    told(page)
    expect_open_threads(page, 1)
    view = open_panel_thread(page, root["id"])
    expect(view.locator(".lf-msg[data-lf-author=agent]")).to_be_visible()
    expect(
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)")
    ).to_have_accessible_name("Resolve thread")
    page.reload()
    told(page)
    expect_open_threads(page, 1)


ATTACHED_THREAD_PAGE = leaf_page(
    "an element and its thread",
    """<h1>Cache review</h1>
<p id="passage" tabindex="0">The budget note covers latency budgets for the cache.</p>
<lf-group id="cache-ask" label="Which cache should we keep?">
  <h2 id="cache-ask-h">Which cache should we keep?</h2>
  <lf-options id="cache">
    <lf-option id="cache-disk">Keep the disk cache</lf-option>
    <lf-option id="cache-memory">Keep the memory cache</lf-option>
  </lf-options>
</lf-group>""",
)


@pytest.mark.parametrize("arrival", ["walk", "focus"])
def test_r_settles_the_thread_shown_for_the_element_the_user_stands_on(
    browser, serve, arrival
):
    """An element and the thread its card shows are one place (glossary, Current
    target), so `r` on the element settles that thread as it does from the card: on
    the obligation `m` lands on, or on any element the keyboard stands on. The card
    closes and the user stays on the element. Leaf's panel stands at no place, so `r`
    there leaves the card's thread alone though the card stays up."""
    section = "cache-ask" if arrival == "walk" else "passage"
    url = serve(ATTACHED_THREAD_PAGE)
    root = answered_comment(
        serve.page_dir, "The disk cache costs more.", {"section": section}
    )
    page = open_page(browser, url)
    resized(page, 1440, 900)
    element = page.locator(f"#{section}")
    card = page.locator(".lf-margin-preview")

    def arrive():
        if arrival == "walk":
            page.keyboard.press("m")
        else:
            page.keyboard.press("Shift")
            element.focus()
        expect(element).to_be_focused()
        expect(
            card.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
        ).to_be_visible()

    arrive()
    page.locator(".lf-fp-leaf").focus()
    page.keyboard.press("r")
    rendered(page)
    expect(card).to_be_visible()
    assert events_model.read_events(serve.page_dir)[-1]["kind"] != "resolve"
    arrive()
    with sending(page, "the resolve"):
        page.keyboard.press("r")
    round_trip(page)
    expect_open_threads(page, 0)
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "resolve"
    expect(card).to_be_hidden()
    expect(element).to_be_focused()


def test_r_leaves_a_thread_the_user_scrolled_away_from(browser, serve):
    """Focus stays in a card the user has scrolled off screen, but a key pressed there
    lets go of it first, so `r` settles nothing and the card stays open. Back in view,
    the open card is the conversation the user sees from the page, so `r` resolves it."""
    comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Does this paragraph need a source?",
        "anchor": {"section": "p2"},
    }
    page = open_page(browser, serve(LONG_PAGE, events=[comment]))
    resized(page, 1440, 900)
    page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
    card = page.locator(".lf-margin-preview")
    thread = card.locator(".lf-page-thread")
    expect(card.locator("leaf-text")).to_be_focused()
    page.keyboard.press("Escape")
    expect(thread).to_be_focused()

    def scroll(down):
        page.mouse.move(700, 450)
        page.mouse.wheel(0, 3000 if down else -3000)
        page.wait_for_function(
            "(down) => (down ? scrollY > 2000 : scrollY === 0)", arg=down
        )
        scroll_settled(page)
        rendered(page)

    scroll(down=True)
    expect(thread).not_to_be_in_viewport()
    page.keyboard.press("r")
    rendered(page)
    expect(card).to_be_attached()
    expect(card).not_to_have_attribute("hidden", "")
    expect(thread).not_to_be_focused()
    assert events_model.read_events(serve.page_dir)[-1]["kind"] != "resolve"

    scroll(down=False)
    expect(thread).to_be_in_viewport()
    with sending(page, "the resolve"):
        page.keyboard.press("r")
    expect_open_threads(page, 0)
    expect(card).to_be_hidden()
