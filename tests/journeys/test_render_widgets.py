"""Board, suggestion, question, and widget composition tests."""

import json
import re
from itertools import combinations, pairwise

import pytest
import turbohtml
from browser.widgets.test_playgrounds import _field_values
from click.testing import CliRunner
from in_page import focus, reading_regions, render_widgets
from interact_support import (
    _start,
    record_claim,
)
from playwright.sync_api import expect
from render_cases_interaction import (
    SUGGESTION_PAGE,
    live_url,
)
from render_cases_layout import (
    unfolded_button,
    with_one_question,
)
from render_cases_navigation import actions
from render_harness import (
    BOARD_PAGE,
    CutOff,
    allow_clipboard,
    copied_text,
    holding,
    leaf_page,
    open_page,
    opened_tab,
    resized,
    round_trip,
    scroll_settled,
    sending,
    stamp_page,
    told,
    undo,
    undo_offered,
    wait_for_revision,
    write,
)

from browser.widgets import PLAYGROUND_PAGE, expect_accept_all
from journeys import first_thread_head
from leaf.agents import delivery as delivery_model
from leaf.agents import thread as thread_model
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.records import transaction as transaction_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


MOTION_SAMPLE_CONTENT = """
<lf-code id="card-code"><pre><code class="language-python">print("retained")</code></pre></lf-code>
<pre id="card-tree">root/
└── retained.txt</pre>
<lf-sample id="card-sample" label="Current sample">
  <template id="card-sample-page" data-sample>
    <h2>Painted sample</h2>
    <lf-group id="sample-choice-ask" label="Choose a sample"><h3 id="sample-choice-ask-h">Choose a sample</h3>
      <lf-options id="sample-choice">
        <lf-option id="sample-alpha" label="Alpha"><strong>Alpha</strong></lf-option>
        <lf-option id="sample-beta" label="Beta"><strong>Beta</strong></lf-option>
      </lf-options>
    </lf-group>
    <lf-draft id="sample-draft"><pre>Original sample draft.</pre></lf-draft>
  </template>
</lf-sample>
"""


def test_a_side_list_is_a_queue_beside_the_item_it_opens(browser, serve):
    """`list="side"` stands a view holder's list beside its panels: a queue whose items open
    one at a time. Where the set holds both (`>= 41.5rem`), the list is a proportional
    column left of the open panel, walked down as well as across; below `41.5rem` it
    collapses into a 1-line queue bar over the full-width panel and opens the same
    vertical list as an overlay drawer. A row shows On Me's symbol beside its name
    while it waits on the user. A pick replaces that symbol with a check and puts the
    option's title under the summary. A tab's name is the words its row shows,
    and its description the state they leave out. The widget says whether its question
    is answered, so an undo puts On Me's symbol back in its own press, before the log
    admits it, and the agent settling the question keeps the check. Answering moves no
    row, and a panel bounds what it holds."""

    BOARD = (
        '<lf-board id="board">'
        + "".join(
            f'<lf-column id="col-{i}" label="Column {i}">'
            f'<lf-card id="card-{i}" label="Card {i}"><strong>Card {i}</strong> text</lf-card>'
            "</lf-column>"
            for i in range(6)
        )
        + "</lf-board>"
    )

    def ticket(key):
        return f"""
<lf-tab id="t-{key}" label="Ticket {key}" summary="sev {key} · suggested fix">
  <p id="p-{key}">What went wrong with {key}.</p>{BOARD if key == "a" else ""}
  <lf-group id="ask-{key}" label="What happens to {key}?"><h3 id="q-{key}">What happens to {key}?</h3>
    <lf-options id="o-{key}">
      <lf-option id="o-{key}-fix" label="Fix"><strong>Fix</strong> Ship the patch.</lf-option>
      <lf-option id="o-{key}-close" label="Close"><strong>Close</strong> Explain and close.</lf-option>
    </lf-options>
  </lf-group>
</lf-tab>"""

    source = leaf_page(
        "a queue",
        "<header><h1>Queue</h1></header>"
        '<lf-tabs id="queue" list="side">'
        + "".join(map(ticket, "abcdefgh"))
        + "</lf-tabs>",
        layout="workspace",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1200, 900)
    boxes = """() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const strip = r('#queue > .lf-tabstrip'), panel = r('#queue lf-tab:not([hidden])');
      return {stripRight: strip.right, stripTop: strip.top, stripBottom: strip.bottom,
              panelLeft: panel.left, panelTop: panel.top};
    }"""
    wide = page.evaluate(boxes)
    assert wide["stripRight"] <= wide["panelLeft"] + 1, wide
    bounds = page.evaluate("""() => ({
      board: document.querySelector('#board').getBoundingClientRect().right,
      panel: document.querySelector('#t-a').getBoundingClientRect().right})""")
    assert bounds["board"] <= bounds["panel"] + 1, bounds
    expect(page.locator("#queue > .lf-tabstrip .lf-tab-summary").first).to_have_text(
        "sev a · suggested fix"
    )

    tabs = page.get_by_role("tab")
    expect(tabs.first).to_have_accessible_name("Ticket a sev a · suggested fix")
    expect(tabs.first).to_have_text("Ticket asev a · suggested fix")
    expect(tabs.first).to_have_accessible_description("To answer")

    def row_heights():
        return tabs.evaluate_all(
            "rows => rows.map(row => row.getBoundingClientRect().height)"
        )

    heights = row_heights()
    tabs.first.focus()
    page.keyboard.press("ArrowDown")
    expect(tabs.nth(1)).to_have_attribute("aria-selected", "true")
    page.keyboard.press("ArrowUp")
    expect(tabs.first).to_have_attribute("aria-selected", "true")

    answer = tabs.first.locator(".lf-tab-answer")
    on_me = tabs.first.locator("[data-lf-icon=inbox]")
    expect(on_me).to_be_visible()
    expect(answer).to_have_text("")
    page.locator("#o-a-fix .lf-pick").click()
    told(page)
    expect(answer).to_be_visible()
    expect(answer).to_have_text("Fix")
    expect(tabs.first.locator("[data-lf-icon=check]")).to_be_visible()
    expect(tabs.first).to_have_accessible_name("Ticket a sev a · suggested fix Fix")
    expect(tabs.first).to_have_accessible_description("Answered")
    expect(tabs.nth(1)).to_have_accessible_description("To answer")
    assert row_heights() == heights
    page.keyboard.press("Tab")
    tabs.first.focus()
    clearance = tabs.first.evaluate("""tab => {
      const name = tab.querySelector('.lf-tab-name');
      const style = getComputedStyle(name);
      return {ringBottom: name.getBoundingClientRect().bottom
        + parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset),
        answerTop: tab.querySelector('.lf-tab-answer').getBoundingClientRect().top};
    }""")
    assert clearance["ringBottom"] <= clearance["answerTop"], clearance

    # The set moves elsewhere in the page and back, each move a mutation batch of its
    # own. A move keeps the set in the page, so it keeps its root (effect-widget.js,
    # "Lifecycle"); one taken out of the page past a microtask would draw anew.
    moved = page.locator("#queue").evaluate(
        """async queue => {
          const parent = queue.parentElement;
          const next = queue.nextSibling;
          const firstTab = queue.querySelector('[role=tab]');
          await new Promise(resolve => {
            const observer = new MutationObserver(() => {
              observer.disconnect(); resolve();
            });
            observer.observe(parent, {childList: true});
            parent.insertBefore(queue, next ? null : parent.firstChild);
          });
          parent.insertBefore(queue, next);
          return firstTab === queue.querySelector('[role=tab]');
        }"""
    )
    assert moved, "moving the view holder replaced its retained answer row"
    expect(answer).to_have_text("Fix")
    expect(tabs.first).to_have_accessible_description("Answered")

    undo_offered(page)
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.keyboard.press("ControlOrMeta+z")
    holding(page, held, 1, "the undo")
    expect(on_me).to_be_visible()
    expect(answer).to_have_text("")
    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect(on_me).to_be_visible()
    expect(answer).to_have_text("")
    expect(tabs.first).to_have_accessible_description("To answer")

    page.locator("#o-a-fix .lf-pick").click()
    round_trip(page)
    expect(answer).to_have_text("Fix")
    settled = source.replace(
        '<lf-options id="o-a">', '<lf-options id="o-a" settled>'
    ).replace(
        '<lf-option id="o-a-fix" label="Fix">',
        '<lf-option id="o-a-fix" label="Fix" selected>',
    )
    assert settled.count("settled") == 1 and settled.count(" selected>") == 1
    wait_for_revision(page, stamp_page(serve.page_dir, settled, "Settle a")["revision"])
    expect(page.locator("#o-a .lf-settled")).to_be_visible()
    expect(tabs.first.locator("[data-lf-icon=check]")).to_be_visible()
    expect(answer).to_be_visible()
    expect(answer).to_have_text("Fix")
    expect(tabs.first).to_have_accessible_description("Answered")

    # Below 41.5rem (including a phone), the list collapses into a 1-line queue bar over
    # the full-width item and opens its vertical list as an overlay drawer.
    resized(page, 390, 844)
    page.evaluate("scrollTo({top: 0, behavior: 'instant'})")
    narrow = page.evaluate("""() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const bar = r('#queue > .lf-tabbar');
      const panel = r('#queue lf-tab:not([hidden])');
      return {barBottom: bar.bottom, barWidth: bar.width,
              panelTop: panel.top, panelWidth: panel.width};
    }""")
    assert narrow["barBottom"] <= narrow["panelTop"] + 1, narrow
    assert narrow["panelWidth"] == pytest.approx(narrow["barWidth"], abs=1), narrow
    expect(page.locator("#queue > .lf-tabstrip")).to_be_hidden()

    # As a scrolling page's root set, a side list keeps the page's history but is a
    # box: nothing sticks, so a switch preserves the current page location.
    def long(key):
        return "".join(
            f"<p id='filler-{key}-{i}'>{'Background. ' * 40}</p>" for i in range(12)
        )

    column = leaf_page(
        "a long queue",
        "<header><h1>Queue</h1></header>"
        '<lf-tabs id="queue" list="side">'
        + "".join(ticket(k).replace("</lf-tab>", long(k) + "</lf-tab>") for k in "bc")
        + "</lf-tabs>",
    )
    page = open_page(browser, serve(column))
    resized(page, 1200, 900)
    # Scrolled past the header with the list still in sight, since a key at a tab
    # scrolled out of sight lets go of it (panel/page-keys/controller.js). Short of the
    # panel's top, so a switch that scrolled to the panel or the page's top would show.
    page.get_by_role("tab", name="Ticket b sev b · suggested fix", exact=True).focus()
    page.evaluate("""() => {
      const top = document.querySelector('#queue lf-tab:not([hidden])')
        .getBoundingClientRect().top;
      document.scrollingElement.scrollTop = Math.floor(top) - 12;
    }""")
    before = page.evaluate("document.scrollingElement.scrollTop")
    assert before > 0, before
    page.keyboard.press("ArrowDown")
    expect(
        page.get_by_role("tab", name="Ticket c sev c · suggested fix", exact=True)
    ).to_have_attribute("aria-selected", "true")
    rendered(page)
    assert page.evaluate("document.scrollingElement.scrollTop") == before


