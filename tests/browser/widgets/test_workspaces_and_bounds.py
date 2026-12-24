"""Workspace and pane layout and bounded reading regions: which box scrolls, how a pane
passes its height on, and where a bounded log keeps its reader."""

import re

import pytest
from in_page import reading_regions, shown_geometry, widgets_workspaces_and_bounds
from interact_support import WIDGET_FIXTURES
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_layout import SHOT_SRC, SHOTS, mark_edges, token_colour
from render_harness import (
    HELD_WIDGET,
    HELD_WIDGET_MODULE,
    ROW_STANDS,
    displayed,
    expect_questions_answered,
    fills_the_window,
    held_frames,
    hold_routes,
    holding,
    leaf_page,
    next_control,
    open_page,
    pane_scroll_behavior,
    regions_side_by_side,
    resized,
    scroll_settled,
    sending,
    stamp_page,
    told,
    wait_for_revision,
)

from browser.widgets import (
    PLAYGROUND_PAGE,
)
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source.file_bindings import bind_file
from leaf.source.render_probes import evaluate_probe, rendered, wait_until_ready
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


REVIEW_REGIONS = """
  <header>
    <h1>Review queue</h1>
    <p id="review-status"><span class="lf-tag warn">3 waiting</span></p>
  </header>
  <div id="review-regions">
    <lf-pane id="queue" label="Items">
      <div>
        <p>Queue start</p>
        <div style="height: 1100px"></div>
        <p>Queue end</p>
      </div>
    </lf-pane>
    <lf-pane id="detail" label="Selected item">
      <div>
        <p>Detail start</p>
        <div style="height: 1100px"></div>
        <p>Detail end</p>
      </div>
    </lf-pane>
  </div>
  <footer>2 items</footer>
"""
WORKSPACE_PAGE = leaf_page(
    "workspace reading regions",
    REVIEW_REGIONS,
    head=regions_side_by_side("review-regions"),
    layout="workspace",
)


@pytest.mark.parametrize(
    "source",
    [
        WORKSPACE_PAGE,
        leaf_page(
            "views of two layouts",
            f"""<lf-tabs id="views">
              <lf-tab id="try" label="Try">
                <div class="layout-workspace">{REVIEW_REGIONS}</div>
              </lf-tab>
              <lf-tab id="why" label="Why">
                <article class="layout-column"><p>Why.</p></article>
              </lf-tab>
            </lf-tabs>""",
            head=regions_side_by_side("review-regions"),
            layout=None,
        ),
        leaf_page(
            "an author's own app",
            '<section><div style="height: 1100px"></div></section>',
            head="""<style>
              body { margin: 0; }
              main { height: 100vh; min-height: 500px; display: grid;
                grid-template-rows: minmax(0, 1fr); }
              section { overflow: auto; }
            </style>""",
            layout=None,
        ),
    ],
    ids=["workspace", "mixed-views", "no-layout"],
)
def test_root_scrollbar_appears_only_when_page_overflows(
    scrollbar_browser, serve, source
):
    """A page that scrolls its own panes, in a workspace or in the author's own layout,
    shows the root's track on a platform with classic scrollbars only where it flows
    past the window."""
    page = open_page(
        scrollbar_browser,
        serve(source),
        # macOS draws the root's scrollbar as an overlay, which takes no width; a styled
        # track is classic on every host, as Linux and Windows draw it.
        init_script="""(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('html::-webkit-scrollbar { width: 15px; }');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        })()""",
    )
    resized(page, 1200, 900)
    assert page.evaluate(
        """() => {
          const root = document.documentElement;
          return root.scrollHeight === root.clientHeight &&
            root.clientWidth === window.innerWidth;
        }"""
    )

    resized(page, 1200, 420)
    assert page.evaluate(
        """() => {
          const root = document.documentElement;
          root.scrollTop = root.scrollHeight;
          return root.scrollHeight > root.clientHeight &&
            root.clientWidth < window.innerWidth && root.scrollTop > 0;
        }"""
    )


@pytest.mark.parametrize("captured", [False, True], ids=["block", "text-document"])
def test_a_bounded_document_reader_chains_wheel_at_its_edge(browser, serve, captured):
    """A bound inside a document keeps its own reading position but lets the user
    continue down the document once its last line is reached."""
    content = (
        '<lf-text-document id="reader" source="capture" label="Run log" '
        'data-bound="start"></lf-text-document>'
        if captured
        else '<div id="reader" data-bound="start">'
        + "<p>Run log line</p>" * 100
        + "</div>"
    )
    url = serve(
        leaf_page(
            "Bounded reader in a document",
            "<h1>Run log</h1>" + content + '<div style="height:1500px"></div>',
        )
    )
    if captured:
        page_data_model.cmd_data_set(serve.page_dir, "capture", "Run log line\n" * 100)
    page = open_page(browser, url)
    if captured:
        # The caption stays above the source that scrolls, as wide as its figure.
        capture = page.locator("#reader")
        caption = capture.locator("figcaption")
        expect(caption).to_be_visible()
        assert capture.evaluate("el => el.scrollHeight === el.clientHeight")
        assert caption.evaluate(
            "el => Math.abs(el.getBoundingClientRect().width - "
            "el.parentElement.getBoundingClientRect().width) <= 2"
        )
    reader = page.locator("#reader pre" if captured else "#reader")
    assert reader.evaluate("el => el.scrollHeight > el.clientHeight")
    reader.evaluate("el => el.scrollTop = el.scrollHeight")
    reader.hover()
    before = page.evaluate("document.scrollingElement.scrollTop")
    page.mouse.wheel(0, 400)
    page.wait_for_function(
        "before => document.scrollingElement.scrollTop > before",
        arg=before,
    )


def test_a_root_workspace_bounds_independent_regions_and_flows_when_it_cannot_fit(
    browser, serve
):
    """The workspace Layout takes the whole window, its width and its height: each
    pane's body scrolls on its own. Its header is one row, the title with the status
    beside it, so the panes keep the window. A window too short to hold it hands the
    scroll to the page."""
    page = open_page(browser, serve(WORKSPACE_PAGE))
    resized(page, 1920, 720)
    workspace = page.locator("main")
    queue_pane = page.locator("#queue")
    queue = page.locator("#queue > :not(header, footer)")
    detail = page.locator("#detail > :not(header, footer)")

    pane_scroll_behavior(page, queue_pane, "bounded")
    fills_the_window(page, workspace, True)
    pad = workspace.evaluate(
        """el => {
          const s = getComputedStyle(el);
          return { top: parseFloat(s.paddingTop), bottom: parseFloat(s.paddingBottom) };
        }"""
    )
    assert pad["top"] > 0 and pad["top"] == pad["bottom"] and pad["bottom"] <= 16, pad
    box = workspace.evaluate(
        "el => { const box = el.getBoundingClientRect(); return [box.left, box.width]; }"
    )
    assert box == [0, 1920], box
    header = page.evaluate(
        """() => {
          const title = document.querySelector('main > header h1');
          const status = document.getElementById('review-status');
          const t = title.getBoundingClientRect(), s = status.getBoundingClientRect();
          return {oneRow: s.top < t.bottom && s.left >= t.right};
        }"""
    )
    assert header["oneRow"], header
    assert page.evaluate("() => document.scrollingElement.scrollTop") == 0
    readings = page.evaluate(
        """() => {
          const body = id => document.querySelector(`#${id} > :not(header, footer)`);
          const queue = body('queue');
          const detail = body('detail');
          return {queue: [queue.clientHeight, queue.scrollHeight],
                  detail: [detail.clientHeight, detail.scrollHeight]};
        }"""
    )
    assert readings["queue"][1] > readings["queue"][0], readings
    assert readings["detail"][1] > readings["detail"][0], readings
    expect(queue).to_have_attribute("data-lf-more-below", "")
    expect(detail).to_have_attribute("data-lf-more-below", "")
    queue.evaluate("el => el.scrollTop = 300")
    page.wait_for_function(
        "() => document.querySelector('#queue > :not(header, footer)').scrollTop > 0"
    )
    assert detail.evaluate("el => el.scrollTop") == 0
    # A pane that leaves the document and returns registers its body again, so the cue
    # that the body holds more comes back with it.
    queue_pane.evaluate(
        """owner => lfUnwatched(() => {
          const parent = owner.parentNode;
          const next = owner.nextSibling;
          owner.remove();
          parent.insertBefore(owner, next);
        })"""
    )
    pane_scroll_behavior(page, queue_pane, "bounded")
    expect(queue).to_have_attribute("data-lf-more-below", "")
    queue.evaluate("el => el.scrollTop = el.scrollHeight")
    expect(queue).not_to_have_attribute("data-lf-more-below", "")
    # Resizing existing content adds unread room without a scroll event. Its cue
    # must accompany that layout, before a later animation frame can repair it.
    grew = queue.evaluate(
        """el => new Promise(resolve => {
          const content = el.querySelector(':scope > div');
          let growing = false;
          const sizes = new ResizeObserver(() => {
            if (!growing) {
              requestAnimationFrame(() => {
                growing = true;
                content.style.height = '1300px';
              });
              return;
            }
            queueMicrotask(() => {
              sizes.disconnect();
              resolve({more: el.hasAttribute('data-lf-more-below'),
                       remaining: el.scrollHeight - el.clientHeight - el.scrollTop});
            });
          });
          sizes.observe(content);
        })"""
    )
    assert grew["remaining"] > 100, grew
    assert grew["more"], grew
    expect(queue).to_have_attribute("data-lf-more-below", "")

    # A window too short to hold the regions hands the scroll to the page, and the
    # page's grid keeps the columns its width allows: the hold decides heights, not
    # placement.
    resized(page, 1280, 420)
    pane_scroll_behavior(page, queue_pane, "flow")
    fills_the_window(page, workspace, False)
    flow = page.evaluate(
        """() => {
          const queue = document.querySelector('#queue').getBoundingClientRect();
          const detail = document.querySelector('#detail').getBoundingClientRect();
          return {queue, detail};
        }"""
    )
    assert flow["detail"]["left"] >= flow["queue"]["right"] - 1, flow
    assert flow["queue"]["height"] > 1100, flow
    expect(queue).not_to_have_attribute("data-lf-more-below", "")
    expect(detail).not_to_have_attribute("data-lf-more-below", "")
    # The scroll behavior is the window's, not the one the user came from.
    resized(page, 1280, 720)
    pane_scroll_behavior(page, queue_pane, "bounded")
    fills_the_window(page, workspace, True)


