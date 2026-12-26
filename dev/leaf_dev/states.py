"""Compatibility subset of UI states for remaining Python callers.

The canonical catalogue used by `leaf-dev stills` and `leaf-dev probe --state` lives in
`dev/ts/lib/states/index.ts`. Keep only what `marks.py`, `margin_entries.py`,
`evals/control-legibility/views.py`, `tests/drawn_parts.py`, and
`tests/journeys/test_old_safari.py` still import, and delete this module once they move.
"""

import re
from collections.abc import Callable
from dataclasses import dataclass

from playwright.sync_api import Page, expect

from leaf_dev.browser import (
    PANEL,
    WINDOWS,
    Window,
    go_to_threads,
    open_menu,
    panel_view,
    settle,
    unfold_row,
)
from leaf_dev.in_page import threads_in_panel
from leaf_dev.page_io import hold_wait_lease
from leaf_dev.serving import PageClient, served_page

THREAD = ":is(.lf-margin-preview, .lf-fp-opened)"


THREAD_REGION = ".lf-margin-preview:visible, .lf-fp-opened:visible"


def keyboard_modality(page: Page) -> None:
    """Press Tab, so focus placed next draws as the keyboard's, and wait until the Tab's
    step has ended. Focus arriving before then is the step's own, which opens the
    focused control's preview (dom/focus.js, `steppedOnto`). The step ends in a timer the
    Tab's keydown queued, and a timer queued now runs after it."""
    page.keyboard.press("Tab")
    page.evaluate("() => new Promise((done) => setTimeout(done))")


def drawing_comment(page: Page) -> None:
    """A freehand comment beside the page area its strokes describe."""
    guide = page.locator("#bg-drawing-comments-guide")
    guide.scroll_into_view_if_needed()
    settle(page)
    box = guide.bounding_box()
    assert box is not None
    page.keyboard.press("w")
    page.mouse.move(box["x"] + 25, box["y"] + 15)
    page.mouse.down()
    page.mouse.move(box["x"] + 180, box["y"] + 32, steps=12)
    page.mouse.move(box["x"] + 80, box["y"] + 48, steps=12)
    page.mouse.up()
    page.locator(".lf-compose-drawing").wait_for(state="visible")
    settle(page)
    page.locator(
        '.lf-compose-drawing canvas[data-lf-drawing-context="ready"]'
    ).wait_for(state="visible")


def floating_thread(page: Page) -> None:
    """The floating panel with a thread opened from Threads by a user who chose the panel
    for threads: the thread's title over its view, and in its head the way back, Show on
    page, Expand, Resolve and Close."""
    threads_in_panel.choose(page)
    go_to_threads(page)
    page.locator('.lf-fp-thread[data-lf-key="7b3e0a41"]').click()
    expect(page.locator(panel_view("thread"))).to_be_visible()


def card_by_keyboard(page: Page) -> None:
    """The first thread, opened by `t`, the keyboard's way to the next thread, so its
    thread holds a visible focus: in its margin card, or in the floating panel's view of
    it on a phone."""
    page.keyboard.press("t")
    page.wait_for_function(f"() => document.activeElement?.closest('{THREAD}')")


def card_reply_empty(page: Page) -> None:
    """The first margin card's empty reply, ready for typing or dictation."""
    card_by_keyboard(page)
    page.keyboard.press("Enter")
    page.wait_for_function(
        "() => document.activeElement?.matches('.lf-margin-preview leaf-text')"
    )


def as_agent(command: str, verb: str, *args: str, voiced: bool = False) -> None:
    """Run `leaf COMMAND VERB PAGE ARGS` as the agent on the page being served, with
    its arm's launcher. `voiced` runs it in an agent session, for a command whose
    event must carry the agent's name, as a summary or a thread's title does."""
    served = served_page.get()
    served.leaf(
        command,
        verb,
        str(served.directory),
        *args,
        session="stills-agent" if voiced else None,
    )