def test_an_ordinary_two_part_question_retains_document_flow(browser, serve):
    """A question in a document is prose and a control, not a workspace's region.

    The control is the same question as a full-height workspace's body, which hands its height to
    the answer."""
    source = leaf_page(
        "Session-store follow-ups",
        """<h1>Session-store follow-ups</h1>
<lf-group id="session-triage-decision" label="Which follow-ups should we keep?">
  <h2 id="session-triage-decision-h">Which follow-ups should we keep?</h2>
  <lf-options id="session-triage" multiple>
    <lf-option id="rolling-expiry">Rolling expiry</lf-option>
    <lf-option id="bounded-fallback">Bounded fallback</lf-option>
  </lf-options>
</lf-group>
""",
    )
    page = open_page(browser, serve(source))
    item = page.locator("#session-triage-decision")
    assert item.evaluate("node => getComputedStyle(node).display") == "block"
    assert (
        item.locator(":scope > h2").evaluate(
            "heading => getComputedStyle(heading).marginTop"
        )
        != "0px"
    )
    read = reading_regions.reading_of(item)
    assert (read["behavior"], read["scroller"]) == ("flow", "page"), read
    page.close()

    held = source.replace("<h1>Session-store follow-ups</h1>\n", "").replace(
        '<main class="layout-column">', '<main class="layout-workspace">'
    )
    page = open_page(browser, serve(held))
    resized(page, 1280, 720)
    expect(page.locator("#session-triage-decision")).to_have_css("display", "flex")
    page.close()

    # The workspace's full height reaches every question in it; a question held in a pane is
    # that pane's content, not the body, and keeps its document flow.
    in_pane = held.replace(
        '<lf-group id="session-triage-decision" label="Which follow-ups should we keep?">',
        '<lf-pane id="triage-pane" label="Triage"><div>\n<lf-group id="session-triage-decision" label="Which follow-ups should we keep?">',
    ).replace("</lf-group>\n", "</lf-group>\n</div></lf-pane>\n")
    page = open_page(browser, serve(in_pane))
    resized(page, 1280, 720)
    expect(page.locator("#session-triage-decision")).to_have_css("display", "block")


def test_pr_walkthrough_moves_from_semantic_call_to_exact_patch_comment(
    browser, serve, one_user
):
    """The specialized report's signature path reaches reviewable source evidence."""
    example = named_source("pr-walkthrough")
    page = open_page(browser, live_url(serve(example)), context=one_user)

    page.get_by_role("tab", name="CallDiff").click()
    call_diff = page.locator("#pr-call-diagram")
    expect(call_diff.locator(".lf-call-line")).to_have_count(30)
    location = call_diff.get_by_role("link", name="src/summary.rs:259").first
    expect(location).to_be_visible()
    # Source links keep the platform's separate-tab route for root and child calls.
    # The original tab must keep its semantic view until an ordinary activation.
    before = page.url
    destination = before.split("#")[0] + "#pr-exact-patch"
    for link in [call_diff.locator(".lf-call-root-location a").first, location]:
        tab = opened_tab(
            page, destination, lambda link=link: link.click(modifiers=["ControlOrMeta"])
        )
        expect(tab.locator("#pr-exact-patch")).to_be_visible()
        tab.close()
        expect(page).to_have_url(before)
        expect(page.get_by_role("tab", name="CallDiff")).to_have_attribute(
            "aria-selected", "true"
        )
    tab = opened_tab(page, destination, lambda: location.click(button="middle"))
    expect(tab.locator("#pr-exact-patch")).to_be_visible()
    tab.close()
    location.click()

    line = page.locator(
        '#pr-exact-patch [data-lf-datum=\'["src/summary.rs","new",259]\']'
    )
    # The URL names the line by its source key, so a reload or a copied URL reaches it.
    source_key = '["src/summary.rs","source","new",259]'.replace('"', "%22")
    expect(page).to_have_url(
        re.compile(re.escape(f"#pr-exact-patch:{source_key}") + "$")
    )
    expect(line).to_be_in_viewport()
    expect(page.locator(".lf-live")).to_have_text(
        "Opened src/summary.rs:259 in the exact patch"
    )

    expect(line).to_be_focused()
    page.keyboard.press("c")
    expect(page.locator(".lf-response-control")).to_be_focused()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Does this preserve sparse-checkout behavior?",
    )
    page.keyboard.press("ControlOrMeta+Enter")
    round_trip(page)
    expect(first_thread_head(page, serve.page_dir)).to_contain_text("src/summary.rs")
    comments = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment" and event.get("text")
    ]
    assert comments[-1]["anchor"]["datum"] == '["src/summary.rs","new",259]'


# The contents map as it stands, one entry per row in the outline's order, the start
# row's first: the row's label and the marker the map draws for it on its spine. The
# markers stand in a layer of their own, one per row in the same order, and a marker's
# ring is its `::before`. A label's `shown` is its opacity on screen, its own times its
# ancestors' within the map, since its layer fades as one, and 0 where it is hidden.
# `boxes` is the label's box and the marker's, each as x, y and height.
CONTENTS_MAP = """nav => {
  const markers = nav.querySelectorAll('.lf-toc-marker');
  return [...nav.querySelectorAll('.lf-toc-start, li')].map((row, index) => {
    const link = row.querySelector(':scope > a');
    const label = link.getBoundingClientRect();
    let shown = link.checkVisibility({visibilityProperty: true}) ? 1 : 0;
    for (let node = link; node !== nav; node = node.parentElement)
      shown *= Number(getComputedStyle(node).opacity);
    const marker = markers[index];
    const box = marker.getBoundingClientRect();
    const ring = getComputedStyle(marker, '::before');
    const shift = new DOMMatrixReadOnly(ring.transform);
    return {
      label: link.textContent.trim(),
      href: link.getAttribute('href'),
      current: link.getAttribute('aria-current') === 'location',
      ring: row.matches('.lf-toc-start, [data-lf-depth="0"]'),
      shown,
      boxes: [label.x, label.y, label.height, box.x, box.y, box.height],
      labelTop: label.top,
      labelBottom: label.bottom,
      labelCenter: label.top + parseFloat(getComputedStyle(link).lineHeight) / 2,
      content: ring.content,
      width: ring.width,
      height: ring.height,
      color: ring.backgroundColor,
      border: ring.borderTopColor,
      x: box.x + parseFloat(ring.left) + shift.m41 + parseFloat(ring.width) / 2,
      y: box.y + parseFloat(ring.top) + shift.m42 + parseFloat(ring.height) / 2,
    };
  });
}"""


