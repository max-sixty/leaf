"""Root tabs, page tabs, side lists and a page's parts: switching views, fragments and
history, the stuck strip and the headers stacked under it, and queue rows and groups."""

import re
from datetime import UTC, datetime, timedelta

import pytest
from interact_support import append_command
from playwright.sync_api import expect
from render_cases_interaction import HOLD_MOTION, live_url, panel_comment
from render_cases_layout import SHOT_SRC, SHOTS, token_colour
from render_harness import (
    clocked,
    displayed,
    hold_routes,
    holding,
    leaf_page,
    open_page,
    open_threads,
    pane_scroll_behavior,
    panel_says,
    post_event,
    resized,
    root_overflow,
    scroll_settled,
    sending,
    stamp_page,
    told,
    undo,
    wait_for_revision,
)

from browser.threads import open_panel_thread
from browser.widgets import hear_walks, walks_said
from leaf.source import render_probes as render_probes_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import PANEL_THREAD, devtools
from leaf_dev.example_data import named_source

ROOT_TABS_PAGE = named_source("root-tabs")
ROOT_PARTS_PAGE = named_source("root-parts")


def test_a_url_into_a_hidden_root_view_lands_once_the_view_is_built(browser, serve):
    """The browser lands a fragment while every view still stacks, before the view holder
    has hidden the others or put up its strip. The page lands it again once widgets
    have upgraded, by the browser's own rule, and the state read that follows moves
    nothing."""
    url = serve(ROOT_TABS_PAGE)
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    held = []
    page.route("**/api/state*", lambda route: held.append(route))
    page.goto(f"{url}#evidence-sign-in", wait_until="load")
    render_probes_model.wait_for_probe(page, "upgraded")
    assert page.locator("body").get_attribute("data-lf-presented") is None
    expect(page.locator("#evidence-tab")).not_to_have_attribute(
        "hidden", re.compile(".*")
    )
    landing = page.evaluate(
        """() => ({
          target: document.querySelector('#evidence-sign-in')
            .getBoundingClientRect().top,
          edge: parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop),
          scroll: document.scrollingElement.scrollTop,
        })"""
    )
    assert landing["target"] == pytest.approx(landing["edge"], abs=1), landing

    assert held, "the state read completed before the upgraded landing was observed"
    held.pop().continue_()
    page.unroute("**/api/state*")
    wait_until_ready(page)
    scroll_settled(page)
    assert page.evaluate("document.scrollingElement.scrollTop") == pytest.approx(
        landing["scroll"], abs=1
    )


def test_pointer_tab_underline_moves_without_delaying_the_view(chromium_browser, serve):
    """Only adjacent pointer selections travel; a new input retargets or ends the cue.
    Firefox draws no travel, since it transitions no `anchor()` position
    (`browser/browser-support.md`, "Tab underline travel between anchors")."""
    source = leaf_page(
        "Selection motion",
        '<h1>Selection motion</h1><section><lf-tabs id="moving-tabs">'
        + "".join(
            f'<lf-tab id="view-{i}" label="View number {i}"><p>Content {i}</p></lf-tab>'
            for i in range(6)
        )
        + '</lf-tabs><lf-tabs id="side-tabs" list="side">'
        '<lf-tab id="side-a" label="First" summary="First context"><p>First.</p></lf-tab>'
        '<lf-tab id="side-b" label="Second" summary="Second context"><p>Second.</p></lf-tab>'
        "</lf-tabs></section>",
        head="<style>#moving-tabs { max-width:480px }</style>",
    )
    page = open_page(
        chromium_browser,
        serve(source),
        init_script="""document.addEventListener('transitionrun', event => {
          if (!event.target.matches('.lf-tab-selection')) return;
          for (const animation of event.target.getAnimations()) {
            animation.pause();
            animation.currentTime = 0;
          }
        });""",
    )
    page.emulate_media(reduced_motion="no-preference")
    tabs = page.locator("#moving-tabs").get_by_role("tab")
    mark = page.locator("#moving-tabs > .lf-tabstrip > .lf-tab-selection")
    animating = "node => node.getAnimations().length"
    at = "node => node.getBoundingClientRect().left"
    advance = "(node, time) => node.getAnimations().forEach(a => a.currentTime = time)"

    def travelling():
        expect(mark).to_be_visible()
        page.wait_for_function(
            "s => {const a = document.querySelector(s).getAnimations(); "
            "return a.length > 0 && a.every(a => a.playState === 'paused')}",
            arg="#moving-tabs > .lf-tabstrip > .lf-tab-selection",
        )

    initial = mark.evaluate(at)
    tabs.nth(1).click()
    expect(tabs.nth(1)).to_have_attribute("aria-selected", "true")
    expect(page.locator("#view-1 p")).to_be_visible()
    travelling()
    assert mark.evaluate(at) == pytest.approx(initial, abs=0.5)
    mark.evaluate(advance, 80)
    middle = mark.evaluate(at)
    destination = tabs.nth(1).locator(".lf-tab-name").evaluate(at)
    assert initial < middle < destination
    # Reverse while its pixels are between names: no snap back to either endpoint.
    tabs.first.click()
    travelling()
    assert mark.evaluate(at) == pytest.approx(middle, abs=0.5)
    expect(page.locator("#view-0 p")).to_be_visible()
    mark.evaluate(advance, 80)
    assert initial < mark.evaluate(at) < middle
    # Keyboard selection is immediate, including interruption of pointer motion.
    page.keyboard.press("ArrowRight")
    expect(tabs.nth(1)).to_have_attribute("aria-selected", "true")
    assert mark.evaluate(animating) == 0
    tabs.first.click()
    tabs.nth(3).click()
    assert mark.evaluate(animating) == 0  # A nonadjacent choice does not travel.
    # Vertical strips keep their selected face, with no travelling mark.
    side = page.locator("#side-tabs").get_by_role("tab")
    side.nth(1).click()
    expect(page.locator("#side-tabs .lf-tab-selection")).to_have_count(0)
    page.emulate_media(reduced_motion="reduce")
    tabs.nth(2).click()
    assert mark.evaluate(animating) == 0
    page.emulate_media(reduced_motion="no-preference")
    tabs.first.focus()
    page.keyboard.press("Home")
    tabs.nth(1).click()
    travelling()
    page.locator("#moving-tabs > .lf-tabstrip").evaluate("node => node.scrollLeft = 30")
    page.wait_for_function(
        "document.querySelector('#moving-tabs > .lf-tabstrip > .lf-tab-selection').getAnimations().length === 0"
    )
    tabs.first.focus()
    page.keyboard.press("Home")
    tabs.nth(1).click()
    travelling()
    # Finishing the transition clears data-lf-selection-travel so a later layout shift
    # inside the strip (such as a page-search match badge on an earlier tab) does not
    # start a new underline transition.
    mark.evaluate("node => node.getAnimations().forEach(a => a.finish())")
    strip = page.locator("#moving-tabs > .lf-tabstrip")
    expect(strip).not_to_have_attribute("data-lf-selection-travel", "")
    page.evaluate("""() => {
      window.__laterTabTransitions = [];
      document.addEventListener('transitionrun', event => {
        if (event.target.matches('.lf-tab-selection')) {
          window.__laterTabTransitions.push(event.propertyName);
        }
      });
    }""")
    page.keyboard.press("/")
    page.keyboard.type("Content 0")
    rendered(page)
    expect(tabs.first.locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-matches", "1"
    )
    assert page.evaluate("() => window.__laterTabTransitions") == []
    page.keyboard.press("Escape")
    tabs.first.focus()
    page.keyboard.press("Home")
    tabs.nth(1).click()
    travelling()
    resized(page, 390, 844)
    assert mark.evaluate(animating) == 0


def test_a_stuck_root_tab_strip_hides_what_passes_under_it(browser, serve):
    """The root strip sticks at the window's top and paints over the document, so what
    passes under it is not on screen: `shownRect`, the one reading of that, clips a
    block behind the stuck strip to the strip's foot, which the strip's stated height
    puts at `--lf-top` inside its panels. At the top of the page the strip is in flow
    and hides nothing. In forced colors only the selected tab's name is marked."""
    page = open_page(browser, serve(ROOT_TABS_PAGE) + "#plan-tab")
    resized(page, 1280, 720)
    READ = """async () => {
      const geometry = await window.__lfCheckApi();
      const strip = document
        .querySelector('#root-tabs > .lf-tabstrip').getBoundingClientRect();
      const behind = document.querySelector('#plan-stages h2');
      return {
        strip: {top: strip.top, bottom: strip.bottom},
        behind: behind.getBoundingClientRect().toJSON(),
        band: geometry.visibleBand(document.scrollingElement, behind).top,
        shown: geometry.shownRect(behind, new Map())?.top,
      };
    }"""
    page.evaluate("scrollTo({top: 0, behavior: 'instant'})")
    scroll_settled(page)
    at_top = page.evaluate(READ)
    assert at_top["shown"] == pytest.approx(at_top["behind"]["top"], abs=0.5), at_top
    # Stick the strip, then scroll the heading half under it.
    page.evaluate("scrollTo({top: 600, behavior: 'instant'})")
    scroll_settled(page)
    at = page.evaluate(READ)
    page.evaluate(
        "y => scrollTo({top: y, behavior: 'instant'})",
        page.evaluate("scrollY")
        + at["behind"]["top"]
        - at["strip"]["bottom"]
        + at["behind"]["height"] / 2,
    )
    scroll_settled(page)
    stuck = page.evaluate(READ)
    # Stuck at the window's top, where no chrome stands above it.
    assert stuck["strip"]["top"] == pytest.approx(0, abs=0.5), stuck
    assert stuck["behind"]["top"] < stuck["strip"]["bottom"] < stuck["behind"]["bottom"]
    assert stuck["band"] == pytest.approx(stuck["strip"]["bottom"], abs=0.5), stuck
    assert stuck["shown"] == pytest.approx(stuck["strip"]["bottom"], abs=0.5), stuck

    # A forced transparent border must not make every page tab look selected.
    page.emulate_media(forced_colors="active")
    page.keyboard.press("Tab")
    page.locator("#root-tabs > .lf-tabstrip .lf-tab-btn").first.focus()
    reading = """() => {
      const strip = document.querySelector('#root-tabs > .lf-tabstrip');
      const background = getComputedStyle(strip).backgroundColor;
      const line = strip.querySelector('.lf-tab-selection');
      const mark = getComputedStyle(line);
      const ink = line.getBoundingClientRect();
      return [...strip.querySelectorAll('.lf-tab-btn')].map(tab => {
        const name = tab.querySelector('.lf-tab-name').getBoundingClientRect();
        return {selected: tab.getAttribute('aria-selected') === 'true',
          marked: mark.display !== 'none' && mark.backgroundColor !== background
            && ink.left < name.right && name.left < ink.right};
      });
    }"""
    for _ in range(2):
        marks = page.evaluate(reading)
        assert any(mark["selected"] for mark in marks), marks
        assert all(mark["selected"] == mark["marked"] for mark in marks), marks
        page.keyboard.press("ArrowRight")


def _stacked_headers(browser, serve, flow):
    """A tab strip with a long pinned diff in its first tab, then a short one whose code
    is wide enough to scroll sideways, and another long one after the tabs. In the
    page's flow the strip stands over the root; a set in a section is a framed box,
    whose strip stands over only the set."""
    in_flow = ' flow="page"' if flow == "page" else ""
    path = "src/lib.rs"
    rows = "".join(f"+    let value_{i} = {i};\n" for i in range(200))
    patch = (
        f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
        f"@@ -1 +1,201 @@\n fn main() {{\n{rows}"
    )
    wide = "+    let wide = " + " + ".join(f"term_{i}" for i in range(60)) + ";\n"
    short = (
        "diff --git a/src/wide.rs b/src/wide.rs\n--- a/src/wide.rs\n+++ b/src/wide.rs\n"
        "@@ -1 +1,11 @@\n fn wide() {\n"
        + wide
        + "".join(f"+    let short_{i} = {i};\n" for i in range(9))
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Stacked headers",
                "<h1>Stacked</h1>"
                + ("<section>" if flow == "box" else "")
                + f'<lf-tabs id="tabs"{in_flow}>'
                '<lf-tab id="diff-tab" label="Diff"><lf-diff id="patch"><pre>'
                + patch
                + '</pre></lf-diff><lf-diff id="wide"><pre>'
                + short
                + '</pre></lf-diff></lf-tab><lf-tab id="notes-tab" label="Notes">'
                "<p>Notes.</p></lf-tab></lf-tabs>"
                + ("</section>" if flow == "box" else "")
                + '<lf-diff id="after-tabs"><pre>'
                + patch
                + "</pre></lf-diff>",
            )
        ),
    )
    resized(page, 1280, 720)
    page.wait_for_function(
        "() => document.querySelectorAll('lf-diff[data-lf-rendered]').length === 3"
    )
    # A set in the page's flow draws no frame; a boxed one does.
    expect(page.locator("#tabs")).to_have_css(
        "border-left-width", "0px" if flow == "page" else "1px"
    )
    return page