@pytest.mark.parametrize(
    "opening,closing",
    [
        (
            '<lf-tabs id="holder" flow="page"><lf-tab id="work" label="Review">',
            '</lf-tab><lf-tab id="open" label="Open items"><ul><li>Merge it</li></ul>'
            "</lf-tab></lf-tabs>",
        ),
        (
            '<lf-group id="holder" label="Which item ships first?">'
            "<h2>Which item ships first?</h2>",
            "</lf-group>",
        ),
    ],
    ids=["page-tab", "question-group"],
)
def test_a_grid_of_panes_told_the_height_holds_its_panes_as_the_body_does(
    browser, serve, opening, closing
):
    """A grid of panes that a box filling the workspace's height passes that height to,
    as a page tab's one block or a question group's child, keeps the regions on the
    screen as the body's grid does: it takes what the strip or the heading leaves, each
    pane's body scrolls on its own, and the box around it has nothing to scroll. So
    material beside the regions' work, such as a list of open items, can take a tab of
    its own."""
    page = open_page(
        browser,
        serve(
            WORKSPACE_PAGE.replace(
                '<div id="review-regions">', f'{opening}<div id="review-regions">'
            ).replace("  <footer>", f"{closing}<footer>")
        ),
    )
    resized(page, 1920, 720)
    pane_scroll_behavior(page, page.locator("#queue"), "bounded")
    fills_the_window(page, page.locator("main"), True)
    readings = page.evaluate(
        """() => {
          const box = el => el.getBoundingClientRect();
          const body = id => document.querySelector(`#${id} > :not(header, footer)`);
          const holder = document.getElementById('holder');
          const grid = document.getElementById('review-regions');
          return {holder: [holder.clientHeight, holder.scrollHeight],
                  queue: [body('queue').clientHeight, body('queue').scrollHeight],
                  detail: [body('detail').clientHeight, body('detail').scrollHeight],
                  frame: getComputedStyle(grid).borderTopWidth,
                  gridEnd: box(grid).bottom,
                  holderEnd: box(holder).bottom};
        }"""
    )
    assert readings["holder"][1] <= readings["holder"][0] + 1, readings
    assert readings["queue"][1] > readings["queue"][0], readings
    assert readings["detail"][1] > readings["detail"][0], readings
    assert readings["frame"] == "1px", readings
    assert readings["holderEnd"] - readings["gridEnd"] < 24, readings
    # The render check's reading of how the workspace holds its panes finds the grid.
    assert widgets_workspaces_and_bounds.pane_grids(page) == [
        {"at": "<div id=review-regions>", "held": True, "panes": 2, "beside": 2}
    ]
    # A tab the user leaves holds no grid on the screen.
    if opening.startswith("<lf-tabs"):
        page.get_by_role("tab", name="Open items").click()
        page.wait_for_function("() => document.getElementById('work').hidden !== false")
        assert widgets_workspaces_and_bounds.pane_grids(page) == []


def test_a_workspace_reaches_the_window_foot_and_leaves_nothing_to_scroll(
    browser, serve
):
    """The workspace is the window, so the page has nothing to scroll, even where a
    browser extension adds an element of its own to the body after `main`."""
    page = open_page(browser, serve(WORKSPACE_PAGE))
    resized(page, 1200, 900)
    page.evaluate("document.body.append(document.createElement('extension-root'))")
    geometry = page.evaluate(
        """() => {
          const main = document.querySelector('main');
          return {
            mainBottom: main.getBoundingClientRect().bottom,
            windowBottom: innerHeight,
            paneBottom: document.querySelector('#queue').getBoundingClientRect().bottom,
            footerTop: document.querySelector('main > footer').getBoundingClientRect().top,
          };
        }"""
    )
    assert abs(geometry["mainBottom"] - geometry["windowBottom"]) <= 1, geometry
    assert geometry["footerTop"] - geometry["paneBottom"] <= 1, geometry
    assert page.evaluate("document.scrollingElement.scrollHeight <= innerHeight + 1")
    panel = page.locator(".lf-floating-panel")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    page.locator("body").focus()
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    assert page.locator("main").evaluate(
        "node => Math.abs(node.getBoundingClientRect().bottom - innerHeight) <= 1"
    )
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    assert page.locator("main").evaluate(
        "node => Math.abs(node.getBoundingClientRect().bottom - innerHeight) <= 1"
    )


def test_a_flowing_workspace_keeps_its_header_over_what_a_next_lands_on(browser, serve):
    """On a phone the workspace flows and the page scrolls, and its header sticks at the
    window's top, so a tally's Next question stays under the pointer that pressed it.
    The question it lands on stands below the header, which the landing clears, and a
    view holder's sticky strip sticks under it."""

    def item(key):
        return (
            f'<lf-tab id="t-{key}" label="{key}"><lf-group id="{key}-decision" label="Pick the {key}">'
            f'<h2 id="{key}-decision-h">Pick the {key}</h2><div style="height: 900px"></div>'
            f'<lf-options id="{key}"><lf-option id="{key}-a">Alpha</lf-option>'
            "</lf-options></lf-group></lf-tab>"
        )

    page = open_page(
        browser,
        serve(
            leaf_page(
                "A phone queue",
                '<header><h1>Which alerts should still page?</h1><p id="status">'
                '<lf-tally id="left" for="queue" next></lf-tally>'
                '<span class="lf-tag warn">7 mostly noise</span></p></header>'
                '<lf-tabs id="queue" list="side">'
                + item("first")
                + item("second")
                + "</lf-tabs>"
                '<lf-tabs id="views"><lf-tab id="v-one" label="One">'
                '<div id="v-long" style="height: 1600px"></div></lf-tab>'
                '<lf-tab id="v-two" label="Two"><p>Two</p></lf-tab></lf-tabs>',
                layout="workspace",
            )
        ),
        init_script=ROW_STANDS,
    )
    resized(page, 390, 844)
    # The body starts at the header's foot, so the queue's bar starts where it sticks,
    # short only of its frame's 1px border: a scroll moves the item under the bar rather
    # than first sliding the bar up a margin.
    bar = page.locator("#queue > .lf-tabbar")
    at_rest = bar.bounding_box()["y"]
    page.evaluate("() => scrollTo(0, 40)")
    assert abs(bar.bounding_box()["y"] - at_rest) < 2, (bar.bounding_box(), at_rest)
    page.evaluate("() => scrollTo(0, 0)")
    button = page.locator("#left").get_by_role("button", name="Next question")
    before = button.bounding_box()
    button.click()
    expect(page.locator("#first-decision")).to_be_focused()
    button.click()
    second = page.locator("#second-decision")
    expect(second).to_be_focused()
    scroll_settled(page)
    assert page.evaluate("() => document.scrollingElement.scrollTop") > 0
    assert button.bounding_box() == before
    header = page.locator("main > header").bounding_box()
    assert second.bounding_box()["y"] >= header["y"] + header["height"], (
        second.bounding_box(),
        header,
    )
    # A view holder in the body sticks its strip under the header, not behind it.
    page.locator("#v-long").evaluate("el => el.scrollIntoView({block: 'center'})")
    scroll_settled(page)
    strip = page.locator("#views > .lf-tabstrip").bounding_box()
    assert strip["y"] >= header["y"] + header["height"] - 1, (strip, header)
    # The stuck header covers the gutters with paint alone; its box stays in the column.
    assert evaluate_probe(page, "misplacedBoxes") == []


PANE_BAND_PAGE = leaf_page(
    "A pane that opens on its words",
    """
  <div id="band-regions">
    <lf-pane id="band-queue" label="Queue"><ul><li>First ticket</li></ul></lf-pane>
    <lf-pane id="band-detail" label="Detail">
      <div id="band-body">
        <section id="band-ticket">
          <hgroup>
            <p id="band-eyebrow">ESC-1 · sev 1</p>
            <h2>The ticket's title</h2>
          </hgroup>
          <p>What happened.</p>
        </section>
        <section><h2>Another ticket</h2><p>Its account.</p></section>
      </div>
    </lf-pane>
  </div>
""",
    head=regions_side_by_side("band-regions", "1fr 2fr"),
    layout="workspace",
)


def test_a_pane_opens_on_its_first_words_through_a_bare_wrapper(browser, serve):
    """A pane's body trims the margin at its top edge, and a declared section wrapping its
    content passes its first child's margin to that edge. A title group with an eyebrow
    carries its heading's 48px, which would stand as an empty band at the top of the pane;
    the body's own padding is all that stands above the first words."""
    page = open_page(browser, serve(PANE_BAND_PAGE))
    resized(page, 1440, 900)
    rendered(page)
    above = page.evaluate(
        """() => {
          const body = document.getElementById('band-body');
          const top = body.getBoundingClientRect().top
            + parseFloat(getComputedStyle(body).paddingTop);
          return document.getElementById('band-eyebrow').getBoundingClientRect().top - top;
        }"""
    )
    assert abs(above) < 1, above


