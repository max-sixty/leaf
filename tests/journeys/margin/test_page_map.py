"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from browser.margin import ACTION_ON_QUESTION, COMMENT_ON_QUESTION
from playwright.sync_api import expect
from render_cases_interaction import QUESTION_PAGE
from render_cases_navigation import NOTED_PAGE
from render_harness import open_page, preview_parts, resized

from leaf.source.render_probes import rendered

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_margin_entry_says_where_it_stands_only_while_focus_is_on_it(browser, serve):
    """Which location of how many, and how far down, is how a user listening places the
    margin entry they land on. Painted, the same words read as progress toward
    something, which is not what they say, so they belong to the accessible name alone,
    and only to the name of the entry focus is on: they change for every entry whenever
    one joins or the page grows, and renaming every entry would cost each such change a
    read of every entry's target."""
    subject = (
        "Which jobs should we start before the first frost reaches the garden, "
        "while keeping the bird bath available and leaving enough time to replace "
        "the mounts before the next storm arrives?"
    )
    source = QUESTION_PAGE.replace("Which jobs are worth starting?", subject)
    page = open_page(
        browser, serve(source, events=[ACTION_ON_QUESTION, COMMENT_ON_QUESTION])
    )
    resized(page, 1440, 900)
    entries = page.locator(".lf-margin-entry")
    # What each entry the margin shows says when pointed at; one folded into another's
    # overflow shows nothing to point at.
    buttons = [
        {
            "name": entries.nth(index).get_attribute("aria-label"),
            "word": " ".join(preview_parts(entries.nth(index)))
            if entries.nth(index).is_visible()
            else "",
        }
        for index in range(entries.count())
    ]
    place = r"\d+ of \d+|percent down"
    for button in buttons:
        assert not re.search(place, button["name"] or ""), button
        assert not re.search(place, button["word"]), button
    markers = page.locator(".lf-margin-marker:visible")
    assert markers.count() > 1, "the margin has no pair of markers to walk"
    markers.first.focus()
    page.keyboard.press("Home")
    said = []
    for _ in range(markers.count()):
        said.append(page.locator(":focus").get_attribute("aria-label"))
        page.keyboard.press("ArrowDown")
    assert all(re.search(r"\d+ of \d+, \d+ percent down", name) for name in said), said
    named = next(name for name in said if "Which jobs" in name)
    assert named.index("percent down") < named.index("Which jobs"), named
    # Focus leaving the entry takes where it stands out of its name again.
    left = page.locator(":focus").evaluate(
        "node => node.closest('[data-lf-margin-for]').dataset.lfMarginFor"
    )
    page.locator("main h1").click()
    marker = page.locator(f'[data-lf-margin-for="{left}"] > .lf-margin-marker')
    expect(marker).not_to_be_focused()
    assert not re.search(place, marker.get_attribute("aria-label")), left
    # So does focus moving from the entry straight to another control.
    marker.focus()
    expect(marker).to_have_attribute("aria-label", re.compile(place))
    page.keyboard.press("Tab")
    expect(marker).not_to_be_focused()
    expect(page.locator(":focus")).not_to_have_count(0)
    expect(marker).not_to_have_attribute("aria-label", re.compile(place))
    page.locator("main h1").click()
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    expect(page.locator(".lf-page-map-group h3", has_text=subject)).to_have_count(1)


# Every reader of where the user is, from here on, as `[node, cause]`
# (dom/focus.js, `onCurrentLocation`).
HEAR = """async () => {
  const { onCurrentLocation } = await window.__lfCheckApi();
  window.__heard = [];
  onCurrentLocation((node, cause) => window.__heard.push([node, cause]));
}"""
# What the readers heard since the last call, each node named by the first of
# `names` it matches.
HEARD = """(names) => window.__heard.splice(0).map(([node, cause]) => [
  node && (Object.keys(names).find((name) => node.matches(names[name])) ?? node.localName),
  cause,
])"""
# A contribution offering more options on the first passage than its cluster has room
# for, so the cluster's options end in the route to the rest in the Page Map. It offers
# `window.__offered` options, 24 to start with, read again on its `update`.
OVERFLOWING = """async () => {
  const { registerContribution } = await window.__lfCheckApi();
  window.__offered = 24;
  window.__details = registerContribution({
    key: 'details', target: document.getElementById('p1'),
    read: () => ({ entries: Array.from({ length: window.__offered }, (_, index) => ({
      key: `detail-${index}`, icon: 'dot', label: `Detail ${index}`,
      rank: 'secondary' })) }),
    activate: () => {} });
}"""
# A thread on the second passage, which the map lists in a group of its own.
THREAD_ON_P2 = {
    "kind": "comment",
    "author": "user",
    "revision": 1,
    "text": "Does the second passage say enough?",
    "anchor": {"element": "p2"},
}
NAMES = {
    "overflow": ".lf-margin-spill",
    "toggle": ".lf-margin-more",
    "marker": ".lf-margin-marker",
    "map": "dialog.lf-page-map-dialog *",
    "thread": ".lf-margin-preview *",
    "block": "main > *",
}


