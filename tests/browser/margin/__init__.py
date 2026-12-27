"""The pages and helpers that Python journeys outside the margin share about it."""

from in_page import margin_refresh
from render_harness import leaf_page

# A passage low on a page that scrolls, so a scroll stands the card or comment box
# beside it with its foot anywhere against the window's.
LOW_PASSAGE_PAGE = leaf_page(
    "A box at the window's foot",
    '<div style="height: 100vh"></div>'
    '<p id="open">Review the open questions.</p>'
    '<div style="height: 200vh"></div>',
)


LONG_THREAD_ROOT = {
    "kind": "comment",
    "author": "user",
    "revision": 1,
    "text": "What should we do about these, and why are they hard to follow?",
    "anchor": {"element": "open"},
    "id": "a" * 32,
    "ts": "2026-09-18T18:29:21-07:00",
}


def _refreshes_restate_no_margin_name(page, population):
    """A viewport refresh must not rewrite a name, state, word, or place it is not changing."""
    for selector, least in population.items():
        assert page.locator(selector).count() >= least, selector
    refresh = margin_refresh.refreshes_restate_nothing(page, 5)
    assert refresh["unchanged"] == [], refresh["unchanged"]
    assert refresh["outside"] == 0, refresh
    assert refresh["pageBoxes"] > 0, refresh