def test_a_table_at_a_pane_top_is_under_no_sticky_header(browser, serve):
    """A workspace pane's body starts `--lf-top` at minus its top padding and a table
    starts it at 0, since each scrolls; neither stacks a header, so a cell scrolled to
    just below the pane's top edge reads as shown from where it stands."""
    filler = "<p>Filler.</p>" * 40
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Pane table",
                '<header><h1>Pane table</h1></header><lf-pane id="p1" label="Detail">'
                "<header><h2>Detail</h2></header><div><p>Lead paragraph.</p>"
                '<table id="t1"><tbody><tr><td id="c1">one</td><td>1</td></tr>'
                "<tr><td>two</td><td>2</td></tr></tbody></table>"
                + filler
                + "</div></lf-pane>",
                layout="workspace",
            )
        ),
    )
    resized(page, 1280, 720)
    body = page.locator("#p1 > div")
    cell = page.locator("#c1")
    band = shown_geometry.shown_band_top(body)
    body.evaluate(
        "(body, by) => { body.scrollTop += by; }",
        cell.evaluate("cell => cell.getBoundingClientRect().top") - band - 5,
    )
    rendered(page)
    read = widgets_workspaces_and_bounds.cell_under_band(body, "c1")
    assert read["cell"] == pytest.approx(read["band"] + 5, abs=1), read
    assert read["shown"] == pytest.approx(read["cell"], abs=0.5), read


LONG_PANE = """<lf-pane id="workspace-pane" label="Long reading"><div>
  <p>Start</p><div style="height: 900px"></div><p id="pane-end">End</p>
</div></lf-pane>"""


SECTIONED_PANE_PAGE = leaf_page(
    "a pane in a section",
    f"""<div id="cells">
  <section><h2>Section heading</h2>{LONG_PANE}</section>
  <section><h2>Beside it</h2><p>A short cell.</p></section>
</div>""",
    head=regions_side_by_side("cells"),
    layout="workspace",
)


THREE_PART_QUESTION_PAGE = leaf_page(
    "a three-part question as the workspace",
    """
  <lf-group id="workspace-ask" label="Which release should go out?">
    <h2 id="workspace-ask-h">Which release should go out?</h2>
    <div id="ask-context" style="height: 900px">The context the user weighs.</div>
    <lf-options id="workspace-options">
      <lf-option id="workspace-ship">Ship it</lf-option>
      <lf-option id="workspace-hold">Hold it</lf-option>
    </lf-options>
  </lf-group>
""",
    layout="workspace",
)


def test_a_pane_inside_a_plain_section_of_a_workspace_flows(browser, serve):
    """Only a box that passes the height on holds what it contains. A section in the
    body's grid is a grouping, so a pane in one takes its natural height and the body,
    which fills the window, scrolls it. The control is the same pane as the workspace's
    body, which fills the window."""
    page = open_page(browser, serve(SECTIONED_PANE_PAGE))
    resized(page, 1280, 720)
    pane = page.locator("#workspace-pane")
    pane_scroll_behavior(page, pane, "flow")
    read = reading_regions.reading_of(pane)
    assert (read["behavior"], read["scrollerId"]) == ("flow", "cells"), read
    fills_the_window(page, page.locator("main"), True)
    # Every reader asks one owner which box scrolls a node, so the body that now scrolls
    # is the answer for the pane it carries: page steps and reading-place recovery move
    # the box the user sees move.
    carrier = reading_regions.reading_of(page.locator("#pane-end"))["scrollerId"]
    assert carrier == "cells", carrier


ZONE_PACKAGE = {
    "lf-zone": {
        "description": "A project package's differently named pane.",
        "attributes": {
            "properties": {"label": {"type": "string"}},
            "required": ["id", "label"],
        },
        "content": "markup",
        "reading-role": "pane",
    }
}


NESTED_PANES_PAGE = leaf_page(
    "a pane in a pane's body",
    """<div id="cells">
  <lf-zone id="outer-zone" label="Zones"><div>
    <lf-zone id="inner-zone" label="Inner zone"><div>
      <p>A zone's reading.</p><div style="height: 900px"></div>
    </div></lf-zone>
  </div></lf-zone>
  <lf-pane id="outer-pane" label="Panes"><div>
    <lf-pane id="inner-pane" label="Inner pane"><div>
      <p>A pane's reading.</p><div style="height: 900px"></div>
    </div></lf-pane>
  </div></lf-pane>
</div>""",
    head=regions_side_by_side("cells"),
    layout="workspace",
)


def test_a_package_pane_is_held_where_an_lf_pane_is(browser, serve):
    """Which panes a full-height workspace scrolls is read from the pane role, whichever
    package names the tag. A package's pane that is a cell of the body scrolls its own
    body, and one written inside that pane's body is content there and scrolls with it,
    exactly as lf-panes nested the same way do. The role arrives with the document, so
    the workspace holds the same panes from the page's first draw, while a widget's
    module still holds it unpresented."""
    context = browser.new_context(viewport={"width": 1280, "height": 720})
    page = context.new_page()
    url = serve(
        NESTED_PANES_PAGE.replace(
            "<p>A pane's reading.</p>", "<p>A pane's reading.</p>" + HELD_WIDGET
        ),
        layer_registry=ZONE_PACKAGE,
    )

    def scroll_behaviors():
        for tag in ("zone", "pane"):
            pane_scroll_behavior(page, page.locator(f"#outer-{tag}"), "bounded")
            pane_scroll_behavior(page, page.locator(f"#inner-{tag}"), "flow")

    with hold_routes(page, HELD_WIDGET_MODULE) as module:
        page.goto(url, wait_until="commit")
        holding(page, module, 1, "the held widget's module")
        page.locator("#outer-zone").wait_for(state="visible")
        displayed(page)
        assert page.locator("body").get_attribute("data-lf-presented") is None
        scroll_behaviors()
    wait_until_ready(page)
    scroll_behaviors()


def test_a_question_filling_a_workspace_gives_its_height_to_the_children_that_fill_it(
    browser, serve
):
    """A question that is the workspace's body shares the height its words leave among
    the children that fill a height, wherever they stand. Options don't: below a context
    taller than the window nothing is drawn over them and the body scrolls to their end,
    and in a window with room to spare they grow no taller. A playground between a
    premise and a note takes all the two leave, its controls scrolling within the
    window."""
    page = open_page(browser, serve(THREE_PART_QUESTION_PAGE))
    resized(page, 1280, 720)
    geometry = page.evaluate(
        """() => ({
          context: document.querySelector('#ask-context').getBoundingClientRect().bottom,
          options: document.querySelector('#workspace-options').getBoundingClientRect(),
        })"""
    )
    assert geometry["options"]["top"] >= geometry["context"] - 1, geometry
    assert geometry["options"]["height"] > 40, geometry
    ask = page.locator("#workspace-ask")
    assert ask.evaluate("node => node.scrollHeight > node.clientHeight")
    ask.evaluate("node => { node.scrollTop = node.scrollHeight; }")
    options_end, ask_end = page.evaluate(
        """() => [document.querySelector('#workspace-options').getBoundingClientRect().bottom,
                  document.querySelector('#workspace-ask').getBoundingClientRect().bottom]"""
    )
    assert options_end <= ask_end + 1, (options_end, ask_end)
    resized(page, 1280, 1400)
    assert ask.evaluate("node => node.scrollHeight <= node.clientHeight")
    roomy = page.locator("#workspace-options").bounding_box()
    assert roomy["height"] == pytest.approx(geometry["options"]["height"], abs=1)
    page.close()

    between_words = (
        PLAYGROUND_PAGE.replace("<h1>Card playground</h1>\n", "")
        .replace(
            "look?</h2>\n",
            'look?</h2>\n  <p id="premise">The card leads the release page.</p>\n',
        )
        .replace(
            "</lf-playground>\n</lf-group>",
            '</lf-playground>\n<p id="note">The release ships on Friday.</p>\n</lf-group>',
        )
        .replace(
            '<lf-playground id="card-playground" controls="top">',
            '<lf-playground id="card-playground" controls="rail">',
        )
        .replace('<main class="layout-column">', '<main class="layout-workspace">')
    )
    page = open_page(browser, serve(between_words))
    resized(page, 1280, 720)
    expect(page.locator("#card-playground-ask")).to_have_css("display", "flex")
    expect(page.locator("#card-playground > form")).to_have_css("overflow-y", "auto")
    fills_the_window(page, page.locator("main"), True)
    ask, premise, playground, note = (
        page.locator(selector).bounding_box()
        for selector in (
            "#card-playground-ask",
            "#premise",
            "#card-playground",
            "#note",
        )
    )
    assert note["height"] == pytest.approx(premise["height"], abs=1), (premise, note)
    assert 0 <= note["y"] - (playground["y"] + playground["height"]) < 24, (
        playground,
        note,
    )
    assert 0 <= ask["y"] + ask["height"] - (note["y"] + note["height"]) < 24, (
        note,
        ask,
    )


