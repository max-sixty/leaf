"""Tests scheduled by the measured cost of their boundary."""

import pytest
from in_page import focus
from interact_support import append_command
from playwright.sync_api import expect
from render_harness import (
    clocked,
    dwelt,
    leaf_page,
    open_page,
    preview_parts,
    resized,
    show_changes,
    told,
)

from leaf.source.render_probes import rendered
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed

ROWS = """toc => [...toc.querySelectorAll('li')].map(row => {
  const link = row.querySelector('a'), marker = row.querySelector('.lf-toc-marker');
  const words = getComputedStyle(link), dot = getComputedStyle(marker);
  const [box, at] = [link, marker].map(node => node.getBoundingClientRect());
  const stretch = getComputedStyle(row, '::after');
  return {
    label: link.textContent.trim(),
    href: link.getAttribute('href'),
    current: link.getAttribute('aria-current') === 'location',
    on: link.checkVisibility({visibilityProperty: true}),
    top: box.top, bottom: box.bottom, x: at.x + at.width / 2, y: at.y + at.height / 2,
    words: box.top + parseFloat(words.paddingTop) + parseFloat(words.lineHeight) / 2,
    size: at.width, fill: dot.backgroundColor, ring: dot.borderTopColor,
    halo: dot.boxShadow !== 'none',
    stretch: stretch.content === 'none' ? null : stretch.backgroundColor,
  };
})"""


def contents(title, body, *, attrs="", layout="column", head=""):
    return leaf_page(
        title,
        f'<lf-toc id="contents" {attrs}></lf-toc>{body}',
        layout=layout,
        head=head,
    )


def sections(*names, tall=700):
    return "".join(
        f'<section><h2 id="{name.lower()}">{name}</h2>'
        f'<p id="{name.lower()}-words">Words.</p>'
        f'<div style="height: {tall}px"></div></section>'
        for name in names
    )


def rows(page):
    rendered(page)
    return [row for row in page.locator("#contents").evaluate(ROWS) if row["on"]]


@pytest.mark.watch_shifts
def test_page_search_marks_matching_contents_sections_and_tracks_the_active_match(
    browser, serve
):
    """Page search colours the stretch of each section holding a match, the one holding
    the current match in a colour of its own, counts them in each link's preview, and
    clears as it closes, without moving a row."""
    page = open_page(
        browser,
        serve(
            contents(
                "search",
                "<h1>Title</h1><p>Copper leads.</p>"
                + sections("First", "Second", "Third")
                .replace("Words", "Copper and copper", 1)
                .replace('third-words">Words', 'third-words">Copper'),
            )
        ),
    )
    resized(page, 1440, 900)
    before = rows(page)
    toc = page.locator("#contents")
    page.keyboard.press("/")
    field = page.get_by_role("searchbox", name="Search page text")
    field.fill("copper")
    status = page.locator(".lf-page-search-status")

    def stretches():
        rendered(page)
        return [row["stretch"] for row in toc.evaluate(ROWS)]

    expect(status).to_have_text("1 of 4")
    active, match, none, _ = stretches()
    assert len({active, match, none}) == 3 and none is None
    toc.get_by_role("link", name="Second").focus()
    assert preview_parts(toc.get_by_role("link", name="First")) == ["2 matches"]
    focus.release_focus(page)
    field.focus()
    for step, drawn in (
        ("2 of 4", [match, active, None, match]),
        ("3 of 4", [match, active, None, match]),
        ("4 of 4", [match, match, None, active]),
    ):
        page.keyboard.press("Tab")
        expect(status).to_have_text(step)
        assert stretches() == drawn
    page.keyboard.press("Escape")
    expect(field).to_be_hidden()
    assert stretches() == [None] * 4
    assert [row["y"] for row in rows(page)] == [row["y"] for row in before]

    resized(page, 700, 900)
    toc.locator("summary").click()
    title = toc.get_by_role("link", name="Title")
    expect(title).to_be_hidden()
    page.keyboard.press("/")
    field.fill("leads")
    expect(title).to_be_visible()
    assert stretches()[0] not in (None, active)


def test_each_contents_row_marks_where_its_section_s_threads_questions_and_changes_stand(
    browser, serve
):
    """The runbook fixture's threads, questions waiting on the user and changes since its
    earlier version each mark their section, on the map and in the open list alike, and
    move no row. A link's preview counts them, which a screen reader hears after its name;
    a row with nothing to count has none. Hiding annotations hides the changes."""
    page = open_page(clocked(browser), serve(named_source("contents-map")))
    toc = page.locator("lf-toc")
    held = {
        "Record the baseline": "thread",
        "Create the new credentials": "thread",
        "Switch the services": "question",
        "Ledger": "thread",
        "Retire the old password": "question",
    }

    def marks():
        rendered(page)
        return toc.evaluate("""toc => Object.fromEntries(
          [...toc.querySelectorAll('li[data-lf-toc-mark]')].slice(1).map(row =>
            [row.querySelector('a').textContent.trim(), row.dataset.lfTocMark]))""")

    def places():
        return [(row["top"], row["y"]) for row in toc.evaluate(ROWS)]

    title = toc.locator("li").first
    expect(title).to_have_attribute("data-lf-toc-mark", "thread")
    assert marks() == held
    stood = places()
    ledger = toc.get_by_role("link", name="Ledger")
    assert preview_parts(ledger, route="focus") == ["2 threads"]
    assert ledger.evaluate(
        "link => link.ariaDescribedByElements.map(tip => tip.textContent)"
    ) == ["2 threads"]
    page.keyboard.press("Escape")
    toc.get_by_role("link", name="Confirm access").hover()
    dwelt(page)
    expect(page.locator(".lf-preview")).to_have_count(0)

    append_command(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 2,
            "text": "Who grants the vault access?",
            "anchor": {"element": "rotation-access"},
        },
    )
    told(page)
    held["Confirm access"] = "thread"
    assert dict(sorted(marks().items())) == dict(sorted(held.items()))
    show_changes(page)
    changed = toc.locator("li[data-lf-toc-changed]")
    expect(changed).to_have_count(3)
    assert places() == stood
    ledger.focus()
    assert preview_parts(toc.get_by_role("link", name="Switch the services")) == [
        "1 question · 1 thread · 1 change"
    ]
    focus.release_focus(page)
    colour = "row => getComputedStyle(row, '::after').backgroundColor"
    drawn = changed.first.evaluate(colour)
    for colour_now in ("rgba(0, 0, 0, 0)", drawn):
        page.keyboard.press("g")
        page.keyboard.press("Shift+H")
        rendered(page)
        assert changed.first.evaluate(colour) == colour_now

    resized(page, 700, 900)
    toc.locator("summary").click()
    expect(title).to_be_visible()
    assert dict(sorted(marks().items())) == dict(sorted(held.items()))
    expect(changed).to_have_count(3)
    stood = places()
    show_changes(page)
    expect(changed).to_have_count(0)
    assert places() == stood
