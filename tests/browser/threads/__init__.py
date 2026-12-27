"""Comment threads on a rendered page and in the floating panel's Threads and thread
views, with the helpers and page constants their modules share."""

import base64

from in_page import thread_reading
from interact_support import (
    append_carried_log_record,
)
from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import expect
from render_harness import (
    PASTE_PNG,
    allow_clipboard,
    open_threads,
    panel_settled,
    panel_view,
    scroll_settled,
    show_resolved,
)

from leaf_dev.browser import (
    PANEL_THREAD,
    mouse_press,
)
from leaf_dev.in_page import threads_in_panel

# The open thread's reply standing in the panel's field.
PANEL_REPLY = '.lf-fp-field leaf-text[name="reply"]'


def seated_reply(thread):
    """The reply row of `thread`, a selector for a thread's node (`:scope` from a
    locator on it), where the thread draws the row in its own view
    (records/thread/thread-view.js)."""
    return f"{thread} > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply"


def thread_row(page, key):
    """The thread `key`'s row in the panel's Threads view, opening Threads where it is
    not the view standing open, and unfolding Resolved for a resolved thread folded
    there; a row the standing list holds in its place is drawn already. Its
    `.lf-row-end` says the thread's state. `key` may be the thread's id: a thread this
    tab started is keyed by the attempt that sent it (state/thread/model.js, `threadKey`)."""
    held = thread_reading.thread_row(page, key)
    key, resolved = (held["key"], held["resolved"]) if held else (key, False)
    open_threads(page)
    row = page.locator(f'{panel_view("threads")} .lf-fp-thread[data-lf-key="{key}"]')
    if resolved and not row.count():
        show_resolved(page)
    return row


def open_panel_thread(page, thread_id, *, touch=False):
    """Open the thread `thread_id` in the panel the way a reader finds it, and return its
    view, standing open: Threads, then its row, among the open threads or under
    Resolved. A thread about a passage opens there for a reader who chose the panel
    for threads (`threads_in_panel.choose`), so the tab makes that choice for one; a
    thread about the whole page opens there by itself. A thread already open there is left
    as it stands. A row is keyed by the thread's key, which for a thread this tab
    started is the attempt that sent it (state/thread/model.js, `threadKey`), so the page's
    own reading finds it. Each press is a mouse's, or a finger's with `touch`; a mouse
    stays where it pressed the row, resting on whatever the thread's view draws there."""
    view = page.locator(f'{PANEL_THREAD}[data-lf-thread="{thread_id}"]')
    if view.count():
        return view
    # A thread the server's reading brings can arrive after the send's answer: the page
    # adopts that reading in a task after the frame the gesture owed (`applyState`), so
    # the trip being over doesn't mean the page holds it yet.
    try:
        row = thread_reading.thread_row.wait(page, thread_id).json_value()
    except PlaywrightTimeout:
        raise AssertionError(f"the page holds no thread {thread_id}") from None
    key, resolved = row["key"], row["resolved"]
    if row["anchored"]:
        threads_in_panel.choose(page)
    press = (lambda control: control.tap()) if touch else mouse_press
    open_threads(page, press)
    row = page.locator(f'.lf-fp-thread[data-lf-key="{key}"]')
    if resolved and not row.count():
        show_resolved(page, press)
    press(row)
    expect(view).to_be_visible()
    panel_settled(page, view="thread")
    # The row travels to the thread's passage, as every route to a thread does.
    scroll_settled(page)
    return view


def append_agent_reply(page_dir, parent, text, markup=None, *, responds=None):
    """An agent's reply; `markup` is HTML written after its words, as `leaf thread reply`
    reads it. The agent still owes the thread an answer unless `responds` names the
    message this one answers."""
    event = {
        "kind": "reply",
        "author": "agent",
        "agent": "Codex",
        "session": "pytest-summary",
        "parent": parent,
        "revision": 1,
        "text": text if markup is None else f"{text}\n\n{markup}",
    }
    if responds is not None:
        event["responds"] = responds
    return append_carried_log_record(page_dir, event)


def paste_image(field, pixels, *, count=1):
    """Paste page media and wait for the input to finish admitting every upload."""
    with field.page.expect_response(
        lambda response: response.url.endswith("/api/media")
    ):
        dispatch_paste(field, pixels, count=count)
    expect(field).not_to_have_attribute("aria-busy", "true")


def dispatch_paste(field, pixels, *, count=1):
    """Paste `count` copies of the PNG `pixels` into `field`, waiting for nothing."""
    field.evaluate(
        PASTE_PNG, {"encoded": base64.b64encode(pixels).decode(), "count": count}
    )


def paste(page, text):
    """Paste `text` into the focused box through the clipboard, as a user's paste
    arrives: one edit, which CodeMirror scrolls its caret into view for."""
    allow_clipboard(page.context)
    page.evaluate("text => navigator.clipboard.writeText(text)", text)
    page.keyboard.press("ControlOrMeta+v")