def test_a_contents_spine_maps_the_document_until_the_user_enters_it(browser, serve):
    """A document's contents spine is a stable reading map rather than a compressed
    outline.

    Under a mouse in a reading column with room in the start gutter, the map fixes itself
    in the margin while the column keeps its wide-band placement. Each section's marker stands at its place
    on the document's scale, a moving lens shows the visible band, and late content growth
    redraws both. Labels reveal over the body without moving the map or changing the item
    under the pointer. Below the gutter threshold, the same links open through a native
    disclosure.

    Being fixed, the map stays still from the page's top to its end."""
    source = leaf_page(
        "contents map",
        """
<h1>Migration plan for the readers already in flight</h1>
<lf-toc id="contents"></lf-toc>
<style>
  html { scroll-behavior: smooth; }
  #capacity, #limits { margin-block: 0; }
</style>
<div id="orientation" style="height: 420px"></div>

<section><h2 id="prepare">Prepare the copy without moving the active readers</h2><p><button id="underlying">Take a snapshot.</button></p></section>
<div style="height: 90px"></div>
<section>
  <h3 id="capacity">Check capacity before opening the longer transfer window</h3>
  <h3 id="limits">Confirm the limits without moving the waiting readers</h3>
  <p>Leave room for both copies.</p>
</section>
<div id="late-content" style="height: 180px"></div>
<section><h2 id="move">Move each cohort while preserving its reading position</h2><p>Shift one cohort at a time.</p></section>
<div style="height: 640px"></div>
<section><h2 id="verify">Verify both readings before releasing the original copy</h2><p>Compare the totals.</p></section>
<div style="height: 500px"></div>
""",
        layout="column",
    )
    url = serve(with_one_question(source))
    page = open_page(browser, url)
    resized(page, 1400, 900)
    nav = page.get_by_role("navigation", name="On this page")
    toc = page.locator("#contents")
    # The labels stand in one layer, which the map fades as one.
    labels = nav.locator(".lf-toc-labels")
    start = nav.locator(".lf-toc-start a")
    prepare = nav.get_by_role("link", name="Prepare the copy", exact=False)
    capacity = nav.get_by_role("link", name="Check capacity", exact=False)
    verify = nav.get_by_role("link", name="Verify both readings", exact=False)
    page.mouse.move(1200, 700)
    # Every row says its own word as text, the start row included. Its word is not an
    # attribute the map draws with `content: attr()`, which leaves the link that names
    # the whole document saying nothing at all to any reading that asks a link what it
    # says — the accessible name it falls back to, a text dump, the widget's own outline.
    said = nav.locator("a").evaluate_all(
        "links => links.map(a => a.textContent.trim())"
    )
    assert said and all(said), f"a contents row carries no words: {said}"
    expect(start).to_have_text("Migration plan for the readers already in flight")
    expect(start).to_have_attribute("aria-current", "location")
    expect(nav.locator(".lf-toc-markers")).to_have_css("display", "block")
    expect(labels).to_have_css("opacity", "0")
    fade = labels.evaluate(
        "node => { const s = getComputedStyle(node); "
        "const at = s.transitionProperty.split(', ').indexOf('opacity'); "
        "return at < 0 ? null : s.transitionDuration.split(', ')[at]; }"
    )
    assert fade not in (None, "0s"), f"the labels show without a fade: {fade}"
    nav_box = nav.bounding_box()
    rows_box = nav.locator(".lf-toc-rows").bounding_box()
    toc_box = toc.bounding_box()
    assert nav_box is not None
    assert rows_box is not None
    assert toc_box is not None
    assert nav_box["x"] == pytest.approx(32, abs=1), nav_box
    assert nav_box["height"] >= 650, f"the reading map used only {nav_box['height']}px"
    padding = nav.evaluate(
        "node => parseFloat(getComputedStyle(node).paddingBlockStart)"
    )
    # The map stands fixed in the start gutter, and the column keeps its wide-band placement.
    placed = page.evaluate("""() => {
      const toc = document.getElementById('contents').getBoundingClientRect();
      const title = document.querySelector('main h1').getBoundingClientRect();
      const wide = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lf-wide'));
      return {tocWidth: toc.width, tocRight: toc.right, titleLeft: title.left,
              wideCentre: title.left + wide / 2, layout: innerWidth / 2};
    }""")
    assert placed["tocWidth"] <= 64, placed
    assert placed["tocRight"] <= placed["titleLeft"], placed
    assert placed["wideCentre"] == pytest.approx(placed["layout"], abs=1), placed
    assert nav_box["y"] == pytest.approx(toc_box["y"], abs=1)
    assert nav_box["y"] + nav_box["height"] == pytest.approx(
        toc_box["y"] + toc_box["height"], abs=1
    )
    assert rows_box["y"] == pytest.approx(nav_box["y"] + padding, abs=1)

    # At rest the map takes the pointer on its own box in the track alone, so the words
    # beside it stay the page's; once entered, the whole map keeps the pointer across
    # its labels and the padding over its first row.
    page.mouse.move(rows_box["x"] + 100, rows_box["y"] + 20)
    assert not toc.evaluate("node => node.matches(':hover')")
    page.mouse.move(rows_box["x"] + 2, rows_box["y"] + 20, steps=4)
    assert toc.evaluate("node => node.matches(':hover')")
    expect(labels).to_have_css("opacity", "1")
    page.mouse.move(nav_box["x"] + 100, rows_box["y"] - 8, steps=8)
    assert toc.evaluate("node => node.matches(':hover')")
    # Leaving the map returns it to its spine.
    page.mouse.move(1200, 700)
    expect(labels).to_have_css("opacity", "0")

    # At rest the map lays nothing over the body, whatever the window's width.
    resized(page, 1188, 900)
    underlying = page.locator("#underlying")
    underlying.evaluate(
        "node => node.addEventListener('pointerdown', "
        "() => { window.lfUnderlyingPressed = true; }, { once: true })"
    )
    underlying_box = underlying.bounding_box()
    assert underlying_box is not None
    underlying_point = {
        "x": underlying_box["x"] + 4,
        "y": underlying_box["y"] + underlying_box["height"] / 2,
    }
    assert page.evaluate(
        "point => document.elementFromPoint(point.x, point.y)?.closest('#underlying') !== null",
        underlying_point,
    ), "the contents map covered an authored control"
    page.mouse.click(underlying_point["x"], underlying_point["y"])
    assert page.evaluate("window.lfUnderlyingPressed") is True
    resized(page, 1400, 900)
    page.mouse.move(1200, 700)
    assert nav.bounding_box() == nav_box
    markers = nav.evaluate(CONTENTS_MAP)
    assert markers[0]["content"] == '""'
    assert [marker["width"] for marker in markers] == [
        "9px",
        "7px",
        "3px",
        "3px",
        "7px",
        "7px",
        "7px",
    ]
    assert all(marker["height"] == marker["width"] for marker in markers)
    assert markers[0]["color"] != "rgba(0, 0, 0, 0)"
    spine_center = nav.locator(".lf-toc-rows").evaluate(
        """rows => {
          const line = getComputedStyle(rows, '::before');
          return rows.getBoundingClientRect().x + parseFloat(line.left) +
            parseFloat(line.width) / 2;
        }"""
    )
    assert all(
        marker["x"] == pytest.approx(spine_center, abs=0.01) for marker in markers
    )
    assert markers[0]["color"] == markers[0]["border"]
    assert markers[1]["color"] != markers[1]["border"]
    assert all(
        marker["y"] == pytest.approx(marker["labelCenter"], abs=1) for marker in markers
    )
    assert markers[-1]["y"] > nav_box["y"] + nav_box["height"] * 0.68
    # The close rows sit at least one label apart; the long stretch before the last
    # section still reads at the document's scale.
    assert markers[5]["y"] - markers[4]["y"] > markers[3]["y"] - markers[2]["y"]

    # A section further down the document stands further down the map, and nearby
    # destinations bend together just enough for every label to remain distinct.
    assert all(left["y"] < right["y"] for left, right in pairwise(markers)), markers
    assert all(
        right["labelTop"] >= left["labelBottom"] - 1
        for left, right in pairwise(markers)
    ), f"the fitted contents labels overlap: {markers}"

    # The start row and top-level sections share one typographic edge. Depth changes
    # indentation, never the spine or the marker position.
    text_edge = (
        "node => node.getBoundingClientRect().x "
        "+ parseFloat(getComputedStyle(node).paddingLeft)"
    )
    assert abs(start.evaluate(text_edge) - prepare.evaluate(text_edge)) <= 1
    assert capacity.evaluate(text_edge) > prepare.evaluate(text_edge) + 7
    title_type = start.evaluate(
        "node => { const s = getComputedStyle(node); "
        "return {family: s.fontFamily, caps: s.fontVariantCaps}; }"
    )
    section_type = prepare.evaluate(
        "node => { const s = getComputedStyle(node); "
        "return {family: s.fontFamily, caps: s.fontVariantCaps}; }"
    )
    assert title_type == {**section_type, "caps": "normal"}
    expect(prepare).to_have_css("-webkit-line-clamp", "2")

    lens = nav.locator(".lf-toc-window")
    lens_before = lens.bounding_box()
    assert lens_before is not None
    assert lens_before["x"] + lens_before["width"] / 2 == pytest.approx(
        spine_center, abs=0.01
    )
    assert 14 <= lens_before["height"] < nav_box["height"]

    # A diagram render, image load, disclosure, or other late block can change the
    # document after upgrade. Growing one such block must move the later sections in
    # the map without changing the map's own box.
    move_before = markers[4]["y"]
    page.locator("#late-content").evaluate("node => { node.style.height = '580px'; }")
    page.wait_for_function(
        "before => ("
        + CONTENTS_MAP
        + ")(document.querySelector('#contents .lf-toc-nav'))"
        ".find(row => row.href === '#move').y > before + 20",
        arg=move_before,
    )
    assert nav.bounding_box() == nav_box
    resting_rows = [row["boxes"] for row in nav.evaluate(CONTENTS_MAP)]

    # The go-to menu reveals and addresses every label without moving it or focus into
    # the map.
    page.keyboard.press("g")
    link_hints = page.locator(
        '.lf-go-to-hints .lf-go-to-hint[data-lf-go-to-kind="Link"]'
    )
    expect(link_hints).to_have_count(nav.locator("a").count())
    expect(labels).to_have_css("opacity", "1")
    revealed = nav.evaluate(CONTENTS_MAP)
    assert all(row["shown"] == 1 for row in revealed), revealed
    assert [row["boxes"] for row in revealed] == resting_rows
    assert nav.evaluate("node => !node.contains(document.activeElement)")
    page.keyboard.press("Escape")
    expect(labels).to_have_css("opacity", "0")

    prepare.evaluate(
        "node => node.addEventListener('pointerdown', "
        "() => { window.lfTocPressed = true; }, { once: true })"
    )
    prepare_box = prepare.bounding_box()
    assert prepare_box is not None
    label_point = {"x": prepare_box["x"] + 100, "y": prepare_box["y"] + 4}
    # Entering at the spine reveals the labels, and the map keeps the pointer as it
    # moves on to one, an ordinary link: a press on its words follows it. There is no
    # discovery click or dwell time to learn.
    page.mouse.move(rows_box["x"] + 2, label_point["y"])
    page.mouse.move(label_point["x"], label_point["y"], steps=8)
    assert prepare.evaluate(
        "node => document.elementFromPoint("
        f"{label_point['x']}, {label_point['y']}) === node"
    ), "the label was visible but not the pointer target"
    page.mouse.click(label_point["x"], label_point["y"])
    expect(page).to_have_url(re.compile(r"#prepare$"))
    scroll_settled(page)
    assert page.evaluate("window.lfTocPressed") is True
    expect(prepare).to_have_attribute("aria-current", "location")
    # The travel stuck the track, so read the map where it now stands.
    resting = nav.evaluate(CONTENTS_MAP)
    active_marker = next(row for row in resting if row["href"] == "#prepare")
    assert active_marker["color"] == active_marker["border"]
    title_marker = resting[0]
    assert title_marker["color"] != title_marker["border"]
    resting_boxes = [row["boxes"] for row in resting]
    resting_marker_centers = [row["y"] for row in resting]
    prepare.hover()
    labels.evaluate(
        "node => Promise.all(node.getAnimations({subtree: true}).map(m => m.finished))"
    )
    current_hover_color = prepare.evaluate("node => getComputedStyle(node).color")
    capacity_box = capacity.bounding_box()
    assert capacity_box is not None
    page.mouse.move(capacity_box["x"] + 100, capacity_box["y"] + 4)
    expect(capacity).not_to_have_attribute("aria-current", "location")
    expect(capacity).to_have_css("color", current_hover_color)
    marker_alignment = nav.evaluate(CONTENTS_MAP)
    assert [item["boxes"] for item in marker_alignment] == resting_boxes
    assert sum(item["shown"] == 1 for item in marker_alignment) == len(marker_alignment)
    assert all(
        item["y"] == pytest.approx(item["labelCenter"], abs=2)
        for item in marker_alignment
    ), f"a contents marker parted from its label: {marker_alignment}"
    assert all(
        item["y"] == pytest.approx(resting, abs=1)
        for item, resting in zip(marker_alignment, resting_marker_centers, strict=True)
    ), f"hovering the contents map moved a marker: {marker_alignment}"

    # Being fixed, the map stays put from the page's top through its end, filling the
    # window less the 24px end gaps.
    page_end = page.evaluate(
        "() => document.scrollingElement.scrollHeight - innerHeight"
    )
    stuck = []
    for position in (0, 750, page_end):
        page.evaluate(
            "top => document.scrollingElement.scrollTo({top, behavior: 'instant'})",
            position,
        )
        scroll_settled(page)
        box = nav.bounding_box()
        assert box is not None
        assert box["y"] == pytest.approx(24, abs=1), box
        assert box["y"] + box["height"] == pytest.approx(900 - 24, abs=1), box
        stuck.append([box[key] for key in ("x", "y", "height")])
    assert stuck[0] == stuck[1] == stuck[2], stuck

    # A wheel over the map stays in the document's native scroll chain.
    page.evaluate("document.scrollingElement.scrollTo({top: 0, behavior: 'instant'})")
    page.mouse.move(toc_box["x"] + toc_box["width"] / 2, nav_box["y"] + 300)
    page.mouse.wheel(0, 260)
    page.wait_for_function("() => document.scrollingElement.scrollTop >= 250")
    page.mouse.wheel(0, 260)
    page.mouse.wheel(0, 260)
    page.wait_for_function("() => document.scrollingElement.scrollTop >= 750")

    # Map travel lands at the linked heading in one move.
    page.evaluate("document.scrollingElement.scrollTo({top: 0, behavior: 'instant'})")
    scroll_settled(page)
    verify_box = verify.bounding_box()
    assert verify_box is not None
    page.mouse.move(verify_box["x"] + 4, verify_box["y"] + 4)
    expect(labels).to_have_css("opacity", "1")
    page.evaluate(
        "window.landings = []; addEventListener('scroll', () => landings.push(scrollY))"
    )
    page.mouse.click(verify_box["x"] + 60, verify_box["y"] + verify_box["height"] / 2)
    expect(page).to_have_url(re.compile(r"#verify$"))
    scroll_settled(page)
    destination = page.evaluate("scrollY")
    assert destination > 0
    assert page.evaluate("landings") == [destination]

    # At the document's end the title has left the window, and the start row brings it
    # back into view.
    title = page.locator("main h1")
    assert title.evaluate("node => node.getBoundingClientRect().bottom") < 0
    start.scroll_into_view_if_needed()
    start_box = start.bounding_box()
    assert start_box is not None
    page.mouse.move(start_box["x"] + 4, start_box["y"] + 4)
    expect(labels).to_have_css("opacity", "1")
    page.mouse.click(start_box["x"] + 60, start_box["y"] + start_box["height"] / 2)
    scroll_settled(page)
    assert 0 <= title.evaluate("node => node.getBoundingClientRect().top") < 150

    page.evaluate("document.scrollingElement.scrollTo({top: 0, behavior: 'instant'})")
    prepare_box = prepare.bounding_box()
    assert prepare_box is not None
    page.mouse.move(prepare_box["x"] + 4, prepare_box["y"] + 4)
    expect(labels).to_have_css("opacity", "1")
    page.mouse.click(
        prepare_box["x"] + 60, prepare_box["y"] + prepare_box["height"] / 2
    )
    expect(page).to_have_url(re.compile(r"#prepare$"))
    expect(prepare).to_have_attribute("aria-current", "location")
    scroll_settled(page)
    after_navigation = nav.bounding_box()
    assert after_navigation is not None
    assert [after_navigation[key] for key in ("x", "y", "height")] == stuck[0], (
        "following a link moved the contents spine"
    )
    landing = page.locator("#prepare").evaluate(
        """target => ({
          top: target.getBoundingClientRect().top,
          clearance: parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop)
            + parseFloat(getComputedStyle(target).scrollMarginTop),
        })"""
    )
    assert landing["top"] == pytest.approx(landing["clearance"], abs=1), landing

    # A fragment leaves room for its focused title's ring. The lens maps the
    # reading band itself; bring the title to that edge to compare map coordinates.
    page.locator("#prepare").evaluate(
        """target => document.scrollingElement.scrollBy({
          top: target.getBoundingClientRect().top
            - parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop),
          behavior: 'instant',
        })"""
    )
    scroll_settled(page)
    current_alignment = prepare.evaluate(
        "node => ({label: node.getBoundingClientRect().top "
        "+ parseFloat(getComputedStyle(node).lineHeight) / 2, "
        "lens: node.closest('nav').querySelector('.lf-toc-window')"
        ".getBoundingClientRect().top})"
    )
    assert current_alignment["lens"] == pytest.approx(
        current_alignment["label"], abs=2
    ), f"the viewport lens parted from the current title: {current_alignment}"

    # The lens is the viewport's position, not a destination travelling toward it: the
    # scroll itself moves it, so the first frame after the scroll finds it beside the
    # title it scrolled to.
    lens_frame = verify.evaluate(
        """node => new Promise((resolve) => {
          document.querySelector('#verify')
            .scrollIntoView({block: 'start', behavior: 'instant'});
          requestAnimationFrame(() => resolve({
            lens: node.closest('nav').querySelector('.lf-toc-window')
              .getBoundingClientRect().top,
            label: node.getBoundingClientRect().top +
              parseFloat(getComputedStyle(node).lineHeight) / 2,
          }));
        })"""
    )
    assert lens_frame["lens"] == pytest.approx(lens_frame["label"], abs=2), lens_frame
    expect(verify).to_have_attribute("aria-current", "location")
    lens_after = lens.bounding_box()
    assert lens_after is not None
    assert lens_after["y"] > lens_before["y"] + nav_box["height"] * 0.08

    page.mouse.move(1200, 700)
    focus.release_focus(page)
    page.keyboard.press("Tab")
    expect(start).to_be_focused()
    expect(labels).to_have_css("opacity", "1")
    expect(start).to_have_css("outline-style", "solid")
    expect(start).to_have_css("outline-width", "2px")
    expect(start).to_have_css("outline-offset", "-2px")

    focus.release_focus(page)
    resized(page, 700, 900)
    toc.locator("summary").click()
    expect(labels).to_have_css("opacity", "1")
    expect(start).to_be_hidden()

    resized(page, 1400, 900)
    page.emulate_media(media="print")
    rendered(page)
    expect(labels).to_have_css("opacity", "1")
    expect(start).to_be_visible()

    page.emulate_media(media="screen", forced_colors="active")
    rendered(page)
    page.mouse.move(1200, 700)
    forced_colors = nav.evaluate(
        "node => { const rows = node.querySelector('.lf-toc-rows'); "
        "const lens = node.querySelector('.lf-toc-window'); "
        "return { spine: getComputedStyle(rows, '::before').backgroundColor, "
        "lens: getComputedStyle(lens).backgroundColor }; }"
    )
    forced_markers = nav.evaluate(CONTENTS_MAP)
    [current] = [item for item in forced_markers if item["current"]]
    canvas = page.locator("body").evaluate(
        "node => getComputedStyle(node).backgroundColor"
    )
    assert forced_colors["spine"] != canvas
    assert forced_colors["lens"] == current["color"]
    assert forced_colors["lens"] != forced_colors["spine"]
    inactive = [item for item in forced_markers if not item["current"]]
    rings = [item for item in inactive if item["ring"]]
    dots = [item for item in inactive if not item["ring"]]
    assert rings and dots
    assert all(item["color"] == canvas for item in rings)
    assert all(item["border"] == forced_colors["spine"] for item in rings), [
        item["border"] for item in rings
    ]
    assert all(item["color"] == forced_colors["spine"] for item in dots)

    page.emulate_media(media="screen", forced_colors="none", reduced_motion="reduce")
    rendered(page)
    prepare_box = prepare.bounding_box()
    assert prepare_box is not None
    page.mouse.move(prepare_box["x"] + 4, prepare_box["y"] + 4)
    expect(labels).to_have_css("opacity", "1")
    expect(labels).to_have_css("transition-duration", "0s")
    page.evaluate("document.scrollingElement.scrollTo({top: 1e6, behavior: 'instant'})")
    scroll_settled(page)
    start.scroll_into_view_if_needed()
    start_box = start.bounding_box()
    assert start_box is not None
    page.mouse.move(start_box["x"] + 4, start_box["y"] + 4)
    assert title.evaluate("node => node.getBoundingClientRect().bottom") < 0
    page.mouse.click(start_box["x"] + 60, start_box["y"] + start_box["height"] / 2)
    scroll_settled(page)
    assert 0 <= title.evaluate("node => node.getBoundingClientRect().top") < 150
    page.close()

    # The spine appears under a mouse alone, so a wide touch screen, where nothing
    # reaches into a spine by pointing, keeps the contents in flow as a disclosure.
    context = browser.new_context(
        viewport={"width": 1400, "height": 900}, has_touch=True
    )
    coarse = open_page(browser, url, context=context)
    expect(coarse.locator("#contents")).to_have_css("position", "static")
    expect(coarse.locator("#contents .lf-toc-markers")).to_be_hidden()
    expect(coarse.locator("#contents summary")).to_be_visible()
    coarse.locator("#contents summary").tap()
    expect(
        coarse.get_by_role("navigation", name="On this page").get_by_role(
            "link", name="Prepare the copy", exact=False
        )
    ).to_be_visible()