@pytest.mark.parametrize("flow", ["page", "box"])
def test_sticky_headers_stack_so_a_diff_in_a_tab_pins_under_the_strip(
    browser, serve, subtests, flow
):
    """A diff's file header in a tab pins under the stuck tab strip rather than over
    it: each sticky header has a stated height and adds it to `--lf-top` for what it
    stands over. A landing on one of the diff's rows arrives below both headers, and
    the part of a row under the diff's header reads as not on screen. A page's strip
    is cleared by the root's own padding; a framed set's strip stands over only the
    set, so the rows clear it with their margin, read through the code's sideways
    scroller, where a framed set's rows had landed under the file header.

    A control in a stuck sticky header stands inside the root's landing band, so the
    browser scrolled toward it on every focus and the header never came out from under
    the band: the page crept 17px a focus under a diff's file header, and was centred,
    hundreds of pixels a key, under a page tab strip. The focus margin is read from the
    sticky-header slot, so focusing one where it sticks scrolls nothing: in a page tab,
    where the strip stands over it, and after the tabs, where the root's band still
    counts the strip. Focus moving on from the file header into its code, a tab stop
    since it scrolls sideways, clears the header."""
    page = _stacked_headers(browser, serve, flow)
    read = page.evaluate(
        """async () => {
        const geometry = await window.__lfCheckApi();
        const box = (el) => el.getBoundingClientRect();
        const strip = document.querySelector('#tabs > .lf-tabstrip');
        const diff = document.querySelector('lf-diff');
        const head = diff.querySelector('.lf-diff-file > details > summary');
        const row = [...diff.querySelectorAll('[data-line]')][150];
        row.scrollIntoView({block: 'start', behavior: 'instant'});
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        // The header's stated height, `--lf-diff-head-h` as its block size resolves it.
        const stated = parseFloat(getComputedStyle(head).blockSize);
        const landed = {strip: box(strip).bottom, head: box(head).bottom, row: box(row).top,
            stated};
        // Half a row under the diff's header.
        document.scrollingElement.scrollTop += box(row).top - box(head).bottom
            + box(row).height / 2;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return {
            landed,
            strip: {top: box(strip).top, bottom: box(strip).bottom},
            head: {top: box(head).top, bottom: box(head).bottom},
            row: {top: box(row).top, bottom: box(row).bottom},
            shown: geometry.shownRect(row, new Map())?.top,
        };
    }"""
    )
    assert read["head"]["top"] == pytest.approx(read["strip"]["bottom"], abs=0.5), read
    landed = read["landed"]
    assert landed["head"] == pytest.approx(
        landed["strip"] + landed["stated"], abs=0.5
    ), landed
    assert landed["row"] > landed["head"], landed
    assert read["row"]["top"] < read["head"]["bottom"] < read["row"]["bottom"], read
    assert read["shown"] == pytest.approx(read["head"]["bottom"], abs=0.5), read
    if flow != "page":
        return

    focus_in = """async (id) => {
        const page = document.scrollingElement;
        const diff = document.getElementById(id);
        const row = [...diff.querySelectorAll('[data-line]')][150];
        row.scrollIntoView({block: 'start', behavior: 'instant'});
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const controls = {
            file: diff.querySelector('.lf-diff-file > details > summary'),
        };
        if (id === 'patch')
            controls.tab = document.querySelector(
                '#tabs > .lf-tabstrip [aria-selected="true"]');
        const moved = {};
        for (const [name, control] of Object.entries(controls)) {
            const before = page.scrollTop;
            control.focus();
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            moved[name] = page.scrollTop - before;
        }
        return moved;
    }"""
    with subtests.test("focus in a stuck header leaves the page where it is"):
        assert page.evaluate(focus_in, "patch") == {"file": 0, "tab": 0}
        assert page.evaluate(focus_in, "after-tabs") == {"file": 0}
    with subtests.test("Tab from a stuck file header into its code clears the header"):
        # Scrolled partly past above it.
        page.evaluate(
            """async () => {
            const root = document.getElementById('wide');
            const code = root.querySelector('.lf-text-scroller');
            document.scrollingElement.scrollTop += code.getBoundingClientRect().top - 60;
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            root.querySelector('.lf-diff-file > details > summary').focus({preventScroll: true});
        }"""
        )
        page.keyboard.press("Tab")
        rendered(page)
        code = page.evaluate(
            """() => {
            const head = document.querySelector('#wide .lf-diff-file > details > summary');
            const focused = document.activeElement;
            return {scroller: focused?.classList.contains('lf-text-scroller'),
                    top: focused?.getBoundingClientRect().top,
                    head: head.getBoundingClientRect().bottom};
        }"""
        )
        assert code["scroller"], code
        assert code["top"] >= code["head"], code