def test_a_widget_that_fills_a_height_fills_a_question_below_its_heading(
    browser, serve, subtests, tmp_path
):
    """A widget that fills a definite height takes all that a question's heading leaves
    it, however short its contents, and ends where the question does, so nothing runs
    past the window."""
    widgets = {
        "shot": f'<lf-shot id="shot" alt="the navigation rail"'
        f' before="{SHOT_SRC["before"]}" after="{SHOT_SRC["after"]}"></lf-shot>',
        "document": '<lf-text-document id="document" label="Notes"><pre>One line.</pre>'
        "</lf-text-document>",
        "editor": '<lf-file-editor id="editor" source="notes"></lf-file-editor>',
        "tree": '<lf-file-tree id="tree" for="editor" label="Files"></lf-file-tree>',
    }
    tabs = "".join(
        f'<lf-tab id="tab-{name}" label="{name}"><lf-group id="ask-{name}"'
        f' label="About the {name}"><h2>About the {name}</h2>{markup}</lf-group></lf-tab>'
        for name, markup in widgets.items()
    )
    url = serve(
        leaf_page(
            "filling widgets",
            f'<header><h1>Filling widgets</h1></header><lf-tabs id="all" flow="page">{tabs}</lf-tabs>',
            layout="workspace",
        ),
        media=dict(zip(SHOT_SRC.values(), SHOTS.values(), strict=True)),
        packages=["file-editor", "file-tree"],
    )
    (tmp_path / "notes.txt").write_text("One line.\n")
    bind_file(serve.page_dir, "notes", tmp_path / "notes.txt")
    page = open_page(browser, live_url(url))
    resized(page, 1280, 900)
    for name in widgets:
        with subtests.test(name):
            page.get_by_role("tab", name=name, exact=True).click()
            widget = page.locator(f"#{name}")
            expect(widget).to_have_attribute("data-lf-rendered", "")
            rendered(page)
            group = page.locator(f"#ask-{name}")
            assert group.evaluate("node => node.scrollHeight <= node.clientHeight")
            box, ask = widget.bounding_box(), group.bounding_box()
            assert box["height"] > 600, box
            assert 0 <= ask["y"] + ask["height"] - (box["y"] + box["height"]) < 24, (
                box,
                ask,
            )


@pytest.mark.parametrize(
    "container", ["views", "pane", "plain", "workspace-footer", "pane-footer"]
)
def test_a_workspace_s_last_reading_region_ends_at_the_workspace_s_end(
    browser, serve, container
):
    """The frame and its focus-ring clearance end where the workspace does, which
    reaches the window's foot; its final control scrolls into its region.

    Nested page and side views keep only their rings outside the reading pane, so no
    band stands below it. Keyboard travel reveals the whole option above the panel,
    without needing a scroll to the end.
    """
    reading = '<p>Start</p><div style="height:1200px"></div><button id="reading-end">Finish review</button>'
    if container.endswith("footer"):
        body, button = reading.split("<button", 1)
        footer = '<footer style="text-align:center"><button' + button + "</footer>"
        if container == "workspace-footer":
            content = '<section id="reading">' + body + "</section>" + footer
            frame = "main"
        else:
            content = (
                '<lf-pane id="frame" label="Review"><div id="reading">'
                + body
                + "</div>"
                + footer
                + "</lf-pane>"
            )
            frame = "#frame"
        scroller = "#reading"
    elif container == "views":
        content = (
            '<lf-tabs id="outer" flow="page"><lf-tab id="review" label="Review">'
            '<lf-tabs id="frame" list="side"><lf-tab id="reading" label="Experiment">'
            + reading
            + '</lf-tab><lf-tab id="other" label="Other"><p>Other result</p></lf-tab>'
            "</lf-tabs></lf-tab></lf-tabs>"
        )
        scroller = "#reading"
    elif container == "pane":
        reading = reading.replace(
            '<button id="reading-end">',
            """<lf-group id="release-ask" label="What should the review record?"><h2 id="release-ask-h">What should the review record?</h2>
              <p>Comment on the code before making your final call. A selection records
                your review decision; it does not deploy code or mark tests as passed.</p>
              <p>Ship with changes keeps the retry budget within the deadline.
                Update the acceptance checks before beginning rollout.</p>
              <lf-options id="release-options" closed>
              <lf-option id="ship-written" label="Ship as written">                <strong>Ship as written</strong> <p>Keep the supplied retry policy and require passing tests.</p></lf-option>
              <lf-option id="ship-changes" label="Ship with changes">                <strong>Ship with changes</strong> <p>Reduce the retry budget and update acceptance checks before rollout.</p></lf-option>
              <lf-option id="hold-release" label="Hold">                <strong>Hold</strong> <p>Keep the proposal unapproved and do not begin rollout. Resolve deadline
                or exception-contract concerns and gather test evidence before revisiting.</p></lf-option>
            </lf-options></lf-group><button id="reading-end">""",
        )
        reading = reading.replace(
            "<p>Start</p>", '<p><a href="#release-ask">Record decision</a></p>'
        )
        content = (
            '<lf-pane id="frame" label="Review"><div id="reading">'
            + reading
            + "</div></lf-pane>"
        )
        scroller = "#reading"
    else:
        content = '<div id="frame">' + reading + "</div>"
        scroller = "#frame"
    if not container.endswith("footer"):
        frame = "#frame"
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Review results",
                "<header><h1>Review results</h1></header>" + content,
                layout="workspace",
            )
        ),
    )
    if container == "pane":
        resized(page, 900, 500)
        # Unfold the panel so keyboard travel proves it clears an expanded row.
        page.locator("body").focus()
        page.keyboard.press(".")
        expect(page.locator(".lf-floating-panel")).to_have_attribute(
            "data-lf-rest", "row"
        )
        page.get_by_role("link", name="Record decision").click()
        scroll_settled(page, scroller)
        # The current ask wears its digits, which stand over each card's mark, so the
        # walk starts from the mark by focus rather than a press on its corner.
        page.get_by_role("checkbox", name=re.compile("Ship with changes")).focus()
        page.keyboard.press("ArrowDown")
        page.keyboard.press("Space")
        expect(
            page.get_by_role("checkbox", name=re.compile("selected: Hold"))
        ).to_be_checked()
        scroll_settled(page, scroller)
        landing = page.evaluate("""() => ({
            option: document.querySelector('#hold-release').getBoundingClientRect().bottom,
            panel: document.querySelector('.lf-fp-row').getBoundingClientRect().top,
        })""")
        assert landing["option"] <= landing["panel"] + 1, landing
    for width, height in [(1440, 1000), (695, 988)]:
        resized(page, width, height)
        if width >= 704:
            page.locator(scroller).evaluate("el => el.scrollTop = el.scrollHeight")
        page.evaluate(
            "() => document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight"
        )
        geometry = page.evaluate(
            """selector => {
            const main = document.querySelector('main');
            const frame = document.querySelector(selector);
            const end = document.getElementById('reading-end').getBoundingClientRect();
            const outer = document.getElementById('outer');
            const style = getComputedStyle(outer ?? document.documentElement);
            const outside = outer ? parseFloat(style.paddingBottom) : 0;
            const ringRoom = parseFloat(style.getPropertyValue('--lf-focus-region-gap'))
              + parseFloat(style.getPropertyValue('--lf-focus-ring-w'));
            const mainBox = main.getBoundingClientRect();
            const mainEnd = frame === main ? mainBox.bottom
              : mainBox.bottom - parseFloat(getComputedStyle(main).paddingBottom);
            return {frameBottom: frame.getBoundingClientRect().bottom, outside, ringRoom,
                    mainEnd, mainBottom: mainBox.bottom, endBottom: end.bottom,
                    height: innerHeight};
        }""",
            frame,
        )
        # A containing view may keep its ring outside the frame, and nothing more.
        assert geometry["outside"] <= geometry["ringRoom"], geometry
        assert geometry["frameBottom"] + geometry["outside"] == pytest.approx(
            geometry["mainEnd"], abs=1
        ), geometry
        assert geometry["mainBottom"] == pytest.approx(height, abs=1), geometry
        assert geometry["endBottom"] <= geometry["frameBottom"] + 1, geometry


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_pane_shorter_than_its_footer_keeps_its_body_and_its_controls_in_reach(
    engine, request, serve
):
    """Regions a page stacks share the window's height, so a pane can be shorter than the
    footer that holds its question. Its body keeps a line the reader can read, and Tab and
    the wheel both reach the question's last option. A pane just tall enough for its one
    line and its footer keeps both in view."""
    options = "".join(
        f'<p><button id="choice-{i}">Choice {i}</button></p>' for i in range(9)
    )
    about = "<p>What the question is about.</p>" * 12
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Stacked regions",
                "<header><h1>Stacked regions</h1></header>"
                '<div id="regions"><lf-pane id="code" label="Code">'
                '<div><p>Code</p></div><footer><button id="run">Run</button></footer>'
                f'</lf-pane><lf-pane id="notes" label="Notes"><div>{about}</div>'
                f"<footer>{options}</footer></lf-pane></div>",
                head="<style>#regions { display: grid;"
                " grid-template-rows: 110px minmax(0, 1fr); }</style>",
                layout="workspace",
            )
        ),
    )
    notes, last = page.locator("#notes"), page.locator("#choice-8")
    over = "el => el.scrollHeight - el.clientHeight"
    resized(page, 900, 900)
    assert notes.evaluate(over) == 0
    expect(last).to_be_in_viewport(ratio=1)
    resized(page, 900, 500)
    assert page.locator("#code").evaluate(over) == 0
    expect(notes.locator("p").first).to_be_in_viewport(ratio=1)
    expect(last).not_to_be_in_viewport()
    page.locator("#run").click()
    for _ in range(12):
        page.keyboard.press(next_control(engine))
        if last.evaluate("el => el === document.activeElement"):
            break
    expect(last).to_be_focused()
    expect(last).to_be_in_viewport(ratio=1)
    page.locator("#notes > footer").hover()
    page.mouse.wheel(0, -2000)
    expect(last).not_to_be_in_viewport()
    page.locator("#choice-0").hover()
    page.mouse.wheel(0, 2000)
    expect(last).to_be_in_viewport(ratio=1)


