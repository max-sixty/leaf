"""Browser checks for `leaf_dev.eval_user.comment_on_passage`."""

from contextlib import nullcontext

import pytest

from leaf_dev import ROOT, eval_user
from leaf_dev.browser import WINDOWS
from leaf_dev.page_io import read_events
from leaf_dev.serving import build_source, serving

from .._support import leaf_page


@pytest.mark.parametrize("anchored", [False, True], ids=["corner", "icon"])
def test_comment_on_passage_unfolds_a_folded_page_with_questions(
    browser, monkeypatch, tmp_path, subtests, anchored
):
    """A custom-layout page (no `layout-column`) starts with the panel folded to the
    icon, and pressing the icon opens Threads over the fold, at the corner or
    at `<lf-icon>`'s seat.
    `comment_on_passage` stands the bare row in both cases so selection comments and
    page-level fallback comments succeed on desktop and touch."""
    monkeypatch.setattr(eval_user, "headless_shell", lambda: nullcontext(browser))
    seat = (
        '<lf-icon id="seat" '
        'style="display:inline-block;width:44px;height:44px"></lf-icon>'
        if anchored
        else ""
    )
    source = tmp_path / "dashboard.html"
    source.write_text(
        leaf_page(
            "Custom dashboard",
            f"""{seat}<h1 id="title">Rollout dashboard</h1>
        <p id="summary">The cache ttl stays at five minutes during canary.</p>
        <lf-group id="pick" label="Approve canary">
          <h2 id="pick-h">Approve canary</h2>
          <lf-options id="decision">
            <lf-option id="go">Proceed</lf-option>
            <lf-option id="hold">Hold</lf-option>
          </lf-options>
        </lf-group>""",
            layout=None,
        )
    )
    cases = [
        (window_name, quotes, expected_route, expected_text)
        for window_name in ("desktop", "phone")
        for quotes, expected_route, expected_text in (
            (("no such passage on page",), "page", "Page fallback note."),
            (("cache ttl stays at five minutes",), "selection", "Selection note."),
        )
    ]
    state, page = tmp_path / "state", tmp_path / "page"
    build_source(ROOT, state, source, page)
    with serving(ROOT, state, page) as url:
        for window_name, quotes, expected_route, expected_text in cases:
            with subtests.test(window=window_name, route=expected_route):
                posted = eval_user.comment_on_passage(
                    url,
                    quotes,
                    "Selection note.",
                    "Page fallback note.",
                    window=WINDOWS[window_name],
                )
                assert posted["route"] == expected_route, posted
                matched = [
                    event
                    for event in read_events(page)
                    if event.get("attempt") == posted["attempt"]
                ]
                assert len(matched) == 1, matched
                assert matched[0]["text"] == expected_text, matched[0]