def test_built_code_comparison_drives_both_candidates(browser, serve):
    """Candidate measurements follow rendered readers through sizing and edits."""
    source = named_source("code-comparison")
    context = allow_clipboard(browser.new_context())
    page = open_page(browser, serve(source), context=context)
    playground = page.locator("#code-comparison-playground")
    candidate_a = page.locator('[data-candidate="A"]')
    candidate_b = page.locator('[data-candidate="B"]')

    expect(page.locator("lf-code .lf-code-source")).to_have_count(3)

    def measurements_match_readers():
        rendered(page)
        candidates = page.locator("#code-reader-comparison .code-candidate")
        expected = candidates.evaluate_all("""candidates => candidates.map(candidate => {
          const pre = candidate.querySelector("lf-code .lf-code-source");
          const height = Math.round(pre.getBoundingClientRect().height);
          return `${height}px tall · ${pre.scrollWidth}px source width`;
        })""")
        assert len(expected) == 2
        expect(candidates.locator(".code-measurement")).to_have_text(expected)

    measurements_match_readers()
    initial_viewport = page.viewport_size
    resized(page, 390, 844)
    measurements_match_readers()
    resized(page, initial_viewport["width"], initial_viewport["height"])
    measurements_match_readers()
    expect(playground.get_by_role("radio", name="A", exact=True)).to_be_checked()
    assert _field_values(playground)["width"] == 420
    expect(candidate_a.locator(".code-candidate-title")).to_have_text(
        "compact · scroll"
    )
    expect(candidate_b.locator(".code-candidate-title")).to_have_text(
        "comfortable · wrap"
    )
    expect(candidate_a).to_have_attribute("style", re.compile(r"width: 420px"))
    expect(candidate_b).to_have_attribute("style", re.compile(r"width: 420px"))
    before_a = candidate_a.locator(".code-measurement").inner_text()
    before_b = candidate_b.locator(".code-measurement").inner_text()
    assert before_a != before_b

    width = playground.locator('input[name="width"]')
    for _ in range(5):
        width.press("ArrowLeft")
    expect(candidate_a).to_have_attribute("style", re.compile(r"width: 320px"))
    expect(candidate_b).to_have_attribute("style", re.compile(r"width: 320px"))
    assert _field_values(playground)["width"] == 320

    page.get_by_role("button", name="Toggle A density").click()
    measurements_match_readers()
    expect(candidate_a.locator(".code-candidate-title")).to_have_text(
        "comfortable · scroll"
    )
    expect(candidate_b.locator(".code-candidate-title")).to_have_text(
        "comfortable · wrap"
    )
    page.get_by_role("button", name="Toggle B density").click()
    expect(candidate_b.locator(".code-candidate-title")).to_have_text("compact · wrap")
    page.get_by_role("button", name="Copy A to B").click()
    expect(candidate_a.locator(".code-candidate-title")).to_have_text(
        "comfortable · scroll"
    )
    expect(candidate_b.locator(".code-candidate-title")).to_have_text(
        "comfortable · scroll"
    )
    page.get_by_role("button", name="Toggle B density").click()
    page.get_by_role("button", name="Copy B to A").click()
    measurements_match_readers()
    expect(candidate_a.locator(".code-candidate-title")).to_have_text(
        "compact · scroll"
    )
    expect(candidate_b.locator(".code-candidate-title")).to_have_text(
        "compact · scroll"
    )

    playground.get_by_role("button", name="Reset").click()
    expect(candidate_a.locator(".code-candidate-title")).to_have_text(
        "compact · scroll"
    )
    expect(candidate_b.locator(".code-candidate-title")).to_have_text(
        "comfortable · wrap"
    )

    playground.get_by_role("radio", name="B", exact=True).click()
    instruction = page.locator("#code-comparison-instruction")
    expect(instruction).to_contain_text("comfortable reading density")
    expect(instruction).to_contain_text("wrap long lines")
    playground.get_by_role("button", name="Show instruction").click()
    copy = playground.get_by_role("button", name="Copy instruction")
    assert copied_text(copy) == instruction.inner_text()
    with sending(page, "the code reader treatment"):
        playground.get_by_role("button", name="Apply treatment").click()
    action = next(
        event
        for event in reversed(events_model.read_events(serve.page_dir))
        if event.get("widget") == "code-comparison-playground"
    )
    assert action["detail"] == {
        "instruction": instruction.inner_text(),
        "changed": ["chosen"],
        "values": {
            "chosen": "B",
            "comparison": {
                "candidateA": {"density": "compact", "wrap": False},
                "candidateB": {"density": "comfortable", "wrap": True},
            },
            "width": 420,
        },
    }

    resized(page, 480, 760)
    assert page.evaluate("document.documentElement.scrollWidth") == 480
    expect(page.locator("#code-treatment")).to_have_css(
        "grid-template-columns", re.compile(r"\d+(?:\.\d+)?px")
    )
    resized(page, 1100, 320)
    expect(page.locator("#code-comparison-ask")).to_be_visible()


def test_a_decision_travels_between_tabs_and_the_log_has_the_last_word(browser, serve):
    """Two windows on one page are two views of one log, not two documents. A
    decision taken in either arrives in the other by the same replay that keeps a
    reload's drag, and the record it leaves in the margin has to arrive with it: the
    tab that receives one settles it without the click that settled the tab that sent
    it, and a row still offering the press is a window disagreeing with the log about
    what has already been decided. Where the two disagree, the later entry in the log
    is what both end on."""
    url = serve(SUGGESTION_PAGE)
    first = open_page(browser, url)
    second = open_page(browser, url)

    # A tab that did not click has only its own poll to learn from.
    first.locator(
        "[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=accept]"
    ).click()
    told(second)
    expect(second.locator("#sug-refill lf-old")).to_be_hidden()
    expect(second.locator("#sug-refill lf-new")).to_be_visible()
    # Nothing is left to decide. Replay replaces both offers with the existing Undo
    # action without adding a second status beside the settled content.
    row = second.locator("[data-lf-margin-for='sug-refill']")
    accepted = row.get_by_role("button", name=re.compile(r"^Undo accepting"))
    expect(accepted.locator(".lf-margin-entry-icon")).to_have_attribute(
        "data-lf-icon", "undo"
    )
    expect(row.locator(".lf-margin-receipt")).to_have_count(0)
    expect(accepted).to_be_enabled()
    # Its pair leaves; the surviving content and Undo carry the settled state.
    rejected = second.locator(
        "[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=reject]"
    )
    expect(rejected).to_be_hidden()
    expect_accept_all(second, 2)

    # Now the race the controls make possible: a window cut off from the log still
    # shows both buttons, so the user can decide the other way there. Two
    # decisions on one change, and the log's order — not either tab's belief —
    # settles it for both once the cut-off one catches up.
    third = open_page(browser, url)
    cut = CutOff().hold(third)
    first.locator(
        "[data-lf-margin-for='sug-thistle'] [data-lf-margin-entry-key=accept]"
    ).click()
    # In the log before the reject is clicked, so which one is later is this test's
    # to decide rather than the network's.
    told(second)
    expect_accept_all(second, 1)
    unfolded_button(
        third.locator(
            "[data-lf-margin-for='sug-thistle'] [data-lf-margin-entry-key=reject]"
        )
    ).click()
    cut.restore()
    # The reject went out over a live channel, so every tab has to read it back —
    # the cut-off one included, which is where it stops being its own local click.
    for tab in (first, second, third):
        told(tab)
        expect(tab.locator("#sug-thistle lf-new")).to_be_hidden()