WIDE_TABLE_IN_A_FRAMED_SET = leaf_page(
    "A wide table in a framed set",
    '<h1>Framed</h1><section><lf-tabs id="views"><lf-tab id="table-tab" label="Table">'
    + "<p>Reading before the table.</p>" * 30
    + '<table id="wide"><thead><tr><th>Row</th>'
    + "".join(f"<th>Column {c}</th>" for c in range(12))
    + "</tr></thead><tbody>"
    + "".join(
        f'<tr><td><a id="row-{r}" href="#views">row {r}</a></td>'
        + "".join(f"<td>column {c} with some words</td>" for c in range(12))
        + "</tr>"
        for r in range(30)
    )
    + "</tbody></table>"
    + "<p>Reading after the table.</p>" * 30
    + '</lf-tab><lf-tab id="other-tab" label="Other"><p>Other.</p></lf-tab>'
    "</lf-tabs></section>" + "<p>After the set.</p>" * 30,
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_tab_onto_a_link_in_a_wide_table_under_a_framed_strip_clears_the_strip(
    request, serve, engine
):
    """A wide table scrolls only sideways, so the browser's own focus scroll on a link in
    it still counts the framed set's strip stuck over the table. Tab onto a link the
    strip stands over brings the link and its ring out below the strip; where the table
    also scrolled down, its links counted nothing over it and stood with their ring
    under the strip."""
    page = open_page(request.getfixturevalue(engine), serve(WIDE_TABLE_IN_A_FRAMED_SET))
    resized(page, 1280, 720)
    expect(page.locator("#views")).to_have_css("border-left-width", "1px")
    # Stick the strip, then stand row 11's link 20px under the strip's top: inside the
    # root's landing band, which the strip covers.
    page.evaluate(
        "scrollBy({top: document.getElementById('wide').getBoundingClientRect().top"
        " - 100, behavior: 'instant'})"
    )
    scroll_settled(page)
    page.evaluate("""() => {
      const strip = document.querySelector('#views > .lf-tabstrip').getBoundingClientRect();
      const link = document.getElementById('row-11').getBoundingClientRect();
      scrollBy({top: link.top - strip.top - 20, behavior: 'instant'});
    }""")
    scroll_settled(page)
    page.locator("#row-10").evaluate("a => a.focus({preventScroll: true})")
    page.keyboard.press("Tab")
    expect(page.locator("#row-11")).to_be_focused()
    scroll_settled(page)
    read = page.evaluate("""() => {
      const strip = document.querySelector('#views > .lf-tabstrip').getBoundingClientRect();
      const link = document.getElementById('row-11');
      const style = getComputedStyle(link);
      const ring = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
      return {strip: [strip.top, strip.bottom], ringTop: link.getBoundingClientRect().top - ring};
    }""")
    assert read["strip"][0] == pytest.approx(0, abs=0.5), read
    assert read["ringTop"] >= read["strip"][1], read


def test_embedded_tab_selection_preserves_the_document_reading_position(browser, serve):
    source = (
        ROOT_TABS_PAGE.read_text()
        .replace(
            '<lf-tabs id="root-tabs" flow="page">',
            '<section><lf-tabs id="root-tabs">',
        )
        .replace("</lf-tabs>", "</lf-tabs></section>")
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 720)
    tabs = page.locator("#root-tabs")
    expect(tabs).to_have_css("border-left-width", "1px")
    evidence = tabs.get_by_role("tab", name="Evidence", exact=True)
    evidence.evaluate("el => el.scrollIntoView({block: 'start', behavior: 'instant'})")
    scroll_settled(page)
    before = page.evaluate("scrollY")
    assert before > 0, "The embedded tabs must be below the document origin"
    box = evidence.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(evidence).to_have_attribute("aria-selected", "true")
    scroll_settled(page)
    assert page.evaluate("scrollY") == pytest.approx(before, abs=2)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("target_id", ["x", "two"])
def test_back_to_a_fragment_the_page_has_hidden_since_lands_on_it(
    request, serve, engine, target_id
):
    """Back restores the offset an entry was left at, unless the element its fragment
    names is no longer shown: the user closed its tab since, and opened a disclosure
    above it, so that offset belongs to a page that has changed, and landing the
    fragment, which opens the tab, is the answer. The fragment may name the panel
    itself or its contents. The view holder is embedded, so it keeps no history of its own.
    Firefox restores the stale offset itself as it applies the traversal, after Leaf
    has landed, so Leaf puts its landing back once the traversal has applied."""
    filler = "".join(f"<p>Filler paragraph {n}.</p>" for n in range(60))
    url = serve(
        leaf_page(
            "Back to a hidden fragment",
            f'<h1 id="top">Hidden fragment</h1><p><a href="#{target_id}">To target</a></p>'
            f"<details><summary>More</summary>{filler}</details>"
            '<section><lf-tabs id="views">'
            '<lf-tab id="one" label="One"><p>One is short.</p></lf-tab>'
            f'<lf-tab id="two" label="Two">{filler}<p id="x">The target.</p></lf-tab>'
            '</lf-tabs></section><p><a href="#top">To top</a></p>'
            '<div style="height: 1200px"></div>',
        )
    )
    page = open_page(request.getfixturevalue(engine), url)
    resized(page, 1280, 720)
    tabs = page.locator("#views")
    one = tabs.get_by_role("tab", name="One", exact=True)
    two = tabs.get_by_role("tab", name="Two", exact=True)
    target = page.locator(f"#{target_id}")

    page.get_by_role("link", name="To target").click()
    expect(two).to_have_attribute("aria-selected", "true")
    expect(target).to_be_in_viewport()
    page.get_by_role("link", name="To top").click()
    page.wait_for_url(re.compile("#top$"))
    page.get_by_text("More", exact=True).click()
    one.click()
    expect(one).to_have_attribute("aria-selected", "true")

    page.go_back()
    expect(two).to_have_attribute("aria-selected", "true")
    scroll_settled(page)
    landed = target.evaluate(
        """el => ({
          top: el.getBoundingClientRect().top,
          edge: parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop)
            + parseFloat(getComputedStyle(el).scrollMarginTop),
        })"""
    )
    assert landed["top"] == pytest.approx(landed["edge"], abs=1), landed


def test_page_tabs_take_the_page_width_and_its_one_left_edge(browser, serve):
    """Page tabs are sections of one page: on a page whose `main` takes no Layout the
    header, the strip and the open panel share main's left edge and the panel takes
    main's width."""
    source = ROOT_TABS_PAGE.read_text().replace(
        '<main class="layout-column">', "<main>", 1
    )
    page = open_page(browser, serve(source))
    resized(page, 1440, 900)
    tabs = page.locator("#root-tabs")
    expect(tabs).to_have_css("border-left-width", "0px")
    boxes = page.evaluate(
        """() => {
          const box = (el) => {
            const r = el.getBoundingClientRect();
            return {left: Math.round(r.left), width: Math.round(r.width)};
          };
          const main = document.querySelector('main');
          const style = getComputedStyle(main);
          const r = main.getBoundingClientRect();
          return {
            content: {
              left: Math.round(r.left + parseFloat(style.paddingLeft)),
              width: Math.round(r.width - parseFloat(style.paddingLeft)
                - parseFloat(style.paddingRight)),
            },
            title: box(document.querySelector('main > header h1')),
            strip: box(document.querySelector('#root-tabs > .lf-tabstrip')),
            panel: box(document.querySelector('#root-tabs > lf-tab:not([hidden])')),
          };
        }"""
    )
    assert boxes["content"]["width"] > 720, boxes
    assert boxes["panel"] == boxes["content"], boxes
    assert boxes["strip"]["left"] == boxes["content"]["left"], boxes
    assert boxes["title"]["left"] == boxes["content"]["left"], boxes


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_tab_onto_a_nested_workspace_link_clears_the_floating_panel(
    request, serve, engine
):
    """Native Tab brings a link in a nested workspace tab clear of the panel's row,
    which stands over the tab's scroller: a landing in a scroller reaching under the
    row ends its band where the page's does."""
    source = leaf_page(
        "Review evidence",
        '<header><h1>Review evidence</h1></header><lf-tabs id="views">'
        '<lf-tab id="changes" label="Changes"><lf-tabs id="experiments">'
        '<lf-tab id="runtime" label="Runtime">'
        '<div style="height:380px"></div>'
        '<p style="text-align:center"><a id="output" href="#runtime">'
        "Try the output</a></p>"
        + "<p>Further evidence.</p>" * 20
        + "</lf-tab></lf-tabs></lf-tab></lf-tabs>",
        layout="workspace",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    resized(page, 900, 600)
    page.get_by_role("tab", name="Changes", exact=True).click()
    for _ in range(4):
        page.keyboard.press("Tab")
    link = page.locator("#output")
    expect(link).to_be_focused()
    scroll_settled(page)
    position = link.evaluate("""link => {
      const box = link.getBoundingClientRect();
      const hits = [box.top + 1, box.bottom - 1].map(y =>
        document.elementFromPoint(box.x + box.width / 2, y));
      return {exposed: hits.every(hit => hit === link || link.contains(hit)),
        link: box.toJSON(), hits: hits.map(hit => hit?.tagName)};
    }""")
    assert position["exposed"], position


def test_a_lazy_image_in_a_hidden_workspace_tab_keeps_its_size(browser, serve):
    """A sized lazy image in a view the reader hasn't opened raises no lazy-load issue,
    and stands at its aspect ratio once the view and its disclosure open."""
    src = SHOT_SRC["before"]
    source = leaf_page(
        "Saved evidence",
        '<header><h1>Saved evidence</h1></header><lf-tabs id="views">'
        '<lf-tab id="intro" label="Introduction"><p>Introduction.</p></lf-tab>'
        '<lf-tab id="saved" label="Saved"><lf-tabs id="outputs">'
        '<lf-tab id="output" label="Output"><figure><details>'
        "<summary>More screens</summary>"
        f'<img id="capture" src="{src}" alt="Saved screen" loading="lazy"'
        ' width="600" height="300" style="aspect-ratio:2/1">'
        "</details></figure></lf-tab></lf-tabs></lf-tab></lf-tabs>",
        layout="workspace",
    )
    page = browser.new_page(viewport={"width": 900, "height": 600})
    cdp = devtools(page)
    cdp.send("Audits.enable")
    issues = []
    cdp.on("Audits.issueAdded", lambda event: issues.append(event["issue"]["code"]))
    page.goto(serve(source, media={src: SHOTS["before"]}))
    wait_until_ready(page)
    page.get_by_role("tab", name="Saved", exact=True).click()
    page.get_by_text("More screens", exact=True).click()
    box = page.locator("#capture").evaluate(
        "image => { const box = image.getBoundingClientRect();"
        " return {width: box.width, height: box.height}; }"
    )
    assert box["width"] > 0, box
    assert box["height"] == pytest.approx(box["width"] / 2), box
    assert "LazyLoadImageIssue" not in issues
    page.wait_for_function("document.getElementById('capture').naturalWidth > 0")


def test_a_workspace_page_tab_gives_its_only_block_its_box_before_upgrade(
    browser, serve
):
    """The selected workspace fills its available box before modules load.

    Native layout reserves navigation's row, so activation preserves the content's
    height, width and bottom clearance.
    """
    source = leaf_page(
        "Workspace page tab",
        '<header><h1>Review</h1></header><lf-tabs id="views" flow="page">'
        '<lf-tab id="work" label="Work"><template></template>'
        '<section id="surface"><p>Work here.</p>'
        '</section></lf-tab><lf-tab id="notes" label="Notes"><p>Notes.</p>'
        "</lf-tab></lf-tabs>",
        layout="workspace",
    )
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    with hold_routes(page, "**/widgets/lf-tabs.js") as boot:
        with page.expect_request("**/widgets/lf-tabs.js"):
            page.goto(serve(source), wait_until="commit")
        page.locator("#work").wait_for(state="visible")
        displayed(page)
        assert boot, "the widget module was not held"

        def heights():
            return page.evaluate("""() => {
              const panel = document.querySelector('#work');
              const tab = panel.getBoundingClientRect();
              const block = document.querySelector('#surface').getBoundingClientRect();
              const end = parseFloat(getComputedStyle(panel).paddingBottom);
              return {tab: tab.height, block: block.height, bottom: tab.bottom - end - block.bottom,
                      sides: [block.left, block.right]};
            }""")

        first = heights()
        assert first["tab"] > 300 and abs(first["bottom"]) <= 1, first
    wait_until_ready(page)
    upgraded = heights()
    assert abs(upgraded["bottom"]) <= 1, upgraded
    assert upgraded["sides"] == pytest.approx(first["sides"], abs=0.5), (
        first,
        upgraded,
    )
    assert upgraded["block"] == pytest.approx(first["block"], abs=0.5), (
        first,
        upgraded,
    )


@pytest.mark.parametrize("layout", ["column", "workspace"])
def test_wide_evidence_in_a_page_tab_takes_the_room_it_would_outside_one(
    browser, serve, layout
):
    """A page tab is a section of the page, so a `wide` or `available` table in its
    open panel takes the box and the column widths its twin outside the set takes: at
    first paint, before the runtime has drawn the strip, then at a desktop window, with
    Threads open over it, and on a phone. A boxed set's panel draws a frame,
    so the same table there stays inside it. Each table has twelve columns, so on a
    column page, where a table granted room takes what its columns need, it needs the
    room."""

    def tables(where):
        heads = "".join(f"<th>Case {i}</th>" for i in range(12))
        cells = "<td>Result</td>" * 12
        return "".join(
            f'<table id="{where}-{space}" data-width="{space}"><thead><tr>{heads}'
            f"</tr></thead><tbody><tr>{cells}</tr></tbody></table>"
            for space in ("wide", "available")
        )

    content = (
        f'<h1 id="t">Evidence in page tabs</h1><p id="prose">Prose.</p>{tables("out")}'
        f'<lf-tabs id="root-tabs" flow="page"><lf-tab id="compare" label="Compare">{tables("in")}'
        '</lf-tab><lf-tab id="notes" label="Notes"><p>Notes.</p></lf-tab></lf-tabs>'
        f'<section><lf-tabs id="boxed"><lf-tab id="boxed-open" label="Boxed">{tables("boxed")}'
        '</lf-tab><lf-tab id="boxed-other" label="Other"><p>Other.</p></lf-tab></lf-tabs>'
        "</section>"
    )
    source = leaf_page(
        "Evidence in page tabs",
        content,
        layout=layout,
    )
    context = browser.new_context(viewport={"width": 1600, "height": 900})
    page = context.new_page()
    measure = """() => Object.fromEntries(
      ['prose', 'out-wide', 'out-available', 'in-wide', 'in-available', 'boxed-open',
       'boxed-wide', 'boxed-available'].map(id => {
        const el = document.getElementById(id), box = el.getBoundingClientRect();
        return [id, {left: Math.round(box.left), width: Math.round(box.width),
          columns: Math.round(el.querySelector('thead')?.getBoundingClientRect().width ?? 0)}];
      }))"""

    def twins(state):
        at = page.evaluate(measure)
        for space in ("wide", "available"):
            assert at[f"in-{space}"] == at[f"out-{space}"], (state, space, at)
            boxed, panel = at[f"boxed-{space}"], at["boxed-open"]
            assert boxed["left"] >= panel["left"], (state, space, at)
            assert boxed["left"] + boxed["width"] <= panel["left"] + panel["width"], (
                state,
                space,
                at,
            )
        assert root_overflow(page) == 0, state
        return at

    with hold_routes(page, "**/widgets/lf-tabs.js") as boot:
        with page.expect_request("**/widgets/lf-tabs.js"):
            page.goto(serve(source), wait_until="commit")
        page.locator("#in-wide").wait_for(state="visible")
        displayed(page)
        assert boot, "the widget module was not held"
        first = twins("first paint")
    wait_until_ready(page)
    expect(page.locator("#root-tabs")).to_have_css("border-left-width", "0px")
    assert twins("desktop") == first
    # Wider than the reading column, which a workspace's prose does not keep.
    assert first["in-wide"]["width"] > 720, first
    open_threads(page)
    twins("threads open")
    resized(page, 390, 800)
    twins("phone")


@pytest.mark.parametrize(
    "side", [True, False], ids=["workspace-side-list", "boxed-panel"]
)
def test_a_scrolling_tab_panel_keeps_nested_headers_on_its_edge(browser, serve, side):
    """A padded panel's nested tab strip sticks on the scrollport's edge. Leaving
    the padding above it lets fragments of the output show through that band."""
    source = leaf_page(
        "Inspect output",
        "<header><h1>Inspect output</h1></header>"
        + (
            ""
            if side
            else "<style>#output { height: 360px; overflow: auto; }</style><section>"
        )
        + f'<lf-tabs id="outputs" {"list=side" if side else ""}>'
        '<lf-tab id="output" label="Alert configuration">'
        '<lf-tabs id="arms"><lf-tab id="baseline" label="Leaf baseline">'
        "<h2>Saved configuration</h2><details><summary>Checks passed</summary>"
        "<p>Both checks passed.</p></details>"
        + "".join(f'<p id="row-{n}">Configuration row {n}.</p>' for n in range(40))
        + '</lf-tab><lf-tab id="control" label="Plain HTML"><p>Control output.</p>'
        "</lf-tab></lf-tabs></lf-tab></lf-tabs>" + ("" if side else "</section>"),
        layout="workspace" if side else "column",
    )
    page = open_page(browser, serve(source))
    panel = page.locator("#output")
    panel.hover()
    page.mouse.wheel(0, 120)
    page.wait_for_function("document.querySelector('#output').scrollTop >= 100")
    scroll_settled(page)
    geometry = page.evaluate("""() => {
      const panel = document.querySelector('#output');
      const strip = document.querySelector('#arms > .lf-tabstrip');
      return {edge: panel.getBoundingClientRect().top + panel.clientTop,
              header: strip.getBoundingClientRect().top};
    }""")
    assert geometry["header"] == pytest.approx(geometry["edge"], abs=0.5), geometry


def test_a_queue_entry_shows_the_face_its_item_opens_with(browser, serve):
    """An item that opens with a <template> shows that markup in its list entry, in
    place of its label and summary, while `label` stays its accessible name and the open
    item doesn't show the template. A revision that rewrites the face reaches the list."""

    def queue(added):
        return leaf_page(
            "Faces",
            '<h1 id="title">Review</h1><lf-tabs id="queue" list="side">'
            '<lf-tab id="plain" label="Overview" summary="What changed">'
            '<p id="p-plain">Overview.</p></lf-tab>'
            '<lf-tab id="file" label="README.md" summary="+120 −45 lines">'
            f'<template><code>README.md</code> <span class="added">+{added}</span>'
            "</template>"
            '<p id="p-file">The install section.</p></lf-tab></lf-tabs>',
        )

    page = open_page(browser, live_url(serve(queue(120))))
    tabs = page.locator("#queue").get_by_role("tab")
    expect(tabs.nth(1)).to_have_accessible_name("README.md")
    # Its label leaves out what it shows, so the description still says the summary.
    expect(tabs.nth(1)).to_have_accessible_description("+120 −45 lines")
    expect(tabs.nth(1).locator("code")).to_have_text("README.md")
    expect(tabs.nth(1).locator(".added")).to_have_text("+120")
    expect(tabs.nth(1).locator(".lf-tab-summary")).to_have_count(0)
    expect(tabs.nth(0).locator(".lf-tab-summary")).to_have_text("What changed")
    tabs.nth(1).click()
    expect(page.locator("#p-file")).to_be_visible()
    expect(page.locator("#file")).not_to_contain_text("+120")

    wait_for_revision(page, stamp_page(serve.page_dir, queue(130), "Rerun")["revision"])
    expect(tabs.nth(1).locator(".added")).to_have_text("+130")


def test_side_tabs_distinguish_withdrawn_questions_from_answers(browser, serve):
    """A row says its questions wait on the user until every one is answered, and
    withdrawal retires a request without claiming the user answered it: a row whose
    only question was withdrawn shows no mark, and one whose other question is
    answered shows the answer."""
    source = leaf_page(
        "Question outcomes",
        '<lf-tabs id="queue" list="side">'
        '<lf-tab id="only" label="Only withdrawn">'
        '<lf-group id="only-options-q" label="Keep it?"><lf-options id="only-options"><lf-option id="only-pick">Only</lf-option></lf-options></lf-group>'
        '</lf-tab><lf-tab id="mixed" label="Answer and withdrawal">'
        '<lf-group id="answered-options-q" label="Keep it?"><lf-options id="answered-options"><lf-option id="answered-pick">Keep</lf-option></lf-options></lf-group>'
        '<lf-group id="withdrawn-options-q" label="Retire it?"><lf-options id="withdrawn-options"><lf-option id="withdrawn-pick">Retire</lf-option></lf-options></lf-group>'
        "</lf-tab></lf-tabs>",
    )
    url = serve(source)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "answered-options",
            "verb": "choose",
            "detail": {"value": ["answered-pick"]},
            "answered": True,
        },
    )
    page = open_page(browser, live_url(url))
    rows = page.locator("#queue").get_by_role("tab")
    expect(rows.locator("[data-lf-icon=inbox]")).to_have_count(2)
    expect(rows.first.locator(".lf-tab-answer")).to_have_text("")
    expect(rows.first).to_have_accessible_description("To answer")
    stamp_page(
        serve.page_dir,
        source.replace('id="only-options"', 'id="only-options" settled').replace(
            'id="withdrawn-options"', 'id="withdrawn-options" settled'
        ),
        "Retire unanswered requests",
    )
    wait_for_revision(page, 2)
    expect(rows.first.locator(".lf-tab-status")).to_have_count(0)
    expect(rows.last.locator("[data-lf-icon=check]")).to_be_visible()
    expect(rows.last.locator(".lf-tab-answer")).to_have_text("Keep")


def test_a_set_keeps_the_tab_last_shown_through_a_revision(browser, serve):
    """A revision that adds a tab draws the set again, and it stays on the tab the user
    last opened."""

    def page_with(tabs):
        return leaf_page(
            "Kept tab",
            '<h1>Kept tab</h1><lf-tabs id="set">'
            + "".join(
                f'<lf-tab id="{tab}" label="{tab.upper()}"><p>{tab} words.</p></lf-tab>'
                for tab in tabs
            )
            + "</lf-tabs>",
        )

    url = live_url(serve(page_with(["a", "b"])))
    page = open_page(browser, url)
    page.locator("#set").get_by_role("tab", name="B").click()
    expect(page.locator("#b")).to_be_visible()
    stamp_page(serve.page_dir, page_with(["a", "b", "c"]), "Add a tab")
    wait_for_revision(page, 2)
    expect(page.locator("#set").get_by_role("tab")).to_have_count(3)
    expect(page.locator("#b")).to_be_visible()
    expect(page.locator("#a")).to_be_hidden()


def test_a_revision_that_adds_a_question_marks_its_side_tab_open(browser, serve):
    """A side list whose panels ask nothing gives its rows no answer line. A revision that
    adds the first question to a panel edits inside that panel and leaves the list in
    place, and the panel's row turns open with it, with no other change to redraw the
    list."""
    source = leaf_page(
        "Questions arrive",
        '<lf-tabs id="queue" list="side">'
        '<lf-tab id="first" label="First"><p>Nothing to decide.</p></lf-tab>'
        '<lf-tab id="last" label="Last"><p id="last-words">Nothing yet.</p></lf-tab>'
        "</lf-tabs>",
    )
    page = open_page(browser, live_url(serve(source)))
    rows = page.locator("#queue").get_by_role("tab")
    expect(rows).to_have_count(2)
    expect(page.locator("#queue .lf-tab-answer")).to_have_count(0)
    stamp_page(
        serve.page_dir,
        source.replace(
            '<p id="last-words">Nothing yet.</p>',
            '<lf-group id="ask" label="Go?"><h3 id="ask-h">Go?</h3>'
            '<lf-options id="pick"><lf-option id="pick-a">Go</lf-option></lf-options></lf-group>',
        ),
        "Ask the first question",
    )
    wait_for_revision(page, 2)
    expect(rows.nth(1).locator("[data-lf-icon=inbox]")).to_be_visible()
    expect(rows.nth(0).locator(".lf-tab-answer")).to_have_count(0)


