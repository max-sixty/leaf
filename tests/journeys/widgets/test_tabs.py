"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from browser.widgets.test_tabs import ROOT_PARTS_PAGE, ROOT_TABS_PAGE
from in_page import revealing
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    ROW_STANDS,
    consume_browser_errors,
    leaf_page,
    open_page,
    resized,
    root_overflow,
    scroll_settled,
    shown,
    stamp_page,
    wait_for_revision,
)

from leaf.source.render_probes import rendered


def test_a_side_list_workspace_scrolls_its_list_and_its_item_apart(browser, serve):
    """A side list that is a workspace's body fills the window, and its list and its open
    item each scroll on their own, as a mail client's do: the page does not scroll,
    reading keys in the item move the item and not the list, and walking down a long
    list keeps the selected row in view and leaves the item where it stands. Where the
    list stacks over the item, as it does in a set the page holds too narrow for the
    list beside the item, the item takes the room below the list rather than standing
    over it."""
    tickets = "".join(
        f'<lf-tab id="t-{n}" label="Ticket {n}" summary="sev {n % 3}">'
        + "".join(
            f'<p id="p-{n}-{line}">Line {line} of what went wrong with ticket {n}.</p>'
            for line in range(40)
        )
        + "</lf-tab>"
        for n in range(30)
    )
    source = leaf_page(
        "a long queue",
        f'<header><h1>Queue</h1></header><lf-tabs id="queue" list="side">{tickets}'
        "</lf-tabs>",
        layout="workspace",
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 720)
    state = """() => {
      const strip = document.querySelector('#queue > .lf-tabstrip');
      const item = document.querySelector('#queue lf-tab:not([hidden])');
      const selected = strip.querySelector('[aria-selected="true"]').getBoundingClientRect();
      const room = strip.getBoundingClientRect();
      return {page: document.scrollingElement.scrollHeight - innerHeight,
              list: [strip.scrollTop, strip.scrollHeight - strip.clientHeight],
              item: [item.scrollTop, item.scrollHeight - item.clientHeight],
              itemTop: item.getBoundingClientRect().top,
              stripBottom: room.bottom,
              selectedShown: selected.top >= room.top - 1 && selected.bottom <= room.bottom + 1};
    }"""
    before = page.evaluate(state)
    assert before["page"] <= 0, before
    assert before["list"][1] > 0 and before["item"][1] > 0, before

    page.locator("#p-0-2").click()
    page.keyboard.press("d")
    page.wait_for_function("() => document.querySelector('#t-0').scrollTop > 0")
    read = page.evaluate(state)
    assert read["list"][0] == 0 and read["page"] <= 0, read
    # Reading on while the window is too narrow to fill, where the page carries the
    # item, moves the place the item keeps when the workspace fills the window again.
    top_line = """() => {
      const item = document.querySelector('#t-0');
      const top = Math.max(item.getBoundingClientRect().top, 60);
      return [...item.querySelectorAll('p')]
        .findIndex(p => p.getBoundingClientRect().bottom > top + 2);
    }"""
    resized(page, 700, 720)
    rendered(page)
    narrow = page.evaluate(top_line)
    page.keyboard.press("d")
    page.wait_for_function(f"() => ({top_line})() > {narrow + 4}")
    # The place is recorded once the scroll rests, so the read and the resize wait
    # for that rather than landing mid-scroll.
    scroll_settled(page)
    rendered(page)
    read_on = page.evaluate(top_line)
    resized(page, 1280, 720)
    rendered(page)
    widened = page.evaluate(top_line)
    assert abs(widened - read_on) <= 2, (narrow, read_on, widened)

    page.get_by_role("tab", name="Ticket 0").focus()
    for _ in range(20):
        page.keyboard.press("ArrowDown")
    expect(page.get_by_role("tab", name="Ticket 20")).to_have_attribute(
        "aria-selected", "true"
    )
    walked = page.evaluate(state)
    assert walked["list"][0] > 0 and walked["selectedShown"], walked
    assert walked["itemTop"] == before["itemTop"] and walked["page"] <= 0, walked

    # A page that holds the set narrower than the list and the item need side by side
    # (41.5rem), in a window the workspace fills: the queue bar stands over the
    # scrolling open item. The width is there from first paint, since a script setting
    # it on the open page would move the page without input.
    narrow = "<style>#queue { max-inline-size: 36rem }</style></head>"
    page = open_page(browser, serve(source.replace("</head>", narrow, 1)))
    resized(page, 1280, 600)
    page.wait_for_function(
        """() => {
          const bar = document.querySelector('#queue > .lf-tabbar').getBoundingClientRect();
          const item = document.querySelector('#queue lf-tab:not([hidden])').getBoundingClientRect();
          return bar.width > 0 && bar.right > item.left + 1 && item.top >= bar.bottom - 1;
        }"""
    )
    stacked = page.evaluate(state)
    assert stacked["page"] <= 0 and stacked["item"][1] > 0, stacked