def _map_over_options(page):
    """Unfold the first passage's cluster and open the Page Map from its overflow, the
    user on the map's first row, and return the dialog and a reading of what the
    readers heard since the last reading."""
    page.evaluate(HEAR)
    page.evaluate(OVERFLOWING)
    dialog = page.get_by_role("dialog", name="Page Map", exact=True)
    overflow = page.locator(".lf-margin-spill:visible").first
    more = page.locator('[data-lf-margin-for="p1"] > .lf-margin-more')
    expect(more).to_be_visible()
    more.focus()
    overflow.focus()

    def heard():
        rendered(page)
        return page.evaluate(HEARD, NAMES)

    heard()
    page.keyboard.press("Enter")
    expect(dialog).to_be_visible()
    expect(dialog.locator(".lf-page-map-action:focus")).to_be_visible()
    heard()
    return dialog, overflow, heard


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_each_return_out_of_a_map_over_a_cluster_s_options_lands_once(
    request, serve, engine
):
    """The Page Map opened from a cluster's overflow stands over the cluster's unfolded
    options, and each step back out is one gesture that lands the user once, the
    readers of where they are hearing one move (records/dialog-opening.js, `handOn`).
    Escape closes the map onto the overflow, where the browser's own return as the
    map's draw closes it and the map's landing name the same node, heard as one
    return. Pressing a row whose act moves nobody closes the map the same way: nothing
    the map drew issues a landing of its own. Escape on the overflow folds the options
    onto their toggle, which the rail lands on once its draw puts the toggle up. Escape
    there lets go: the readers hear the user pass through the block where Tab will
    start and end at nothing (dom/focus-layers.js, `landAtReading`)."""
    page = open_page(request.getfixturevalue(engine), serve(NOTED_PAGE))
    resized(page, 1440, 900)
    dialog, overflow, heard = _map_over_options(page)
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    expect(overflow).to_be_focused()
    assert heard() == [["overflow", "return"]]

    overflow.focus()
    heard()
    page.keyboard.press("Enter")
    expect(dialog.locator(".lf-page-map-action:focus")).to_be_visible()
    heard()
    page.keyboard.press("Enter")
    expect(dialog).to_be_hidden()
    expect(overflow).to_be_focused()
    assert heard() == [["overflow", "return"]]

    page.keyboard.press("Escape")
    expect(page.locator('[data-lf-margin-for="p1"] > .lf-margin-more')).to_be_focused()
    assert heard() == [["toggle", "return"]]

    page.keyboard.press("Escape")
    expect(page.locator("body")).to_be_focused()
    assert heard() == [["block", "move"], [None, "move"]]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_thread_row_in_a_map_over_options_lands_on_its_marker_then_its_thread(
    request, serve, engine
):
    """A thread's row in the map closes the map and opens the thread. The map's close
    lands the user on the thread's marker, its place in the margin, and the opening
    then takes them into the thread, so the readers hear the browser's return to the
    overflow as the map's draw closes it, the close's landing on the marker, and the
    thread's own move (panel/page-map-dialog.js, `PressMapItem`)."""
    page = open_page(
        request.getfixturevalue(engine), serve(NOTED_PAGE, events=[THREAD_ON_P2])
    )
    resized(page, 1440, 900)
    dialog, _, heard = _map_over_options(page)
    page.keyboard.press("End")
    expect(dialog.locator(".lf-page-map-action:focus")).to_contain_text(
        "Does the second passage say enough?"
    )
    heard()
    page.keyboard.press("Enter")
    expect(dialog).to_be_hidden()
    thread = page.locator(".lf-margin-preview")
    expect(thread).to_be_visible()
    expect(thread.locator(":focus")).to_have_count(1)
    assert heard() == [["overflow", "return"], ["marker", "return"], ["thread", "move"]]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_map_whose_opener_has_gone_lets_the_user_go_as_it_closes(
    request, serve, engine
):
    """The map hands the user back to the control that opened it, which the browser
    returns them to as well. Where that control has gone while the map stood, as the
    overflow goes once the cluster's options fit, the browser has nowhere to return
    them, and the map's own landing lets them go to where they read
    (dom/focus-layers.js, `handBack`): the readers hear the user pass through the block
    where Tab will start and end at nothing."""
    page = open_page(request.getfixturevalue(engine), serve(NOTED_PAGE))
    resized(page, 1440, 900)
    dialog, overflow, heard = _map_over_options(page)
    page.evaluate("() => { window.__offered = 2; window.__details.update(); }")
    expect(overflow).to_have_count(0)
    heard()
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    expect(page.locator("body")).to_be_focused()
    assert heard() == [["block", "move"], [None, "move"]]