def test_a_queue_row_names_an_answer_whose_widget_module_arrives_last(browser, serve):
    """A question answered before the page loads is named once the page presents, however
    late the answering widget's module arrives: startup imports every module the
    document names before the first reading brings the question inventory. A longer ticket
    name and its summary keep their own lines beside a complete short outcome."""
    url = serve(
        leaf_page(
            "a late queue",
            """<lf-tabs id="queue" list="side">
<lf-tab id="t-a" label="ESC-4107 · Northwind Labs" summary="Company-wide SSO outage · Severity 1">
  <lf-group id="ask-a" label="What happens to a?"><h3 id="q-a">What happens to a?</h3>
    <lf-options id="o-a">
      <lf-option id="o-a-fix" label="Fix"><strong>Fix</strong> Ship the patch.</lf-option>
      <lf-option id="o-a-close" label="Escalate to engineering"><strong>Escalate to engineering</strong> Send the logs.</lf-option>
      <lf-option id="o-a-long" label="Escalate to the international engineering incident response team"><strong>Escalate to the international engineering incident response team</strong> Send all logs.</lf-option>
    </lf-options>
  </lf-group>
</lf-tab>
<lf-tab id="t-b" label="Ticket b"><p id="p-b">Nothing to decide.</p></lf-tab>
</lf-tabs>""",
            layout="workspace",
            head="<style>#queue {grid-template-columns:14rem minmax(0,1fr)}</style>",
        )
    )
    page = open_page(browser, live_url(url))
    posted = post_event(
        page,
        url.rsplit("/versions/", 1)[0] + "/api/event",
        data={
            "kind": "action",
            "revision": 1,
            "widget": "o-a",
            "verb": "choose",
            "detail": {"value": ["o-a-fix"]},
            "answered": True,
        },
    )
    assert posted.ok, posted.text()
    held = []
    page.route("**/widgets/lf-options.js", lambda route: held.append(route))
    page.reload(wait_until="commit")
    holding(page, held, 1, "the options module")
    held[0].continue_()
    page.unroute("**/widgets/lf-options.js")
    wait_until_ready(page)
    row = page.locator("#queue").get_by_role("tab").first
    answer = row.locator(".lf-tab-answer")
    expect(answer).to_be_visible()
    expect(answer).to_have_text("Fix")
    summary = row.locator(".lf-tab-summary")
    expect(summary).to_have_text("Company-wide SSO outage · Severity 1")
    assert answer.bounding_box()["y"] >= (
        summary.bounding_box()["y"] + summary.bounding_box()["height"]
    )
    before = row.bounding_box()
    page.locator("#o-a-close").get_by_role("checkbox").click()
    expect(answer).to_have_text("Escalate to engineering")
    assert row.bounding_box() == before
    assert answer.evaluate("el => el.scrollWidth <= el.clientWidth")

    undo(page)
    expect(answer).to_have_text("Fix")
    # The undo is announced by the name the gesture's own announcement used.
    expect(page.locator(".lf-live")).to_have_text(
        "Undone: Chose “Escalate to engineering” just now"
    )
    assert row.bounding_box() == before
    # The group wears its digits over each card's mark, so the card takes the press.
    page.locator("#o-a-long").click()
    expect(answer).to_have_text(
        "Escalate to the international engineering incident response team"
    )
    assert answer.evaluate("el => el.scrollWidth > el.clientWidth")
    assert row.bounding_box() == before


def test_a_scrolling_queue_brings_a_group_s_heading_in_with_its_first_item(
    browser, serve
):
    """In a workspace whose queue scrolls on its own, walking up onto the first item of
    a group brings the group's heading into the list with it, so the item the user
    reaches is named by its group rather than standing under a heading cut off above
    the list."""
    groups = ["Merge", "Close", "FYI"]
    tickets = "".join(
        f'<lf-tab id="t-{n}" label="Ticket {n}" group="{groups[n // 10]}"'
        f' summary="sev {n % 3}"><p id="p-{n}">What went wrong with ticket {n}.</p>'
        "</lf-tab>"
        for n in range(30)
    )
    source = leaf_page(
        "a grouped queue",
        f'<header><h1>Queue</h1></header><lf-tabs id="queue" list="side">{tickets}'
        "</lf-tabs>",
        layout="workspace",
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 500)
    page.get_by_role("tab", name="Ticket 11").click()
    # Cut the run's first item off above the list, its heading hidden over it.
    page.evaluate("""() => {
      const strip = document.querySelector('#queue > .lf-tabstrip');
      const first = strip.querySelector('[aria-controls="t-10"]');
      strip.scrollTop +=
        first.getBoundingClientRect().top - strip.getBoundingClientRect().top + 10;
    }""")
    page.get_by_role("tab", name="Ticket 11").focus()
    hear_walks(page)
    page.keyboard.press("ArrowUp")
    expect(page.get_by_role("tab", name="Ticket 10")).to_have_attribute(
        "aria-selected", "true"
    )
    # The step said its place in the queue to the page.
    assert walks_said(page) == ["Tab 11 of 30"]
    page.wait_for_function("""() => {
      const strip = document.querySelector('#queue > .lf-tabstrip');
      const band = strip.getBoundingClientRect();
      const tab = strip.querySelector('[aria-selected="true"]').getBoundingClientRect();
      const heading = [...strip.querySelectorAll('.lf-tab-group')]
        .find((label) => label.textContent === 'Close').getBoundingClientRect();
      return strip.scrollTop > 0 && heading.top >= band.top - 0.5
        && heading.bottom <= tab.top + 0.5 && tab.bottom <= band.bottom + 0.5;
    }""")


def test_a_tab_strip_s_place_goes_as_a_press_takes_the_user_to_another_tab(
    browser, serve
):
    """A key's step along a strip that runs past the window says its place in Leaf's
    panel, "Tab 2 of 24", for the step's moment. A pointer press on another tab takes
    the user off the tab that step landed on, so the panel stops saying the place at
    once, where it would otherwise name a tab the user has left for the rest of the
    moment. The strip says nothing of the press: Leaf sees focus leave the stop the
    place was said on (records/walk-position.js). The page's clock stands still from the step
    on, so the moment can't end the place here."""
    views = "".join(
        f'<lf-tab id="view-{n}" label="View {n}"><p id="view-{n}-p">Words of view {n}.'
        "</p></lf-tab>"
        for n in range(1, 25)
    )
    source = leaf_page(
        "a long tab strip",
        f'<h1 id="t">Views</h1><lf-tabs id="views">{views}</lf-tabs>',
    )
    page = open_page(clocked(browser), serve(source))
    tabs = page.locator("#views [role=tab]")
    tabs.nth(0).click()
    expect(tabs.nth(0)).to_be_focused()
    rendered(page)

    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.keyboard.press("ArrowRight")
    page.clock.run_for(100)
    expect(tabs.nth(1)).to_be_focused()
    assert "Tab 2 of 24" in panel_says(page)
    tabs.nth(3).click()
    page.clock.run_for(100)
    expect(tabs.nth(3)).to_have_attribute("aria-selected", "true")
    assert "Tab 2 of 24" not in panel_says(page), (
        "the panel names the tab the keys left the user on, with another tab pressed"
    )


def test_a_tab_strip_keeps_its_open_tab_in_its_one_row(browser, serve):
    """A strip whose names outrun its one row scrolls them sideways, and keeps the open
    tab in the row and clear of the press at either edge: when the window narrows under
    it, and when a walk opens another tab, the tab already open included. The press
    stands at the strip's edge, so no name shows unfaded beside it. A side list instead
    collapses to its thin-width queue bar and keeps its selected tab in view when the
    drawer opens."""

    def views(key, summary):
        return "".join(
            f'<lf-tab id="{key}-{i}" label="View {key} {i}"'
            + (f' summary="sev {i} · suggested fix"' if summary else "")
            + f'><p id="{key}-words-{i}">View {key} {i}.</p></lf-tab>'
            for i in range(12)
        )

    source = leaf_page(
        "Long strips",
        '<h1 id="title">Strips</h1><section id="framed-section">'
        f'<lf-tabs id="framed">{views("framed", False)}</lf-tabs></section>'
        f'<lf-tabs id="queue" list="side">{views("queue", True)}</lf-tabs>'
        f'<section id="rtl-section" dir="rtl"><lf-tabs id="rtl">{views("rtl", False)}'
        "</lf-tabs></section>",
    )
    page = open_page(browser, serve(source))
    resized(page, 1200, 900)
    # The open tab inside the strip and clear of every press showing, with at least
    # `presses` of them showing.
    shown = """([id, presses]) => {
      const strip = document.querySelector(`#${id} > .lf-tabstrip`);
      const room = strip.getBoundingClientRect();
      const tab = strip.querySelector('[aria-selected="true"]').getBoundingClientRect();
      const faces = [...strip.querySelectorAll('.lf-tabstrip-scroll > span')]
        .filter((face) => face.checkVisibility())
        .map((face) => face.getBoundingClientRect());
      return strip.scrollWidth > strip.clientWidth && faces.length >= presses
        && room.left <= tab.left && tab.right <= room.right
        && faces.every((face) => face.right <= tab.left || tab.right <= face.left);
    }"""
    # Focus brings itself into view, so the tabs opened before the window narrows are
    # left unfocused.
    # A side list's row is named by the words it shows, its summary included.
    for name in ("View framed 11", "View queue 11 sev 11 · suggested fix"):
        tab = page.get_by_role("tab", name=name, exact=True)
        tab.click()
        tab.blur()
    # The tablist says which way its names run: the column down, the row across.
    queue_strip = page.locator("#queue > .lf-tabstrip")
    expect(queue_strip).to_have_attribute("aria-orientation", "vertical")
    # Growing the open panel's height must not resize the observed bar or reset the
    # user's scroll position in the sticky side rail.
    page.evaluate("""() => {
      const strip = document.querySelector('#queue > .lf-tabstrip');
      strip.scrollTop = 0;
      const spacer = document.createElement('div');
      spacer.id = 'panel-growth';
      spacer.style.height = '400px';
      document.querySelector('#queue-11').append(spacer);
    }""")
    page.wait_for_function(
        "() => document.querySelector('#queue').getBoundingClientRect().height > 400"
    )
    assert queue_strip.evaluate("el => el.scrollTop") == 0
    page.evaluate("document.querySelector('#panel-growth').remove()")
    # Sample the first resized layout before paint, not the settled endpoint: the
    # selected tab must never disappear for a frame as a horizontal strip narrows.
    page.evaluate("""() => {
      window.firstStripResize = {};
      const observer = new ResizeObserver(entries => {
        for (const {target} of entries) {
          const id = target.closest('lf-tabs').id;
          const strip = target.getBoundingClientRect();
          if (innerWidth !== 390 || id in firstStripResize) continue;
          const tab = target.querySelector('[aria-selected="true"]').getBoundingClientRect();
          firstStripResize[id] = {left: tab.left - strip.left,
            right: tab.right - strip.left, width: strip.width,
            before: target.hasAttribute('data-lf-more-before'),
            after: target.hasAttribute('data-lf-more-after')};
        }
      });
      observer.observe(document.querySelector('#framed > .lf-tabstrip'));
      window.stripResizeObserver = observer;
    }""")
    resized(page, 390, 844)
    first_resize = page.evaluate("firstStripResize")
    assert set(first_resize) == {"framed"}, first_resize
    for box in first_resize.values():
        assert box["left"] >= 0 and box["right"] <= box["width"], first_resize
        assert box["before"] and not box["after"], first_resize
    page.evaluate("stripResizeObserver.disconnect()")
    page.wait_for_function(shown, arg=["framed", 0])
    # A side list collapses to its thin-width queue bar and keeps its selected tab in
    # view vertically when opened as a drawer.
    queue_bar = page.locator("#queue > .lf-tabbar")
    expect(queue_bar).to_be_visible()
    expect(queue_strip).to_be_hidden()
    queue_bar.locator(".lf-tabbar-toggle").click()
    expect(queue_strip).to_be_visible()
    expect(queue_strip).to_have_attribute("aria-orientation", "vertical")
    expect(page.locator("#queue").get_by_role("tab").last).to_be_in_viewport(ratio=0.9)
    page.keyboard.press("Escape")
    expect(queue_strip).to_be_hidden()
    # When the queue bar sits near the bottom of the viewport, the popover drawer flips
    # cleanly above it instead of collapsing below.
    page.evaluate("""() => {
      const spacer = document.createElement('div');
      spacer.id = 'bottom-push';
      spacer.style.height = '500px';
      document.querySelector('#queue').before(spacer);
      document.querySelector('#queue').scrollIntoView({ block: 'end' });
    }""")
    queue_bar.locator(".lf-tabbar-toggle").click()
    expect(queue_strip).to_be_visible()
    flipped = page.evaluate("""() => {
      const bar = document.querySelector('#queue > .lf-tabbar').getBoundingClientRect();
      const strip = document.querySelector('#queue > .lf-tabstrip').getBoundingClientRect();
      return { barTop: bar.top, stripTop: strip.top, stripBottom: strip.bottom, stripHeight: strip.height };
    }""")
    assert flipped["stripTop"] >= 0, flipped
    assert flipped["barTop"] - flipped["stripBottom"] == pytest.approx(4, abs=1), (
        flipped
    )
    assert flipped["stripHeight"] > 150, flipped
    page.keyboard.press("Escape")
    expect(queue_strip).to_be_hidden()
    page.evaluate("document.querySelector('#bottom-push').remove()")

    framed = page.locator("#framed").get_by_role("tab")
    framed.last.focus()
    page.keyboard.press("Home")
    expect(framed.first).to_have_attribute("aria-selected", "true")
    page.wait_for_function(shown, arg=["framed", 1])
    # Walking to the tab already open brings it back after a scroll took most of it
    # away. A sliver stays in the strip: with none, the tab is out of sight, so the key
    # lets go of it and acts from what the user reads (panel/page-keys/controller.js).
    page.evaluate("""() => {
      const strip = document.querySelector('#framed > .lf-tabstrip');
      const tab = strip.querySelector('[aria-selected="true"]');
      strip.scrollLeft += tab.getBoundingClientRect().right
        - strip.getBoundingClientRect().left - 8;
    }""")
    assert not page.evaluate(shown, ["framed", 1])
    page.keyboard.press("Home")
    page.wait_for_function(shown, arg=["framed", 1])
    page.keyboard.press("ArrowLeft")
    expect(framed.last).to_have_attribute("aria-selected", "true")
    page.wait_for_function(shown, arg=["framed", 1])
    for _ in range(4):
        page.keyboard.press("ArrowLeft")
    expect(framed.nth(7)).to_have_attribute("aria-selected", "true")
    page.wait_for_function(shown, arg=["framed", 2])

    # In a right-to-left strip the names run from the right, so ArrowLeft is ahead.
    rtl = page.locator("#rtl").get_by_role("tab")
    rtl.first.focus()
    page.keyboard.press("ArrowLeft")
    expect(rtl.nth(1)).to_have_attribute("aria-selected", "true")
    page.wait_for_function(shown, arg=["rtl", 1])
    page.keyboard.press("ArrowRight")
    expect(rtl.first).to_have_attribute("aria-selected", "true")

    # Paging observes the live motion preference too, in both text directions.
    page.emulate_media(reduced_motion="reduce")
    for strip_id, sign in (("framed", 1), ("rtl", -1)):
        paged = page.evaluate(
            """async ([id, sign]) => {
          const strip = document.querySelector(`#${id} > .lf-tabstrip`);
          strip.scrollLeft = 0;
          const expected = sign * Math.min(
            0.8 * strip.clientWidth, strip.scrollWidth - strip.clientWidth);
          strip.querySelector('.lf-tabstrip-scroll[data-lf-to="end"] > span').click();
          // The press pages the names as the set draws it, a microtask after it.
          await new Promise((resolve) => setTimeout(resolve));
          return {expected, actual: strip.scrollLeft};
        }""",
            [strip_id, sign],
        )
        assert paged["actual"] == pytest.approx(paged["expected"], abs=1), paged