def leaf_folded(page: Page) -> None:
    """The panel folded to the icon while something waits on the user and a thread
    has news, so the icon wears its count and its news dot."""
    page.locator("body").focus()
    page.keyboard.press(".")
    expect(page.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    expect(page.locator(".lf-fp-badge[data-lf-shown]")).to_be_visible()
    expect(page.locator(".lf-fp-news-dot[data-lf-shown]")).to_be_visible()
    settle(page)


def go_to_questions(page: Page) -> None:
    """Open Questions by Go to Questions (`g` then `Q`), the route every runtime shares,
    as `go_to_threads` opens Threads."""
    page.evaluate("() => document.activeElement?.blur()")
    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    expect(page.locator(panel_view("work-list"))).to_be_visible()


def questions(page: Page) -> None:
    """Questions, opened from the floating panel."""
    go_to_questions(page)


def questions_choice(page: Page) -> None:
    """A described choice card in Questions, before answering."""
    questions(page)
    card = page.locator(
        '.lf-fp-work-item[data-lf-question-id="widget:decision-dedupe"]'
    )
    card.scroll_into_view_if_needed()


def questions_choice_answered(page: Page) -> None:
    """The result and Undo replacing a described choice on its retained card."""
    questions_choice(page)
    card = page.locator(
        '.lf-fp-work-item[data-lf-question-id="widget:decision-dedupe"]'
    )
    card.locator(".lf-fp-answer").first.click()
    expect(card.locator(".lf-fp-said")).to_contain_text("Answered:")


_watching: list = []


def watched() -> PageClient:
    """The served page, held by this process's wait lease. Only a page something holds
    reads a start as standing (`activity.canonical_activity`), and the served page has
    no session."""
    served = served_page.get()
    _watching.append(hold_wait_lease(served.directory))
    return PageClient(served.address)


def search_for(page: Page, words: str) -> None:
    """Search the page for `words`, which it holds, and wait for their count."""
    page.keyboard.press("Tab")
    page.keyboard.press("/")
    page.get_by_role("searchbox", name="Search page text").fill(words)
    expect(page.locator(".lf-page-search-status")).to_have_text(
        re.compile(r"[1-9]\d* of \d+")
    )


def page_search(page: Page) -> None:
    """A focused page query and its match count inside the search frame."""
    search_for(page, "notebooks")


def anchored_comment_box_resting(page: Page) -> None:
    """An empty anchored comment opened by selecting a passage, without focus."""
    coarse = page.evaluate("matchMedia('(pointer: coarse)').matches")
    if coarse:
        unfold_row(page)
    box = page.locator("#triage-lede").bounding_box()
    assert box is not None
    y = box["y"] + 10
    page.mouse.move(box["x"] + 2, y)
    page.mouse.down()
    page.mouse.move(box["x"] + 200, y, steps=8)
    page.mouse.up()
    # Under a finger a selection is offered in the floating panel's field, which quotes
    # it, rather than raising a field beside it. It arrives on a later frame, so the
    # pointer decides, not whether it is there yet.
    if coarse:
        page.locator('.lf-fp-field leaf-text[data-lf-says="selection"]').click()


def anchored_comment_box_empty(page: Page) -> None:
    """An empty comment on a passage selected by pointer, with its field focused."""
    anchored_comment_box_resting(page)
    page.locator(".lf-response-control").click()
    page.locator(".lf-anchored-comment-box-draft leaf-text").focus()


def anchored_comment_box(page: Page) -> None:
    """A comment being typed on a passage selected by pointer."""
    anchored_comment_box_empty(page)
    page.keyboard.insert_text("A comment being drafted on the selected words")


LONG_DRAFT = (
    "next phase: could we integrate the status ontology & workflow into our tasks "
    "concept? So when the agent is working on something, they're working on a task?"
    "\n\nwhat else do we need to move around for that to work?"
)


def anchored_comment_box_long(page: Page) -> None:
    """A comment of two wrapped paragraphs being typed on a selected passage."""
    anchored_comment_box(page)
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.insert_text(LONG_DRAFT)


def card_reply_long(page: Page) -> None:
    """The first margin card with a reply of two wrapped paragraphs being typed."""
    card_by_keyboard(page)
    page.keyboard.press("Enter")
    page.wait_for_function(
        "() => document.activeElement?.matches('.lf-margin-preview leaf-text')"
    )
    page.keyboard.insert_text(LONG_DRAFT)


def diff_line_anchored_comment_box(page: Page) -> None:
    """A line's thread control, number and shared anchored comment box in one reading."""
    diff = page.locator("#pr-exact-patch")
    head = diff.locator("summary").first
    head.scroll_into_view_if_needed()
    head.click()
    comment = diff.locator(".lf-diff-line-comment").first
    comment.locator("..").hover()
    comment.click()
    expect(diff.locator(".lf-response-control")).to_be_visible()


def more_menu(page: Page) -> None:
    """The Leaf menu, the tabbed view's first tab, opened: the agent's state at its head
    over the page's controls, the field its search and the tabs at its foot."""
    open_menu(page)
    page.locator(".lf-fp-menu").wait_for()


def playground_sent(page: Page) -> None:
    """A playground's form sent, its button and instruction in the look of a choice,
    and the server's count of questions on Leaf's icon.

    The mouse presses the button where it stands: Playwright's own click first scrolls
    the form, by a distance that differs between two WebKit builds."""
    box = page.get_by_role("button", name="Build query").bounding_box()
    assert box is not None
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(page.locator("lf-playground")).to_have_attribute(
        "data-lf-playground-chosen", re.compile(".")
    )
    expect(page.locator(".lf-fp-badge[data-lf-shown]")).to_be_visible()


@dataclass(frozen=True)
class State:
    """The page `source` names, brought to this state by `drive` once it has loaded,
    or as it loads when there is none. A state that isn't `upgraded` holds its widgets'
    modules in flight, so its tab shows the page the runtime draws before its widgets
    upgrade."""

    name: str
    source: str
    drive: Callable[[Page], None] | None = None
    window: Window = WINDOWS["macbook"]
    region: str | None = None
    upgraded: bool = True


STATES: tuple[State, ...] = (
    State("ship-threads", "ship-review", go_to_threads, region=".lf-fp-opened"),
    State("drawing-comment", "feature-gallery", drawing_comment),
    State("playground-sent", "release-query", playground_sent),
    State(
        "thread-choice-hints-card",
        "thread-choice-hints",
        card_by_keyboard,
        window=Window((1000, 838)),
        region=THREAD_REGION,
    ),
    State("plan-more", "review-a-plan", more_menu),
    State("plan-card-reply-long", "review-a-plan", card_reply_long),
    State(
        "triage-anchored-comment-box-long", "triage-board", anchored_comment_box_long
    ),
    State("walkthrough-diff-comment", "pr-walkthrough", diff_line_anchored_comment_box),
    State("hub-choice-answered", "command-hub", questions_choice_answered),
)