@pytest.mark.parametrize("webkit", [False, True], ids=["chromium", "webkit"])
def test_a_narrow_rename_header_reserves_basenames_before_folders(
    request, serve, webkit
):
    """A rename shares its available width before either path elides a basename."""
    previous = "legacy/worktrunk/skills/worktrunk/reference/original.py"
    path = "plugins/worktrunk/skills/worktrunk/reference/config.py"
    url = serve(
        leaf_page(
            "Rename allocation",
            '<h1 id="title">Review</h1><lf-diff id="patch" source="patch-data">'
            "</lf-diff>",
            layout=None,
        ),
        packages=("diff",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        f"diff --git a/{previous} b/{path}\nsimilarity index 50%\n"
        f"rename from {previous}\nrename to {path}\n--- a/{previous}\n+++ b/{path}\n"
        "@@ -1 +1 @@\n-old()\n+new()\n",
    )
    browser = request.getfixturevalue("iphone" if webkit else "browser")
    page = open_page(None, url, context=browser) if webkit else open_page(browser, url)
    head = page.locator("#patch .lf-diff-head")
    file = page.locator("#patch .lf-diff-file")
    identity = file.get_attribute("data-lf-datum")
    reading = """head => {
      const width = node => {
        const range = new Range(); range.selectNodeContents(node);
        return range.getBoundingClientRect().width;
      };
      const path = head.querySelector('.lf-diff-path');
      return {
        path: path.getBoundingClientRect().width,
        bases: [...path.querySelectorAll('.lf-diff-base')].map(base => ({
          text: base.textContent, natural: width(base), allocated: base.getBoundingClientRect().width,
          box: base.getBoundingClientRect().toJSON(),
        })),
        directories: [...path.querySelectorAll('.lf-diff-dir')].map(dir => ({
          allocated: dir.getBoundingClientRect().width,
        })),
        arrow: path.querySelector('.lf-diff-arrow').getBoundingClientRect().toJSON(),
        arrowMargins: parseFloat(getComputedStyle(path.querySelector('.lf-diff-arrow')).marginLeft)
          + parseFloat(getComputedStyle(path.querySelector('.lf-diff-arrow')).marginRight),
        actions: head.closest('.lf-diff-file').querySelector('.lf-diff-file-actions').children.length,
      };
    }"""
    for width in (280, 390, 470, 800, 1400, 280):
        resized(page, width, 900)
        rendered(page)
        result = head.evaluate(reading)
        assert result["actions"] == 1, result
        assert [base["text"] for base in result["bases"]] == [
            "original.py",
            "config.py",
        ]
        names_fit = (
            sum(base["natural"] for base in result["bases"])
            + result["arrow"]["width"]
            + result["arrowMargins"]
            <= result["path"]
        )
        if names_fit:
            assert all(
                base["allocated"] >= base["natural"] - 0.5 for base in result["bases"]
            ), result
        else:
            assert all(base["allocated"] > 0 for base in result["bases"]), result
            assert all(
                directory["allocated"] == 0 for directory in result["directories"]
            ), result
        assert result["arrow"]["left"] > result["bases"][0]["box"]["right"], result
        assert result["bases"][1]["box"]["left"] > result["arrow"]["right"], result
        assert file.get_attribute("data-lf-datum") == identity
        assert "legacy/" in head.aria_snapshot() and "plugins/" in head.aria_snapshot()
    page.get_by_role("button", name=f"Comment on {path}", exact=True).click()
    expect(page.locator("#lf-anchored-comment-box-quote")).to_contain_text(path)
    expect(page.locator(".lf-response-control")).to_be_focused()
    page.keyboard.press("Escape")


@pytest.mark.parametrize("destination", ["call", "patch"])
def test_focus_reactions_keep_a_projected_data_target(browser, serve, destination):
    """Light-DOM data and its shadow-DOM destination keep exact identity."""
    example = named_source("pr-walkthrough")
    page = open_page(browser, live_url(serve(example)))
    page.get_by_role("tab", name="CallDiff").click()
    location = (
        page.locator("#pr-call-diagram")
        .get_by_role("link", name="src/summary.rs:259")
        .first
    )
    # Reach the real link through the browser's tab order. The source case reads
    # keyboard focus inside a generated datum, rather than focusing the datum directly.
    for _ in range(40):
        page.keyboard.press("Tab")
        if location.evaluate("node => node.matches(':focus')"):
            break
    expect(location).to_be_focused()
    assert location.evaluate("node => node.matches(':focus-visible')")
    target = location.locator("xpath=ancestor::*[@data-lf-datum][1]")
    if destination == "patch":
        page.keyboard.press("Enter")
        target = page.locator(
            '#pr-exact-patch [data-lf-datum=\'["src/summary.rs","new",259]\']'
        )
        expect(target).to_be_focused()
        expect(page.locator(".lf-live")).to_have_text(
            "Opened src/summary.rs:259 in the exact patch"
        )
        expect(target).to_be_in_viewport()
    datum = target.get_attribute("data-lf-datum")
    owner = target.evaluate("node => node.closest('lf-diff, lf-call-diff').id")
    value = target.get_attribute("data-lf-value")
    assert datum and owner and value
    page.keyboard.press("e")
    expect(
        page.locator('[data-lf-margin-entry-owner="responses"]:visible')
    ).not_to_have_count(0)
    page.keyboard.press("1")
    round_trip(page)
    reaction = next(
        event
        for event in reversed(events_model.read_events(serve.page_dir))
        if event["kind"] == "comment" and event.get("emoji")
    )
    assert reaction["anchor"]["element"] == owner
    assert reaction["anchor"]["datum"] == datum
    assert reaction["anchor"]["value"] == value


def test_a_playground_preset_reset_copy_and_narrow_layout_share_the_same_state(
    browser, serve
):
    context = allow_clipboard(browser.new_context())
    page = open_page(browser, serve(PLAYGROUND_PAGE), context=context)
    playground = page.locator("#card-playground")
    expect(playground.get_by_role("button", name="Dense")).to_be_visible()
    expect(playground.get_by_role("region", name="Controls")).to_be_visible()

    playground.get_by_role("button", name="Dense").click()
    expect(playground.get_by_role("button", name="Dense")).to_have_attribute(
        "aria-pressed", "true"
    )
    assert _field_values(playground) == {
        "accent": "#4f766f",
        "compact": True,
        "radius": 4,
        "title": "Field note",
        "tone": "bold",
    }
    playground.get_by_role("slider", name="Corner radius").press("ArrowRight")
    expect(playground.get_by_role("button", name="Dense")).to_have_attribute(
        "aria-pressed", "false"
    )
    playground.get_by_role("button", name="Dense").click()
    # Copy is the code block's control, in the head of the popover the instruction
    # opens in.
    pane = playground.locator(".lf-playground-actions")
    copy = pane.get_by_role("button", name="Copy instruction")
    pane.scroll_into_view_if_needed()
    pane.get_by_role("button", name="Show instruction").click()
    pane.hover()
    assert copied_text(copy) == (
        "Use a 4px radius, compact spacing set to true, a bold tone, #4f766f accents, "
        "and the title Field note."
    )
    page.keyboard.press("Escape")

    playground.get_by_role("button", name="Reset").click()
    assert _field_values(playground)["radius"] == 12
    pane.get_by_role("button", name="Show instruction").press("Enter")
    page.keyboard.press("Tab")
    expect(copy).to_be_focused()
    assert "12px radius" in copied_text(copy, lambda: copy.press("Enter"))
    resized(page, 420, 760)
    assert page.evaluate("document.documentElement.scrollWidth") == 420
    aside_box = playground.locator(".lf-playground-controls > aside").bounding_box()
    card_box = playground.locator("#playground-card").bounding_box()
    assert aside_box["y"] + aside_box["height"] <= card_box["y"] + 1


def test_notification_configuration_becomes_a_commentable_local_artifact(
    browser, serve
):
    """The example's instruction is a complete task through Leaf's existing loop.

    A playground action enters the ordinary event log, pickup and a work claim use the
    same delivery projection as an agent in a harness, and the agent writes a real local file.
    The page exposes that file through data, then a user comment changes the file and
    remains anchored on the revised result.
    """
    source_path = named_source("notification-playground")
    source = source_path.read_text(encoding="utf-8")
    page = open_page(browser, live_url(serve(source_path)))
    playground = page.locator("#notification-playground")

    playground.get_by_role("button", name="Needs attention").click()
    playground.get_by_role("radio", name="Status strip", exact=True).click()
    page.locator('input[name="title"]').fill("Checkout needs attention")
    expect(playground).to_have_attribute("data-lf-playground-field-tone", "urgent")
    expect(playground).to_have_attribute("data-lf-playground-field-compact", "true")
    expect(playground).to_have_attribute(
        "data-lf-playground-field-format", "status strip"
    )
    expect(
        page.locator(".notification-demo-card-banner").first
    ).to_have_accessible_name("Checkout needs attention")
    expect(
        page.locator(".notification-demo-card-status-strip").first
    ).to_have_accessible_name("Checkout needs attention")
    with sending(page, "the notification configuration"):
        playground.get_by_role("button", name="Create notification").click()
    # The control says the configuration is sent, and offers to withdraw it.
    expect(playground.get_by_role("button", name="Undo choice")).to_be_enabled()
    action = next(
        event
        for event in reversed(events_model.read_events(serve.page_dir))
        if event.get("widget") == "notification-playground"
    )
    assert action["detail"]["values"] == {
        "accent": "#b6533c",
        "compact": True,
        "events": 4,
        "format": "status strip",
        "radius": 10,
        "show-owner": True,
        "title": "Checkout needs attention",
        "tone": "urgent",
    }
    assert action["detail"]["instruction"] == (
        "Build the status strip deployment notification as deployment-notification.html. "
        "Use urgent styling, 10px corners, #b6533c accents, compact spacing set to true, "
        "owner visibility set to true, and title it Checkout needs attention. Test it in "
        "a browser with 4 releases at once, then show me the source here."
    )

    logged_action = next(
        event
        for event in events_model.read_events(serve.page_dir)
        if event["id"] == action["id"]
    )
    with transaction_model.PageTransaction(serve.page_dir) as transaction:
        delivery_model.record_pickup(
            transaction,
            [logged_action],
            session="notification-agent",
            turn="create-artifact",
        )
    record_claim(serve.page_dir, id="notification-agent", turn="create-artifact")
    with (
        transaction_model.PageTransaction(serve.page_dir) as ack_page,
        delivery_model.receive_batch(
            ack_page,
            {"events": [{"seq": logged_action["seq"], "id": logged_action["id"]}]},
            session_id="notification-agent",
        ),
    ):
        pass
    started = _start(
        serve.page_dir, logged_action["id"], "creating deployment-notification.html"
    )
    assert started.exit_code == 0, started.output
    told(page)
    # The workspace leaves no rail, so the playground's activity row, a status-only
    # row, is withheld rather than pinned over the configuration; the Leaf icon
    # says what the agent is doing.
    leaf = page.locator(".lf-fp-leaf")
    creating = re.compile("creating deployment-notification")
    expect(leaf).to_have_attribute("aria-label", creating)

    artifact = serve.page_dir / "deployment-notification.html"
    first_artifact = """<!doctype html>
<html lang="en">
<title>Checkout needs attention</title>
<style>
body { font-family: system-ui, sans-serif; }
.notification { border-top: 5px solid #b6533c; border-radius: 10px; padding: 8px 12px; }
</style>
<article class="notification">
  <h1>Checkout needs attention</h1>
  <p>Version 2.8.0 changed the checkout service. Review the deployment run and current service health.</p>
  <p><strong>Owner:</strong> Payments platform</p>
</article>
</html>
"""
    artifact.write_text(first_artifact, encoding="utf-8")
    # The result is a document: the configuration folds away above the artifact, so
    # the page leaves the workspace Layout. Select the authored identities rather
    # than copying their class lists and source whitespace into this revision writer.
    result = turbohtml.parse(source)
    for control in result.select("#notification-playground [name]"):
        value = action["detail"]["values"][control.attrs["name"]]
        kind = control.attrs.get("type")
        if kind in ("radio", "checkbox"):
            if value is True or value == control.attrs.get("value"):
                control.attrs["checked"] = ""
            else:
                control.attrs.pop("checked", None)
        else:
            control.attrs["value"] = str(value)
    workspace = result.select_one("#notification-workspace")
    assert workspace is not None
    workspace.attrs["class"] = "layout-column"
    artifact_section = result.select_one("#notification-artifact")
    configuration = turbohtml.E(
        "details",
        {"id": "notification-configuration", "open": ""},
        turbohtml.E("summary", "Original configuration"),
    )
    select_one_result = result.select_one("#notification-ask")
    assert select_one_result is not None
    select_one_result.wrap(configuration)
    configuration.insert_before(turbohtml.E("h1", "Review the deployment notification"))
    assert artifact_section is not None
    artifact_section.attrs.pop("hidden")
    select_one_result_2 = artifact_section.select_one("#notification-artifact-source")
    assert select_one_result_2 is not None
    select_one_result_2.attrs["label"] = "deployment-notification.html"
    workspace.append(artifact_section)
    result_source = result.serialize()
    assert "notification-configuration" in result_source
    assert "layout-workspace" not in result_source
    assert 'notification-artifact" hidden' not in result_source
    page_data_model.cmd_data_set(
        serve.page_dir,
        "notification-artifact",
        artifact.read_text(encoding="utf-8"),
    )
    first_result = stamp_page(
        serve.page_dir,
        result_source,
        "Created deployment-notification.html",
    )
    wait_for_revision(page, first_result["revision"])
    # A revision alone leaves the configuration owed; the agent settles it by name.
    expect(leaf).to_have_attribute("aria-label", creating)
    settled = CliRunner().invoke(
        cli_model.cli,
        ["task", "status", str(serve.page_dir), logged_action["id"], "done"],
    )
    assert settled.exit_code == 0, settled.output
    told(page)

    source_widget = page.locator("#notification-artifact-source")
    expect(source_widget).to_be_visible()
    assert source_widget.evaluate("source => source.closest('lf-playground') === null")
    expect(source_widget.locator("code")).to_contain_text(
        "<title>Checkout needs attention</title>"
    )
    expect(leaf).not_to_have_attribute("aria-label", creating)

    configuration = page.locator("#notification-configuration")
    expect(configuration).to_have_attribute("open", "")
    expect(configuration.locator('input[name="title"]')).to_have_value(
        "Checkout needs attention"
    )
    configuration.locator(":scope > summary").click()
    expect(configuration).not_to_have_attribute("open", "")
    configuration.locator(":scope > summary").click()
    receipt_copy = page.locator(
        ".notification-demo-card-banner .notification-demo-detail"
    ).first
    expect(receipt_copy).to_be_visible()
    # The preview is its own scroller while the workspace fills the window, and a
    # user selects the receipt where that pane shows it.
    receipt_copy.scroll_into_view_if_needed()
    receipt_copy.select_text()
    page.keyboard.press("c")
    expect(page.locator(".lf-response-control")).to_be_visible()
    page.locator(".lf-response-control").click()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Add a link to the deployment run without changing this receipt copy.",
    )
    page.keyboard.press("ControlOrMeta+Enter")
    round_trip(page)
    comment = next(
        event
        for event in reversed(events_model.read_events(serve.page_dir))
        if event["kind"] == "comment"
    )
    # The receipt stands in a card the page's script drew, which carries an id.
    assert comment["anchor"]["element"] == "format-banner-1"
    assert comment["anchor"]["quote"] == ("Version 2.8.0 passed all 18 release checks.")
    logged_comment = next(
        event
        for event in events_model.read_events(serve.page_dir)
        if event["id"] == comment["id"]
    )

    with transaction_model.PageTransaction(serve.page_dir) as transaction:
        delivery_model.record_pickup(
            transaction,
            [logged_comment],
            session="notification-agent",
            turn="refine-artifact",
        )
    with (
        transaction_model.PageTransaction(serve.page_dir) as ack_page,
        delivery_model.receive_batch(
            ack_page,
            {"events": [{"seq": logged_comment["seq"], "id": logged_comment["id"]}]},
            session_id="notification-agent",
        ),
    ):
        pass
    second_artifact = first_artifact.replace(
        "</article>",
        '  <footer><a href="/deployments/2.8.0">Open deployment run</a></footer>\n'
        "</article>",
    )
    artifact.write_text(second_artifact, encoding="utf-8")
    page_data_model.cmd_data_set(
        serve.page_dir,
        "notification-artifact",
        artifact.read_text(encoding="utf-8"),
    )
    refined_source = result_source.replace(
        "<h1>Review the deployment notification</h1>",
        "<h1>Deployment notification revised</h1>",
    )
    thread_model.post_reply(
        serve.page_dir,
        {"responds": comment["id"]},
        "Added the deployment-run link to the artifact.",
    )
    refined = stamp_page(
        serve.page_dir,
        refined_source,
        "Added the deployment-run link",
    )
    wait_for_revision(page, refined["revision"])

    expect(page.locator("#notification-artifact-source code")).to_contain_text(
        '<a href="/deployments/2.8.0">Open deployment run</a>'
    )
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) > 0")
    marked = page.evaluate(
        "() => [...CSS.highlights.get('lf-mark')].map(range => range.toString()).join('')"
    )
    assert " ".join(marked.split()) == ("Version 2.8.0 passed all 18 release checks.")
    assert artifact.read_text(encoding="utf-8") == second_artifact