def test_root_tabs_switch_views_without_moving_the_strip_and_follow_history(
    browser, serve
):
    """A tab switch is not fragment travel. The strip stays where it is on screen: a view
    never read opens at its start when the strip is stuck and leaves the shared header
    alone when it is not, and a view read past its start reopens where the user left it.
    A view too short to fill the window under the stuck strip shows the page's end.
    Pointer and keyboard agree. Back and Forward open their entry's view where the user
    was on that entry, and a fresh load of the remembered view shows the page's top.

    A view's place is where the user was reading in it, not a pixel offset: a window
    resized while the view is hidden rewraps everything above that passage, and the view
    still reopens with the passage where the user left it."""
    url = serve(ROOT_TABS_PAGE)
    page = open_page(browser, url)
    resized(page, 1280, 720)
    tabs = page.locator("#root-tabs")
    plan = tabs.get_by_role("tab", name="Plan", exact=True)
    evidence = tabs.get_by_role("tab", name="Evidence", exact=True)
    summary = tabs.get_by_role("tab", name="Summary", exact=True)

    def switch(tab):
        # Locator.click would scroll a sticky tab back to its static-flow box.
        box = tab.bounding_box()
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        expect(tab).to_have_attribute("aria-selected", "true")
        return settled()

    def settled():
        scroll_settled(page)
        return page.evaluate("scrollY")

    def read_at(y):
        page.evaluate("y => scrollTo({top: y, behavior: 'instant'})", y)
        return settled()

    def stuck_at_start(panel):
        geometry = page.evaluate(
            """selector => {
          const strip = document.querySelector('#root-tabs > .lf-tabstrip');
          return {
            panel: document.querySelector(selector).getBoundingClientRect().top,
            strip: strip.getBoundingClientRect().toJSON(),
            inset: parseFloat(getComputedStyle(strip).top),
          };
        }""",
            panel,
        )
        assert geometry["strip"]["top"] == pytest.approx(geometry["inset"], abs=1)
        assert geometry["panel"] == pytest.approx(geometry["strip"]["bottom"], abs=1)

    expect(plan).to_have_attribute("aria-selected", "true")
    assert settled() == 0
    # With the header on screen, a switch leaves it there.
    assert switch(summary) == 0
    assert switch(evidence) == 0
    assert page.url.endswith("#evidence-tab")
    # Read Evidence past its start; Plan, never read, opens at its start under the
    # stuck strip rather than at the top of the page.
    evidence_read = read_at(450)
    plan_start = switch(plan)
    assert 0 < plan_start < evidence_read
    stuck_at_start("#plan-tab")
    # A view too short to reach the window's foot under the stuck strip shows the
    # page's end, since a document ends at its last line (layouts.css).
    assert switch(summary) == page.evaluate(
        "Math.max(0, document.scrollingElement.scrollHeight - innerHeight)"
    )
    expect(page.locator("#release-summary")).to_be_in_viewport(ratio=1)
    # Evidence reopens where the user left it, and pressing the open tab moves nothing.
    assert switch(evidence) == pytest.approx(evidence_read, abs=2)
    assert switch(evidence) == pytest.approx(evidence_read, abs=2)

    # The keyboard walk is the same switch, and focus stays in the strip.
    expect(evidence).to_be_focused()
    page.keyboard.press("ArrowLeft")
    expect(plan).to_have_attribute("aria-selected", "true")
    expect(plan).to_be_focused()
    assert settled() == pytest.approx(plan_start, abs=2)
    page.keyboard.press("ArrowRight")
    expect(evidence).to_have_attribute("aria-selected", "true")
    expect(evidence).to_be_focused()
    assert settled() == pytest.approx(evidence_read, abs=2)

    # Back and Forward select the entry's view at the offset it was left at.
    page.go_back()
    expect(plan).to_have_attribute("aria-selected", "true")
    assert page.url.endswith("#plan-tab")
    assert settled() == pytest.approx(plan_start, abs=2)
    page.go_forward()
    expect(evidence).to_have_attribute("aria-selected", "true")
    assert page.url.endswith("#evidence-tab")
    assert settled() == pytest.approx(evidence_read, abs=2)

    # A link into a hidden view still opens it and lands on the target.
    page.evaluate("location.hash = 'plan-rollback'")
    expect(plan).to_have_attribute("aria-selected", "true")
    settled()
    expect(page.locator("#plan-rollback h2")).to_be_in_viewport()
    # Back to that link's entry from another view switches to the view holding it.
    switch(evidence)
    page.go_back()
    expect(plan).to_have_attribute("aria-selected", "true")
    assert page.url.endswith("#plan-rollback")

    # A reveal (a comment anchor, a search match) opens another view, and the entry the
    # user is located on names it, so pressing away and coming Back returns there.
    revealing.reveal_held(page.locator("#evidence-tab"))
    rendered(page)
    expect(evidence).to_have_attribute("aria-selected", "true")
    assert page.url.endswith("#evidence-tab")
    switch(plan)
    page.go_back()
    expect(evidence).to_have_attribute("aria-selected", "true")

    # A fresh load that restores the remembered view opens at the page's top.
    switch(evidence)
    page.goto(url)
    expect(evidence).to_have_attribute("aria-selected", "true")
    assert page.url.endswith("#evidence-tab")
    assert settled() == 0

    # The passage read in a hidden view keeps its place through a resize.
    passage = page.locator("#evidence-sign-in p").first
    below_landing_edge = """element => element.getBoundingClientRect().top
        - parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop)"""
    passage.evaluate("element => element.scrollIntoView({block: 'start'})")
    page.evaluate("scrollBy({top: -40, behavior: 'instant'})")
    settled()
    left = passage.evaluate(below_landing_edge)
    assert left == pytest.approx(40, abs=2)
    switch(plan)
    resized(page, 520, 720)
    switch(evidence)
    assert passage.evaluate(below_landing_edge) == pytest.approx(left, abs=2)


