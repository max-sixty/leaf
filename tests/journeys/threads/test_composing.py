"""Tests scheduled by the measured cost of their boundary."""

import pytest
from browser.threads import (
    long_diff_thread,
)
from in_page import landing
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_harness import (
    leaf_page,
    open_page,
    resized,
)

from leaf.source.render_probes import rendered

LEAD = "".join(
    f"<p>Paragraph {n}, there to give the page length.</p>" for n in range(30)
)

ROW_FOOT = """box => {
  const row = box.closest('.lf-thread-reply');
  const thread = row.closest('.lf-page-thread');
  const foot = row.getBoundingClientRect().bottom;
  return {foot, within: foot - thread.getBoundingClientRect().top,
    tall: thread.getBoundingClientRect().height > innerHeight};
}"""


def long_seated_thread(serve):
    url = serve(
        leaf_page(
            "a seated thread",
            f'<h1 id="title">Bracket order</h1>{LEAD}'
            '<lf-test-plan id="cd-command" label="Bracket extras">'
            '<lf-test-task id="cd-q" status="active" talk>'
            "<strong>Which extras go in?</strong>"
            "<p>Choose between a seed tray and a second pole.</p>"
            f"</lf-test-task></lf-test-plan>{LEAD}",
        )
    )
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Does the tray fit the north bracket?",
            "anchor": {"element": "cd-q"},
        },
    )["id"]
    return url, root


def send_reply(page, thread, box, words):
    box.click()
    expect(box).to_be_focused()
    for at, line in enumerate(words.split("\n")):
        if at:
            page.keyboard.press("Shift+Enter")
        page.keyboard.type(line)
    turns = thread.locator(".lf-msg").count()
    before = box.evaluate(ROW_FOOT)
    page.keyboard.press("Enter")
    expect(thread.locator(".lf-msg")).to_have_count(turns + 1)
    rendered(page)
    return before, box.evaluate(ROW_FOOT)


@pytest.mark.shifts_unsurveyed
@pytest.mark.watch_shifts
@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
@pytest.mark.parametrize(("seat", "lines"), [("widget", 1), ("diff", 1), ("diff", 4)])
def test_sends_from_a_page_threads_box_hold_its_foot_at_the_bands(
    engine, seat, lines, request, serve
):
    """Each send from a thread's box at the reading band's foot, where typing brings
    it, leaves the box's foot there, where Send and the caret stand, through the send
    that makes the thread taller than the band.

    The send landed the whole thread while it fitted and the reply row once it did
    not, and the thread, focused by the send, took its focus ring's room at its foot.
    So the first send lifted the box by that room and the thread's padding, and the
    send that made the thread too tall dropped it back by the same. Held by its top
    instead, a box emptied of several lines lifted its foot by the lines it lost."""
    browser = request.getfixturevalue(engine)
    url, root = (
        long_seated_thread(serve) if seat == "widget" else long_diff_thread(serve, LEAD)
    )
    page = open_page(browser, url)
    resized(page, 1200, 560)
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    expect(thread).to_be_visible()
    box = thread.locator("leaf-text")
    # The box's foot just past the landing band's, where the first keystroke lands it.
    box.evaluate(
        """(box, foot) => scrollBy({top: box.getBoundingClientRect().bottom - foot - 12,
          behavior: 'instant'})""",
        landing.band(page)["bottom"],
    )
    rendered(page)
    sends = []
    while not sends or not sends[-1][1]["tall"]:
        assert len(sends) < 8, sends
        words = "\n".join(f"Reply {len(sends)}, line {n}" for n in range(lines))
        sends.append(send_reply(page, thread, box, words))
    for before, after in sends:
        assert abs(after["foot"] - before["foot"]) < 1, sends