def test_tab_reaches_the_open_panel_and_no_closed_one(browser, serve):
    """Tab from the open tab lands on its panel, whose prose holds nothing focusable,
    and never on a closed panel, so one more press leaves the queue."""
    views = "".join(
        f'<lf-tab id="item-{i}" label="Item {i}"><p>Item {i} is prose.</p></lf-tab>'
        for i in range(4)
    )
    source = leaf_page(
        "Queue walk",
        f'<h1 id="title">Queue</h1><lf-tabs id="queue" list="side">{views}</lf-tabs>'
        '<p><button id="after">After the queue</button></p>',
    )
    page = open_page(browser, serve(source))
    resized(page, 1200, 900)
    tabs = page.locator("#queue").get_by_role("tab")

    for opened in (0, 2):
        tabs.nth(opened).click()
        expect(tabs.nth(opened)).to_be_focused()
        page.keyboard.press("Tab")
        expect(page.locator(f"#item-{opened}")).to_be_focused()
        page.keyboard.press("Tab")
        expect(page.locator("#after")).to_be_focused()


def test_a_tab_strip_is_named_as_the_chrome_names_its_set(browser, serve):
    """A screen reader names each list of tabs, so a page's several sets can be told
    apart: the page's navigation by the page's `<title>`, a set in a section by the
    section's heading, and a set its author labelled by that label."""
    source = leaf_page(
        "Kitchen plan",
        """<h1>Redo the kitchen</h1>
<lf-tabs id="views">
  <lf-tab id="view-plan" label="Plan"><p>Cabinets first.</p></lf-tab>
  <lf-tab id="view-costs" label="Costs"><p>Under budget.</p></lf-tab>
</lf-tabs>
<section id="finishes"><h2>Finishes</h2>
  <lf-tabs id="finish-sets">
    <lf-tab id="finish-oak" label="Oak"><p>Warm.</p></lf-tab>
    <lf-tab id="finish-ash" label="Ash"><p>Pale.</p></lf-tab>
  </lf-tabs>
  <lf-tabs id="handle-sets" aria-label="Handles">
    <lf-tab id="handle-bar" label="Bar"><p>Long.</p></lf-tab>
    <lf-tab id="handle-knob" label="Knob"><p>Round.</p></lf-tab>
  </lf-tabs>
</section>""",
    )
    page = open_page(browser, serve(source))
    for name in ("Kitchen plan", "Finishes", "Handles"):
        expect(page.get_by_role("tablist", name=name, exact=True)).to_have_count(1)


def test_root_tab_targets_remain_global(browser, serve):
    """Question travel crosses hidden tabs."""
    url = serve(ROOT_TABS_PAGE)
    page = open_page(
        browser,
        url + "#plan-stages",
        context=browser.new_context(viewport={"width": 1280, "height": 720}),
    )
    tabs = page.locator("#root-tabs")
    scroll_settled(page)
    expect(page.locator("#plan-stages")).to_be_in_viewport()
    arrival = page.evaluate("""() => ({
      target: document.querySelector('#plan-stages').getBoundingClientRect().top,
      strip: document.querySelector('#root-tabs > .lf-tabstrip').getBoundingClientRect().bottom
    })""")
    assert arrival["target"] >= arrival["strip"] - 1, arrival
    page.keyboard.press("m")
    expect(tabs.get_by_role("tab", name="Evidence", exact=True)).to_have_attribute(
        "aria-selected", "true"
    )
    expect(page.locator("#evidence-question")).to_be_in_viewport()
    page.locator('a[href="#plan-return"]').first.click()
    expect(tabs.get_by_role("tab", name="Plan", exact=True)).to_have_attribute(
        "aria-selected", "true"
    )
    expect(page.locator("#plan-return")).to_be_in_viewport()
    tabs.get_by_role("tab", name="Workbench", exact=True).click()
    pane_scroll_behavior(page, page.locator("#queue-pane"), "flow")


def test_a_workspace_view_fills_the_window_from_first_paint(browser, serve):
    """A page of views whose opening view holds a workspace gives that workspace the
    remaining window height before the runtime upgrades `<lf-tabs>`, so nothing grows
    or moves when it does. The workspace and the page reach the window's foot with no
    band below them."""
    source = leaf_page(
        "Workspace view",
        '<header><h1>Review</h1></header><lf-tabs id="parts" list="side">'
        '<lf-tab id="work-tab" label="Work"><div id="work" class="layout-workspace">'
        "<p>Work here.</p></div></lf-tab>"
        '<lf-tab id="notes" label="Notes"><div class="layout-column"><p>Notes.</p>'
        "</div></lf-tab></lf-tabs>",
        layout=None,
    )
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    with hold_routes(page, "**/widgets/lf-tabs.js") as boot:
        with page.expect_request("**/widgets/lf-tabs.js"):
            page.goto(serve(source), wait_until="commit")
        page.locator("#work").wait_for(state="visible")
        displayed(page)
        assert boot, "the widget module was not held"

        def heights():
            return page.evaluate("""() => {
              const part = document.querySelector('#work').getBoundingClientRect();
              const scroller = document.scrollingElement;
              return {top: Math.round(part.top), height: Math.round(part.height),
                      foot: Math.round(innerHeight - part.bottom),
                      scrolls: scroller.scrollHeight - scroller.clientHeight};
            }""")

        first = heights()
        assert first["height"] > 400, first
        assert first["foot"] == 0, first
        assert first["scrolls"] <= 0, first
    wait_until_ready(page)
    assert heights() == first


def test_the_list_of_parts_stays_in_reach_in_every_window(browser, serve, subtests):
    """Side-rail page views keep their list where the keyboard and the eye can reach it,
    whatever window it is in. They run on one page, the window resized for each."""
    page = open_page(browser, serve(ROOT_PARTS_PAGE))
    tabs = page.locator("#root-parts")
    plan = tabs.get_by_role("tab", name="Plan", exact=True)
    evidence = tabs.get_by_role("tab", name="Evidence", exact=True)
    last = tabs.get_by_role("tab", name="Summary", exact=True)
    strip = page.locator("#root-parts > .lf-tabstrip")

    with subtests.test("its last name comes into the window"):
        # The list runs to the window's foot. The window leaves the list 100 px below
        # its title, whatever height the host's fonts give the title, so the list
        # scrolls to reach its last name, which the keyboard brings whole into view.
        resized(page, 800, 900)
        title = page.locator("main > header").bounding_box()
        resized(page, 800, round(title["y"] + title["height"] + 100))
        plan.focus()
        page.keyboard.press("End")
        expect(last).to_be_focused()
        scroll_settled(page)
        box = last.bounding_box()
        assert box["y"] + box["height"] <= page.evaluate("innerHeight"), box

    with subtests.test("a short window leaves it a few names' room"):
        # The column stands fixed in the window, so a title taller than a short window
        # scrolls on its own and leaves the list that room, rather than pushing the
        # list below the window's foot. Home first, so End has somewhere to bring it.
        resized(page, 1280, 300)
        last.focus()
        page.keyboard.press("Home")
        expect(plan).to_be_focused()
        scroll_settled(page)
        page.keyboard.press("End")
        expect(last).to_be_focused()
        scroll_settled(page)
        box = last.bounding_box()
        assert 0 <= box["y"] and box["y"] + box["height"] <= 300, box

    with subtests.test(
        "a thin window keeps the bar stuck, drawer reachable, and each part's place"
    ):
        # Below 41.5rem the list collapses to a sticky bar with a popover drawer over the
        # open part: the reader reaches another part from deep in this one, the part they
        # leave keeps their place, a link lands below the sticky bar, and widening back
        # past 41.5rem closes an open drawer cleanly.
        resized(page, 390, 800)
        bar = page.locator("#root-parts > .lf-tabbar")
        toggle = bar.locator(".lf-tabbar-toggle")

        def settled():
            scroll_settled(page)
            return page.evaluate("scrollY")

        def pick_from_drawer(tab):
            toggle.click()
            expect(strip).to_be_visible()
            tab.click()
            expect(strip).to_be_hidden()

        def click_stuck(el):
            # Locator.click scrolls a stuck bar back to where it stands in flow first.
            box = el.bounding_box()
            page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)

        pick_from_drawer(evidence)
        expect(bar.locator(".lf-tabbar-label")).to_have_text("Evidence")
        expect(page.locator("#evidence-part")).to_be_visible()
        page.evaluate("scrollTo({top: 1000, behavior: 'instant'})")
        read = settled()
        assert read == 1000
        row = bar.bounding_box()
        assert 0 <= row["y"] < 40, row
        # Stepper switches parts while scrolled without opening the drawer.
        click_stuck(bar.get_by_role("button", name="Previous tab"))
        expect(bar.locator(".lf-tabbar-label")).to_have_text("Plan")
        expect(page.locator("#plan-part")).to_be_visible()
        settled()
        click_stuck(bar.get_by_role("button", name="Next tab"))
        expect(bar.locator(".lf-tabbar-label")).to_have_text("Evidence")
        expect(page.locator("#evidence-part")).to_be_visible()
        assert settled() == pytest.approx(read, abs=2)

        page.evaluate("location.hash = 'part-plan-rollback'")
        expect(bar.locator(".lf-tabbar-label")).to_have_text("Plan")
        expect(page.locator("#plan-part")).to_be_visible()
        settled()
        row = bar.bounding_box()
        heading = page.locator("#part-plan-rollback h2").bounding_box()
        assert heading["y"] >= row["y"] + row["height"] - 1, (heading, row)

        # Widening back above 41.5rem while the drawer is open closes the popover, clears
        # the root header inset, and restores the fixed left column clear of the part.
        toggle.click()
        expect(strip).to_be_visible()
        resized(page, 1000, 800)
        expect(bar).to_be_hidden()
        expect(strip).to_be_visible()
        expect(plan).to_have_attribute("aria-selected", "true")
        assert strip.evaluate("el => !el.matches(':popover-open')")
        assert (
            page.evaluate(
                "() => getComputedStyle(document.documentElement)"
                ".getPropertyValue('--lf-root-headers').trim()"
            )
            == ""
        )
        strip_box = strip.bounding_box()
        part_box = page.locator("#plan-part").bounding_box()
        assert strip_box["x"] + strip_box["width"] <= part_box["x"] + 1, (
            strip_box,
            part_box,
        )