def test_parts_switch_without_moving_the_list_and_follow_history(browser, serve):
    """A switch between a page's parts is not fragment travel. The list stays where it is
    on screen under the page's title: a part never read opens at its start, at the top
    of the page level with the title, and a part read past its start reopens where the
    user left it. Pointer and keyboard agree. Back and Forward open their entry's part
    where the user was on that entry, and a fresh load of the remembered part shows the
    page's top.

    A part's place is where the user was reading in it, not a pixel offset: a window
    resized while the part is hidden rewraps everything above that passage, and the part
    still reopens with the passage where the user left it."""
    url = serve(ROOT_PARTS_PAGE)
    page = open_page(browser, url, init_script=ROW_STANDS)
    resized(page, 1280, 720)
    tabs = page.locator("#root-parts")
    plan = tabs.get_by_role("tab", name="Plan", exact=True)
    evidence = tabs.get_by_role("tab", name="Evidence", exact=True)
    summary = tabs.get_by_role("tab", name="Summary", exact=True)
    strip = page.locator("#root-parts > .lf-tabstrip")

    def switch(tab):
        before = strip.bounding_box()
        # Locator.click would scroll the list's tab into view first.
        box = tab.bounding_box()
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        expect(tab).to_have_attribute("aria-selected", "true")
        at = settled()
        after = strip.bounding_box()
        assert all(after[k] == pytest.approx(before[k], abs=1) for k in after), (
            "the list moved",
            before,
            after,
        )
        return at

    def settled():
        scroll_settled(page)
        return page.evaluate("scrollY")

    def read_at(y):
        page.evaluate("y => scrollTo({top: y, behavior: 'instant'})", y)
        return settled()

    def at_start(panel):
        top = page.evaluate(
            "selector => document.querySelector(selector).getBoundingClientRect().top",
            panel,
        )
        header = page.locator("main > header").bounding_box()
        assert top == pytest.approx(header["y"] + header["height"], abs=1)

    expect(plan).to_have_attribute("aria-selected", "true")
    assert settled() == 0
    # With the title on screen, a switch leaves it there.
    assert switch(summary) == 0
    assert switch(evidence) == 0
    assert page.url.endswith("#evidence-part")
    # Read Evidence past its start; Plan, never read, opens at its start, the top of the
    # page.
    evidence_read = read_at(450)
    plan_start = switch(plan)
    assert plan_start == 0
    at_start("#plan-part")
    # Summary fits under the title, so it opens with the title and nothing to scroll.
    assert switch(summary) == 0
    assert page.evaluate("document.scrollingElement.scrollHeight - innerHeight") <= 0
    # Evidence reopens where the user left it, and pressing the open tab moves nothing.
    assert switch(evidence) == pytest.approx(evidence_read, abs=2)
    assert switch(evidence) == pytest.approx(evidence_read, abs=2)

    # The keyboard walk is the same switch, down the list or across it, and focus stays
    # in the list.
    expect(evidence).to_be_focused()
    page.keyboard.press("ArrowUp")
    expect(plan).to_have_attribute("aria-selected", "true")
    expect(plan).to_be_focused()
    assert settled() == pytest.approx(plan_start, abs=2)
    page.keyboard.press("ArrowRight")
    expect(evidence).to_have_attribute("aria-selected", "true")
    expect(evidence).to_be_focused()
    assert settled() == pytest.approx(evidence_read, abs=2)

    # Back and Forward select the entry's part at the offset it was left at.
    page.go_back()
    expect(plan).to_have_attribute("aria-selected", "true")
    assert page.url.endswith("#plan-part")
    assert settled() == pytest.approx(plan_start, abs=2)
    page.go_forward()
    expect(evidence).to_have_attribute("aria-selected", "true")
    assert page.url.endswith("#evidence-part")
    assert settled() == pytest.approx(evidence_read, abs=2)

    # A link into a hidden part still opens it and lands on the target.
    page.evaluate("location.hash = 'part-plan-rollback'")
    expect(plan).to_have_attribute("aria-selected", "true")
    settled()
    expect(page.locator("#part-plan-rollback h2")).to_be_in_viewport()
    # Back to that link's entry from another part switches to the part holding it.
    switch(evidence)
    page.go_back()
    expect(plan).to_have_attribute("aria-selected", "true")
    assert page.url.endswith("#part-plan-rollback")

    # A reveal (a comment anchor, a search match) opens another part, and the entry the
    # user is located on names it, so pressing away and coming Back returns there.
    revealing.reveal_held(page.locator("#evidence-part"))
    rendered(page)
    expect(evidence).to_have_attribute("aria-selected", "true")
    assert page.url.endswith("#evidence-part")
    switch(plan)
    page.go_back()
    expect(evidence).to_have_attribute("aria-selected", "true")

    # A fresh load that restores the remembered part opens at the page's top.
    switch(evidence)
    page.goto(url)
    expect(evidence).to_have_attribute("aria-selected", "true")
    assert page.url.endswith("#evidence-part")
    assert settled() == 0

    # The passage read in a hidden part keeps its place through a resize.
    passage = page.locator("#part-evidence-sign-in p").first
    below_landing_edge = """element => element.getBoundingClientRect().top
        - parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop)"""
    passage.evaluate("element => element.scrollIntoView({block: 'start'})")
    page.evaluate("scrollBy({top: -40, behavior: 'instant'})")
    settled()
    left = passage.evaluate(below_landing_edge)
    assert left == pytest.approx(40, abs=2)
    switch(plan)
    resized(page, 900, 720)
    switch(evidence)
    assert passage.evaluate(below_landing_edge) == pytest.approx(left, abs=2)


