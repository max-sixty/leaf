"""UI states for `evals/control-legibility/views.py`, and the `State` that `visits.py`
opens. Delete this module once that eval moves to the catalogue in
`dev/ts/lib/states/index.ts`.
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
    panel_view,
    settle,
)
from leaf_dev.in_page import threads_in_panel

THREAD = ":is(.lf-margin-preview, .lf-fp-opened)"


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


def leaf_folded(page: Page) -> None:
    """The panel folded to the icon while something waits on the user and a thread
    has news, so the icon wears its count and its news dot."""
    page.locator("body").focus()
    page.keyboard.press(".")
    expect(page.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    expect(page.locator(".lf-fp-badge[data-lf-shown]")).to_be_visible()
    expect(page.locator(".lf-fp-news-dot[data-lf-shown]")).to_be_visible()
    settle(page)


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