def test_each_part_s_row_says_where_its_question_stands(browser, serve):
    """In a side list or its drawer, the symbol beside the name marks the user's
    turn, the agent's turn after a comment, or a recorded answer. Answering or undoing
    leaves the rows in place. A part that asks nothing needs no mark or answer line."""

    def part(key):
        return (
            f'<lf-tab id="part-{key}" label="{key.title()}"><div class="layout-column">'
            f"<h2>{key.title()}</h2>"
            f'<lf-group id="{key}-ask" label="Pick the {key} route">'
            f'<lf-options id="{key}"><lf-option id="{key}-alpha">Alpha</lf-option>'
            f'<lf-option id="{key}-beta">Beta</lf-option></lf-options></lf-group>'
            "</div></lf-tab>"
        )

    source = leaf_page(
        "Views to answer",
        '<header><h1>Route review</h1></header><lf-tabs id="parts" list="side">'
        + "".join(part(key) for key in ("untouched", "answered", "sent", "reopened"))
        + '<lf-tab id="part-notes" label="Notes"><div class="layout-column">'
        "<p>Nothing to decide here.</p></div></lf-tab></lf-tabs>",
        layout=None,
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 800)

    def row(key):
        # A row's name is the words it shows, its answer line's included.
        return page.locator("#parts").get_by_role(
            "tab", name=re.compile(f"^{key.title()}( |$)")
        )

    def answer(key):
        return row(key).locator(".lf-tab-answer")

    def status(key, icon):
        symbol = row(key).locator(".lf-tab-status svg")
        expect(symbol).to_have_attribute("data-lf-icon", icon)
        expect(symbol).to_be_visible()
        name = row(key).locator(".lf-tab-name").bounding_box()
        box = symbol.bounding_box()
        middle = box["y"] + box["height"] / 2
        assert name["y"] <= middle <= name["y"] + name["height"]
        return symbol

    def one_column():
        positions = page.locator("#parts .lf-tab-status").evaluate_all(
            "icons => icons.map(icon => icon.getBoundingClientRect().x)"
        )
        assert len(positions) == 4 and len(set(positions)) == 1, positions

    for key in ("untouched", "answered", "sent", "reopened"):
        status(key, "inbox")
        expect(answer(key)).to_have_text("")
    expect(row("untouched")).to_have_accessible_description("To answer")
    expect(row("notes").locator(".lf-tab-status")).to_have_count(0)
    expect(answer("notes")).to_have_count(0)
    # Rows keep their height within less than either engine's layout unit (1/64 or
    # 1/60 px), since Firefox hands Playwright a box's edges in float32: a 50.983 px
    # row reads 50.98334 at one place and 50.98333 at another.
    height = row("untouched").bounding_box()["height"]
    assert row("notes").bounding_box()["height"] < height
    kept = pytest.approx(height, abs=0.01)

    row("answered").click()
    with sending(page, "the answered part's pick"):
        page.locator("#answered .lf-pick").first.click()
    status("answered", "check")
    expect(answer("answered")).to_have_text("Alpha")
    # The answer line is in the name, so the description adds only that it's answered.
    expect(row("answered")).to_have_accessible_name("Answered Alpha")
    expect(row("answered")).to_have_accessible_description("Answered")
    name = row("answered").locator(".lf-tab-name").bounding_box()
    assert answer("answered").bounding_box()["y"] >= name["y"] + name["height"] - 0.5
    assert row("answered").bounding_box()["height"] == kept

    # A comment on the open question hands it to the agent until a reply.
    panel_comment(serve.page_dir, "Why only two routes?", {"element": "sent-ask"})
    status("sent", "waiting")
    expect(answer("sent")).to_have_text("")
    expect(row("sent")).to_have_accessible_name("Sent")
    expect(row("sent")).to_have_accessible_description("On Claude")
    assert row("sent").bounding_box()["height"] == kept
    one_column()

    row("reopened").click()
    with sending(page, "the reopened part's pick"):
        page.locator("#reopened .lf-pick").first.click()
    expect(answer("reopened")).to_have_text("Alpha")
    undo(page)
    status("reopened", "inbox")
    expect(answer("reopened")).to_have_text("")
    assert row("reopened").bounding_box()["height"] == kept

    # The bar marks the active part. Opening the drawer reveals the same column of icons.
    resized(page, 390, 800)
    bar = page.locator("#parts > .lf-tabbar")
    expect(bar).to_be_visible()
    expect(bar.locator(".lf-tabbar-on-me")).to_be_visible()
    bar.locator(".lf-tabbar-toggle").click()
    strip = page.locator("#parts > .lf-tabstrip")
    expect(strip).to_be_visible()
    expect(strip).to_have_css("flex-direction", "column")
    expect(answer("answered")).to_be_visible()
    for key, icon, token in (
        ("untouched", "inbox", "--lf-ok"),
        ("answered", "check", "--lf-muted"),
        ("sent", "waiting", "--lf-accent"),
    ):
        symbol = status(key, icon)
        expect(symbol).to_have_css("color", token_colour(page, token))
    one_column()


def test_a_search_step_onto_a_name_in_a_shut_drawer_opens_it_at_its_bar(serve, browser):
    """Below 41.5rem a side list keeps its names in a drawer its bar opens. A search step
    onto a name there opens the drawer as the bar's toggle would, with the bar brought
    into view, and the search field keeps focus, so the next Tab steps the search.
    Ending the search closes the drawer it opened, also where the list stood in a tab
    nobody had opened, where the drawer is no closed popover until the step opens the
    tab, and where a step landed again on a name in the drawer it had opened, which
    opens nothing more. A later step elsewhere closes it too."""
    source = leaf_page(
        "Drawer search",
        '<h1 id="title">Triage</h1><p id="near">Quartz near the top.</p>'
        + "".join(f"<p>Reading context {n}.</p>" for n in range(60))
        + '<lf-tabs id="outer"><lf-tab id="o-a" label="Overview"><p>Overview.</p>'
        '</lf-tab><lf-tab id="o-b" label="Queue"><lf-tabs id="queue" list="side">'
        '<lf-tab id="i-a" label="Alpha quartz"><p>Item a.</p></lf-tab>'
        '<lf-tab id="i-b" label="Zircon quartz"><p>Item b.</p></lf-tab></lf-tabs>'
        "</lf-tab></lf-tabs>",
    )
    page = open_page(
        browser,
        serve(source),
        context=browser.new_context(viewport={"width": 603, "height": 800}),
    )
    strip = page.locator("#queue > .lf-tabstrip")
    toggle = page.locator("#queue > .lf-tabbar .lf-tabbar-toggle")
    page.keyboard.press("/")
    search = page.get_by_role("searchbox", name="Search page text")
    search.fill("Zircon")
    expect(page.locator(".lf-page-search-status")).to_have_text("1 of 1")
    expect(strip).to_be_visible()
    expect(toggle).to_be_in_viewport()
    expect(strip.get_by_role("tab", name=re.compile("Zircon"))).to_be_in_viewport()
    expect(search).to_be_focused()
    search.press("Escape")
    expect(strip).to_be_hidden()

    page.keyboard.press("/")
    status = page.locator(".lf-page-search-status")
    search.fill("quartz")
    expect(status).to_have_text("1 of 3")
    search.press("Tab")
    expect(strip).to_be_visible()
    search.press("Shift+Tab")
    expect(strip).to_be_hidden()
    search.press("Tab")
    search.press("Tab")
    expect(status).to_have_text("3 of 3")
    expect(strip).to_be_visible()
    search.press("Escape")
    expect(strip).to_be_hidden()


@pytest.mark.parametrize("route", ["pointer", "keyboard", "touch"])
def test_side_list_history_restores_the_reading_offset_of_each_entry(
    browser, serve, route
):
    """A root side list reveals the history view without losing its return offset."""
    body = '<h1>Views</h1><p>Shared context.</p><lf-tabs id="views" list="side">'
    body += "".join(
        f'<lf-tab id="view-{name.lower()}" label="{name}">'
        + "".join(
            f"<p>{name} paragraph {i}. Reading continues here.</p>" for i in range(180)
        )
        + "</lf-tab>"
        for name in ("A", "B")
    )
    body += "</lf-tabs>"
    context = browser.new_context(has_touch=route == "touch")
    page = open_page(browser, serve(leaf_page("Reading views", body)), context=context)
    resized(page, 1600, 1000)
    a = page.get_by_role("tab", name="A", exact=True)
    b = page.get_by_role("tab", name="B", exact=True)
    page.evaluate("scrollTo({top: 3000, behavior: 'instant'})")
    scroll_settled(page)
    box = b.bounding_box()
    assert box is not None and 0 <= box["y"] < 1000
    if route == "keyboard":
        # Walk from the selected tab; focus already stands there after a press.
        a.click()
        page.evaluate("scrollTo({top: 3000, behavior: 'instant'})")
        page.keyboard.press("ArrowDown")
    elif route == "touch":
        b.tap()
    else:
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(b).to_have_attribute("aria-selected", "true")
    rendered(page)
    page.evaluate("scrollTo({top: 4000, behavior: 'instant'})")
    scroll_settled(page)
    for direction, tab, offset in [
        ("back", a, 3000),
        ("forward", b, 4000),
        ("back", a, 3000),
    ]:
        getattr(page, f"go_{direction}")()
        expect(tab).to_have_attribute("aria-selected", "true")
        page.evaluate("window.navigation.transition?.finished")
        scroll_settled(page)
        assert page.evaluate("scrollY") == pytest.approx(offset, abs=2)


def test_back_to_another_view_with_a_thread_returns_to_both(browser, serve):
    """Back to an entry in another root view, where a thread stood open, opens the
    thread again and returns to that view where the user had read it to: the view holder
    and the thread each restore their part of the entry."""
    body = '<h1>Views</h1><p>Shared context.</p><lf-tabs id="views" list="side">'
    body += "".join(
        f'<lf-tab id="view-{name.lower()}" label="{name}">'
        + "".join(
            f"<p>{name} paragraph {i}. Reading continues here.</p>" for i in range(180)
        )
        + "</lf-tab>"
        for name in ("A", "B")
    )
    body += "</lf-tabs>"
    url = serve(leaf_page("Reading views", body))
    root = panel_comment(serve.page_dir, "About the whole page.")
    page = open_page(browser, url)
    resized(page, 1600, 1000)
    a = page.get_by_role("tab", name="A", exact=True)
    b = page.get_by_role("tab", name="B", exact=True)
    open_panel_thread(page, root)
    thread = page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')
    page.evaluate("scrollTo({top: 3000, behavior: 'instant'})")
    scroll_settled(page)
    # Keys, not presses: a press on the page would put the thread away first.
    a.focus()
    page.keyboard.press("ArrowDown")
    expect(b).to_have_attribute("aria-selected", "true")
    expect(thread).to_be_visible()
    page.keyboard.press("Escape")
    expect(thread).to_be_hidden()
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    expect(a).to_have_attribute("aria-selected", "true")
    expect(thread).to_be_visible()
    page.evaluate("window.navigation.transition?.finished")
    scroll_settled(page)
    assert page.evaluate("scrollY") == pytest.approx(3000, abs=2)


def test_authored_page_tabs_share_the_column_s_prose_beside_boxed_tabs(
    browser, serve, subtests
):
    """A flow view holder shares the document's prose, and a boxed neighbor keeps its own width
    and face."""
    source = leaf_page(
        "Authored tab flow",
        '<p id="reading">The document prose track.</p>'
        '<section><lf-tabs id="flow" flow="page">'
        '<lf-tab id="flow-first" label="First">'
        '<section><p id="first-prose">First reading.</p></section>'
        '<table data-width="wide"><tr><th>Context</th></tr><tr><td>First.</td></tr></table></lf-tab>'
        '<lf-tab id="flow-second" label="Second">'
        '<section><p id="second-prose">Second reading.</p></section>'
        '<table data-width="available"><tr><th>Context</th></tr><tr><td>Second.</td></tr></table>'
        "</lf-tab></lf-tabs></section>"
        '<section><lf-tabs id="boxed"><lf-tab id="boxed-first" label="Boxed first">'
        '<p>Boxed reading.</p></lf-tab><lf-tab id="boxed-second" label="Boxed second">'
        "<p>Other boxed reading.</p></lf-tab></lf-tabs></section>",
    )
    page = open_page(browser, serve(source))
    flow, boxed = page.locator("#flow"), page.locator("#boxed")
    for width in (1600, 900, 390):
        with subtests.test(width=width):
            resized(page, width, 900)
            expect(flow).to_have_css("border-left-width", "0px")
            expect(boxed).to_have_css("border-left-width", "1px")
            active = flow.locator(":scope > lf-tab:not([hidden])")
            expect(active).to_have_css("container-type", "normal")
            prose = active.locator("p").bounding_box()
            reading = page.locator("#reading").bounding_box()
            assert (prose["x"], prose["width"]) == pytest.approx(
                (reading["x"], reading["width"]), abs=0.5
            )
            expect(boxed.locator(":scope > lf-tab:not([hidden])")).to_have_css(
                "container-type", "inline-size"
            )
            flow.get_by_role("tab", name="First", exact=True).click()
            page.keyboard.press("ArrowRight")
            expect(
                flow.get_by_role("tab", name="Second", exact=True)
            ).to_have_attribute("aria-selected", "true")
            boxed.get_by_role("tab", name="Boxed first", exact=True).click()
            page.keyboard.press("ArrowRight")
            expect(
                boxed.get_by_role("tab", name="Boxed second", exact=True)
            ).to_have_attribute("aria-selected", "true")
            assert root_overflow(page) == 0