def test_a_strip_marks_its_open_tab_by_the_way_it_runs(browser, serve):
    """Whichever widget writes a strip, the open tab's mark follows which way the strip
    runs. A column marks the open row, summary and all, alongside the other rows.
    A horizontal strip marks its open name with a rule beneath it. Both a page's parts
    and a side-list queue stay a vertical column beside their panel and in their
    thin-width overlay drawer; a horizontal tab strip runs across a row and under forced
    colors draws only the open tab's rule."""
    queue = leaf_page(
        "Queue",
        '<h1 id="title">Queue</h1><section id="queue-section"><lf-tabs id="queue" '
        'list="side">'
        + "".join(
            f'<lf-tab id="q-{i}" label="Item {i}" summary="sev {i}">'
            f'<p id="q-words-{i}">Item {i}.</p></lf-tab>'
            for i in range(3)
        )
        + "</lf-tabs></section>",
    )
    mark = """strip => {
      const tab = strip.querySelector('[aria-selected="true"]');
      const name = getComputedStyle(tab.querySelector('.lf-tab-name'));
      const edge = row => getComputedStyle(row).borderInlineStartColor;
      const other = strip.querySelector('[aria-selected="false"]');
      return {flow: getComputedStyle(strip).flexDirection,
        filledRow: getComputedStyle(tab).backgroundColor
          !== getComputedStyle(other).backgroundColor,
        linedRow: parseFloat(getComputedStyle(tab).borderInlineStartWidth) > 0
          && edge(tab) !== edge(other),
        rule: parseFloat(name.borderBottomWidth),
        ruleInk: name.borderBottomColor === name.color};
    }"""
    for source, strip in ((ROOT_PARTS_PAGE, "#root-parts"), (queue, "#queue")):
        page = open_page(browser, serve(source))
        resized(page, 1280, 720)
        column = page.locator(f"{strip} > .lf-tabstrip").evaluate(mark)
        assert column["flow"] == "column", column
        assert column["filledRow"] and not column["linedRow"], column
        page.emulate_media(forced_colors="active")
        assert page.locator(f"{strip} > .lf-tabstrip").evaluate(mark)["linedRow"]
        page.emulate_media(forced_colors="none")
        assert column["rule"] == 0, column
        resized(page, 390, 800)
        # Below 41.5rem both page-level side views and a framed side list keep their
        # vertical column inside the overlay popover drawer.
        page.locator(f"{strip} > .lf-tabbar .lf-tabbar-toggle").click()
        drawer = page.locator(f"{strip} > .lf-tabstrip").evaluate(mark)
        assert drawer["flow"] == "column", drawer
        assert drawer["filledRow"] and not drawer["linedRow"], drawer
        assert drawer["rule"] == 0, drawer

    # A horizontal tab strip runs across a row and under forced colors draws only the
    # open tab's rule.
    page = open_page(browser, serve(ROOT_TABS_PAGE))
    resized(page, 390, 800)
    row = page.locator("#root-tabs > .lf-tabstrip").evaluate(mark)
    assert row["flow"] == "row", row
    assert not row["linedRow"], row
    assert row["rule"] == 2 and row["ruleInk"], row
    page.emulate_media(forced_colors="active")
    ruled = page.locator("#root-tabs > .lf-tabstrip").evaluate(
        """strip => {
          const ground = getComputedStyle(strip).backgroundColor;
          return [...strip.querySelectorAll('.lf-tab-name')].map(name => {
            const style = getComputedStyle(name);
            return parseFloat(style.borderBottomWidth) > 0 && style.borderBottomColor !== ground;
          });
        }"""
    )
    assert ruled.count(True) == 1, ruled


