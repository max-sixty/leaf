"""Filtering grouped page content while reading it."""

import re

from playwright.sync_api import expect
from render_harness import FEATURE_GALLERY, leaf_page, open_page


def test_filter_combines_fields_and_search_without_closing_rows(browser, serve):
    sample = re.search(
        r'<lf-filter id="bg-filter".*?</lf-filter>',
        FEATURE_GALLERY.read_text(),
        re.DOTALL,
    )
    assert sample is not None
    page = open_page(browser, serve(leaf_page("Changes", sample[0])))
    page.get_by_text("Preview a reply").click()
    reply = page.get_by_text("Check the formatting before posting.")
    expect(reply).to_be_visible()

    page.get_by_role("radio", name="Merged").click()
    expect(page.get_by_text("2 of 4")).to_be_visible()
    expect(reply).to_be_hidden()
    branches = page.get_by_role("heading", name="Worktrunk branches")
    expect(branches).to_be_visible()
    search = page.get_by_role("searchbox", name="Search")
    search.fill("reviews")
    expect(page.get_by_text("1 of 4")).to_be_visible()
    expect(page.get_by_text("Keep comments in view")).to_be_visible()
    expect(branches).to_be_hidden()

    page.get_by_role("combobox", name="Repository").select_option(label="Worktrunk")
    expect(page.get_by_text("No matches")).to_be_visible()
    search.fill("checkout")
    expect(page.get_by_text("1 of 4")).to_be_visible()
    expect(page.get_by_text("List open worktrees")).to_be_visible()

    page.get_by_role("button", name="Reset").click()
    expect(search).to_have_value("")
    expect(reply).to_be_visible()


def test_following_a_link_reveals_a_row_without_losing_the_search(browser, serve):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Reading list",
                '<a href="#notes">Go to notes</a>'
                '<lf-filter id="reading"><p id="notes">Field notes</p>'
                "<p>Flight log</p></lf-filter>",
            )
        ),
    )
    search = page.get_by_role("searchbox", name="Search")
    search.fill("flight")
    notes = page.get_by_text("Field notes")
    expect(notes).to_be_hidden()
    page.get_by_role("link", name="Go to notes").click()
    expect(notes).to_be_visible()
    expect(search).to_have_value("flight")
    search.fill("log")
    expect(notes).to_be_hidden()
