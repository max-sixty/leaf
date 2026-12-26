"Where the reader's view stays when a revision, news or a repaint changes the page:\nlines, landmarks, active regions, panes and bounded scrollports."

import re

import pytest
from interact_support import append_carried_log_record
from leaf_support import claim_page, run_leaf
from playwright.sync_api import expect
from render_cases_interaction import (
    SEATED_QUESTION_PAGE,
    live_url,
)
from render_harness import (
    open_page,
    panel_field,
    rendered,
    resized,
    told,
    write,
)

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.watch_shifts
def test_live_news_keeps_the_reading_draft_in_the_thread_being_written_in(
    browser, serve
):
    """Live news keeps the user's simultaneous reading and editing places.

    At a phone's width, where the tall reply grows the most, the following passage and
    editor are visible below the reply's insertion point. The user writes in the
    thread, so its news draws at once, as in a chat: the agent's working state, then a
    tall reply, each standing above the editor, which holds still with its words and
    selection while what stands above it, Resolve included, scrolls up by the growth.
    An unrelated source revision then arrives while retaining the editor and the
    page's reading position.
    """
    source = SEATED_QUESTION_PAGE.replace(
        "</main>",
        '<p id="reading">The next passage remains where I am reading.</p>'
        + "<p>Further context. "
        + "Context. " * 300
        + "</p></main>",
    )
    url = serve(source)
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "jobs"},
            "text": "Which job comes first?",
        },
    )
    page = open_page(browser, live_url(url))
    resized(page, 390, 900)
    thread = page.locator("#jobs .lf-page-thread")
    editor = thread.locator("leaf-text")
    words = "  Keep the middle of this unsent thought.  "
    write(editor, words)
    editor.evaluate("box => box.setSelectionRange(7, 17, 'backward')")
    # Read past the page's start: a page still at zero deliberately stays at its
    # start across revisions, showing any new context inserted before its title.
    page.evaluate("scrollTo({top: 20, behavior: 'instant'})")
    resolve = thread.get_by_role("button", name="Resolve thread", exact=True)
    reading = page.locator("#reading")
    expect(reading).to_be_in_viewport()
    rendered(page)
    place = reading.bounding_box()
    box = editor.bounding_box()
    assert place and box

    def kept():
        expect(editor).to_be_focused()
        assert editor.evaluate(
            "box => [box.value, box.selectionStart, box.selectionEnd, box.selectionDirection]"
        ) == [words, 7, 17, "backward"]
        assert reading.bounding_box() == pytest.approx(place, abs=0.5)
        assert editor.bounding_box() == pytest.approx(box, abs=0.5)

    def above_the_editor():
        target = resolve.bounding_box()
        assert target
        return target["y"]

    claim_page(serve.page_dir)
    run_leaf(
        "task",
        "status",
        serve.page_dir,
        root["id"],
        "running",
        "--text",
        "Checking the order of these jobs",
    )
    told(page)
    expect(panel_field(page)).to_have_attribute(
        "placeholder", re.compile("Checking the order")
    )
    expect(thread.locator(".lf-thread-working")).to_have_count(1)
    expect(thread.locator(".lf-thread-news")).to_have_count(0)
    rendered(page)
    kept()
    working = above_the_editor()

    reply = "\n\n".join(["The first job needs a careful explanation."] * 12)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root["id"],
            "revision": 1,
            "text": reply,
        },
    )
    told(page)
    expect(thread.locator(".lf-msg")).to_have_count(2)
    expect(thread.locator(".lf-msg").last).to_contain_text(
        "The first job needs a careful explanation."
    )
    expect(thread.locator(".lf-thread-news")).to_have_count(0)
    rendered(page)
    kept()
    answered = above_the_editor()
    assert answered < working - 100, (working, answered)

    # The new context is a whole number of pixels tall. Chromium's scroll anchoring
    # moves the page by how far its anchor's rounded position moved, and the scroll
    # offset is a whole number at this scale, so growth of a fractional height leaves
    # every node but the anchor up to a pixel off, which half a pixel can't hold.
    (serve.page_dir / "index.html").write_text(
        source.replace(
            "<title>seated question</title>", "<title>Jobs updated</title>"
        ).replace(
            '<h1 id="h">',
            '<p id="new-context" style="height: 40px; margin: 0">New context.</p>'
            '<h1 id="h">',
        )
    )
    told(page)
    expect(page).to_have_title("Jobs updated")
    expect(page.locator("#new-context")).to_have_count(1)
    rendered(page)
    kept()
    assert above_the_editor() == pytest.approx(answered, abs=0.5)