def test_planet_explorer_counts_what_a_press_leaves_and_a_comment_names_it(
    browser, serve
):
    """A bar and a value count what pressing them leaves, by keyboard and by pointer. An
    empty result offers the least change that finds a planet. A comment on the planets
    showing names the filters that leave them, its card opens over the chart, clear of the
    filters, and its thread brings them back."""
    url = serve(named_source("data-explorer"))
    page = open_page(browser, url)
    explorer = page.locator("#planets")
    showing = explorer.locator(".count strong")
    chips = explorer.get_by_role("list", name="Filters that are on")

    # By keyboard: each range opens on Earth's own bar.
    for field, steps in (("Size", 1), ("Sunlight", 3)):
        explorer.get_by_role("listbox", name=field).focus()
        for _ in range(steps):
            page.keyboard.press("Shift+ArrowLeft")
    expect(showing).to_have_text("12")
    expect(chips).to_contain_text("0.8–1.25 × Earth")
    expect(chips).to_contain_text("0.25–1.6 × Earth’s")

    distance = explorer.get_by_role("listbox", name="Distance")
    nearest = distance.get_by_role(
        "option", name=re.compile(r"[1-9]\d* planets?$")
    ).first
    label = nearest.get_attribute("aria-label") or ""
    left = label.split(", ")[-1].split()[0]
    nearest.click()
    expect(showing).to_have_text(left)
    nearest.click()
    expect(showing).to_have_text("12")

    orange = explorer.get_by_role("button", name=re.compile("^Orange"))
    left = orange.locator(".n").inner_text()
    orange.click()
    expect(showing).to_have_text(left)
    orange.click()

    explorer.get_by_role("button", name="Ask the agent about these 12").click()
    box = page.locator(".lf-anchored-comment-box-draft leaf-text")
    expect(box).to_be_focused()
    write(box, "Which of these could we look at from the ground?")
    with sending(page, "the comment on the planets showing"):
        box.press("ControlOrMeta+Enter")
    asked = next(
        event
        for event in reversed(events_model.read_events(serve.page_dir))
        if event["kind"] == "comment"
    )
    assert asked["anchor"]["element"] == "planets"
    assert asked["anchor"]["datum"] == "size=0.8..1.25&light=0.25..1.6"
    expect(page.locator(".lf-margin-preview")).to_have_attribute(
        "data-lf-thread-placement", "above"
    )

    # Nothing like Earth is known at a star like the Sun; a few a little larger are.
    explorer.get_by_role("button", name=re.compile("^Like the Sun")).click()
    expect(showing).to_have_text("0")
    explorer.get_by_role("button", name="Size 0.8–2 × Earth").click()
    expect(showing).to_have_text("3")
    expect(explorer.get_by_role("rowheader", name="Kepler-452 b")).to_be_visible()
    explorer.get_by_role("button", name="Clear all").click()
    expect(showing).to_have_text("5,840")

    # A reload keeps the filters, whatever the name typed holds.
    name = explorer.get_by_role("searchbox", name="Name")
    name.fill("b & size=c")
    expect(showing).to_have_text("0")
    page.reload()
    wait_until_ready(page)
    expect(name).to_have_value("b & size=c")

    page.goto(f"{live_url(url)}&thread={asked['id']}")
    wait_until_ready(page)
    expect(showing).to_have_text("12")


def test_planet_explorer_draws_what_a_revision_sets(browser, serve):
    """A revision colors, names, enlarges and filters the planets in the open window. The
    reader's own filters stand until one changes `filters`, and what they set after it
    outlasts a reload."""
    source = named_source("data-explorer")
    page = open_page(browser, live_url(serve(source)))
    explorer = page.locator("#planets")
    showing = explorer.locator(".count strong")
    names = explorer.locator(".plot text")

    def revise(attributes):
        markup = source.read_text(encoding="utf-8").replace(
            'source="planets"', f'source="planets" {attributes}'
        )
        stamped = stamp_page(serve.page_dir, markup, f"Set {attributes}")
        wait_for_revision(page, stamped["revision"])

    # Each color drawn on the chart: how many dots have it, and their width.
    def dots():
        drawn = explorer.locator(".plot path[class^=star]").evaluate_all(
            """paths => paths.map(path => {
              const { stroke, strokeWidth } = getComputedStyle(path);
              const count = path.getAttribute('d').split('h0').length - 1;
              return [stroke, [count, parseFloat(strokeWidth)]];
            })"""
        )
        return dict(drawn)

    explorer.get_by_role("button", name=re.compile("^Red")).click()
    expect(showing).to_have_text("570")
    [width] = {width for _, width in dots().values()}
    revise('color="how" dots="2" labels="size=0.8..1.25&amp;light=0.25..1.6"')
    expect(names).to_have_count(11)
    expect(showing).to_have_text("570")
    legend = explorer.locator(".facet-how .value").evaluate_all(
        """values => values.map(value => [
          getComputedStyle(value.querySelector('.dot')).backgroundColor,
          Number(value.querySelector('.n').textContent),
        ])"""
    )
    assert len(dict(legend)) == 5
    assert dots() == {color: [count, width * 2] for color, count in legend}

    # The twelfth goes round an orange star.
    explorer.get_by_role("button", name=re.compile("^Orange")).click()
    expect(names).to_have_count(12)
    # The words of each name, without the sky around them that keeps the dots clear.
    boxes = names.evaluate_all(
        """names => names.map(name => {
          const { x, y } = name.ownerSVGElement.getBoundingClientRect();
          const words = name.getBBox();
          return new DOMRect(x + words.x, y + words.y, words.width, words.height).toJSON();
        })"""
    )
    boxes.append(
        explorer.locator(".neighbour.earth").evaluate(
            "earth => earth.getBoundingClientRect().toJSON()"
        )
    )
    for one, other in combinations(boxes, 2):
        assert (
            one["right"] <= other["left"]
            or other["right"] <= one["left"]
            or one["bottom"] <= other["top"]
            or other["bottom"] <= one["top"]
        ), (one, other)

    revise('filters="distance=..50"')
    expect(showing).to_have_text("187")
    # The filter ends within a bar, which shows as part of it.
    bars = explorer.get_by_role("listbox", name="Distance").get_by_role("option")
    expect(bars.and_(page.locator("[aria-selected=true]"))).to_have_count(6)
    explorer.get_by_role("button", name=re.compile("^Distance up to 50")).click()
    expect(showing).to_have_text("5,840")
    page.reload()
    wait_until_ready(page)
    expect(showing).to_have_text("5,840")