def test_an_anchored_on_me_thread_marks_its_side_tab_waiting(browser, serve):
    """A side list, its tally and Next On Me all include an anchored thread waiting on
    the user, even without a widget or after the panel's widget is answered, and return
    to the widget-only state once that thread is answered."""
    source = leaf_page(
        "Anchored On Me tabs",
        '<lf-tally id="queue-tally" for="queue" next></lf-tally>'
        '<lf-tabs id="queue" list="side">'
        '<lf-tab id="prose-ask" label="Prose ask"><p id="p-ask">Check the rollout window.</p></lf-tab>'
        '<lf-tab id="answered-plus" label="Answered plus">'
        '<lf-group id="keep-q" label="Keep it?"><lf-options id="keep-opt">'
        '<lf-option id="keep-yes" label="Keep">Keep</lf-option></lf-options></lf-group>'
        '<p id="p-plus">Follow-up question.</p></lf-tab>'
        '<lf-tab id="prose-fyi" label="Prose FYI"><p id="p-fyi">Background notes.</p></lf-tab>'
        "</lf-tabs>",
    )
    events = [
        {
            "id": "tab-ask",
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "anchor": {"element": "p-ask"},
            "question": True,
            "text": "Does Friday work?",
        },
        {
            "id": "tab-plus-ask",
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "anchor": {"element": "p-plus"},
            "question": True,
            "text": "Confirm the rollback step too?",
        },
        {
            "id": "tab-fyi",
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "anchor": {"element": "p-fyi"},
            "text": "FYI: benchmarks are green.",
        },
    ]
    url = serve(source, events=events)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "keep-opt",
            "verb": "choose",
            "detail": {"value": ["keep-yes"]},
            "answered": True,
        },
    )
    page = open_page(browser, live_url(url))
    tabs = page.locator("#queue").get_by_role("tab")
    tally_count = page.locator("#queue-tally .lf-tally-count")
    next_on_me = page.locator("#queue-tally .lf-tally-next")

    expect(tally_count).to_have_text("2 left to answer")
    expect(next_on_me).to_be_enabled()

    expect(tabs.nth(0).locator("[data-lf-icon=inbox]")).to_be_visible()
    expect(tabs.nth(0).locator(".lf-tab-answer")).to_have_count(0)
    expect(tabs.nth(0)).to_have_accessible_description("To answer")

    expect(tabs.nth(1).locator("[data-lf-icon=inbox]")).to_be_visible()
    expect(tabs.nth(1).locator(".lf-tab-answer")).to_have_text("Keep")
    expect(tabs.nth(1)).to_have_accessible_description("To answer")

    expect(tabs.nth(2).locator(".lf-tab-status")).to_have_count(0)

    # Next On Me steps to the first anchored On Me thread; clicking again steps on to
    # the second thread in another tab, and closing + tabbing back to Next On Me wraps
    # to the first rather than revisiting the same thread.
    next_on_me.click()
    expect(page.locator('[data-lf-thread="tab-ask"]')).to_be_visible()
    next_on_me.click()
    expect(page.locator('[data-lf-thread="tab-plus-ask"]')).to_be_visible()
    page.keyboard.press("Escape")
    for _ in range(12):
        if next_on_me.evaluate("el => el === document.activeElement"):
            break
        page.keyboard.press("Shift+Tab")
    expect(next_on_me).to_be_focused()
    page.keyboard.press("Enter")
    expect(page.locator('[data-lf-thread="tab-ask"]')).to_be_visible()

    append_command(
        serve.page_dir,
        {
            "id": "tab-ask-reply",
            "kind": "reply",
            "author": "user",
            "parent": "tab-ask",
            "revision": 1,
            "text": "Friday works.",
        },
    )
    told(page)
    expect(tabs.nth(0).locator(".lf-tab-status")).to_have_count(0)
    expect(tabs.nth(1).locator("[data-lf-icon=inbox]")).to_be_visible()
    expect(tally_count).to_have_text("1 left to answer")

    append_command(
        serve.page_dir,
        {
            "id": "tab-plus-reply",
            "kind": "reply",
            "author": "user",
            "parent": "tab-plus-ask",
            "revision": 1,
            "text": "Confirmed.",
        },
    )
    told(page)
    expect(tabs.nth(1).locator("[data-lf-icon=check]")).to_be_visible()
    expect(tabs.nth(1).locator(".lf-tab-answer")).to_have_text("Keep")
    expect(tabs.nth(1)).to_have_accessible_description("Answered")
    expect(tally_count).to_have_text("Answered")
    expect(next_on_me).to_have_count(0)


@pytest.mark.watch_shifts
def test_page_search_badges_matching_tabs_and_tracks_the_active_match(browser, serve):
    """Live page search badges matching tabs (row strip and side list)
    via PageSearch, moves the active badge across hidden panels as Tab steps,
    keeps tab accessible names intact, and clears on Escape."""
    source = leaf_page(
        "Search nested tabs",
        '<lf-tabs id="page-parts" list="side">'
        '<lf-tab id="part-a" label="Overview"><div class="layout-column">'
        "<h1>Overview</h1>"
        '<lf-tabs id="demo-tabs">'
        '<lf-tab id="tab-a" label="First">'
        "<p>copper one and copper two</p>"
        "</lf-tab>"
        '<lf-tab id="tab-b" label="Second">'
        "<p>nothing here</p>"
        "</lf-tab>"
        '<lf-tab id="tab-c" label="Third">'
        "<p>copper three</p>"
        "</lf-tab>"
        "</lf-tabs>"
        "</div></lf-tab>"
        '<lf-tab id="part-b" label="Details"><div class="layout-column">'
        "<h1>Details</h1>"
        "<p>copper four</p>"
        "</div></lf-tab>"
        "</lf-tabs>",
        layout=None,
    )
    page = open_page(browser, serve(source))
    rendered(page)

    parts_strip = page.locator("#page-parts > .lf-tabstrip")
    expect(page.locator("#page-parts")).to_have_attribute("list", "side")
    parts_tabs = parts_strip.get_by_role("tab")
    inner_tabs = page.locator("#demo-tabs > .lf-tabstrip .lf-tab-btn")
    expect(parts_tabs).to_have_count(2)
    expect(inner_tabs).to_have_count(3)

    page.keyboard.press("/")
    field = page.get_by_role("searchbox", name="Search page text")
    expect(field).to_be_visible()
    field.fill("copper")
    expect(page.locator(".lf-page-search-status")).to_have_text("1 of 4")

    # Overview part has 3 matches (active), Details part has 1 (match); names stay clean.
    expect(parts_tabs.nth(0)).to_have_accessible_name("Overview")
    expect(parts_tabs.nth(0).locator(".lf-tab-matches")).to_be_visible()
    expect(parts_tabs.nth(0).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-matches", "3"
    )
    expect(parts_tabs.nth(0).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-match", "active"
    )
    expect(parts_tabs.nth(0)).to_have_accessible_description("3 matches")
    expect(parts_tabs.nth(1).locator(".lf-tab-matches")).to_be_visible()
    expect(parts_tabs.nth(1).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-matches", "1"
    )
    expect(parts_tabs.nth(1).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-match", "match"
    )
    expect(parts_tabs.nth(1)).to_have_accessible_description("1 match")

    # Inner strip: First has 2 (active), Second hidden, Third 1 (match).
    expect(inner_tabs.nth(0).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-matches", "2"
    )
    expect(inner_tabs.nth(0).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-match", "active"
    )
    expect(inner_tabs.nth(1).locator(".lf-tab-matches")).to_be_hidden()
    expect(inner_tabs.nth(2).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-matches", "1"
    )
    expect(inner_tabs.nth(2).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-match", "match"
    )

    # Match 2 stays in First; match 3 reveals inactive Third and moves active badge there.
    page.keyboard.press("Tab")
    expect(page.locator(".lf-page-search-status")).to_have_text("2 of 4")
    expect(inner_tabs.nth(0).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-match", "active"
    )

    page.keyboard.press("Tab")
    expect(page.locator(".lf-page-search-status")).to_have_text("3 of 4")
    expect(inner_tabs.nth(2)).to_have_attribute("aria-selected", "true")
    expect(inner_tabs.nth(0).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-match", "match"
    )
    expect(inner_tabs.nth(2).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-match", "active"
    )

    # Match 4 reveals inactive Details part and moves active badge onto Details.
    page.keyboard.press("Tab")
    expect(page.locator(".lf-page-search-status")).to_have_text("4 of 4")
    expect(parts_tabs.nth(1)).to_have_attribute("aria-selected", "true")
    expect(parts_tabs.nth(0).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-match", "match"
    )
    expect(parts_tabs.nth(1).locator(".lf-tab-matches")).to_have_attribute(
        "data-lf-tab-match", "active"
    )

    # Closing search hides every match chip.
    page.keyboard.press("Escape")
    expect(field).not_to_be_visible()
    expect(page.locator(".lf-tab-matches[data-lf-tab-matches]")).to_have_count(0)


def test_horizontal_tabs_mark_waiting_on_me_without_growing_the_strip(browser, serve):
    """Horizontal `<lf-tabs>` shows the On Me symbol inline beside labels whose panel
    waits on the user without growing the single-row strip height, and clears the mark
    once answered."""
    source = leaf_page(
        "Horizontal On Me",
        '<header><h1>Review</h1></header><lf-tabs id="views">'
        '<lf-tab id="ask-tab" label="Decide"><div class="layout-column">'
        '<lf-group id="route-ask" label="Pick a route">'
        '<lf-options id="route"><lf-option id="route-a">Alpha</lf-option>'
        '<lf-option id="route-b">Beta</lf-option></lf-options></lf-group>'
        "</div></lf-tab>"
        '<lf-tab id="notes-tab" label="Notes"><div class="layout-column">'
        "<p>Nothing waiting here.</p></div></lf-tab></lf-tabs>",
        layout=None,
    )
    page = open_page(browser, serve(source))
    resized(page, 1200, 800)
    decide = page.get_by_role("tab", name="Decide")
    notes = page.get_by_role("tab", name="Notes")

    expect(decide.locator("[data-lf-icon=inbox]")).to_be_visible()
    expect(notes.locator(".lf-tab-status")).to_have_count(0)
    expect(decide).to_have_accessible_description("To answer")
    # Single-row height matches a tab without an On Me icon.
    assert decide.bounding_box()["height"] == pytest.approx(
        notes.bounding_box()["height"], abs=1
    )

    with sending(page, "horizontal tab pick"):
        page.locator("#route .lf-pick").first.click()
    expect(decide.locator(".lf-tab-status")).to_have_count(0)
    expect(decide).to_have_accessible_description("")


def test_views_shell_pins_header_on_desktop_and_scrolls_it_on_phones(browser, serve):
    """A Layout-less `main` holding horizontal `<lf-tabs>` with mixed per-view Layouts
    pins its header on desktop (`>= 44rem` and height `>= 30rem`) so the tab strip
    sticks beneath it on scrolled column views and workspace views fill the exact
    remaining viewport height; below `44rem` the header scrolls off. A bare view's words
    start where the title's and the first tab's do, in the operational theme as well,
    whose spacing tokens differ from the header's inset."""
    body = "".join(f"<p>Essay paragraph {n}.</p>" for n in range(60))
    source = leaf_page(
        "Mixed page views",
        '<header id="page-head"><h1>Launch review</h1></header>'
        '<lf-tabs id="views">'
        '<lf-tab id="work-tab" label="Queue"><div id="work" class="layout-workspace">'
        '<div id="work-body"><p>Workspace queue.</p></div></div></lf-tab>'
        f'<lf-tab id="essay-tab" label="Essay"><article class="layout-column">'
        f"<h2>Essay</h2>{body}</article></lf-tab>"
        '<lf-tab id="notes-tab" label="Notes"><p id="bare-note">Bare view.</p></lf-tab>'
        "</lf-tabs>",
        layout=None,
    )
    page = open_page(browser, serve(source, packages=("ui",), reading=False))
    resized(page, 1280, 800)

    # Opening workspace view fills the viewport beneath the header + strip without scrolling.
    ws = page.evaluate("""() => {
      const head = document.getElementById('page-head').getBoundingClientRect();
      const strip = document.querySelector('#views > .lf-tabstrip').getBoundingClientRect();
      const work = document.getElementById('work').getBoundingClientRect();
      const scroller = document.scrollingElement;
      return {
        headBottom: head.bottom,
        stripTop: strip.top,
        stripBottom: strip.bottom,
        workTop: work.top,
        workBottom: Math.round(work.bottom),
        window: innerHeight,
        scrolls: scroller.scrollHeight - scroller.clientHeight,
      };
    }""")
    assert ws["stripTop"] == pytest.approx(ws["headBottom"], abs=0.5), ws
    assert ws["workTop"] == pytest.approx(ws["stripBottom"], abs=0.5), ws
    assert ws["workBottom"] == ws["window"], ws
    assert ws["scrolls"] <= 0, ws

    # Switching to the scrolling column view keeps header pinned with no subpixel slit.
    page.get_by_role("tab", name="Essay").click()
    page.evaluate("scrollTo({top: 400, behavior: 'instant'})")
    scroll_settled(page)
    scrolled = page.evaluate("""() => {
      const head = document.getElementById('page-head');
      const strip = document.querySelector('#views > .lf-tabstrip');
      return {
        headPos: getComputedStyle(head).position,
        headTop: Math.round(head.getBoundingClientRect().top),
        headBottom: head.getBoundingClientRect().bottom,
        stripTop: strip.getBoundingClientRect().top,
      };
    }""")
    assert scrolled["headPos"] == "sticky", scrolled
    assert scrolled["headTop"] == 0, scrolled
    assert scrolled["stripTop"] == pytest.approx(scrolled["headBottom"], abs=0.5), (
        scrolled
    )

    # A bare view without a Layout child starts its words where the title's start, and
    # the first tab's label stands within its own padding of that edge.
    page.get_by_role("tab", name="Notes").click()
    expect(page.locator("#bare-note")).to_be_visible()
    words = """() => ['#page-head h1', '#views [role=tab]', '#bare-note'].map((s) => {
      const walk = document.createTreeWalker(document.querySelector(s), NodeFilter.SHOW_TEXT,
        {acceptNode: (text) => text.data.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP});
      const range = document.createRange();
      range.selectNodeContents(walk.nextNode());
      return Math.round(range.getBoundingClientRect().left);
    })"""
    for width in (1280, 540):
        resized(page, width, 800)
        title, tab, bare = page.evaluate(words)
        assert bare == title, (width, title, tab, bare)
        assert abs(tab - title) <= 2, (width, title, tab, bare)

    # Below 44rem the header scrolls off and only the tab strip sticks at the top.
    page.get_by_role("tab", name="Essay").click()
    resized(page, 540, 800)
    page.evaluate("scrollTo({top: 400, behavior: 'instant'})")
    scroll_settled(page)
    phone = page.evaluate("""() => {
      const head = document.getElementById('page-head');
      const strip = document.querySelector('#views > .lf-tabstrip');
      return {
        headPos: getComputedStyle(head).position,
        headBottom: Math.round(head.getBoundingClientRect().bottom),
        stripTop: Math.round(strip.getBoundingClientRect().top),
      };
    }""")
    assert phone["headPos"] == "static", phone
    assert phone["headBottom"] <= 0, phone
    assert phone["stripTop"] == 0, phone


