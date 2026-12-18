"""The press check over the panel's views.

`journeys/widgets/test_pressed_controls.py` holds the rule and presses each bundled
package's widgets. Leaf's own controls that send a reader's gestures stand in the
floating panel's views: in On Me, where a reader answers a question, and in a
thread's view, where they resolve and reopen the thread and react to its
messages. A thread lives only in a page's log, so this opens On Me and then each
thread the Threads view lists, on corpus pages whose logs between them reach each
kind of control, and presses every control in the view. A thread's card in the margin
offers the same gestures, but each takes away the control it was pressed on, so it
leaves nothing to check."""

import pytest
from render_harness import (
    open_threads,
    panel_settled,
    panel_view,
    show_resolved,
)

from journeys.widgets.test_pressed_controls import open_served, press_each_control
from leaf_dev.browser import choose_threads_in_panel
from leaf_dev.example_data import named_source

# A view of the panel and the actions on what it shows, such as a thread's Resolve,
# but not the way out of it, its tabs, or the panel's own row.
VIEWS = ".lf-fp-view, .lf-fp-aux"

# The pages whose On Me items and threads reach each kind of panel control, with the
# controls by name and the gestures whose press each page's sweep must read. The panel
# draws the same controls on every page, so a page joins only for a kind of control no
# other here holds. A press is read only where a control still stands under the pointer
# after it. After a Resolve that differs between Linux and macOS, so each thread's
# Resolve or Reopen is required instead. A reaction picked from the palette closes the
# palette, and whatever then lies under the pointer belongs to the thread's layout, so
# the 👍 is required as a control and its reply's press is not read.
PAGES = {
    # A single choice in On Me, and threads with Resolve, Reopen and reactions.
    "ship-review": (
        {"Resolve thread", "Reopen", "👍"},
        {"action", "undo", "reopen"},
    ),
    # A multiple choice with Done, and a suggestion's Accept.
    "deck": ({"Accept", "Done"}, {"action", "undo"}),
    # A required draft's Edit.
    "command-hub": ({"Edit"}, {"undo"}),
    # A playground's Send.
    "alert-thresholds": ({"Apply these settings"}, set()),
}


def open_on_me(page):
    """Open On Me by its keys, unless it stands open already, since the same keys put
    it away."""
    if page.locator(".lf-floating-panel").get_attribute("data-lf-open") != "on-list":
        page.locator("body").focus()
        page.keyboard.press("g")
        page.keyboard.press("Shift+m")
    panel_settled(page, view="on-list")


def open_thread(page, key):
    """The thread `key`'s view, from its row in Threads, folded under Resolved once it
    is resolved, with the panel chosen for threads about a passage."""
    choose_threads_in_panel(page)
    open_threads(page)
    row = page.locator(f'{panel_view("threads")} .lf-fp-thread[data-lf-key="{key}"]')
    if not row.count():
        show_resolved(page)
    row.click()
    panel_settled(page, view="thread")


@pytest.mark.parametrize("name", PAGES)
def test_a_pressed_panel_control_keeps_its_face_and_takes_the_next_press(
    browser, serve, name
):
    """Each control in On Me and in each listed thread's view keeps its face while
    its gesture travels and takes the next press (`press_each_control`). The sweep
    presses in On Me, reads each thread's Resolve or Reopen, and reads the press of each
    kind of gesture the page lists."""
    page = open_served(browser.unwatched, serve(named_source(name)))
    open_on_me(page)
    owed = page.locator(f"{panel_view('on-list')} .lf-fp-on-item").count()
    pressed, sent, failures = press_each_control(page, VIEWS, lambda: open_on_me(page))
    open_threads(page)
    if page.locator(f"{panel_view('threads')} .lf-fp-settled").count():
        show_resolved(page)
    keys = page.locator(f"{panel_view('threads')} .lf-fp-thread").evaluate_all(
        "(rows) => rows.map((row) => row.dataset.lfKey)"
    )
    unsettled = []
    for key in keys:
        open_thread(page, key)
        names, settled, found = press_each_control(
            page, VIEWS, lambda key=key: open_thread(page, key)
        )
        failures += found
        pressed |= names
        sent += settled
        if not {kind for _, kind in settled} & {"resolve", "reopen"}:
            unsettled.append(key)
    assert not failures, "\n".join(failures)
    assert owed, "On Me lists nothing on this page"
    assert not unsettled, f"no settlement was checked for {unsettled} of {keys}"
    controls, gestures = PAGES[name]
    unpressed = {
        label
        for label in controls
        if not any(each.endswith(f'"{label}"') for each in pressed | dict(sent).keys())
    }
    assert not unpressed, f"the sweep pressed no {sorted(unpressed)}"
    unsent = gestures - {kind for _, kind in sent}
    assert not unsent, f"the sweep sent no {sorted(unsent)} gesture"
