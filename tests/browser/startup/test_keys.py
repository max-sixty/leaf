"""Page keys beside the controls that take letters, and the help overlay."""

import pytest
from in_page import startup_keys
from playwright.sync_api import expect
from render_cases_navigation import JOURNEY_V1
from render_harness import (
    PANEL,
    leaf_page,
    open_page,
    panel_field,
)

pytestmark = pytest.mark.shifts_unsurveyed


HELD_KEYS_THREAD = {
    "id": "held-thread",
    "kind": "comment",
    "author": "user",
    "revision": 1,
    "text": "Walk to me.",
    "anchor": {"element": "said"},
}


def test_a_checkbox_keeps_page_keys_after_reveal(browser, serve):
    """A checkbox takes no letters, so its printed page key still walks threads."""
    url = serve(
        leaf_page(
            "Checkbox key",
            "<h1>Checkbox key</h1>"
            "<p id='said'>A sentence the user commented on.</p>"
            "<label><input type='checkbox' id='box'> Agreed</label>",
        ),
        events=[HELD_KEYS_THREAD],
    )
    page = open_page(browser, url)
    page.locator("#box").focus()
    page.keyboard.press("t")
    expect(page.locator('[data-lf-thread="held-thread"]').first).to_be_focused()


def test_the_help_overlay_answers_to_one_owner(browser, serve):
    """Open or closed is state with one writer — not several writers and
    classList read-backs, the exact shape the first norm forbids.

    A section is its title, so two drafts on a page are one heading and a project
    widget declaring under a heading a standard one already uses joins it. That is
    the scope talking rather than the declaration: "On a draft" names where the
    user would be located, and there is one such place however many modules
    have something to say about it. Sections keyed on their exact rows would make
    the same heading twice two headings — and the user, who has one keyboard
    and one draft in front of them, would get the reference split in half."""
    html = JOURNEY_V1.replace(
        "</main>",
        '<lf-draft id="draft-second"><pre>A second editable draft.</pre></lf-draft></main>',
    )
    page = open_page(browser, serve(html))
    startup_keys.declare_under_draft_heading(page.locator("body"))
    # On a draft, where both declarations stand.
    page.locator("lf-draft").first.get_by_role("button", name="Edit").focus()
    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference")).to_be_visible()
    expect(
        page.locator(".lf-command-reference h3", has_text="On a draft")
    ).to_have_count(1)
    expect(
        page.locator(
            ".lf-command-reference", has_text="a project widget using the same heading"
        )
    ).to_be_visible()
    expect(
        page.locator(
            '.lf-command-reference [role=option][data-lf-command="draft.edit"]'
        )
    ).to_be_attached()
    # Help is a scope: the table stands down behind it, so c must open nothing under
    # the sheet, neither a panel view nor the page comment in the panel's field.
    page.keyboard.press("c")
    expect(page.locator(f"{PANEL}[data-lf-open]")).to_have_count(0)
    expect(panel_field(page)).not_to_be_focused()