def test_a_comment_in_a_pane_leaves_its_grammar_whole(browser, serve):
    """A comment in a pane stands as a pin in the pane's own lane, over the block it
    serves. Leaf inserts nothing into the pane, so a pane whose one body element is that
    block keeps it as its one body and goes on scrolling it."""
    source = leaf_page(
        "a comment in a pane",
        """
  <lf-pane id="workspace-pane" label="Only a paragraph">
    <p id="only">A paragraph that is the whole body of its pane.</p>
  </lf-pane>
""",
        layout="workspace",
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 720)
    pane_scroll_behavior(page, page.locator("#workspace-pane"), "bounded")
    page.locator("#only").click(click_count=3)
    page.locator(".lf-response-control").click()
    page.keyboard.type("A thread on the paragraph.")
    with sending(page, "the comment on the paragraph"):
        page.keyboard.press("ControlOrMeta+Enter")
    page.keyboard.press("Escape")  # off the paragraph the send landed on, and its card
    row = page.locator('.lf-margin-lane [data-lf-margin-for="only"]')
    expect(row).to_have_count(1)
    expect(row).to_have_attribute("data-lf-place", "pin")
    expect(page.locator("#workspace-pane .lf-margin-cluster")).to_have_count(0)
    expect(page.locator("#workspace-pane > *")).to_have_count(1)
    pane_scroll_behavior(page, page.locator("#workspace-pane"), "bounded")


def test_regions_inside_a_bounded_pane_body_flow_within_the_body_that_scrolls(
    browser, serve
):
    """A pane written inside a bounded pane's body is that body's content, loose or in a
    section: it takes its natural height and the outer body scrolls it, so reading keys
    and continuity name the box that actually moves. The control is the outer pane,
    which fills the same window."""
    source = leaf_page(
        "regions inside a pane body",
        """
  <lf-pane id="host" label="Host"><div id="host-body">
    <p>Host start</p>
    <section>
      <lf-pane id="inner-pane" label="Inner pane">
        <div><p>Start</p><div style="height: 900px"></div><p>End</p></div>
      </lf-pane>
    </section>
    <lf-pane id="loose-pane" label="Loose pane">
      <div><p>Start</p><div style="height: 900px"></div><p>End</p></div>
    </lf-pane>
  </div></lf-pane>
""",
        layout="workspace",
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 720)
    pane_scroll_behavior(page, page.locator("#host"), "bounded")
    for inner in ("#inner-pane", "#loose-pane"):
        pane_scroll_behavior(page, page.locator(inner), "flow")
    fits = "body => body.scrollHeight <= body.clientHeight"
    readings = {
        id: {
            "scroll_behavior": reading_regions.reading_of(page.locator(f"#{id} > div"))[
                "behavior"
            ],
            "scroller": reading_regions.reading_of(page.locator(f"#{id}"))[
                "scrollerId"
            ],
            "fits": page.locator(f"#{id} > div").evaluate(fits),
        }
        for id in ("inner-pane", "loose-pane")
    }
    assert readings == {
        "inner-pane": {
            "scroll_behavior": "flow",
            "scroller": "host-body",
            "fits": True,
        },
        "loose-pane": {
            "scroll_behavior": "flow",
            "scroller": "host-body",
            "fits": True,
        },
    }
    assert not page.locator("#host-body").evaluate(fits)


def test_a_release_page_is_wide_and_keeps_the_log_on_its_newest_line(browser, serve):
    """A dashboard of body and sticky decision track: the header and metrics span
    the page, the body's full-width status banner and evidence share the body's edges,
    the decision rail stays short enough not to scroll at desktop height, and the checks
    table fills its section. On a narrow window the rail stacks under the body, and the
    bounded log opens on its newest line. Paper shows the log whole."""
    example = named_source("live-progress")
    context = browser.new_context(viewport={"width": 1600, "height": 1000})
    page = open_page(browser, live_url(serve(example)), context=context)
    body = ["lp-current-state", "lp-checks", "lp-log", "lp-release"]
    ids = [*body, "lp-rollback-region", "lp-status", "lp-checks-table", "lp-lede"]
    boxes = f"""() => {{
      const read = Object.fromEntries({ids!r}.map(id =>
        [id, document.getElementById(id).getBoundingClientRect().toJSON()]));
      const main = document.querySelector('main');
      const style = getComputedStyle(main);
      const box = main.getBoundingClientRect();
      const left = box.left + parseFloat(style.paddingLeft);
      const right = box.right - parseFloat(style.paddingRight);
      read.main = {{left, right, width: right - left}};
      const track = document.querySelector('#lp-rail');
      const trackBox = track.getBoundingClientRect();
      const trackStyle = getComputedStyle(track);
      read.track = {{
        right: trackBox.right,
        width: trackBox.width,
        clientHeight: track.clientHeight,
        scrollHeight: track.scrollHeight,
        contentWidth: trackBox.width - parseFloat(trackStyle.paddingLeft)
          - parseFloat(trackStyle.paddingRight),
        contentRight: trackBox.right - parseFloat(trackStyle.paddingRight),
      }};
      return read;
    }}"""

    wide = page.evaluate(boxes)
    page_box = wide["main"]
    assert page_box["width"] > 1080, "the page should take the room past the wide width"
    assert wide["lp-lede"]["left"] == pytest.approx(page_box["left"], abs=1)
    assert wide["lp-status"]["left"] == pytest.approx(page_box["left"], abs=1)
    assert wide["lp-status"]["right"] == pytest.approx(page_box["right"], abs=1)
    for edge in ("left", "right"):
        assert {round(wide[i][edge]) for i in body} == {round(wide[body[0]][edge])}
    assert wide["lp-current-state"]["left"] == pytest.approx(page_box["left"], abs=1)
    assert wide["track"]["right"] == pytest.approx(page_box["right"], abs=1)
    assert wide["track"]["scrollHeight"] <= wide["track"]["clientHeight"] + 1, (
        "the decision rail should stay compact and avoid nested scrolling on desktop"
    )
    assert wide["lp-rollback-region"]["right"] == pytest.approx(
        wide["track"]["contentRight"], abs=1
    )
    assert wide["lp-log"]["right"] < wide["lp-rollback-region"]["left"]
    assert wide["lp-checks-table"]["width"] > wide["lp-checks"]["width"] - 48
    listing = page.locator("#lp-live-log pre")
    assert listing.evaluate(
        "pre => pre.scrollHeight > pre.clientHeight && "
        "pre.scrollHeight - pre.scrollTop - pre.clientHeight <= 2"
    ), "the bounded log should open on its newest line"
    assert page.evaluate("scrollY") == 0, "following the log should not move the page"
    page.locator("#lp-live-log").scroll_into_view_if_needed()
    expect(page.locator("#lp-live-log figcaption")).to_be_in_viewport()

    resized(page, 900, 600)
    short = page.evaluate(boxes)
    assert short["track"]["scrollHeight"] <= short["track"]["clientHeight"] + 1, (
        "the decision rail should stay compact without scrolling even on a short 900x600 window"
    )

    resized(page, 560, 900)
    narrow = page.evaluate(boxes)
    assert narrow["lp-rollback-region"]["top"] >= narrow["lp-release"]["bottom"]
    assert narrow["track"]["width"] == narrow["lp-log"]["width"]
    assert narrow["lp-rollback-region"]["width"] == narrow["track"]["contentWidth"]

    page.emulate_media(media="print")
    assert listing.evaluate("pre => getComputedStyle(pre).maxHeight") == "none"


FEED_PAGE = leaf_page(
    "A feed that follows its newest entry",
    """<h1>Feed</h1>
<div id="feed" data-bound="end"></div>""",
)


def test_a_bound_at_its_end_follows_a_rebuilt_feed_until_the_user_scrolls_back(
    browser, serve
):
    """A widget that replaces its children on every change stays on its newest entry
    while the user is at the end, and leaves a user who scrolled back where they
    stopped."""
    page = open_page(browser, live_url(serve(FEED_PAGE)))
    rebuild = """count => document.getElementById('feed').replaceChildren(
      ...Array.from({length: count}, (_, i) => Object.assign(
        document.createElement('p'), {textContent: `entry ${i}`})))"""
    at_end = """() => { const feed = document.getElementById('feed');
      return feed.scrollHeight > feed.clientHeight
        && feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 2; }"""
    page.evaluate(rebuild, 60)
    page.wait_for_function(at_end)
    page.evaluate(rebuild, 90)
    page.wait_for_function(at_end)

    # The bound follows its end during resize delivery. Its continuation cue reads
    # that final position in the same paint, even if reach observed the old one first.
    resized_end = page.locator("#feed").evaluate(
        """el => new Promise(resolve => {
          let shrinking = false;
          const sizes = new ResizeObserver(() => {
            if (!shrinking) {
              requestAnimationFrame(() => {
                shrinking = true;
                el.style.maxHeight = '200px';
              });
              return;
            }
            queueMicrotask(() => {
              sizes.disconnect();
              resolve({more: el.hasAttribute('data-lf-more-below'),
                       remaining: el.scrollHeight - el.clientHeight - el.scrollTop});
            });
          });
          sizes.observe(el);
        })"""
    )
    assert resized_end["remaining"] <= 2, resized_end
    assert not resized_end["more"], resized_end

    page.locator("#feed").evaluate("feed => feed.scrollTop = 200")
    page.wait_for_function("() => document.getElementById('feed').scrollTop === 200")
    page.evaluate(rebuild, 120)
    page.evaluate("() => new Promise(requestAnimationFrame)")
    assert page.locator("#feed").evaluate("feed => feed.scrollTop") == 200


