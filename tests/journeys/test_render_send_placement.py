"""Where a comment stands before and after Send: the comment box the user types in, and
the thread card the sent comment becomes.

Each case is one gesture at one window size: words selected in a long paragraph, or an
element pointed at with ⌥-click. It types a comment, reads where the box stands,
presses Enter, and reads where the card stands once placed. The snapshot records the
effect rather than the pixels, in one document a reviewer reads as a scoreboard, so a
change of a few pixels records nothing and a change in where either goes records a
line:

- `expected`: the side the case is built to give both.
- `side`: where each stands relative to what it is about: `right`, `left`, `below` or
  `above`. Where the case allows more than one side and the surface took one of them,
  it records the case's `expected`: which of under and over has more room turns on the
  fonts a platform draws the page in, and the snapshot is read on more than one.
  `moves` still says whether the card took the box's side.
- `stands`: whether it stands where that side puts it: beside the block `level with
  the words`, or `clear of the block` under or over it, else how far off.
  The touch passage verifies either clear placement or a window-constrained frame
  when the paragraph and frame cannot fit together; font metrics can choose either.
- `moves`: how far the card stands from where the box stood, at the edge each holds
  (across, the edge the box stood by; down, the top, or the foot where the card stands
  above), bucketed `still` (the same place), `near` (a line or two) or `away`.

Each case also writes the pair it read to its test's `tmp_path/<case>.png`: the box as
the user typed in it on the left, the card on the right with the box's outline drawn
over it, so a move shows at a glance. After an intentional change, re-record and read
the diff beside those pictures:

  uv run pytest --regtest-reset -n0 tests/*/test_render_send_placement.py"""

import pytest
from browser.test_render_send_placement import CASES, sent
from browser.threads import append_agent_reply
from interact_support import yaml_document
from model_folds import leaf_page
from playwright.sync_api import expect
from render_harness import (
    open_page,
    pane_scroll_behavior,
    resized,
    scroll_writes,
    select,
    sending,
    told,
    write,
)

from leaf.log import event_log
from leaf.source.render_checks import rendered
from leaf_dev.example_data import named_source


def test_where_a_comment_stands_before_and_after_send(
    browser, serve, snapshot, tmp_path
):
    snapshot.check(
        yaml_document(
            "Where each case's comment box, and the thread card it became, stand.",
            {name: sent(browser, serve, name, tmp_path) for name in CASES},
        )
    )


@pytest.mark.parametrize(
    "subject", ["shot-fit", "shot-fit-at-foot", "shot-actual", "pane"]
)
def test_a_card_grows_past_a_region_that_does_not_scroll_its_subject(
    browser, serve, subject
):
    """A card stands in the box that scrolls its row out of view. A screenshot in the
    page's flow scrolls nothing down, whether at Fit, which shows its whole image, or at
    100%, which only pans it sideways, and a pane the page scrolls scrolls nothing
    itself. So a comment ⌥-clicked into the shot stands beside it rather than over it,
    and one on words in the pane takes the window's room: the answer that arrives grows
    the card, rather than scrolling inside a card the shot or the pane cuts short. The
    answer grows a card beside the shot past the window's foot, which lifts it
    (thread-preview.js, `rises`). The window's foot then holds the card in, also where
    the shot's own foot stands on that line, so the card stands in the window's plane:
    a scroll of the page leaves it where it stands and writes nothing to it
    (comment-placement.js, `plane`)."""
    shot = None
    if subject.startswith("shot"):
        page = open_page(browser, serve(named_source("release-notes")))
        resized(page, 1440, 900)
        shot = page.locator("#rn-console-shot")
        # The shot stands whole above the floating panel's band, where Leaf's own
        # landing brings it, so the answer grows the card beside it past the window's
        # foot.
        shot.evaluate(
            """async shot => {
              const band = (await window.__lfWidgetApi()).landingInsets(
                document.scrollingElement).bottom;
              scrollBy({top: shot.getBoundingClientRect().bottom - (innerHeight - band),
                behavior: 'instant'});
            }"""
        )
        if subject == "shot-fit-at-foot":
            shot.evaluate(
                "shot => scrollBy(0, shot.getBoundingClientRect().bottom - innerHeight)"
            )
            rendered(page)
        if subject == "shot-actual":
            shot.get_by_role("button", name="Image options").click()
            shot.get_by_role("button", name="100%", exact=True).click()
            page.keyboard.press("Escape")
        width = shot.bounding_box()["width"]
        shot.locator(".lf-shotcomparison").click(
            modifiers=["Alt"], position={"x": width / 4, "y": 80}
        )
    else:
        page = open_page(
            browser,
            serve(
                leaf_page(
                    "Notes in flow",
                    '<lf-pane id="notes" label="Notes"><div>'
                    '<p id="note">The export keeps each tenant in an archive.</p>'
                    + "<p>More notes on the export.</p>" * 4
                    + "</div></lf-pane>",
                )
            ),
        )
        resized(page, 1440, 900)
        pane_scroll_behavior(page, page.locator("#notes"), "flow")
        box = page.locator("#note").bounding_box()
        select(page, (box["x"] + 2, box["y"] + 10), (box["x"] + 150, box["y"] + 10))
        page.locator(".lf-fab-input").click()
    write(page.locator(".lf-fab-input"), "Why this?")
    with sending(page, "comment"):
        page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    root = next(
        event
        for event in reversed(event_log.read_events(serve.page_dir))
        if event["kind"] == "comment"
    )["id"]
    append_agent_reply(
        serve.page_dir, root, "Because each tenant restores alone. " * 12
    )
    told(page)
    expect(card.locator(".lf-msg")).to_have_count(2)
    rendered(page)
    assert card.locator(".lf-thread-transcript").evaluate(
        "list => list.scrollHeight <= list.clientHeight + 1"
    ), card.evaluate("card => getComputedStyle(card).maxHeight")
    if shot:
        right = shot.bounding_box()["x"] + shot.bounding_box()["width"]
        assert card.bounding_box()["x"] >= right - 0.5, (card.bounding_box(), right)
        top = card.bounding_box()["y"]
        writes = scroll_writes(page, (5, 5, -5, 5))
        assert not [
            w
            for w in writes
            if any("lf-margin-preview" in step for step in w["target"])
        ], writes
        assert card.bounding_box()["y"] == pytest.approx(top, abs=0.5)