@pytest.mark.parametrize("layout", ["column", "workspace"])
def test_wide_evidence_in_a_part_takes_the_room_it_would_on_a_page_of_its_own(
    browser, serve, layout
):
    """Each Layout-holding view in a views shell is laid out as a page of its own Layout,
    so a `wide` or `available` table in it takes the box and the column widths, measured
    from the view's edge, that its twin takes on a page with that Layout as wide as the
    view: at a desktop window, and on a phone. A boxed set's panel draws a frame, so the
    same table there stays inside it. Each table has twelve columns, so on a column page,
    where a table granted room takes what its columns need, it needs the room."""

    def tables(where):
        heads = "".join(f"<th>Case {i}</th>" for i in range(12))
        cells = "<td>Result</td>" * 12
        return "".join(
            f'<table id="{where}-{space}" data-width="{space}"><thead><tr>{heads}'
            f"</tr></thead><tbody><tr>{cells}</tr></tbody></table>"
            for space in ("wide", "available")
        )

    content = (
        f'<h1 id="t">Evidence</h1><p id="prose">Prose.</p>{tables("in")}'
        f'<section><lf-tabs id="boxed"><lf-tab id="boxed-open" label="Boxed">{tables("boxed")}'
        '</lf-tab><lf-tab id="boxed-other" label="Other"><p>Other.</p></lf-tab></lf-tabs>'
        "</section>"
    )
    parts = leaf_page(
        "Evidence in a view",
        '<header><h1>Evidence</h1></header><lf-tabs id="parts" list="side">'
        f'<lf-tab id="compare-tab" label="Compare"><div id="compare" class="layout-{layout}">'
        f'{content}</div></lf-tab><lf-tab id="notes" label="Notes"><div class="layout-column">'
        "<p>Notes.</p></div></lf-tab></lf-tabs>",
        layout=None,
    )
    alone = leaf_page("Evidence on a page", content, layout=layout)
    measure = """() => {
      const box = document.getElementById('compare') ?? document.querySelector('main');
      const shell = box.parentElement;
      const origin = shell.getBoundingClientRect().left + shell.clientLeft;
      return {width: Math.round(shell.clientWidth), ...Object.fromEntries(
        ['prose', 'in-wide', 'in-available', 'boxed-open', 'boxed-wide',
         'boxed-available'].map(id => {
          const el = document.getElementById(id), box = el.getBoundingClientRect();
          return [id, {left: Math.round(box.left - origin), width: Math.round(box.width),
            columns: Math.round(
              el.querySelector('thead')?.getBoundingClientRect().width ?? 0)}];
        }))};
    }"""

    def boxed(state, at):
        for space in ("wide", "available"):
            table, panel = at[f"boxed-{space}"], at["boxed-open"]
            assert table["left"] >= panel["left"], (state, space, at)
            assert table["left"] + table["width"] <= panel["left"] + panel["width"], (
                state,
                space,
                at,
            )

    def twin(at, state):
        page = open_page(browser, serve(alone))
        resized(page, at["width"], 900)
        alone_at = page.evaluate(measure)
        page.close()
        assert alone_at == at, (state, alone_at, at)

    context = browser.new_context(viewport={"width": 1600, "height": 900})
    page = open_page(browser, serve(parts), context=context)
    desktop = page.evaluate(measure)
    boxed("desktop", desktop)
    twin(desktop, "desktop")
    assert root_overflow(page) == 0
    # Wider than the reading column, which a workspace's prose does not keep.
    assert desktop["in-wide"]["width"] > 720, desktop
    resized(page, 390, 800)
    phone = page.evaluate(measure)
    boxed("phone", phone)
    assert root_overflow(page) == 0
    twin(phone, "phone")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_side_list_longer_than_the_window_keeps_its_tab_and_open_item_in_view(
    request, serve, engine
):
    """A side list longer than the window sticks beside the item it opens and scrolls on
    its own. Each arrow opens the next tab and keeps focus on it in the window, down
    and, coming round, back up through the list, while the item it opens starts in the
    window. Running with the page, the walk scrolled each item's start away, and a tab
    left past the window's foot, or read away from, was out of sight, so the next arrow
    let go of it (panel/page-keys/controller.js), focus fell to the page and no tab opened.
    The row the walk heads for shows beside the open tab, so the list doesn't look as
    though it starts or ends there. Read down an item, the list stays beside it, and the
    next arrow opens the next item at its start. A list shorter than the window stays
    beside its item until the item ends. The stuck list reaches the window's foot, so
    its last rows stand under the floating panel's row, and the arrow onto the first of
    them folds the panel to the Leaf icon, where focus would otherwise be out of
    sight."""

    def items(key, count):
        return "".join(
            f'<lf-tab id="{key}-{i}" label="{key.title()} {i}">'
            + "".join(f"<p>{key} {i} reads on, paragraph {n}.</p>" for n in range(30))
            + "</lf-tab>"
            for i in range(count)
        )

    source = leaf_page(
        "Long queue",
        f'<h1 id="title">Queue</h1><lf-tabs id="queue" list="side">{items("item", 30)}'
        f'</lf-tabs><lf-tabs id="brief" list="side">{items("brief", 4)}</lf-tabs>'
        + "".join(f"<p>What follows, paragraph {n}.</p>" for n in range(20)),
    )
    page = open_page(
        request.getfixturevalue(engine), serve(source), init_script=ROW_STANDS
    )
    resized(page, 1200, 500)
    tabs = page.locator("#queue").get_by_role("tab")
    item_starts_in_view = """id => {
      const top = document.getElementById(id).getBoundingClientRect().top;
      return top >= 0 && top < innerHeight / 2;
    }"""
    expect(tabs.last).not_to_be_in_viewport()
    tabs.first.click()
    expect(tabs.first).to_be_focused()
    # Down every tab and round to the first, then up round to the last and on up
    # through the middle of the list; the panel folds off the list's last rows.
    panel = page.locator(".lf-floating-panel")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    for key, landing in [("ArrowDown", i % 30) for i in range(1, 31)] + [
        ("ArrowUp", i) for i in [29, *range(28, 9, -1)]
    ]:
        page.keyboard.press(key)
        tab = tabs.nth(landing)
        expect(tab).to_be_focused()
        expect(tab).to_have_attribute("aria-selected", "true")
        expect(tab).to_be_in_viewport(ratio=0.99)
        ahead = landing + 1 if key == "ArrowDown" else landing - 1
        if 0 <= ahead < 30:
            expect(tabs.nth(ahead)).to_be_in_viewport(ratio=0.99)
        page.wait_for_function(item_starts_in_view, arg=f"item-{landing}")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    # Read down the open item, then walk on from the list.
    item = page.locator("#item-10").bounding_box()
    assert item is not None
    page.mouse.move(item["x"] + item["width"] / 2, 300)
    page.mouse.wheel(0, 400)
    scroll_settled(page)
    expect(page.locator("#item-10")).not_to_be_in_viewport(ratio=0.9)
    expect(tabs.nth(10)).to_be_in_viewport(ratio=0.99)
    page.keyboard.press("ArrowDown")
    expect(tabs.nth(11)).to_be_focused()
    expect(tabs.nth(11)).to_have_attribute("aria-selected", "true")
    page.wait_for_function(item_starts_in_view, arg="item-11")
    # Read the short list's item to near its end: the list still stands beside it.
    page.evaluate("""() => {
      const item = document.getElementById('brief-0');
      scrollTo({top: scrollY + item.getBoundingClientRect().bottom - 200,
        behavior: 'instant'});
    }""")
    scroll_settled(page)
    expect(page.locator("#brief").get_by_role("tab").first).to_be_in_viewport(
        ratio=0.99
    )