def test_structured_data_explorer_keeps_one_aggregate_query_configuration(
    browser, serve
):
    source = named_source("release-query")
    context = allow_clipboard(browser.new_context())
    page = open_page(browser, serve(source), context=context)
    playground = page.locator("#release-query-playground")
    rows = page.locator(".query-row")

    expect(rows).to_have_count(2)
    assert rows.evaluate_all("els => els.map(el => el.dataset.filterId)") == [
        "filter-1",
        "filter-2",
    ]
    assert _field_values(playground)["limit"] == 4
    expect(rows.nth(0).get_by_label("Field")).to_have_value("region")
    expect(rows.nth(0).get_by_label("Operator")).to_have_value("is")
    expect(rows.nth(0).get_by_label("Value")).to_have_value("europe")
    expect(rows.nth(1).get_by_label("Field")).to_have_value("risk")
    expect(rows.nth(1).get_by_label("Operator")).to_have_value("above")
    expect(rows.nth(1).get_by_label("Value")).to_have_value("40")
    expect(page.locator(".query-result-count")).to_have_text("2 releases shown")
    # The stage is taller than the explorer's parts, which stand together at its top
    # rather than share out its spare height, and the filters stand apart rather than
    # share a border.
    parts = page.locator("lf-release-query-explorer").evaluate(
        """explorer => {
          const style = getComputedStyle(explorer);
          const tracks = style.gridTemplateRows.split(" ").map(parseFloat);
          const [first, second] = explorer.querySelectorAll(".query-row");
          return {
            used: tracks.reduce((sum, track) => sum + track, 0)
              + parseFloat(style.rowGap) * (tracks.length - 1),
            stage: explorer.clientHeight - parseFloat(style.paddingTop)
              - parseFloat(style.paddingBottom),
            between: second.getBoundingClientRect().top
              - first.getBoundingClientRect().bottom,
          };
        }"""
    )
    assert parts["used"] < parts["stage"] - 1
    assert parts["between"] > 0

    rows.nth(1).get_by_label("Value").fill("80")
    expect(page.locator(".query-result-count")).to_have_text("1 release shown")
    # Moving a sibling row must retain the native field, caret and edit history.
    editor = page.locator('input[name="filter-1-value"]')
    editor.focus()
    editor.press("End")
    editor.press_sequentially("x")
    editor.press("ArrowLeft")

    # Each row is a group named by its place, so its buttons say only what they do.
    def filter_row(place):
        return page.get_by_role("group", name=f"Filter {place}", exact=True)

    filter_row(2).get_by_role("button", name="Move up", exact=True).evaluate(
        "button => button.click()"
    )
    expect(filter_row(1)).to_have_attribute("data-filter-id", "filter-2")
    expect(editor).to_be_focused()
    assert editor.evaluate("input => input.selectionStart") == len("europe")
    editor.press("ControlOrMeta+z")
    expect(editor).to_have_value("europe")
    assert rows.evaluate_all("els => els.map(el => el.dataset.filterId)") == [
        "filter-2",
        "filter-1",
    ]
    # A move by key that takes its row to an end keeps focus on the pressed button,
    # which now says it has nothing to do, so the next Tab stays in the row.
    filter_row(2).get_by_role("button", name="Move up", exact=True).focus()
    page.keyboard.press("Enter")
    expect(filter_row(1)).to_have_attribute("data-filter-id", "filter-1")
    at_top = filter_row(1).get_by_role("button", name="Move up", exact=True)
    expect(at_top).to_be_focused()
    expect(at_top).to_have_attribute("aria-disabled", "true")
    page.keyboard.press("Tab")
    page.keyboard.press("Enter")
    expect(filter_row(2)).to_have_attribute("data-filter-id", "filter-1")
    expect(
        filter_row(2).get_by_role("button", name="Move down", exact=True)
    ).to_be_focused()
    page.get_by_role("button", name="Add filter").click()
    expect(rows).to_have_count(3)
    expect(rows.nth(2).get_by_label("Value")).to_be_focused()
    rows.nth(2).get_by_label("Value").fill("risk")
    expect(page.locator(".query-result-count")).to_have_text("1 release shown")
    filter_row(3).get_by_role("button", name="Remove", exact=True).click()
    expect(rows).to_have_count(2)

    playground.get_by_role("button", name="Up to 6 results").click()
    expect(playground.locator('input[name="limit"]')).to_have_value("6")
    playground.get_by_role("button", name="Up to 4 results").click()
    expect(playground.locator('input[name="limit"]')).to_have_value("4")
    instruction = page.locator("#release-query-instruction")
    expect(instruction).to_contain_text("risk above 80 and region is europe")
    playground.get_by_role("button", name="Show instruction").click()
    copy = playground.get_by_role("button", name="Copy instruction")
    assert copied_text(copy) == instruction.inner_text()

    page.reload()
    wait_until_ready(page)
    expect(rows).to_have_count(2)
    assert rows.evaluate_all("els => els.map(el => el.dataset.filterId)") == [
        "filter-2",
        "filter-1",
    ]
    expect(instruction).to_contain_text("risk above 80 and region is europe")
    playground.get_by_role("button", name="Reset").click()
    assert rows.evaluate_all("els => els.map(el => el.dataset.filterId)") == [
        "filter-1",
        "filter-2",
    ]
    expect(instruction).to_contain_text("region is europe and risk above 40")
    filter_row(2).get_by_role("button", name="Remove", exact=True).click()
    filter_row(1).get_by_role("button", name="Remove", exact=True).click()
    expect(rows).to_have_count(0)
    expect(instruction).to_contain_text("Apply no filters")
    expect(page.locator(".query-result-count")).to_have_text("4 releases shown")
    playground.get_by_role("button", name="Up to 6 results").click()
    expect(page.locator(".query-result-count")).to_have_text("6 releases shown")
    playground.get_by_role("button", name="Up to 4 results").click()
    expect(page.locator(".query-result-count")).to_have_text("4 releases shown")
    playground.get_by_role("button", name="Reset").click()
    rows.first.get_by_label("Value").fill("asia")
    expect(instruction).to_contain_text("region is asia and risk above 40")

    with sending(page, "the release query"):
        playground.get_by_role("button", name="Build query").click()
    action = next(
        event
        for event in reversed(events_model.read_events(serve.page_dir))
        if event.get("widget") == "release-query-playground"
    )
    assert action["detail"] == {
        "instruction": instruction.inner_text(),
        "changed": ["filters"],
        "values": {
            "filters": {
                "order": ["filter-1", "filter-2"],
                "rows": [
                    {
                        "field": "region",
                        "id": "filter-1",
                        "operator": "is",
                        "value": "asia",
                    },
                    {
                        "field": "risk",
                        "id": "filter-2",
                        "operator": "above",
                        "value": "40",
                    },
                ],
            },
            "limit": 4,
        },
    }
    page.reload()
    wait_until_ready(page)
    expect(rows.first.get_by_label("Value")).to_have_value("asia")
    expect(instruction).to_contain_text("region is asia and risk above 40")
    undo(page)
    expect(rows.first.get_by_label("Value")).to_have_value("asia")
    playground.get_by_role("button", name="Reset").click()
    expect(rows.first.get_by_label("Value")).to_have_value("europe")
    expect(instruction).to_contain_text("region is europe and risk above 40")
    resized(page, 480, 760)
    assert page.evaluate("document.documentElement.scrollWidth") == 480
    resized(page, 1100, 320)
    expect(page.locator("#release-query-ask")).to_be_visible()


def test_a_playground_dresses_each_sample_child_and_never_its_own_page(browser, serve):
    """A candidate that restyles a whole page lives in a sample's template and keys on
    that child's root. Each child the sample presents, the first and one a reset makes,
    wears the playground's values from its first paint, and the page around the
    playground keeps its own styling."""
    source = leaf_page(
        "sample playground",
        """
<h1>Tone playground</h1>
<p id="host-note">The page around the playground.</p>
<lf-group id="tone-ask" label="Which tone?">
  <h2 id="tone-ask-h">Which tone?</h2>
  <lf-playground id="tone-playground">
    <aside><fieldset id="tone"><legend>Tone</legend>
      <label id="tone-quiet"><input type="radio" name="tone" value="quiet" checked> Quiet</label>
      <label id="tone-loud"><input type="radio" name="tone" value="loud"> Loud</label>
    </fieldset></aside>
      <lf-sample id="tone-sample" label="tone sample">
        <template id="tone-page" data-sample>
          <style>:root[data-lf-playground-field-tone="loud"] p { color: rgb(200, 0, 0); }</style>
          <h1 id="child-title">Child page</h1>
          <p id="child-note">The page the candidate restyles.</p>
          <lf-draft id="child-draft"><pre>A draft the candidate restyles too.</pre></lf-draft>
        </template>
      </lf-sample>
    <lf-playground-output id="tone-instruction">Use the
      <output for="tone"></output> tone.</lf-playground-output>
  </lf-playground>
</lf-group>
""",
    )
    page = open_page(browser, serve(source))
    child = page.frame_locator("#tone-sample iframe")
    expect(child.locator(":root")).to_have_attribute(
        "data-lf-playground-field-tone", "quiet"
    )

    page.get_by_role("radio", name="Quiet", exact=True).press("ArrowRight")
    expect(child.locator(":root")).to_have_attribute(
        "data-lf-playground-field-tone", "loud"
    )
    expect(child.locator("#child-note")).to_have_css("color", "rgb(200, 0, 0)")
    assert (
        page.locator("#host-note").evaluate("note => getComputedStyle(note).color")
        != "rgb(200, 0, 0)"
    )

    # The reset child has an opaque origin. Collect its paints there, then request
    # the whole sequence after Reset completes across the browsing-context boundary.
    # The parent's answer to the child's connection is held for a few frames, as a
    # busy machine holds it: no frame the child shows meanwhile may be undressed,
    # including the draft's prepainted markdown, which makes itself visible.
    page.add_init_script("""(() => {
      if (window === top) return;
      const paints = [];
      let sampling = true;
      const tick = () => {
        for (const words of document.querySelectorAll('#child-note, #child-draft p'))
          if (words.checkVisibility({visibilityProperty: true, opacityProperty: true}))
            paints.push(getComputedStyle(words).color);
        if (sampling) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      window.addEventListener('message', event => {
        if (event.source !== parent || !event.ports.length || event.lfHeld) return;
        event.stopImmediatePropagation();
        setTimeout(() => {
          let held = event;
          // Firefox refuses a cross-origin source in a constructed event, and delivers
          // the stopped one again, which Chromium keeps stopped for every listener.
          try {
            held = new MessageEvent('message', {
              data: event.data, source: event.source, ports: [...event.ports],
            });
          } catch {}
          held.lfHeld = true;
          window.dispatchEvent(held);
        }, 200);
      }, true);
      window.addEventListener('message', event => {
        if (event.source !== parent || event.data?.type !== 'lf-test-tone-read')
          return;
        requestAnimationFrame(() => {
          sampling = false;
          parent.postMessage({type: 'lf-test-tone-paints', paints}, '*');
        });
      });
    })()""")
    tone_sample = page.locator("#tone-sample")
    tone_sample.get_by_role("button", name="Reset", exact=True).click()
    expect(tone_sample).to_have_attribute("data-lf-load-state", "ready")
    page.locator("#tone-sample").evaluate("""sample => {
      window.lfTonePaints = null;
      const frame = sample.querySelector('iframe');
      const receive = event => {
        if (event.source !== frame.contentWindow
            || event.data?.type !== 'lf-test-tone-paints') return;
        window.lfTonePaints = event.data.paints;
        window.removeEventListener('message', receive);
      };
      window.addEventListener('message', receive);
      frame.contentWindow.postMessage({type: 'lf-test-tone-read'}, '*');
    }""")
    page.wait_for_function("window.lfTonePaints !== null")
    painted = page.evaluate("window.lfTonePaints")
    assert painted and set(painted) == {"rgb(200, 0, 0)"}
    expect(child.locator(":root")).to_have_attribute(
        "data-lf-playground-field-tone", "loud"
    )


