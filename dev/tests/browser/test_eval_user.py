"""Browser checks for `leaf_dev.eval_user.comment_on_passage`."""

from contextlib import nullcontext

import pytest
from render_cases_interaction import live_url
from render_harness import leaf_page

from leaf.log.event_log import read_events
from leaf_dev import eval_user
from leaf_dev.browser import WINDOWS


@pytest.mark.parametrize("anchored", [False, True], ids=["corner", "panel-trigger"])
def test_comment_on_passage_unfolds_a_folded_page_with_questions(
    browser, monkeypatch, serve, subtests, anchored
):
    """A custom-layout page (no `layout-column`) starts with the panel folded to the
    leaf, and an open question makes pressing the leaf open On Me as it unfolds.
    With `<lf-panel-trigger>`, closing that view folds straight back to the seat.
    `comment_on_passage` stands the bare row in both cases so selection comments and
    page-level fallback comments succeed on desktop and touch."""
    monkeypatch.setattr(eval_user, "headless_shell", lambda: nullcontext(browser))
    trigger = (
        '<lf-panel-trigger id="seat" '
        'style="display:inline-block;width:44px;height:44px"></lf-panel-trigger>'
        if anchored
        else ""
    )
    source = leaf_page(
        "Custom dashboard",
        f"""{trigger}<h1 id="title">Rollout dashboard</h1>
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
    url = live_url(serve(source))
    cases = [
        (window_name, quotes, expected_route, expected_text)
        for window_name in ("desktop", "phone")
        for quotes, expected_route, expected_text in (
            (("no such passage on page",), "page", "Page fallback note."),
            (("cache ttl stays at five minutes",), "selection", "Selection note."),
        )
    ]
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
                for event in read_events(serve.page_dir)
                if event.get("attempt") == posted["attempt"]
            ]
            assert len(matched) == 1, matched
            assert matched[0]["text"] == expected_text, matched[0]