def test_a_workspace_inside_views_flows_when_its_view_or_root_font_is_narrow(
    browser, serve
):
    """A workspace view (`<lf-tab><div class="layout-workspace">`) queries its own
    `<lf-tab data-lf-layout-shell>` container natively against `44rem`, so it flows
    whenever the view is below 44rem (whether from window size, root font size, or page
    padding on `main`) and grows with its body without clipping."""
    body = (
        "<header><h1>Release check</h1></header>"
        '<lf-tabs id="root-parts" list="side">'
        '<lf-tab id="ws-tab" label="Board"><div id="ws-part" class="layout-workspace">'
        '<header id="ws-head"><h2>Board</h2></header>'
        '<div id="ws-body" style="height: 1200px">Tall workspace body</div>'
        "</div></lf-tab>"
        '<lf-tab id="notes-part" label="Notes"><div class="layout-column">'
        "<h2>Notes</h2><p>Context.</p>"
        "</div></lf-tab>"
        "</lf-tabs>"
    )
    source = leaf_page("Release check", body, layout=None)
    page = open_page(browser, serve(source))
    rendered(page)

    def state(target):
        return target.evaluate("""() => {
          const part = document.getElementById("ws-part");
          const head = document.getElementById("ws-head");
          const bar = document.querySelector("#root-parts > .lf-tabbar");
          const rect = part.getBoundingClientRect();
          return {
            partHeight: Math.round(rect.height),
            partBottom: Math.round(rect.bottom),
            fullHeight: getComputedStyle(part).getPropertyValue("--lf-full-height").trim(),
            headPos: getComputedStyle(head).position,
            barVisible: bar ? getComputedStyle(bar).display !== "none" : false,
          };
        }""")

    # 1280×720: view is 1040px (>= 44rem), so workspace holds full-height cleanly.
    resized(page, 1280, 720)
    wide = state(page)
    assert wide["fullHeight"] == "1", wide
    assert wide["partBottom"] == 720, wide
    assert wide["headPos"] == "static", wide
    assert not wide["barVisible"], wide

    # 952×720: the 26% side rail (~248px) leaves ~704.5px (>= 44rem), so the workspace
    # holds full-height cleanly to the window's foot.
    resized(page, 952, 720)
    half = state(page)
    assert half["fullHeight"] == "1", half
    assert half["partBottom"] == 720, half
    assert half["headPos"] == "static", half
    assert not half["barVisible"], half

    # 951×720: the 26% side rail (~247px) leaves ~703.7px (< 44rem); the workspace flows
    # under the pinned views header without stacking a second sticky header, with no clipping.
    resized(page, 951, 720)
    edge = state(page)
    assert edge["fullHeight"] == "", edge
    assert edge["headPos"] == "static", edge
    assert edge["partHeight"] >= 1200, edge
    assert not edge["barVisible"], edge

    # 800×720 (50rem): side rail stays beside the view (50rem >= 41.5rem), leaving the
    # view ~592px (< 44rem). The workspace flows under the pinned views header cleanly.
    resized(page, 800, 720)
    mid = state(page)
    assert mid["fullHeight"] == "", mid
    assert mid["headPos"] == "static", mid
    assert mid["partHeight"] >= 1200, mid
    assert not mid["barVisible"], mid

    # Padded `main` (e.g. `padding-inline: 32px`): at 1015×720 the shell is ~63.4rem but
    # `main`'s content width is 951px, leaving ~703.7px (< 44rem) for the view.
    padded_source = leaf_page(
        "Release check",
        body,
        layout=None,
        head="<style>main { padding-inline: 32px; }</style>",
    )
    padded_page = open_page(browser, serve(padded_source))
    rendered(padded_page)
    resized(padded_page, 1015, 720)
    padded = state(padded_page)
    assert padded["fullHeight"] == "", padded
    assert padded["headPos"] == "static", padded
    assert padded["partHeight"] >= 1200, padded
    assert not padded["barVisible"], padded

    # 730×600 at 20px root font (36.5rem, under the side list's 41.5rem and the
    # workspace's 44rem): both use `rem`, so the side rail collapses to its thin bar and
    # the workspace flows under it.
    zoomed_source = leaf_page(
        "Release check",
        body,
        layout=None,
        head="<style>html { font-size: 20px; }</style>",
    )
    zoomed_page = open_page(browser, serve(zoomed_source))
    rendered(zoomed_page)
    resized(zoomed_page, 730, 600)
    zoomed = state(zoomed_page)
    assert zoomed["barVisible"], zoomed
    assert zoomed["fullHeight"] == "", zoomed
    assert zoomed["headPos"] == "sticky", zoomed
    assert zoomed["partHeight"] >= 1200, zoomed