def test_a_pointer_press_on_a_playground_control_leaves_the_user_in_the_preview(
    browser, serve
):
    """A candidate can draw only on what the user is located at in the preview, such as a
    focus treatment inside a sample child, so clicking a choice, a toggle, a preset or
    Reset, or dragging a slider, changes the candidate without taking the user out of
    the preview. A text control takes focus to be typed in, and from anywhere else a
    click takes the user to the control, where the next key acts."""
    source = leaf_page(
        "focus playground",
        """
<h1>Ring playground</h1>
<lf-group id="ring-ask" label="Which ring?">
  <h2 id="ring-ask-h">Which ring?</h2>
  <lf-playground id="ring-playground">
    <lf-playground-preset id="preset-wide" label="Wide">
      <lf-playground-setting for="width" value="4"></lf-playground-setting>
    </lf-playground-preset>
    <aside>
      <fieldset id="ring"><legend>Ring</legend>
        <label id="ring-thin"><input type="radio" name="ring" value="thin" checked> Thin</label>
        <label id="ring-thick"><input type="radio" name="ring" value="thick"> Thick</label>
      </fieldset>
      <label id="width">Width <input type="range" name="width" min="1" max="4" value="2"></label>
      <label id="dim"><input type="checkbox" name="dim" role="switch"> Dim</label>
      <label id="note">Note <input name="note" value="hi"></label>
    </aside>
      <button id="preview-button" type="button">A candidate button</button>
      <lf-sample id="ring-sample" label="ring sample">
        <template id="ring-page" data-sample>
          <p>The page the candidate restyles.</p>
          <button id="child-button" type="button">The current location</button>
        </template>
      </lf-sample>
    <lf-playground-output>Use the
      <output for="ring"></output> ring.</lf-playground-output>
  </lf-playground>
</lf-group>
""",
    )
    page = open_page(browser, serve(source))
    playground = page.locator("#ring-playground")
    child_button = page.frame_locator("#ring-sample iframe").locator("#child-button")
    focused = "button => button.matches(':focus') && document.hasFocus()"

    def values():
        return _field_values(playground)

    child_button.focus()
    assert child_button.evaluate(focused)
    page.get_by_role("radio", name="Thick", exact=True).click()
    assert values()["ring"] == "thick"
    assert child_button.evaluate(focused)

    playground.get_by_role("switch", name="Dim").click()
    assert values()["dim"] is True
    assert child_button.evaluate(focused), "switch"
    page.get_by_role("button", name="Wide", exact=True).click()
    assert values()["width"] == 4
    assert child_button.evaluate(focused), "preset"
    # A range takes native focus to be dragged, and the sample's location comes back
    # through its port after the press, so the user is back once that answer lands.
    child = page.locator("#ring-sample iframe").element_handle().content_frame()
    back_in_sample = (
        "() => document.querySelector('#child-button').matches(':focus')"
        " && document.hasFocus()"
    )
    slider = playground.get_by_role("slider", name="Width").bounding_box()
    page.mouse.click(slider["x"] + 2, slider["y"] + slider["height"] / 2)
    assert values()["width"] == 1
    child.wait_for_function(back_in_sample)
    page.mouse.move(slider["x"] + 2, slider["y"] + slider["height"] / 2)
    page.mouse.down()
    page.mouse.move(
        slider["x"] + slider["width"] - 2,
        slider["y"] + slider["height"] / 2,
        steps=4,
    )
    page.mouse.up()
    assert values()["width"] == 4
    child.wait_for_function(back_in_sample)
    # Hold the child command until focus has moved to the parent's text field.
    render_widgets.hold_restore(page)
    page.mouse.click(slider["x"] + 2, slider["y"] + slider["height"] / 2)
    render_widgets.holds_restore.wait(page)
    note = page.get_by_role("textbox", name="Note")
    note.focus()
    expect(note).to_be_focused()
    render_widgets.release_restore(page)
    render_widgets.restore_reply.wait(page)
    assert render_widgets.restore_reply(page) == {"result": False}
    expect(note).to_be_focused()
    child_button.focus()
    playground.locator(".lf-playground-reset").click()
    assert values()["ring"] == "thin"
    assert child_button.evaluate(focused)

    # The same holds in the preview's own light DOM.
    preview_button = page.locator("#preview-button")
    preview_button.focus()
    page.get_by_role("radio", name="Thick", exact=True).click()
    expect(preview_button).to_be_focused()

    # A text control is operated from focus, so a press there takes it.
    note = page.get_by_role("textbox", name="Note")
    note.click()
    expect(note).to_be_focused()

    # From outside the preview, a click takes the user to the control, and the next
    # key acts there.
    thin = page.get_by_role("radio", name="Thin", exact=True)
    thin.click()
    expect(thin).to_be_focused()
    page.keyboard.press("ArrowRight")
    assert values()["ring"] == "thick"
    playground.get_by_role("switch", name="Dim").click()
    page.keyboard.press("Space")
    assert values()["dim"] is False

    # A sample whose page stands on nothing holds no one there, whether the user came
    # from a control outside it or from one inside it.
    sample_text = page.frame_locator("#ring-sample iframe").get_by_text(
        "The page the candidate"
    )
    sample_text.click()
    thin.click()
    expect(thin).to_be_focused()
    child_button.click()
    assert child_button.evaluate(focused)
    sample_text.click()
    thin.click()
    expect(thin).to_be_focused()


@pytest.mark.parametrize("route", ["pointer", "keyboard"])
def test_board_moves_preserve_live_sample_and_control_state(browser, serve, route):
    """A preview names the move; only the original document and widgets stay live."""
    source = BOARD_PAGE.replace(
        "<strong>Heated perch</strong>",
        "<strong>Heated perch</strong>" + MOTION_SAMPLE_CONTENT,
    )
    page = open_page(browser, serve(source))
    live = page.frame_locator("#card-sample iframe")
    live.locator("#sample-beta").click()
    live.locator('#sample-draft [data-lf-draft-action="edit"]').click()
    editor = live.locator("#sample-draft leaf-text")
    write(editor, "Edited sample draft")
    frame = page.locator("#card-sample iframe")
    frame.evaluate("frame => window.originalSampleDocument = frame.contentDocument")
    sample_url = frame.evaluate("frame => frame.src").rstrip("/")
    requests = []
    page.on("request", lambda request: requests.append(request.url))
    card = page.locator("#card-heater")
    original = card.element_handle()
    card.evaluate("""card => {
      const radio = document.createElement('input');
      radio.type = 'radio'; radio.name = 'retained'; radio.checked = true;
      radio.dataset.lfGen = '1'; card.append(radio);
    }""")
    grip = card.locator(".lf-grip")
    grip.focus()
    page.keyboard.press("Space")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Escape")
    expect(page.locator("#col-todo > #card-heater")).to_have_count(1)
    assert frame.evaluate(
        "frame => frame.contentDocument === window.originalSampleDocument"
    )
    expect(editor).to_have_js_property("value", "Edited sample draft")
    assert not actions(serve.page_dir)

    if route == "keyboard":
        grip.focus()
        page.keyboard.press("Space")
        page.keyboard.press("ArrowRight")
        page.keyboard.press("Space")
    else:
        grip.scroll_into_view_if_needed()
        page.evaluate("""async () => {
          window.previewFirstPaint = false;
          window.boardDragInput = [];
          // Keep the actual hit and moving geometry: a later snapshot cannot tell
          // whether a coordinate press reached the grip or the drag was cancelled.
          const grip = document.querySelector('#card-heater .lf-grip');
          for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
            document.addEventListener(type, event => {
              window.boardDragInput.push({
                type, at: event.timeStamp, x: event.clientX, y: event.clientY,
                target: [event.target.tagName, event.target.id, event.target.getAttribute('class')],
                gripHit: event.composedPath().includes(grip),
                ...(type === 'pointerdown' ? {
                  grip: grip.getBoundingClientRect().toJSON(), scroll: [scrollX, scrollY],
                } : {}),
              });
            }, {capture: true});
          }
          new MutationObserver((records, observer) => {
            const preview = document.querySelector('.lf-motion-preview.lf-inhand');
            if (!preview) return;
            observer.disconnect();
            requestAnimationFrame(() => window.previewFirstPaint =
              preview.textContent === 'Heated perch' && preview.getBoundingClientRect().height > 0);
          }).observe(document.body, {childList: true, subtree: true});
        }""")
        box = grip.bounding_box()
        source_box = card.bounding_box()
        assert box and source_box
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 20, y + 35, steps=8)
        preview = page.locator(".lf-motion-preview.lf-inhand")
        try:
            expect(preview).to_have_text("Heated perch")
        except AssertionError as error:
            error.add_note(
                "Board drag input: "
                + json.dumps(page.evaluate("window.boardDragInput"))
            )
            raise
        expect(page.locator(".lf-motion-preview")).to_have_count(1)
        expect(page.locator("#col-todo > lf-card")).to_have_count(2)
        expect(preview.locator("*")).to_have_count(0)
        expect(preview).to_have_attribute("inert", "")
        # It repeats the card's title in the title's face, not in the page's prose.
        title_font = page.locator("#card-heater strong").first.evaluate(
            "title => getComputedStyle(title).font"
        )
        assert preview.evaluate("label => getComputedStyle(label).font") == title_font
        page.wait_for_function("window.previewFirstPaint")
        bounds = preview.bounding_box()
        assert bounds and bounds["height"] <= 56
        assert bounds["width"] == pytest.approx(source_box["width"], abs=0.02)
        assert bounds["x"] <= x + 20 <= bounds["x"] + bounds["width"]
        expect(card.locator("input[type=radio]")).to_be_checked()
        expect(
            page.locator("#card-code, #card-tree, #card-sample iframe")
        ).to_have_count(3)
        destination = page.locator("#col-done").bounding_box()
        assert destination
        page.mouse.move(
            destination["x"] + destination["width"] / 2, destination["y"] + 40, steps=15
        )
        page.mouse.up()
        expect(preview).to_have_count(0)
    expect(page.locator("#col-done > #card-heater")).to_have_count(1)
    round_trip(page)
    assert frame.evaluate(
        "frame => frame.contentDocument === window.originalSampleDocument"
    )
    expect(editor).to_have_js_property("value", "Edited sample draft")
    expect(live.locator("#sample-beta")).to_have_attribute("selected", "")
    card.click(position={"x": 10, "y": 10})
    undo(page)
    expect(page.locator("#col-todo > #card-heater")).to_have_count(1)
    assert original.evaluate("card => card === document.querySelector('#card-heater')")
    assert frame.evaluate(
        "frame => frame.contentDocument === window.originalSampleDocument"
    )
    expect(editor).to_have_js_property("value", "Edited sample draft")
    assert not [
        url
        for url in requests
        if url.rstrip("/") == sample_url or url.rstrip("/").endswith("/api/samples")
    ]