STREAMED_LOG = (
    '<h1 id="t">Deploy</h1><div id="log" data-bound="end" tabindex="0">'
    + "".join(
        f'<p>Entry {n}: <a href="#t">shard {n}</a> copied.</p>' for n in range(30)
    )
    + '<p style="white-space: nowrap">Copied: '
    + "shard-0 " * 60
    + "</p></div>"
)
STREAMED_LOG_PAGE = leaf_page("A log a stream feeds", STREAMED_LOG)

# A page that follows its own log until the reader's input (`followUntilInput`). It
# starts by putting the log at its top, since the log opens at its end and a write of
# that end may move nothing. At each of the log's `scroll` events it first puts the log
# at 20 px, where Leaf then hears it stand, and then jumps it to its end, which the
# browser tells the page of only at the next rendering update: so whenever the reader's
# key or wheel arrives, the log stands at its end in a jump the page has yet to hear of.
# The input stops the following, and at the jump's `scrollend` the page appends one
# line and records where the log stood before it and, once Leaf has heard the line,
# after it (`firstUpdate`).
FOLLOWED_LOG_PAGE = leaf_page(
    "A log its page follows",
    STREAMED_LOG,
    head="""<script>
window.followUntilInput = (log) => new Promise((ready) => {
  const follow = new AbortController();
  const options = { signal: follow.signal };
  const latest = () => { log.scrollTop = log.scrollHeight; };

  // The document hears the earlier offset. The scroller then jumps to Latest.
  window.addEventListener("scroll", (event) => {
    if (event.target === log) log.scrollTop = 20;
  }, { ...options, capture: true });
  log.addEventListener("scroll", () => { latest(); ready(); }, options);

  const reader = () => {
    follow.abort();
    window.firstUpdate = new Promise((observed) => {
      log.addEventListener("scrollend", () => {
        const before = log.scrollTop;
        log.append(Object.assign(document.createElement("p"), { textContent: "New entry" }));
        queueMicrotask(() => observed({ before, after: log.scrollTop }));
      }, { once: true });
    });
  };
  for (const type of ["keydown", "wheel"])
    window.addEventListener(type, reader, { ...options, passive: true, capture: true });
  requestAnimationFrame(() => { log.scrollTop = 0; });
});
</script>""",
)


@pytest.mark.parametrize("aim", ["PageUp", "wheel"])
def test_the_next_line_after_a_scroll_up_leaves_the_reader_where_the_page_put_them(
    firefox_browser, serve, aim
):
    """A page's script keeps its log at its end, and the reader presses PageUp or wheels
    up while a jump to the end is one the browser has yet to tell the page of. The next
    line to arrive leaves the reader where they stand. Firefox applies a key's or a
    wheel's scroll a frame or more after the input, and Leaf's keeper of the log's end
    writes nothing from the input until that scroll ends (dom/scrolling.js,
    `aimScroll`). Taken as starting where the page last heard the log stand, before the
    jump, the input's scroll would end at the jump's own `scrollend`, and the keeper
    would write the end for that line, pulling the reader down to it and cancelling
    their scroll."""
    page = open_page(firefox_browser, live_url(serve(FOLLOWED_LOG_PAGE)))
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1280, 900)
    log = page.locator("#log")
    log.focus()
    box = log.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.evaluate("() => window.followUntilInput(document.getElementById('log'))")
    if aim == "wheel":
        page.mouse.wheel(0, -300)
    else:
        page.keyboard.press(aim)
    # Firefox may dispatch the wheel after `mouse.wheel` returns.
    page.wait_for_function("() => window.firstUpdate")
    update = page.evaluate("() => window.firstUpdate")
    assert update["after"] <= update["before"] + 1, update


def test_a_log_follows_text_it_gains_and_opens_at_its_end_once_drawn(
    browser, serve, subtests
):
    """A `<pre>` log grows by text alone, which resizes no element a size observer
    reports, and a log mounted under a `display: none` ancestor has no end until it is
    drawn. An end keeper that misses either leaves the `<pre>` short of its end, or the
    late log opened at its top. End pressed at a log's end starts a scroll that moves
    nothing; a log emptied and refilled while it runs is clamped to its top in between,
    and a keeper that deferred its writes for that scroll would miss the clamp and leave
    the refilled log short of its end. A wheel across the log does hold the keeper's
    writes until its scroll ends, and a keeper that stopped reading the box meanwhile
    would take that clamp for the reader's move and leave the log at its top."""
    entries = "<p>Entry</p>" * 60
    lines = "\n".join(f"line {i}" for i in range(60))
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Logs that follow their ends",
                    "<h1>Logs</h1>"
                    '<pre id="text-log" data-bound="end"'
                    f' style="max-block-size: 200px; overflow: auto">{lines}</pre>'
                    '<div id="undrawn" style="display: none">'
                    f'<div id="late-log" data-bound="end">{entries}</div></div>'
                    f'<div id="keyed-log" data-bound="end" tabindex="0">{entries}</div>'
                    f'<div id="wheeled-log" data-bound="end">{entries}</div>',
                )
            )
        ),
    )
    resized(page, 1280, 900)
    at_end = """(id) => { const log = document.getElementById(id);
      return log.scrollHeight > log.clientHeight
        && log.scrollHeight - log.scrollTop - log.clientHeight <= 2; }"""
    with subtests.test(log="text"):
        page.wait_for_function(at_end, arg="text-log")
        page.evaluate(
            """() => { const pre = document.getElementById('text-log');
              for (let i = 0; i < 10; i++) pre.append(`\\nappended ${i}`); }"""
        )
        page.wait_for_function(at_end, arg="text-log")
    with subtests.test(log="drawn late"):
        rendered(page)
        page.evaluate(
            "() => { document.getElementById('undrawn').style.display = ''; }"
        )
        page.wait_for_function(at_end, arg="late-log")
    with subtests.test(log="refilled after a key at its end"):
        page.wait_for_function(at_end, arg="keyed-log")
        page.locator("#keyed-log").focus()
        # Held frames keep End's scroll under way, however slow the machine.
        with held_frames(page):
            page.keyboard.press("End")
            page.evaluate(
                """async () => { const log = document.getElementById('keyed-log');
                  const entries = [...log.children];
                  log.replaceChildren();
                  await Promise.resolve();
                  log.append(...entries); }"""
            )
        page.wait_for_function(at_end, arg="keyed-log")
    with subtests.test(log="refilled during a wheel across it"):
        page.wait_for_function(at_end, arg="wheeled-log")
        # The wheel across holds the keeper's writes until its scroll ends, and the log
        # is emptied and refilled as the wheel is heard, inside that scroll: the clamp
        # to its top is layout's, not the reader's.
        widgets_workspaces_and_bounds.refill_on_wheel(page.locator("#wheeled-log"))
        page.locator("#wheeled-log").hover()
        page.mouse.wheel(-300, 0)
        widgets_workspaces_and_bounds.wheel_scroll_ended.wait(page)
        assert page.evaluate(at_end, "wheeled-log")