def test_a_queue_stands_its_items_under_their_groups(browser, serve):
    """Each run of neighbouring queue items that share a `group` stands under a label
    of it: a heading over the run in the side column, and in the same grouped vertical
    list opened as an overlay drawer from a 1-line queue bar when the container is
    narrower than 41.5rem. A run of items with no group is ruled off from the run before
    it, so it never reads as part of that group. A label is not a tab, so the walk
    passes it by and assistive technology hears the group in each tab's description
    instead. A revision that moves an item to another group moves it under that
    group's label."""

    def item(key, group):
        name = f"Item {key} with a long name" + (
            " that no label can share a phone's row with" if key == "c" else ""
        )
        return (
            f'<lf-tab id="i-{key}" label="{name}"'
            + (f' group="{group}"' if group else "")
            + f' summary="{key} summary"><p id="p-{key}">Item {key}.</p></lf-tab>'
        )

    def queue(groups):
        return leaf_page(
            "Grouped queue",
            '<h1 id="title">Triage</h1><lf-tabs id="queue" list="side">'
            + "".join(
                item(key, group) for key, group in zip("abcdef", groups, strict=True)
            )
            + "</lf-tabs>",
        )

    url = live_url(serve(queue(["Merge", "Merge", "Close", None, "FYI", "FYI"])))
    page = open_page(browser, url)
    resized(page, 1200, 900)
    # Each run: its label's words, whether the label stands above (in the column) or
    # before (in the row) the run's first tab and is hidden from assistive technology
    # and the keyboard, whether a rule stands between it and the run before, and its
    # tabs.
    runs = """() => {
      const box = (el) => el.getBoundingClientRect();
      return [...document.querySelectorAll('#queue > .lf-tabstrip > .lf-tab-run')]
        .map((run) => {
          const label = run.querySelector(':scope > .lf-tab-group');
          const first = run.querySelector('[role="tab"]');
          const style = getComputedStyle(run);
          return {
            label: label?.textContent ?? null,
            placed: !label || (label.getAttribute('aria-hidden') === 'true'
              && label.tabIndex === -1
              && (box(label).bottom <= box(first).top + 0.5
                || box(label).right <= box(first).left + 0.5)),
            ruled: parseFloat(style.borderTopWidth) + parseFloat(style.borderLeftWidth) > 0,
            tabs: [...run.querySelectorAll('[role="tab"]')]
              .map((tab) => tab.getAttribute('aria-controls')),
          };
        });
    }"""
    expected = [
        {"label": "Merge", "placed": True, "ruled": False, "tabs": ["i-a", "i-b"]},
        {"label": "Close", "placed": True, "ruled": True, "tabs": ["i-c"]},
        {"label": None, "placed": True, "ruled": True, "tabs": ["i-d"]},
        {"label": "FYI", "placed": True, "ruled": True, "tabs": ["i-e", "i-f"]},
    ]
    assert page.evaluate(runs) == expected
    # The list says the group, so the open panel carries no stacked heading of it.
    assert page.evaluate(
        "() => getComputedStyle(document.getElementById('i-a'), '::before').content"
    ) in ("none", "normal")

    tabs = page.locator("#queue").get_by_role("tab")
    expect(tabs).to_have_count(6)
    # A row's summary shows under its name, so the name says it and the description
    # says only the group the row stands under.
    expect(tabs.nth(2)).to_have_accessible_name(re.compile(r" c summary$"))
    expect(tabs.nth(2)).to_have_accessible_description("Close group")
    expect(tabs.nth(3)).to_have_accessible_description("")
    tabs.nth(1).focus()
    page.keyboard.press("ArrowDown")
    expect(tabs.nth(2)).to_have_attribute("aria-selected", "true")
    expect(tabs.nth(2)).to_be_focused()

    revised = queue(["Merge", "Merge", "Merge", None, "FYI", "FYI"])
    wait_for_revision(page, stamp_page(serve.page_dir, revised, "Regroup")["revision"])
    expect(page.locator("#queue > .lf-tabstrip .lf-tab-group")).to_have_text(
        ["Merge", "FYI"]
    )
    expect(tabs.nth(2)).to_have_accessible_description("Merge group")
    # The revision takes the Close label from above the rows after it, and with the
    # list unscrolled nothing can absorb that, so they move straight up by its room,
    # as a reload would draw them.
    page.evaluate("() => window.lfShiftsJudged()")
    moves = consume_browser_errors(
        page, lambda problem: problem.code == "moved-without-input"
    )
    rises = {tuple(problem.values["by"]) for problem in moves}
    assert len(rises) == 1 and all(x == 0 > y for x, y in rises), shown(moves)

    # Below 41.5rem (a thin sidecar pane or phone), a side list keeps the panel full-width
    # under a 1-line queue bar and opens the same grouped vertical list as an anchored
    # overlay drawer.
    thin = open_page(
        browser,
        url,
        context=browser.new_context(viewport={"width": 603, "height": 800}),
    )
    bar = thin.locator("#queue > .lf-tabbar")
    toggle = bar.locator(".lf-tabbar-toggle")
    thin_strip = thin.locator("#queue > .lf-tabstrip")
    expect(bar).to_be_visible()
    expect(thin_strip).to_be_hidden()
    expect(toggle).to_have_attribute("aria-expanded", "false")
    expect(bar.locator(".lf-tabbar-group")).to_have_text("Merge")
    expect(bar.locator(".lf-tabbar-label")).to_have_text("Item a with a long name")
    expect(bar.locator(".lf-tabbar-count")).to_have_text("1 / 6")

    # Opening the drawer anchors the vertical grouped list under the bar and focuses
    # the open tab.
    toggle.click()
    expect(toggle).to_have_attribute("aria-expanded", "true")
    expect(thin_strip).to_be_visible()
    assert thin.evaluate(runs) == [
        {
            "label": "Merge",
            "placed": True,
            "ruled": False,
            "tabs": ["i-a", "i-b", "i-c"],
        },
        {"label": None, "placed": True, "ruled": True, "tabs": ["i-d"]},
        {"label": "FYI", "placed": True, "ruled": True, "tabs": ["i-e", "i-f"]},
    ]
    geometry = thin.evaluate("""() => {
      const bar = document.querySelector('#queue > .lf-tabbar').getBoundingClientRect();
      const strip = document.querySelector('#queue > .lf-tabstrip').getBoundingClientRect();
      const panel = document.querySelector('#queue > lf-tab:not([hidden])').getBoundingClientRect();
      return {bar, strip, panel};
    }""")
    assert geometry["panel"]["width"] == pytest.approx(geometry["bar"]["width"], abs=1)
    assert geometry["strip"]["top"] == pytest.approx(
        geometry["bar"]["bottom"] + 4, abs=1
    )
    assert geometry["strip"]["bottom"] <= 800

    thin_tabs = thin.locator("#queue").get_by_role("tab")
    expect(thin_tabs.first).to_be_focused()
    # Stepping with ArrowDown switches panels while keeping the drawer open.
    thin.keyboard.press("ArrowDown")
    expect(thin_tabs.nth(1)).to_have_attribute("aria-selected", "true")
    expect(thin_tabs.nth(1)).to_be_focused()
    expect(thin_strip).to_be_visible()
    # Pressing Enter on a tab picks it, closes the drawer, and returns focus to the bar toggle.
    thin.keyboard.press("Enter")
    expect(thin_strip).to_be_hidden()
    expect(toggle).to_be_focused()
    expect(bar.locator(".lf-tabbar-count")).to_have_text("2 / 6")

    # Escape closes an open drawer and restores focus to the toggle.
    toggle.click()
    expect(thin_strip).to_be_visible()
    thin.keyboard.press("Escape")
    expect(thin_strip).to_be_hidden()
    expect(toggle).to_be_focused()

    # Tab out of an open drawer closes it and moves focus to the next control after the invoker.
    toggle.click()
    expect(thin_strip).to_be_visible()
    expect(thin_tabs.nth(1)).to_be_focused()
    thin.keyboard.press("Tab")
    expect(thin_strip).to_be_hidden()
    expect(bar.get_by_role("button", name="Previous tab")).to_be_focused()

    # Clicking a tab picks it and closes the drawer; clicking the backdrop closes it too.
    toggle.click()
    thin_tabs.nth(4).click()
    expect(thin_strip).to_be_hidden()
    expect(bar.locator(".lf-tabbar-group")).to_have_text("FYI")
    expect(bar.locator(".lf-tabbar-count")).to_have_text("5 / 6")

    toggle.click()
    expect(thin_strip).to_be_visible()
    thin.mouse.click(550, 400)
    expect(thin_strip).to_be_hidden()

    # Bar prev/next steppers cycle items with wrap-around.
    bar.get_by_role("button", name="Next tab").click()
    expect(bar.locator(".lf-tabbar-count")).to_have_text("6 / 6")
    bar.get_by_role("button", name="Next tab").click()
    expect(bar.locator(".lf-tabbar-count")).to_have_text("1 / 6")
    bar.get_by_role("button", name="Previous tab").click()
    expect(bar.locator(".lf-tabbar-count")).to_have_text("6 / 6")

    # Widening back past 41.5rem closes an open popover drawer, hides the bar, and restores
    # a proportional side rail narrower than the 18rem cap at narrow desktop widths.
    toggle.click()
    expect(thin_strip).to_be_visible()
    resized(thin, 800, 800)
    expect(bar).to_be_hidden()
    expect(thin_strip).to_be_visible()
    thin.wait_for_function(
        "() => !document.querySelector('#queue > .lf-tabstrip').matches(':popover-open')"
    )
    narrow_desktop = thin.evaluate("""() => ({
      strip: document.querySelector('#queue > .lf-tabstrip').getBoundingClientRect().width,
      panel: document.querySelector('#queue > lf-tab:not([hidden])').getBoundingClientRect().width,
    })""")
    assert 190 <= narrow_desktop["strip"] < 230, narrow_desktop
    assert narrow_desktop["panel"] > 480, narrow_desktop