def test_two_side_lists_each_open_their_own_drawer(browser, serve):
    """On a window too narrow for side lists, each set's bar opens that set's drawer and
    no other: its toggle names the drawer by an id no other set on the page gives its
    own."""
    sets = "".join(
        f'<lf-tabs id="{name}" list="side">'
        f'<lf-tab id="{name}-a" label="{name} one"><p>{name} one.</p></lf-tab>'
        f'<lf-tab id="{name}-b" label="{name} two"><p>{name} two.</p></lf-tab>'
        "</lf-tabs>"
        for name in ("first", "second")
    )
    page = open_page(
        browser,
        serve(leaf_page("Two side lists", sets, layout=None)),
        context=browser.new_context(viewport={"width": 543, "height": 996}),
    )
    for opened, other in (("first", "second"), ("second", "first")):
        page.locator(f"#{opened} > .lf-tabbar .lf-tabbar-toggle").click()
        expect(page.locator(f"#{opened} > .lf-tabstrip")).to_be_visible()
        expect(page.locator(f"#{other} > .lf-tabstrip")).to_be_hidden()
        page.keyboard.press("Escape")
        expect(page.locator(f"#{opened} > .lf-tabstrip")).to_be_hidden()


def test_a_side_list_s_drawer_takes_focus_only_from_inside_its_set(browser, serve):
    """Opening a narrow side list's drawer from its bar by key puts the user on the open
    tab inside it; a drawer that opens while the user stands outside the set, as a
    script opens it, leaves them where they stand."""
    source = leaf_page(
        "Side list drawer focus",
        '<button id="outside">Outside</button>'
        '<lf-tabs id="views" list="side">'
        '<lf-tab id="one" label="One"><p>One.</p></lf-tab>'
        '<lf-tab id="two" label="Two"><p>Two.</p></lf-tab>'
        "</lf-tabs>",
        layout=None,
    )
    page = open_page(
        browser,
        serve(source),
        context=browser.new_context(viewport={"width": 543, "height": 996}),
    )
    toggle = page.locator("#views > .lf-tabbar .lf-tabbar-toggle")
    strip = page.locator("#views > .lf-tabstrip")
    open_tab = strip.get_by_role("tab", name="One")
    toggle.focus()
    page.keyboard.press("Enter")
    expect(strip).to_be_visible()
    expect(open_tab).to_be_focused()
    page.keyboard.press("Escape")
    expect(strip).to_be_hidden()

    outside = page.locator("#outside")
    outside.focus()
    strip.evaluate("node => node.showPopover()")
    expect(strip).to_be_visible()
    rendered(page)
    expect(outside).to_be_focused()


def test_narrow_side_list_keeps_panel_flush_and_toggle_still_on_press(browser, serve):
    """Below 41.5rem on a tall viewport whose open view is shorter than the window,
    the views grid keeps the open panel flush under `.lf-tabbar` with no blank band
    or vertical shift across tab switches, and pressing `.lf-tabbar-toggle` holds its
    label and chevron still under the pointer."""
    source = leaf_page(
        "Narrow side views",
        "<header><h1>Screen review</h1></header>"
        '<lf-tabs id="views" list="side">'
        '<lf-tab id="short-tab" label="Short"><div class="layout-column">'
        "<h2>Short</h2><p>One brief paragraph.</p></div></lf-tab>"
        '<lf-tab id="taller-tab" label="Taller"><div class="layout-column">'
        "<h2>Taller</h2>"
        + "".join(f"<p>Paragraph {n}.</p>" for n in range(10))
        + "</div></lf-tab></lf-tabs>",
        layout=None,
    )
    page = open_page(
        browser,
        serve(source),
        context=browser.new_context(viewport={"width": 543, "height": 996}),
    )
    bar = page.locator("#views > .lf-tabbar")
    toggle = bar.locator(".lf-tabbar-toggle")
    expect(bar).to_be_visible()

    for tab_id, switch_next in (("#short-tab", True), ("#taller-tab", False)):
        bar_box = bar.bounding_box()
        panel_box = page.locator(tab_id).bounding_box()
        assert panel_box["y"] == pytest.approx(
            bar_box["y"] + bar_box["height"], abs=1
        ), (tab_id, bar_box, panel_box)
        if switch_next:
            bar.get_by_role("button", name="Next tab").click()
            expect(page.locator("#taller-tab")).to_be_visible()

    # Holding pointerdown on the wide bar toggle must not scale/shift its contents sideways.
    before_label = toggle.locator(".lf-tabbar-label").bounding_box()
    before_chev = toggle.locator(".lf-tabbar-chevron").bounding_box()
    tog_box = toggle.bounding_box()
    page.mouse.move(
        tog_box["x"] + tog_box["width"] - 10, tog_box["y"] + tog_box["height"] / 2
    )
    page.mouse.down()
    rendered(page)
    down_label = toggle.locator(".lf-tabbar-label").bounding_box()
    down_chev = toggle.locator(".lf-tabbar-chevron").bounding_box()
    page.mouse.up()
    assert down_label["x"] == pytest.approx(before_label["x"], abs=0.5), (
        before_label,
        down_label,
    )
    assert down_chev["x"] == pytest.approx(before_chev["x"], abs=0.5), (
        before_chev,
        down_chev,
    )

    # That press opened the narrow drawer; check it stays inset from the window edge.
    drawer = page.locator("#views > .lf-tabstrip")
    expect(drawer).to_be_visible()
    assert drawer.bounding_box()["x"] >= 5, drawer.bounding_box()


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


def test_pane_page_tabs_track_their_pane_scroller_and_pin_strip_flush(browser, serve):
    """`lf-tabs[flow="page"]` inside a full-height pane tracks the pane's own scroller,
    not the document: switching to an unread tab lands at the strip's start without
    snapping back, returning restores the leaving tab's reading place, a fragment link
    lands on its target, and a direct pane child pins its strip flush at `top: 0px`."""

    def prose(prefix: str, count: int = 30, extra: dict[int, str] | None = None) -> str:
        return "".join(
            f"<p>Unique {prefix}-{n:02d} paragraph in pane.</p>"
            + (extra.get(n, "") if extra else "")
            for n in range(1, count + 1)
        )

    source = leaf_page(
        "Pane page tabs",
        '<header><h1>Review</h1></header><div id="grid">'
        '<lf-pane id="direct-pane" label="Direct">'
        '<lf-tabs id="direct-tabs" flow="page">'
        f'<lf-tab id="d-one" label="Findings"><h2>Findings</h2>'
        f"{prose('alpha', extra={15: '<p><a id=jump-three href=#d-target>To target</a></p>'})}</lf-tab>"
        f'<lf-tab id="d-two" label="Contracts"><h2>Contracts</h2>{prose("beta")}</lf-tab>'
        f'<lf-tab id="d-three" label="Timing"><h2>Timing</h2>'
        f"{prose('gamma', extra={5: '<h3 id=d-target>Target</h3>'})}</lf-tab>"
        f'<lf-tab id="d-four" label="Fourth"><h2>Fourth</h2>{prose("delta", 20)}</lf-tab>'
        "</lf-tabs></lf-pane>"
        '<lf-pane id="wrapped-pane" label="Wrapped">'
        '<div id="wrapped-body"><p id="wrapped-intro">Intro above tabs.</p>'
        '<lf-tabs id="wrapped-tabs" flow="page">'
        f'<lf-tab id="w-one" label="One">{prose("w1")}</lf-tab>'
        f'<lf-tab id="w-two" label="Two">{prose("w2")}</lf-tab>'
        f'<lf-tab id="w-three" label="Three">{prose("w3")}</lf-tab>'
        "</lf-tabs></div></lf-pane></div>",
        layout="workspace",
        head=(
            "<style>#grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }"
            " #wrapped-intro { height: 180px; }</style>"
        ),
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 720)
    pane_scroll_behavior(page, page.locator("#direct-pane"), "bounded")

    def click_center(locator):
        box = locator.bounding_box()
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)

    def scroll_to(scroller: str, top: int) -> None:
        page.evaluate(
            "([s, y]) => document.querySelector(s).scrollTo({top: y, behavior: 'instant'})",
            [scroller, top],
        )
        scroll_settled(page, scroller)

    def switch_to(scroller: str, panel: str, act) -> float:
        act()
        expect(page.locator(panel)).to_be_visible()
        rendered(page)
        scroll_settled(page, scroller)
        return page.evaluate("s => document.querySelector(s).scrollTop", scroller)

    def strip_delta(scroller: str, tabs: str) -> float:
        return page.evaluate(
            """([s, t]) => {
              const sc = document.querySelector(s);
              const st = document.querySelector(t + ' > .lf-tabstrip');
              return st.getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientTop;
            }""",
            [scroller, tabs],
        )

    direct = page.locator("#direct-tabs")
    scroll_to("#direct-tabs", 500)
    assert strip_delta("#direct-tabs", "#direct-tabs") == pytest.approx(0, abs=0.5)

    # Pointer click to an unread tab resets to 0 (not 500, not 14) and stays there.
    assert (
        switch_to(
            "#direct-tabs",
            "#d-two",
            lambda: click_center(
                direct.get_by_role("tab", name="Contracts", exact=True)
            ),
        )
        == 0
    )

    # Returning to Findings restores its saved reading place in the pane.
    scroll_to("#direct-tabs", 250)
    assert switch_to(
        "#direct-tabs",
        "#d-one",
        lambda: click_center(direct.get_by_role("tab", name="Findings", exact=True)),
    ) == pytest.approx(500, abs=1)

    # A fragment link from a scrolled tab lands on its target without snapping back.
    timing_top = switch_to(
        "#direct-tabs", "#d-three", lambda: click_center(page.locator("#jump-three"))
    )
    assert 0 < timing_top < 400, timing_top
    target_gap = page.evaluate(
        """() => document.querySelector('#d-target').getBoundingClientRect().top
          - document.querySelector('#direct-tabs > .lf-tabstrip').getBoundingClientRect().bottom"""
    )
    assert 0 <= target_gap <= 24, target_gap

    # Keyboard step from the scrolled tab to an unread tab also resets to 0.
    click_center(direct.get_by_role("tab", name="Timing", exact=True))
    assert (
        switch_to("#direct-tabs", "#d-four", lambda: page.keyboard.press("ArrowRight"))
        == 0
    )

    # Wrapped pane: above the strip leaves scroll alone; past it resets to the strip start.
    wrapped = page.locator("#wrapped-tabs")
    strip_start = strip_delta("#wrapped-body", "#wrapped-tabs")
    assert strip_start > 100, strip_start
    scroll_to("#wrapped-body", 50)
    assert switch_to(
        "#wrapped-body",
        "#w-two",
        lambda: click_center(wrapped.get_by_role("tab", name="Two", exact=True)),
    ) == pytest.approx(50, abs=1)

    scroll_to("#wrapped-body", 550)
    assert switch_to(
        "#wrapped-body",
        "#w-three",
        lambda: click_center(wrapped.get_by_role("tab", name="Three", exact=True)),
    ) == pytest.approx(strip_start, abs=1)


def test_side_tab_reveal_flashes_the_whole_row_not_the_name(browser, serve):
    """Revealing a side tab flashes its row face; a horizontal tab still flashes its name."""

    def tabs_html(tabs_id, prefix, attrs=""):
        return (
            f'<lf-tabs id="{tabs_id}"{attrs}>'
            + "".join(
                f'<lf-tab id="{prefix}-{n}" label="{n.title()}" summary="Summary {n}">'
                f'<lf-group id="ask-{prefix}-{n}" label="Pick {n}?">'
                f"<h2>Pick {n}?</h2>"
                f'<lf-options id="opt-{prefix}-{n}">'
                f'<lf-option id="y-{prefix}-{n}">Yes</lf-option>'
                f'<lf-option id="n-{prefix}-{n}">No</lf-option>'
                "</lf-options></lf-group></lf-tab>"
                for n in ("one", "two")
            )
            + "</lf-tabs>"
        )

    source = leaf_page(
        "Tab reveal cues",
        "<h1>Review</h1>"
        + tabs_html("side-tabs", "s", ' list="side"')
        + tabs_html("horiz-tabs", "h"),
    )
    page = open_page(browser, serve(source))
    page.emulate_media(reduced_motion="no-preference")
    page.evaluate("() => {" + HOLD_MOTION + "}")

    def flash_counts(tabs_id, panel_id):
        return page.locator(f'#{tabs_id} [aria-controls="{panel_id}"]').evaluate(
            """tab => ({
              row: tab.getAnimations().length,
              name: tab.querySelector('.lf-tab-name').getAnimations().length,
            })"""
        )

    page.keyboard.press("m")
    expect(page.locator("#ask-s-one")).to_be_focused()
    page.keyboard.press("m")
    expect(page.locator("#ask-s-two")).to_be_focused()
    expect(page.locator('#side-tabs [aria-controls="s-two"]')).to_have_attribute(
        "aria-selected", "true"
    )
    assert flash_counts("side-tabs", "s-two") == {"row": 1, "name": 0}

    page.keyboard.press("m")
    expect(page.locator("#ask-h-one")).to_be_focused()
    page.keyboard.press("m")
    expect(page.locator("#ask-h-two")).to_be_focused()
    expect(page.locator('#horiz-tabs [aria-controls="h-two"]')).to_have_attribute(
        "aria-selected", "true"
    )
    assert flash_counts("horiz-tabs", "h-two") == {"row": 0, "name": 1}