def test_a_declared_inner_scroller_can_be_rebuilt_without_taking_a_nested_bound(
    browser, serve
):
    """A `[data-lf-bound-box]` descendant moves the bound off its host and onto itself
    while skipping matches inside nested bounds. Replacing that box registers its
    successor and resumes following its end."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Nested bounded listings",
                '<h1>Logs</h1><div id="outer" data-bound="end">'
                '<div id="inner" data-bound="start"><div id="nested-listing">'
                + "<p>Nested entry</p>" * 30
                + '</div></div><div id="listing"></div></div>',
                head="<style>#outer, #inner { --lf-bound: 120px; }</style>",
            )
        ),
    )
    page.evaluate(
        """() => {
          document.getElementById('nested-listing').setAttribute('data-lf-bound-box', '');
          document.getElementById('listing').setAttribute('data-lf-bound-box', '');
        }"""
    )
    hosts = ["outer", "inner"]
    assert reading_regions.region_bodies(page, hosts) == {
        "outer": "listing",
        "inner": "nested-listing",
    }
    styles = page.evaluate(
        """() => {
          const read = (id) => {
            const el = document.getElementById(id);
            const cs = getComputedStyle(el);
            return {
              inner: el.hasAttribute('data-lf-bound-inner'),
              overflowY: cs.overflowY,
              maxBlockSize: cs.maxBlockSize,
              holds: cs.getPropertyValue('--lf-holds-height').trim(),
            };
          };
          return { outer: read('outer'), listing: read('listing') };
        }"""
    )
    assert styles == {
        "outer": {
            "inner": True,
            "overflowY": "visible",
            "maxBlockSize": "none",
            "holds": "0",
        },
        "listing": {
            "inner": False,
            "overflowY": "auto",
            "maxBlockSize": "120px",
            "holds": "1",
        },
    }, styles
    page.evaluate(
        """() => {
          const box = document.createElement('div');
          box.id = 'replacement';
          box.setAttribute('data-lf-bound-box', '');
          box.innerHTML = '<p>Arrived entry</p>'.repeat(60);
          document.getElementById('listing').replaceWith(box);
        }"""
    )
    page.wait_for_function(
        """() => { const box = document.getElementById('replacement');
          return box.scrollHeight > box.clientHeight &&
            box.scrollHeight - box.scrollTop - box.clientHeight <= 2; }"""
    )
    assert reading_regions.region_bodies(page, hosts) == {
        "outer": "replacement",
        "inner": "nested-listing",
    }


def test_logs_in_a_hidden_tab_open_on_their_newest_entries(browser, serve):
    """A bounded log in a tab the user is not viewing grows, and another arrives,
    without Leaf styling or measuring either while the tab is hidden. Opening the tab
    shows each log's newest entry, every time the logs grew while hidden. Such a read
    makes the browser style the hidden panel first, and in Chromium that forced pass can
    leave a decided suggestion's retired words showing."""
    entry = "<p>Entry: the deploy copied a shard to the new key format.</p>"

    def source(later):
        arrived = (
            f'<div id="later" data-bound="end">{entry * 30}</div>' if later else ""
        )
        return leaf_page(
            "Logs in a hidden tab",
            '<h1>Deploy</h1><section><lf-tabs id="views">'
            '<lf-tab id="summary" label="Summary"><p>Running.</p></lf-tab>'
            f'<lf-tab id="history" label="History"><div id="log" data-bound="end">'
            f"{entry * 30}</div>{arrived}</lf-tab></lf-tabs></section>",
        )

    page = open_page(browser, live_url(serve(source(False))))
    resized(page, 1280, 900)
    tabs = page.locator("#views")
    summary = tabs.get_by_role("tab", name="Summary", exact=True)
    history = tabs.get_by_role("tab", name="History", exact=True)
    page.evaluate(
        """() => {
          window.lfAsked = [];
          const inLog = (el) =>
            el instanceof Element && document.getElementById('history')
              .contains(el.closest('[data-lf-bound]'));
          const style = window.getComputedStyle;
          window.getComputedStyle = function (el, ...rest) {
            if (inLog(el)) window.lfAsked.push(`style ${el.localName}`);
            return style.call(this, el, ...rest);
          };
          for (const name of ['scrollTop', 'scrollHeight', 'clientHeight']) {
            const read = Object.getOwnPropertyDescriptor(Element.prototype, name);
            Object.defineProperty(Element.prototype, name, {
              ...read,
              get() {
                if (inLog(this)) window.lfAsked.push(`${name} ${this.localName}`);
                return read.get.call(this);
              },
            });
          }
        }"""
    )
    grow = """([id, count]) => document.getElementById(id).append(
      ...Array.from({length: count}, (_, i) => Object.assign(
        document.createElement('p'), {textContent: `Arrived ${i}`})))"""
    at_end = """() => ['log', 'later'].every((id) => {
      const log = document.getElementById(id);
      return log.scrollHeight > log.clientHeight
        && log.scrollHeight - log.scrollTop - log.clientHeight <= 2; })"""

    expect(summary).to_have_attribute("aria-selected", "true")
    stamp_page(serve.page_dir, source(True), "a second log arrives")
    wait_for_revision(page, 2)
    for _ in range(2):
        expect(summary).to_have_attribute("aria-selected", "true")
        page.evaluate(grow, ["log", 20])
        page.evaluate(grow, ["later", 20])
        rendered(page)
        assert page.evaluate("() => window.lfAsked.splice(0)") == []
        history.click()
        page.wait_for_function(at_end)
        summary.click()
        page.evaluate("() => window.lfAsked.splice(0)")


def test_closed_details_region_is_not_sampled_until_open(browser, serve):
    url = serve(
        leaf_page(
            "Log in a disclosure",
            '<details id="history"><summary>History</summary>'
            '<div id="log" data-bound="end"><p>Entry</p></div></details>',
        )
    )
    page = open_page(browser, live_url(url))
    closed = reading_regions.region_ids(page)
    assert "lf-region:log:bound" in closed["registered"]
    assert "lf-region:log:bound" not in closed["sampled"]
    page.locator("#history summary").click()
    assert "lf-region:log:bound" in reading_regions.region_ids(page)["sampled"]


def revised_log(first, last):
    """A page whose log bounded at its end holds entries `first` to `last`."""
    filler = "".join(
        f"<p>Filler paragraph {n}, long enough to occupy a line of reading.</p>"
        for n in range(20)
    )
    entries = "".join(
        f"<p>Entry {n}: the deploy copied shard {n} to the new key format.</p>"
        for n in range(first, last)
    )
    return leaf_page(
        "a revised log",
        f'<h1 id="t">Deploy</h1>{filler}<div id="log" data-bound="end">{entries}'
        f"</div>{filler}",
    )


def test_a_revision_leaves_a_following_log_at_its_end_and_a_reader_on_their_line(
    browser, serve
):
    """A bounded log is a reading region, so a revision restores the place the user had
    in it. The place of a log following its newest entry is its end: restoring the line
    that stood at its top would have left the user above the entries the revision
    added, and ended the following. A user who scrolled back keeps the line they were
    reading, however many entries arrived above it."""
    url = serve(revised_log(10, 60))
    page = open_page(browser, live_url(url))
    resized(page, 1280, 900)
    log = page.locator("#log")
    at_end = """log => log.scrollHeight > log.clientHeight
      && log.scrollHeight - log.scrollTop - log.clientHeight <= 2"""
    page.wait_for_function(f"({at_end})(document.getElementById('log'))")
    page.evaluate(
        """log => { const at = log.getBoundingClientRect();
          document.scrollingElement.scrollBy({
            top: at.top + at.height / 2 - innerHeight / 2, behavior: 'instant'}); }""",
        log.element_handle(),
    )
    scroll_settled(page)

    (serve.page_dir / "index.html").write_text(revised_log(10, 80))
    told(page)
    expect(log.locator("p")).to_have_count(70)
    rendered(page)
    assert log.evaluate(at_end), "the revision left the log above its newest entries"

    # Scrolled back to Entry 30, with ten entries arriving above it.
    reading = log.locator("p", has_text="Entry 30:")
    log.evaluate(
        """(log, line) => log.scrollTop += line.getBoundingClientRect().top
          - log.getBoundingClientRect().top""",
        reading.element_handle(),
    )
    scroll_settled(page, "#log")
    where = """([log, line]) => line.getBoundingClientRect().top
      - log.getBoundingClientRect().top"""
    handles = [log.element_handle(), reading.element_handle()]
    before = page.evaluate(where, handles)
    (serve.page_dir / "index.html").write_text(revised_log(0, 80))
    told(page)
    expect(log.locator("p")).to_have_count(80)
    rendered(page)
    after = page.evaluate(
        where,
        [log.element_handle(), log.locator("p", has_text="Entry 30:").element_handle()],
    )
    assert after == pytest.approx(before, abs=2), "the reader lost their line"
    assert not log.evaluate(at_end)


def test_a_revision_that_rebounds_a_log_changes_how_it_follows(browser, serve):
    """A revision that changes a log's bound in place takes effect on the log as it
    stands: bounded at its start, entries arriving below a reader at its end leave them
    where they were; rebounded at its end, entries arriving keep a reader at its end
    there; unbounded, it is no reading region, and bounded again it is the same region
    it was."""

    def source(bound):
        attr = f' data-bound="{bound}"' if bound else ""
        entries = "".join(f"<p>Entry {n}</p>" for n in range(60))
        return leaf_page(
            "A rebounded log",
            f'<h1>Deploy</h1><div id="log"{attr}>{entries}</div>',
            head="<style>#log { --lf-bound: 160px; }</style>",
        )

    page = open_page(browser, live_url(serve(source("start"))))
    log = page.locator("#log")
    at_end = """log => log.scrollHeight > log.clientHeight
      && log.scrollHeight - log.scrollTop - log.clientHeight <= 2"""
    append = """(log, count) => log.append(...Array.from({length: count}, (_, n) =>
      Object.assign(document.createElement('p'), {textContent: `Arrived ${n}`})))"""

    def region():
        return reading_regions.region_body(page, "lf-region:log:bound")

    assert region() == "log"
    log.evaluate("log => { log.scrollTop = log.scrollHeight; }")
    scroll_settled(page, "#log")
    log.evaluate(append, 10)
    rendered(page)
    assert not log.evaluate(at_end), "a log bounded at its start followed its entries"

    stamp_page(serve.page_dir, source("end"), "bound the log at its end")
    wait_for_revision(page, 2)
    expect(log).to_have_attribute("data-lf-bound", "end")
    log.evaluate("log => { log.scrollTop = log.scrollHeight; }")
    scroll_settled(page, "#log")
    log.evaluate(append, 10)
    page.wait_for_function(f"({at_end})(document.getElementById('log'))")

    stamp_page(serve.page_dir, source(None), "unbound the log")
    wait_for_revision(page, 3)
    expect(log).not_to_have_attribute("data-lf-bound", re.compile(".*"))
    assert region() is None

    stamp_page(serve.page_dir, source("end"), "bound the log again")
    wait_for_revision(page, 4)
    expect(log).to_have_attribute("data-lf-bound", "end")
    assert region() == "log"