def test_side_views_keep_reading_place_across_workspace_round_trips(browser, serve):
    """Switching from a scrolled column view to a workspace view and back keeps the
    exact reading place with zero header-height drift."""
    paragraphs = "".join(
        f'<p id="p-{n}">Paragraph {n} with enough prose to keep reading down the column.</p>'
        for n in range(1, 50)
    )
    source = leaf_page(
        "Place round trip",
        "<header><h1>Release</h1><p>Status summary.</p></header>"
        '<lf-tabs id="views" list="side">'
        f'<lf-tab id="read-tab" label="Read"><article class="layout-column">'
        f"<h2>Read</h2>{paragraphs}</article></lf-tab>"
        '<lf-tab id="work-tab" label="Work"><div class="layout-workspace">'
        "<div><p>Workspace body.</p></div></div></lf-tab>"
        "</lf-tabs>",
        layout=None,
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 800)
    page.evaluate("scrollTo({top: 900, behavior: 'instant'})")
    scroll_settled(page)
    before = page.evaluate("Math.round(scrollY)")
    assert before == 900

    for _ in range(2):
        page.get_by_role("tab", name="Work").click()
        expect(page.locator("#work-tab")).to_be_visible()
        page.get_by_role("tab", name="Read").click()
        expect(page.locator("#read-tab")).to_be_visible()
        scroll_settled(page)
        after = page.evaluate("Math.round(scrollY)")
        assert after == pytest.approx(before, abs=2), (before, after)

    # When a view holder's tab strip is in flow (such as an unpinned strip or a custom
    # view widget), returning to a previously scrolled view while focus sits in the strip
    # must keep its restored reading place rather than scrolling back up to the focused tab.
    in_flow_paragraphs = "".join(
        f'<p id="ip-{n}">Paragraph {n} with enough prose to keep reading down the column.'
        + (' <a id="go-work" href="#work-tab">Jump to Work</a>' if n == 20 else "")
        + "</p>"
        for n in range(1, 50)
    )
    in_flow_source = leaf_page(
        "In-flow strip place",
        "<header><h1>Release</h1></header>"
        '<lf-tabs id="views" list="side">'
        f'<lf-tab id="read-tab" label="Read"><article class="layout-column">'
        f"<h2>Read</h2>{in_flow_paragraphs}</article></lf-tab>"
        '<lf-tab id="work-tab" label="Work"><div class="layout-column">'
        "<h2>Work</h2><p>Short view.</p></div></lf-tab>"
        "</lf-tabs>",
        layout=None,
        head="<style>#views > .lf-tabstrip { position: static; }</style>",
    )
    in_flow_page = open_page(browser, serve(in_flow_source))
    resized(in_flow_page, 1280, 300)
    in_flow_page.locator("#go-work").scroll_into_view_if_needed()
    scroll_settled(in_flow_page)
    saved_y = in_flow_page.evaluate("Math.round(scrollY)")
    assert saved_y >= 500, saved_y
    in_flow_page.locator("#go-work").click()
    expect(in_flow_page.locator("#work-tab")).to_be_visible()
    scroll_settled(in_flow_page)
    # Now at the top of Work with the in-flow strip visible, step back to Read by keyboard.
    work_tab = in_flow_page.get_by_role("tab", name="Work")
    work_tab.focus()
    expect(work_tab).to_be_focused()
    in_flow_page.keyboard.press("ArrowUp")
    expect(in_flow_page.locator("#read-tab")).to_be_visible()
    scroll_settled(in_flow_page)
    in_flow_after = in_flow_page.evaluate("Math.round(scrollY)")
    assert in_flow_after == pytest.approx(saved_y, abs=2), (saved_y, in_flow_after)