def test_a_log_a_widget_bounds_under_a_slow_provider_opens_at_its_end(browser, serve):
    """A widget whose provider is yet to be built draws its log at once, and a log bounded
    at its end shows its newest entry in the first frame it is drawn in, rather than its
    first entries until the provider is built and then a jump."""
    module = (WIDGET_FIXTURES / "slow-provider-log.js").read_text()
    entry = {
        "description": "A log under a provider that takes a while to build.",
        "attributes": {"properties": {}, "required": ["id"]},
        "content": "empty",
    }
    # The provider is built once the first frame that draws the log has read how far
    # the log stands from its end.
    frames = """(() => {
      let build;
      window.lfBuilt = new Promise((resolve) => { build = resolve; });
      const read = () => {
        const log = document.getElementById('log');
        if (!log || log.scrollHeight <= log.clientHeight)
          return requestAnimationFrame(read);
        window.lfFirstFrame = log.scrollHeight - log.scrollTop - log.clientHeight;
        build();
      };
      requestAnimationFrame(read);
    })()"""
    page = open_page(
        browser,
        serve(
            leaf_page("A slow log", '<lf-slow-log id="probe"></lf-slow-log>'),
            layer_widgets={"lf-slow-log.js": module},
            layer_registry={"lf-slow-log": entry},
        ),
        init_script=frames,
    )
    page.wait_for_function("() => window.lfFirstFrame !== undefined")
    assert page.evaluate("window.lfFirstFrame") <= 2


def test_a_bound_a_revision_gives_a_log_s_part_takes_its_box_from_the_log(
    browser, serve
):
    """A log scrolls an inner box its widget marks `data-lf-bound-box`. A revision that
    bounds the part holding that box hands the box to the part, and the log scrolls
    itself again, so a reading key over the log's own words scrolls the log. The part
    keeps the box's cues for what it holds above and below where it stands."""

    def source(bound_part):
        part = ' data-bound="start"' if bound_part else ""
        return leaf_page(
            "A log whose part takes a bound",
            '<h1>Logs</h1><div id="outer" data-bound="end">'
            + "<p>Outer entry</p>" * 30
            + f'<div id="part"{part}><div id="listing">'
            + "<p>Part entry</p>" * 30
            + "</div></div></div>",
            head="<style>#outer, #part { --lf-bound: 160px; }</style>",
        )

    page = open_page(browser, live_url(serve(source(False))))
    page.evaluate(
        "() => document.getElementById('listing').setAttribute('data-lf-bound-box', '')"
    )
    reading_regions.region_bodies_are.wait(page, {"outer": "listing"})
    stamp_page(serve.page_dir, source(True), "bound the part")
    wait_for_revision(page, 2)
    reading_regions.region_bodies_are.wait(page, {"outer": "outer", "part": "listing"})
    page.wait_for_function(
        """() => { const box = document.getElementById('listing');
          const above = box.scrollTop > 2;
          const below = box.scrollHeight - box.scrollTop - box.clientHeight > 2;
          return (above || below)
            && box.hasAttribute('data-lf-more-above') === above
            && box.hasAttribute('data-lf-more-below') === below; }"""
    )


def test_monitoring_evidence_moves_without_stealing_position_or_the_summary(
    browser, serve
):
    """Replaceable log evidence does not become the authority for release state.

    The release escape path is a question the operator answers: the page lists it
    among its questions, and the pick reaches the agent as an action naming the option."""
    example = named_source("live-progress")
    page = open_page(browser, live_url(serve(example)))
    expect_questions_answered(page, "0/1")
    with sending(page, "the rollback pick"):
        page.locator("#lp-rollback-now").click()
    pick = events_model.read_events(serve.page_dir)[-1]
    assert (pick["kind"], pick["widget"], pick["verb"]) == (
        "action",
        "lp-rollback",
        "choose",
    )
    assert pick["detail"] == {"value": ["lp-rollback-now"]}
    expect_questions_answered(page, "1/1")

    log = page.locator("#lp-live-log")
    listing = log.locator("pre")

    # A user who scrolled back through the log stays where they stopped.
    listing.evaluate("pre => pre.scrollTop = 120")
    page.wait_for_function(
        "() => document.querySelector('#lp-live-log pre').scrollTop === 120"
    )
    original = listing.text_content()
    page_data_model.cmd_data_set(
        serve.page_dir,
        "release-log",
        f"{original.rstrip()}\n14:24:49 observer  checkout remains healthy\n",
    )
    told(page)
    expect(log).to_contain_text("14:24:49 observer  checkout remains healthy")
    assert listing.evaluate("pre => pre.scrollTop") == 120

    # One at the end follows what arrives there.
    listing.evaluate("pre => pre.scrollTop = pre.scrollHeight")
    page_data_model.cmd_data_set(
        serve.page_dir,
        "release-log",
        f"{listing.text_content().rstrip()}\n14:24:54 observer  sample=49 healthy\n",
    )
    told(page)
    expect(log).to_contain_text("14:24:54 observer  sample=49 healthy")
    page.wait_for_function(
        """() => { const pre = document.querySelector('#lp-live-log pre');
          return pre.scrollHeight - pre.scrollTop - pre.clientHeight <= 2; }"""
    )

    current = (serve.page_dir / "index.html").read_text(encoding="utf-8")
    incorporated = current
    revisions = (
        (
            "Replacing <code>checkout-v1</code> · last checked at 14:24:44",
            "Expanding to 100% traffic · last checked at 14:25:10",
        ),
        (
            "<strong>Paused at 25%.</strong>",
            "<strong>Promoting to 100%.</strong>",
        ),
        (
            (
                "This time one is missing from the finance export: order 18427, which "
                "was partly refunded."
            ),
            "The export now holds every order.",
        ),
        (
            '<dl id="lp-k-traffic" class="lf-metric"><dt>Traffic on v2</dt><dd><strong>25%</strong> <small>paused at 14:09</small></dd></dl>',
            '<dl id="lp-k-traffic" class="lf-metric"><dt>Target traffic</dt><dd><strong>100%</strong> <small>expanding</small></dd></dl>',
        ),
        (
            '<dl id="lp-k-checks" class="lf-metric"><dt>Checks passing</dt><dd><strong>4 of 5</strong> <small>finance export failing</small></dd></dl>',
            '<dl id="lp-k-checks" class="lf-metric"><dt>Checks passing</dt><dd><strong>5 of 5</strong> <small>all checks green</small></dd></dl>',
        ),
        (
            '<small class="lf-tag danger">blocked · now</small>',
            '<small class="lf-tag ok">done · 14:25</small>',
        ),
        (
            "The finance export is one row short.",
            "All five production checks pass.",
        ),
        (
            '<li id="lp-step-promote" class="lp-step"><span class="lp-step-num">4</span><div class="lp-step-head"><strong>Expand to 100%</strong><small class="lf-tag">planned</small>',
            '<li id="lp-step-promote" class="lp-step"><span class="lp-step-num">4</span><div class="lp-step-head"><strong>Expand to 100%</strong><small class="lf-tag warn">active · now</small>',
        ),
        (
            "The finance export is stopping the release.",
            "All five checks pass. Promotion is running.",
        ),
        (
            '<span class="lf-tag danger release-check-result" data-status="fail">Fail</span>',
            '<span class="lf-tag ok release-check-result" data-status="pass">Pass</span>',
        ),
        (
            '<td align="right">1,999 rows</td>',
            '<td align="right">2,000 rows</td>',
        ),
    )
    # The example's line wrapping is layout, not content: match each passage across
    # whatever whitespace the source wraps it with.
    for before, after in revisions:
        pattern = r"\s+".join(map(re.escape, before.split()))
        pattern = re.sub(r">(?!$)", r"\\s*>\\s*", pattern)
        pattern = re.sub(r">$", r"\\s*>", pattern)
        pattern = re.sub(r"(?<!^)<", r"\\s*<", pattern)
        incorporated, count = re.subn(
            pattern, lambda _, after=after: after, incorporated, count=1
        )
        assert count == 1, before
    stamp = stamp_page(
        serve.page_dir,
        incorporated,
        "Pass the finance check and promote checkout-v2",
    )
    wait_for_revision(page, stamp["version"])
    expect(page.locator("#lp-lede")).to_contain_text("Expanding")
    expect(page.locator("#lp-current-state")).to_contain_text("Promoting to 100%")
    expect(page.locator("#lp-k-traffic dd strong")).to_have_text("100%")
    expect(page.locator("#lp-k-checks dd strong")).to_have_text("5 of 5")
    expect(page.locator("#lp-step-checks small")).to_have_text("done · 14:25")
    expect(page.locator("#lp-step-promote small")).to_have_text("active · now")
    expect(page.locator("#lp-checks-note")).to_have_text(
        "All five checks pass. Promotion is running."
    )
    expect(page.locator("#lp-check-finance .release-check-result")).to_have_text("Pass")
    expect(log).to_contain_text("14:24:49 observer  checkout remains healthy")


def test_focused_pane_keeps_its_inset_ring_above_lifted_body_content(browser, serve):
    """A keyboard-focused pane paints all four sides of its inset focus ring over
    positioned elements with higher z-index inside its scrolling body."""
    source = leaf_page(
        "Focused pane ring",
        """<header><h1>Focused pane ring</h1><button id="before" type="button">Start</button></header>
<lf-pane id="queue" label="Queue">
  <div id="queue-body">
    <div id="pane-z3">Elevated pane content</div>
  </div>
</lf-pane>""",
        head="""<style>
#pane-z3 {
  position: relative;
  z-index: 3;
  height: 1100px;
  margin: -24px;
  background: #ffd6d6;
}
</style>""",
        layout="workspace",
    )
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = open_page(browser, serve(source), context=context)
    body = page.locator("#queue-body")
    pane_scroll_behavior(page, page.locator("#queue"), "bounded")
    page.locator("#before").click()
    for _ in range(4):
        page.keyboard.press("Tab")
        if body.evaluate("el => el === document.activeElement"):
            break
    expect(body).to_be_focused()
    rendered(page)
    ring_ink = tuple(int(n) for n in re.findall(r"\d+", token_colour(page, "--lf-ok")))
    edges = mark_edges(page, "queue-body", ring_ink)
    assert all(min(widths) >= 1 for widths in edges.values()), edges
