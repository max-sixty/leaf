"""How a margin row follows its target through scrolling panes, shadow-tree scrollers,
sticky and fixed boxes, hidden tabs, content laid out but not shown, and authored anchor
scopes."""

import re

import pytest
from playwright.sync_api import expect
from render_cases_interaction import OBLIGATION_PAGE, PANEL_PAGE, answered_comment
from render_cases_layout import MARK
from render_harness import (
    FOLLOWER_MARK,
    SUBJECT_MARK,
    WORDS_RECTS,
    assert_follows_in_every_frame,
    leaf_page,
    margins_laid_out,
    open_page,
    pane_scroll_behavior,
    resized,
    scroll_settled,
)

from browser.margin import (
    ACTION_ON_OBLIGATION,
    COMMENT_ON_OBLIGATION,
    PANE_PIN_PAGE,
    _comment_on,
)
from leaf.source.render_checks import rendered

pytestmark = pytest.mark.shifts_unsurveyed


def _row_in_scroller(page, row_selector, scroller_selector):
    """Where `row_selector` stands against `scroller_selector`'s vertical band,
    whether a pointer hit at its center reaches it, and its marker's tabIndex."""
    return page.evaluate(
        """([rowSel, boxSel]) => {
          const row = document.querySelector(rowSel);
          const box = document.querySelector(boxSel).getBoundingClientRect();
          const r = row.getBoundingClientRect();
          const marker = row.querySelector('.lf-margin-marker');
          const hit = document.elementFromPoint(
            (r.left + r.right) / 2, (r.top + r.bottom) / 2);
          return {
            above: r.bottom <= box.top + 1,
            below: r.top >= box.bottom - 1,
            inBand: r.top >= box.top - 1 && r.top < box.bottom,
            hit: row.contains(hit),
            tabIndex: marker ? marker.tabIndex : null,
          };
        }""",
        [row_selector, scroller_selector],
    )


def _scroll_passes(page, selector, tops):
    """Scroll `selector` through `tops` (a number or `'end'` for `scrollHeight`),
    waiting two animation frames after each, and return the `lf-margin-layout` count."""
    return page.evaluate(
        """async ([selector, tops]) => {
          const box = document.querySelector(selector);
          let count = 0;
          const onLayout = () => count++;
          document.addEventListener('lf-margin-layout', onLayout);
          try {
            for (const top of tops) {
              box.scrollTop = top === 'end' ? box.scrollHeight : top;
              await new Promise(requestAnimationFrame);
              await new Promise(requestAnimationFrame);
            }
            return count;
          } finally {
            document.removeEventListener('lf-margin-layout', onLayout);
          }
        }""",
        [selector, list(tops)],
    )


def test_a_comment_follows_a_target_that_escapes_an_intermediate_clip(browser, serve):
    """An absolute target remains commentable when its containing block lies outside
    an overflow clip that does not clip the target's native paint."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Escaping a clip",
                '<h1>Evidence</h1><div style="position:relative;height:360px">'
                '<div style="overflow:hidden;width:140px;height:80px">'
                '<button id="target" style="position:absolute;left:240px;top:100px;'
                'width:160px;height:60px">Escaped target</button></div></div>',
            ),
            events=[_comment_on("target")],
        ),
    )
    margins_laid_out(page)
    page.get_by_role("button", name="Escaped target", exact=True).click()
    row = page.locator('[data-lf-margin-for="target"]')
    expect(row).to_be_visible()
    row.locator(".lf-margin-marker").click()
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_visible()


def test_the_margin_keeps_its_page_coordinate_while_the_user_scrolls(browser, serve):
    """Runtime chrome and authored content share one document-space coordinate."""
    page = open_page(
        browser,
        serve(OBLIGATION_PAGE, events=[ACTION_ON_OBLIGATION, COMMENT_ON_OBLIGATION]),
    )
    resized(page, 1440, 900)
    marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    target = page.locator("#bracket")

    def offset():
        return marker.bounding_box()["y"] - target.bounding_box()["y"]

    before = offset()
    page.evaluate(
        "() => document.scrollingElement.scrollBy({top: 320, behavior: 'instant'})"
    )
    margins_laid_out(page)
    assert offset() == pytest.approx(before, abs=1)


# Scroll the page to put the quoted words a third of the way down the window, and read,
# in the task that scrolled, how far the row's marker stands from the words and whether
# hit testing where it stands finds it.
SCROLL_TO_PASSAGE = """() => {
  const marker = document.querySelector('[data-lf-margin-for="long"] .lf-margin-marker');
  const node = document.getElementById('long').firstChild;
  const words = document.createRange();
  words.setStart(node, node.data.indexOf('the last words land'));
  words.setEnd(node, node.data.length);
  const line = () => words.getClientRects()[0].top;
  const before = marker.getBoundingClientRect().top - line();
  scrollBy({top: line() - innerHeight / 3, behavior: 'instant'});
  const box = marker.getBoundingClientRect();
  const hit = document.elementFromPoint(
    (box.left + box.right) / 2, line() + before + box.height / 2);
  return {before, after: box.top - line(), reached: marker.contains(hit)};
}"""


def test_a_passage_s_row_moves_with_the_page_s_scroll_in_the_task_that_scrolls(
    browser, serve, subtests
):
    """A row quoting words only the page's scroll moves stands where that scroll leaves
    it in the task that scrolls, as the words do, so a script reading its box or hit
    testing where it is drawn finds it there, as a pin on a phone and in the rail. In an
    anchored carrier it read at its old place until the next frame rendered, so a tap
    Playwright aimed meanwhile scrolled away from it."""
    text = " ".join(
        f"Sentence number {i} says something about the release." for i in range(120)
    )
    # The page goes on past the passage, so the scroll can put the words a third of the
    # way down rather than stop at the page's end, under the floating panel.
    body = (
        f'<h1>Passage rows</h1><p id="long">{text} Finally the last words land.</p>'
        '<div style="height: 100vh"></div>'
    )
    events = [_comment_on("long", quote="the last words land")]
    page = open_page(browser, serve(leaf_page("Passage rows", body), events=events))
    row = page.locator('[data-lf-margin-for="long"]')
    for width, height, place in ((390, 844, "pin"), (1440, 900, "rail")):
        with subtests.test(width=width):
            resized(page, width, height)
            page.evaluate("() => scrollTo({top: 0, behavior: 'instant'})")
            margins_laid_out(page)
            expect(row).to_have_attribute("data-lf-place", place)
            read = page.evaluate(SCROLL_TO_PASSAGE)
            assert read["after"] == pytest.approx(read["before"], abs=1), read
            assert read["reached"], read


def test_a_keyboard_arrival_brings_its_card_once_its_row_is_shown(browser, serve):
    """`m` to an obligation below a pane's fold scrolls it into view from outside the
    pane's clipped lane. The card of the thread the user leaves goes at once, and the
    obligation's row and card stand in view once the scroll lands, keeping focus on
    the obligation."""
    item = (
        '<lf-group id="work" label="Choose"><h2 id="work-h">Choose</h2><lf-options id="options">'
        '<lf-option id="yes">Yes</lf-option><lf-option id="no">No</lf-option>'
        "</lf-options></lf-group>"
    )
    url = serve(PANE_PIN_PAGE.replace('<p id="pane-end">The last finding.</p>', item))
    left = answered_comment(serve.page_dir, "First finding", {"element": "pane-top"})
    root = answered_comment(serve.page_dir, "Ask discussion", {"element": "work"})
    page = open_page(browser, url)
    resized(page, 1280, 720)
    pane_scroll_behavior(page, page.locator("#pin-pane"), "bounded")
    margins_laid_out(page)
    before = _row_in_scroller(page, '[data-lf-margin-for="work"]', "#pin-pane > div")
    assert before["below"] and not before["hit"], before
    page.keyboard.press("t")
    leaving = page.locator(
        f'.lf-margin-preview .lf-page-thread[data-lf-thread="{left}"]'
    )
    expect(leaving).to_be_focused()
    page.keyboard.press("m")
    expect(page.locator("#work")).to_be_focused()
    expect(leaving).to_have_count(0)
    expect(
        page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    ).to_be_visible()
    scroll_settled(page, "#pin-pane > div")
    rendered(page)
    after = _row_in_scroller(page, '[data-lf-margin-for="work"]', "#pin-pane > div")
    assert after["inBand"] and after["hit"], after
    expect(page.locator("#work")).to_be_focused()


def test_a_pin_in_a_pane_scrolls_with_it_and_leaves_with_its_target(browser, serve):
    """A pane that scrolls on its own gets a lane of its own in the margin layer. Its
    pin follows the pane's scroll through the anchor that carries it, with no layout pass
    to wait for, and once its target has scrolled out of the pane the lane clips it:
    out of the tab order, and nothing of it pressable over the pane's header or its
    neighbour. A row whose target starts below the fold is anchored and clipped the same
    way: once the pane scrolls its target in, the row stands on it with no layout pass."""
    page = open_page(
        browser,
        serve(PANE_PIN_PAGE, events=[_comment_on("pane-top"), _comment_on("pane-end")]),
    )
    resized(page, 1280, 720)
    pane_scroll_behavior(page, page.locator("#pin-pane"), "bounded")
    margins_laid_out(page)
    row = page.locator('.lf-margin-lane [data-lf-margin-for="pane-top"]')
    expect(row).to_have_attribute("data-lf-place", "pin")
    top_before = _row_in_scroller(
        page, '[data-lf-margin-for="pane-top"]', "#pin-pane > div"
    )
    assert top_before["inBand"] and top_before["hit"] and top_before["tabIndex"] == 0, (
        top_before
    )
    below_before = _row_in_scroller(
        page, '[data-lf-margin-for="pane-end"]', "#pin-pane > div"
    )
    assert below_before["below"] and not below_before["hit"], below_before
    assert below_before["tabIndex"] == -1, below_before
    moved = page.evaluate(
        """async () => {
          const row = document.querySelector('[data-lf-margin-for="pane-top"]');
          const target = document.getElementById('pane-top');
          const body = target.parentElement;
          const offset = () =>
            row.getBoundingClientRect().top - target.getBoundingClientRect().top;
          const before = offset();
          let laidOut = 0;
          const onLayout = () => laidOut++;
          document.addEventListener('lf-margin-layout', onLayout);
          try {
            body.scrollTop = 40;
            await new Promise(requestAnimationFrame);
            await new Promise(requestAnimationFrame);
            return {before, after: offset(), laidOut};
          } finally {
            document.removeEventListener('lf-margin-layout', onLayout);
          }
        }"""
    )
    assert moved["after"] == pytest.approx(moved["before"], abs=1), moved
    assert moved["laidOut"] == 0, moved

    page.locator("#pin-pane > div").evaluate("body => { body.scrollTop = 900; }")
    rendered(page)
    top_away = _row_in_scroller(
        page, '[data-lf-margin-for="pane-top"]', "#pin-pane > div"
    )
    assert top_away["above"] and not top_away["hit"], top_away
    assert top_away["tabIndex"] == -1, top_away

    page.locator("#pin-pane > div").evaluate("body => { body.scrollTop = 0; }")
    rendered(page)
    top_back = _row_in_scroller(
        page, '[data-lf-margin-for="pane-top"]', "#pin-pane > div"
    )
    assert top_back["inBand"] and top_back["hit"], top_back

    page.locator("#pin-pane > div").evaluate(
        "body => { body.scrollTop = body.scrollHeight; }"
    )
    rendered(page)
    below_shown = _row_in_scroller(
        page, '[data-lf-margin-for="pane-end"]', "#pin-pane > div"
    )
    assert below_shown["inBand"] and below_shown["hit"], below_shown
    below = page.locator('.lf-margin-cluster[data-lf-margin-for="pane-end"]')
    stands = below.evaluate(
        """row => {
          const r = row.getBoundingClientRect();
          const t = document.getElementById('pane-end').getBoundingClientRect();
          return Math.abs(r.top - t.top) < 2 && r.left < t.right + 40;
        }"""
    )
    assert stands


WIDENED_TABLE_PAGE = leaf_page(
    "a widened table",
    "<h1>Seats</h1><p>A paragraph at the measure, long enough to fill the column it "
    "stands in from one edge to the other.</p>"
    '<table id="grid" data-width="wide"><thead><tr><th></th><th>Caret elsewhere</th>'
    "<th>Caret in the field</th></tr></thead><tbody>"
    + "<tr><th>No view open</th><td>The field's placeholder says it, in place of the "
    "agent's status, for as long as the walk stands there.</td><td>The line over the "
    "field says it. It takes its own room in the panel, so it covers nothing.</td></tr>"
    * 3
    + '<tr><th>Command</th><td colspan="2"><pre id="command"><code>uv run pytest '
    "tests/browser/margin/test_scrollers.py</code></pre></td></tr></tbody></table>"
    + "<p>Prose after the table, so the page scrolls.</p>"
    * 40,
)


def _outline_and_copy_stand_on(page, hovered, outlined):
    """The outline Alt raises over `hovered` is drawn by `outlined`, so it moves with
    that box through its transforms, and the Copy of the `#command` code block, which
    CSS anchors alone, stands inside the block's top-right corner."""
    hovered.hover()
    page.keyboard.down("Alt")
    target = page.locator(outlined)
    expect(target).to_have_attribute("data-lf-aimed", "")
    mark = target.evaluate(MARK)
    page.keyboard.up("Alt")
    assert mark and mark["style"] == "solid", mark
    code = page.locator("#command").bounding_box()
    page.mouse.move(code["x"] + 5, code["y"] + code["height"] / 2)
    copy = page.locator(".lf-code-copy")
    expect(copy).to_have_css("opacity", "1")
    corner = copy.bounding_box()
    inset = code["x"] + code["width"] - corner["x"] - corner["width"]
    assert 0 <= inset <= 8, (corner, code)
    assert 0 <= corner["y"] - code["y"] <= 8, (corner, code)


SCALED_DECK_PAGE = leaf_page(
    "a scaled deck",
    '<h1>Deck</h1><div style="position: relative; height: 480px">'
    '<div style="position: absolute; left: 50%; top: 50%; width: 960px; height: 700px;'
    ' padding: 40px; transform: translate(-50%, -50%) scale(0.6)">'
    '<div id="words" style="height: 240px; overflow: auto">'
    + "A line of the slide's notes.<br>" * 4
    + "Words on a slide the deck has translated and scaled to fit its stage."
    + "<br>A further line of the slide's notes." * 30
    + '</div><pre id="command"><code>uv run pytest '
    "tests/browser/margin/test_scrollers.py</code></pre></div></div>"
    + "<p>Prose after the deck, so the page scrolls.</p>"
    * 40,
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_marks_stand_on_a_scaled_slide_in_every_engine(request, serve, engine):
    """A deck such as reveal.js translates and scales its slides to fit its stage, and
    Firefox leaves the anchor's transforms out of `anchor()` and `anchor-size()`, so a
    comment's row would stand below the words it marked and Copy past the right edge of
    its code block. A scroll inside the slide moves the words by less than the scroll,
    and Firefox would move the row by all of it until something else placed the rows
    again. In each engine the row stands level with its words and keeps that place
    through a scroll of the page and, once it ends, through a scroll of the box holding
    the words; the outline Alt raises stands on that box, and Copy stands inside its
    block's top-right corner."""
    browser = request.getfixturevalue(engine)
    comment = _comment_on("words", quote="translated and scaled")
    page = open_page(browser, serve(SCALED_DECK_PAGE, events=[comment]))
    resized(page, 1440, 900)
    margins_laid_out(page)
    reading = """() => {
      const text = [...document.getElementById('words').childNodes]
        .find((node) => node.data?.includes('translated and scaled'));
      const at = text.data.indexOf('translated and scaled');
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + 10);
      const row = document.querySelector('[data-lf-margin-for="words"]');
      const top = range.getClientRects()[0].top;
      return {offset: row.getBoundingClientRect().top - top, words: top,
              shown: !row.classList.contains('lf-withheld')};
    }"""
    before = page.evaluate(reading)
    assert before["shown"] and abs(before["offset"]) <= 2, before
    page.evaluate("() => document.scrollingElement.scrollBy(0, 120)")
    margins_laid_out(page)
    after = page.evaluate(reading)
    assert after["words"] == pytest.approx(before["words"] - 120, abs=1), after
    assert after["offset"] == pytest.approx(before["offset"], abs=1), (before, after)
    # No layout announcement after this scroll: the margin's own reading of its end
    # is what has to place the row.
    page.evaluate(
        """async () => {
          const box = document.getElementById('words');
          const ended = new Promise((done) =>
            box.addEventListener('scrollend', done, {once: true}));
          box.scrollTop = 60;
          await ended;
        }"""
    )
    rendered(page)
    scrolled = page.evaluate(reading)
    assert scrolled["words"] == pytest.approx(after["words"] - 36, abs=1), scrolled
    assert scrolled["shown"], scrolled
    assert scrolled["offset"] == pytest.approx(before["offset"], abs=1), (
        before,
        scrolled,
    )
    _outline_and_copy_stand_on(page, page.locator("#words"), "#words")


def _listing(lines, layout="workspace"):
    """A page holding `lines` in a code block that scrolls inside its `pre`, as
    reveal.js's theme makes every long one, keeping its lines as an author who wants
    them scrolled says (code-face.css, `pre`)."""
    return leaf_page(
        "a code block that scrolls",
        "<div><h1>Listing</h1><p>A paragraph above the block, long enough to fill the "
        'column it stands in from one edge to the other.</p><pre id="listing"><code>'
        + "\n".join(lines)
        + "</code></pre></div>",
        head="<style>pre code { display: block; overflow: auto; max-height: 400px;"
        " white-space: pre; }"
        "</style>",
        layout=layout,
    )


# Short lines around the commented one, and lines as long as it is, the shape of a
# reveal.js deck's code; at a phone's width those lines reach past the code's edge.
SHORT_NEIGHBOURS = [
    "    total = sum(weights)  # the commented line"
    if i == 8
    else f"def step_{i}(x):"
    if i % 2
    else f"    return x + {i}"
    for i in range(1, 41)
]
LONG_NEIGHBOURS = [
    f"    total += step_{i:02d}(sample_values, weight={i})" for i in range(1, 41)
]
# Where a row's pin stands against its quoted words' first line and the code box.
PIN_ON_LINE = (
    """quote => {
  const code = document.querySelector('#listing code');
  const line = ("""
    + WORDS_RECTS
    + """)(code, quote)[0];
  const box = code.getBoundingClientRect();
  const row = document.querySelector('[data-lf-margin-for="listing"]');
  const pin = row.getBoundingClientRect();
  const middle = (pin.top + pin.bottom) / 2;
  return {offset: [pin.left - box.left, pin.top - line.top],
          onLine: middle >= line.top && middle <= line.bottom,
          inBox: pin.left >= box.left && pin.right <= box.right,
          pin: pin.toJSON(), line: line.toJSON(), box: box.toJSON(),
          shown: !row.classList.contains('lf-withheld')};
}"""
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
@pytest.mark.parametrize(
    ("lines", "quote", "width", "layout"),
    [
        (SHORT_NEIGHBOURS, "total = sum(weights)", 1280, "workspace"),
        (LONG_NEIGHBOURS, "step_09(sample_values, weight=9)", 1280, "workspace"),
        (LONG_NEIGHBOURS, "step_09(sample_values, weight=9)", 390, "column"),
    ],
    ids=["short-neighbours", "long-neighbours", "phone"],
)
def test_a_pin_on_a_line_of_a_scrolling_code_block_marks_that_line(
    request, serve, engine, lines, quote, width, layout
):
    """reveal.js's theme scrolls every long code block inside its `pre` (`pre code {
    overflow: auto; max-height: 400px }`). A pin standing above the block's corner after
    a layout pass would be carried away with the lines by a scroll of the code, so where
    it stood would depend on what moved it last, and it would keep standing while its
    line was scrolled out of the code's view. Seated as prose, it would hang off the end
    of the line above, and at a phone's width slide to the window's edge. The pin stands
    level with its line inside the code box, in the same place after a scroll of the
    code as after a fresh pass, and is withheld while the line is out of the code's
    view."""
    browser = request.getfixturevalue(engine)
    comment = _comment_on("listing", quote=quote)
    page = open_page(browser, serve(_listing(lines, layout), events=[comment]))
    resized(page, width, 800)
    margins_laid_out(page)
    before = page.evaluate(PIN_ON_LINE, quote)
    assert before["shown"] and before["onLine"] and before["inBox"], before
    laid_out = page.evaluate(
        """async () => {
          let laidOut = 0;
          document.addEventListener('lf-margin-layout', () => laidOut++);
          const code = document.querySelector('#listing code');
          const ended = new Promise((done) =>
            code.addEventListener('scrollend', done, {once: true}));
          code.scrollTop = 40;
          await ended;
          await new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)));
          return laidOut;
        }"""
    )
    carried = page.evaluate(PIN_ON_LINE, quote)
    # A non-lane inner scroller (<code> inside <pre>) rides its CSS carrier through the
    # scroll and re-judges once at scrollend so scrolled-out lines can be withheld.
    assert laid_out <= 1, (laid_out, carried)
    margins_laid_out(page)
    placed = page.evaluate(PIN_ON_LINE, quote)
    assert carried["offset"] == pytest.approx(before["offset"], abs=1), (
        before,
        carried,
    )
    assert placed["offset"] == pytest.approx(carried["offset"], abs=1), (
        carried,
        placed,
    )
    row = page.locator('[data-lf-margin-for="listing"]')
    code = page.locator("#listing code")
    code.evaluate("code => { code.scrollTop = 400; }")
    expect(row).to_have_class(re.compile(r"\blf-withheld\b"))
    code.evaluate("code => { code.scrollTop = 0; }")
    expect(row).not_to_have_class(re.compile(r"\blf-withheld\b"))


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
@pytest.mark.parametrize(("edge", "first"), [("top", 4), ("bottom", 24)])
def test_a_pin_on_lines_partly_scrolled_away_stands_by_one_still_shown(
    request, serve, engine, edge, first
):
    """A comment can quote several lines of a code block that scrolls. Once the block
    scrolls the first of them out past an edge of its box, the pin stands level with
    the first quoted line still in view, at the block's right edge, the same after a
    fresh pass, and the row hides only once none of them shows. Seated by its first line
    wherever that line had gone, the pin would stand above the code box with quoted
    lines in view, or below it with one line just showing at its foot."""
    browser = request.getfixturevalue(engine)
    quote = "\n".join(LONG_NEIGHBOURS[first - 1 : first + 7]).strip()
    comment = _comment_on("listing", quote=quote)
    page = open_page(browser, serve(_listing(LONG_NEIGHBOURS), events=[comment]))
    resized(page, 1280, 800)
    margins_laid_out(page)
    # The boxes of the quoted lines, as JavaScript taking the quote.
    lines = (
        """(quote) => ("""
        + WORDS_RECTS
        + """)(document.querySelector('#listing code'), quote)"""
    )
    reading = f"""quote => {{
      const lines = ({lines})(quote);
      const code = document.querySelector('#listing code');
      const box = code.getBoundingClientRect();
      const top = box.top + code.clientTop;
      const band = {{top, bottom: top + code.clientHeight}};
      const row = document.querySelector('[data-lf-margin-for="listing"]');
      const pin = row.getBoundingClientRect();
      const middle = (pin.top + pin.bottom) / 2;
      return {{shown: !row.classList.contains('lf-withheld'),
              beside: middle >= Math.max(lines[0].top, band.top)
                && middle <= Math.min(lines.at(-1).bottom, band.bottom),
              inBox: pin.left >= box.left && pin.right <= box.right,
              pin: pin.toJSON(), band, first: lines[0].toJSON()}};
    }}"""
    page.evaluate(
        f"""async ([quote, edge]) => {{
          const first = ({lines})(quote)[0];
          const code = document.querySelector('#listing code');
          const top = code.getBoundingClientRect().top + code.clientTop;
          const ended = new Promise((done) =>
            code.addEventListener('scrollend', done, {{once: true}}));
          // Two quoted lines and part of a third above the box, or the first line's
          // top 6px showing at its foot.
          code.scrollTop += edge === 'top'
            ? first.top - top + 50 : first.top - (top + code.clientHeight - 6);
          await ended;
        }}""",
        [quote, edge],
    )
    rendered(page)
    scrolled = page.evaluate(reading, quote)
    assert scrolled["shown"] and scrolled["beside"] and scrolled["inBox"], scrolled
    margins_laid_out(page)
    placed = page.evaluate(reading, quote)
    assert placed["shown"] and placed["beside"] and placed["inBox"], placed
    page.locator("#listing code").evaluate(
        "(code, edge) => { code.scrollTop = edge === 'top' ? code.scrollTop + 400 : 0; }",
        edge,
    )
    expect(page.locator('[data-lf-margin-for="listing"]')).to_have_class(
        re.compile(r"\blf-withheld\b")
    )


FIRST_LINE = "configuration = load_settings(path, defaults, overrides, environment, profile_name)"
FIRST_LINE_LISTING = [FIRST_LINE, "short_second = 1", "third = 2"]
# The same block on a slide a deck translates and scales, as reveal.js does.
SLIDE_PAGE = leaf_page(
    "a code block on a slide",
    '<div><h1>Deck</h1><div style="position: relative; height: 420px">'
    '<div id="slide" style="position: absolute; left: 50%; top: 50%; width: 960px;'
    ' transform: translate(-50%, -50%) scale(0.6)"><pre id="listing"><code>'
    + "\n".join(FIRST_LINE_LISTING)
    + "</code></pre></div></div></div>",
    layout="workspace",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
@pytest.mark.parametrize("where", ["column", "moved-slide"])
def test_a_pin_on_a_code_block_s_first_line_leaves_copy_pressable(
    request, serve, engine, where
):
    """Copy stands just inside a code block's top-right corner, over the first line's
    last words. A pin on that line stands level with it and clear of where Copy shows,
    so a press on Copy reaches Copy, also on a slide a deck moves after the page loads,
    where Firefox read Copy's place at rest from before the move."""
    browser = request.getfixturevalue(engine)
    source = (
        _listing(FIRST_LINE_LISTING, layout="column")
        if where == "column"
        else SLIDE_PAGE
    )
    comment = _comment_on("listing", quote="profile_name)")
    page = open_page(browser, serve(source, events=[comment]))
    resized(page, 760 if where == "column" else 1280, 800)
    margins_laid_out(page)
    if where == "moved-slide":
        page.locator("#slide").evaluate(
            "slide => { slide.style.transform = 'translate(-35%, -50%) scale(0.6)'; }"
        )
        margins_laid_out(page)
    row = page.locator('[data-lf-margin-for="listing"]')
    expect(row).not_to_have_class(re.compile(r"\blf-withheld\b"))
    pin = row.bounding_box()
    page.locator("#listing code").hover()
    copy = page.locator(".lf-code-copy")
    expect(copy).to_have_css("opacity", "1")
    shows = copy.bounding_box()
    assert (
        pin["x"] + pin["width"] <= shows["x"]
        or pin["x"] >= shows["x"] + shows["width"]
        or pin["y"] + pin["height"] <= shows["y"]
        or pin["y"] >= shows["y"] + shows["height"]
    ), (pin, shows)
    copy.click()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_code_block_s_own_pin_stands_above_its_corner(request, serve, engine):
    """A comment on a whole code block stands its pin above the block's top-right
    corner, outside the block, so it reads apart from the pins of the block's lines,
    which stand inside it level with their lines, and keeps clear of Copy."""
    browser = request.getfixturevalue(engine)
    events = [
        _comment_on("listing"),
        _comment_on("listing", text="On a line.", quote="short_second = 1"),
    ]
    page = open_page(
        browser, serve(_listing(FIRST_LINE_LISTING, layout="column"), events=events)
    )
    resized(page, 760, 800)
    margins_laid_out(page)
    reading = page.evaluate(
        """() => {
          const block = document.getElementById('listing').getBoundingClientRect();
          const line = ("""
        + WORDS_RECTS
        + """)(document.querySelector('#listing code'), 'short_second = 1')[0];
          const rows = [...document.querySelectorAll('[data-lf-margin-for="listing"]')]
            .map((row) => ({quoted: row.getAttribute('aria-label').includes('short_second'),
                            box: row.getBoundingClientRect()}));
          const own = rows.find((row) => !row.quoted).box;
          const lined = rows.find((row) => row.quoted).box;
          const middle = (lined.top + lined.bottom) / 2;
          return {above: own.bottom <= block.top, atCorner: block.right - own.right < 24,
                  onLine: middle >= line.top && middle <= line.bottom,
                  own: own.toJSON(), lined: lined.toJSON(), block: block.toJSON()};
        }"""
    )
    assert reading["above"] and reading["atCorner"] and reading["onLine"], reading


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_wrapped_prose_that_keeps_its_spaces_seats_its_pin_as_prose(
    request, serve, engine
):
    """Prose that keeps its spaces and wraps, as a quoted message or a transcript might
    (`white-space: pre-wrap`), reaches the column's edge on every line, so its pin
    stands by its words as an ordinary paragraph's does, not at the edge as a line of
    code's does."""
    browser = request.getfixturevalue(engine)
    words = (
        "This paragraph keeps its spaces, as a quoted message might. It runs long "
        "enough to wrap across several lines of the column, and a reader comments on "
        "a phrase in its first line so the pin's seat shows how wrapped prose is treated."
    )
    # Each paragraph between the same neighbours, so where its pin stands differs only
    # by how its spaces are kept.
    body = (
        "<div><h1>Prose</h1>"
        + "".join(
            f'<h2>{section.title()}</h2><p id="{section}"{style}>{words}</p>'
            "<p>Words after the paragraph, so the room below it is the same.</p>"
            for section, style in (
                ("kept", ' style="white-space: pre-wrap"'),
                ("plain", ""),
            )
        )
        + "</div>"
    )
    # The quoted words stand inside the first line, clear of every wrap: words a wrap
    # splits end their first line with the space the paragraph keeps, which moves the
    # pin by a space's width whichever seat it takes.
    events = [
        _comment_on(section, quote="as a quoted message")
        for section in ("kept", "plain")
    ]
    page = open_page(
        browser, serve(leaf_page("Prose", body, layout="workspace"), events=events)
    )
    resized(page, 900, 800)
    margins_laid_out(page)
    offsets = page.evaluate(
        """() => ['kept', 'plain'].map((id) => {
          const text = document.getElementById(id).firstChild;
          const at = text.data.indexOf('as a quoted message');
          const range = document.createRange();
          range.setStart(text, at);
          range.setEnd(text, at + 19);
          const words = range.getClientRects()[0];
          const pin = document.querySelector(`[data-lf-margin-for="${id}"]`)
            .getBoundingClientRect();
          return [pin.left - words.left, pin.top - words.top];
        })"""
    )
    assert offsets[0] == pytest.approx(offsets[1], abs=1), offsets


def test_a_pin_in_a_pane_paints_in_the_frame_its_target_scrolls(browser, serve):
    """Every frame Chrome draws while a pane scrolls shows the pin level with its
    target, since the browser carries both through the same scroll."""
    marks = (
        f"<style>#pane-top {{ background:{SUBJECT_MARK}; }}"
        f' [data-lf-margin-for="pane-top"] {{ outline:6px solid {FOLLOWER_MARK}'
        " !important; }</style></head>"
    )
    page = open_page(
        browser,
        serve(
            PANE_PIN_PAGE.replace("</head>", marks), events=[_comment_on("pane-top")]
        ),
    )
    resized(page, 1280, 720)
    pane_scroll_behavior(page, page.locator("#pin-pane"), "bounded")
    margins_laid_out(page)
    target = page.locator("#pane-top").bounding_box()
    page.mouse.move(target["x"] + 40, target["y"] + 5)
    assert_follows_in_every_frame(page, "#pin-pane > div")


def test_a_pin_in_a_pane_rides_an_anchored_carrier_through_boxes_that_scroll_nothing(
    browser, serve, subtests
):
    """A pin whose target stands in a pane stands in a carrier anchored to what the
    pane's scroll carries, rather than a scroll-driven layer, which can paint a frame
    off its scroll. A box between the target and the pane that clips but scrolls
    nothing, as a rounded wrapper or a table wrapper that fits, leaves it there."""
    wrappers = {
        "rounded": "overflow: hidden; border-radius: 8px",
        "table": "overflow-x: auto",
    }
    source = PANE_PIN_PAGE.replace(
        '<p id="pane-top">The first finding, commented on.</p>',
        "".join(
            f'<div style="{wrapper}"><p id="{name}">A finding, commented on.</p></div>'
            for name, wrapper in wrappers.items()
        ),
    )
    page = open_page(
        browser, serve(source, events=[_comment_on(name) for name in wrappers])
    )
    resized(page, 1280, 720)
    pane_scroll_behavior(page, page.locator("#pin-pane"), "bounded")
    margins_laid_out(page)
    for name, wrapper in wrappers.items():
        with subtests.test(wrapper=name):
            row = page.locator(f'[data-lf-margin-for="{name}"]')
            expect(row).to_have_attribute("data-lf-place", "pin")
            assert row.evaluate(
                "row => row.parentElement.classList.contains('lf-margin-carrier')"
            ), wrapper


def test_a_bounded_region_reflows_its_margin_without_resizing_the_page(
    browser, serve, subtests
):
    """A fixed-size pane can move its target through a sibling's resize or a
    same-size view rearrangement. The geometry owner hears the size owner and the
    explicit layout owner, and moves the row before their frame paints."""
    source = PANE_PIN_PAGE.replace(
        "</head>",
        "<style>#pane-top[data-offset] { transform: translateY(24px); }</style></head>",
    )
    page = open_page(browser, serve(source, events=[_comment_on("pane-top")]))
    resized(page, 1280, 720)
    pane_scroll_behavior(page, page.locator("#pin-pane"), "bounded")
    margins_laid_out(page)
    page.locator('[data-lf-margin-for="pane-top"] button').first.focus()
    rendered(page)
    reading = """() => {
      const target = document.getElementById('pane-top');
      const row = document.querySelector('[data-lf-margin-for="pane-top"]');
      const r = row.getBoundingClientRect(), t = target.getBoundingClientRect();
      return {top: r.top, offset: r.top - t.top,
        height: document.querySelector('main').getBoundingClientRect().height,
        hit: row.contains(document.elementFromPoint(r.left + r.width / 2,
                                                   r.top + r.height / 2))};
    }"""
    for change in ("size", "layout"):
        with subtests.test(change=change):
            before = page.evaluate(reading)
            page.evaluate(
                """async change => {
                  const target = document.getElementById('pane-top');
                  if (change === 'size') target.previousElementSibling.style.height = '224px';
                  else {
                    target.setAttribute('data-offset', '');
                    await target.dispatchEvent(new CustomEvent('lf-layout', { bubbles: true, composed: true }));
                  }
                }""",
                change,
            )
            rendered(page)
            after = page.evaluate(reading)
            assert after["height"] == before["height"]
            if change == "size":
                assert after["top"] - before["top"] == pytest.approx(24, abs=1)
                assert after["offset"] == pytest.approx(before["offset"], abs=1)
            else:
                # Moving only the paragraph can change the clear seat around it. The layout
                # notification must settle that seat as a full geometry reading would.
                assert after["top"] != before["top"]
                margins_laid_out(page)
                assert page.evaluate(reading) == after
            assert after["hit"]


_PARAGRAPH = (
    "<p>The export writes one file per tenant each night, and the archive would roll"
    " every tenant into a partitioned bundle that the reader opens lazily by key"
    " range.</p>"
)


SEATED_PANE_PAGE = leaf_page(
    "an Ask seated in a pane",
    '<header><h1 id="t">Pane pins</h1></header><div id="seat-panes">'
    '<lf-pane id="seat-pane" label="Left"><div>'
    + _PARAGRAPH
    * 2
    + '<lf-group id="seat-ask" label="Should the nightly export keep writing one file per'
    ' tenant or roll every tenant up into one archive tonight">'
    '<h3 id="seat-ask-h">Should the nightly export keep writing one file per'
    " tenant or roll every tenant up into one archive tonight</h3>"
    '<lf-options id="seat-choice">'
    '<lf-option id="sa" label="One file per tenant"><strong>One file per tenant</strong></lf-option>'
    '<lf-option id="sb" label="One archive"><strong>One archive</strong></lf-option>'
    "</lf-options></lf-group>" + _PARAGRAPH * 8 + "</div></lf-pane>"
    '<lf-pane id="seat-beside" label="Right"><div><p>A short pane beside it.</p></div>'
    "</lf-pane></div>",
    head="<style>#seat-panes { display: grid; grid-template-columns: 1fr 1fr;"
    " gap: var(--lf-sp-4); } #seat-ask h3 { text-align: justify; }</style>",
    layout="workspace",
)


def test_a_pin_in_a_pane_takes_one_seat_at_every_scroll(browser, serve):
    """A pin whose corner covers words is seated beside its target, and in a pane that
    seat is found in the pane's whole content, not the part it shows: seated against the
    shown part and the pane header's controls, the same obligation's pin stood 28px above its
    heading at one scroll and 55px down inside the obligation at another. Seated outside its
    target, a pin can leave the pane while its target is still in view, so it is
    withheld by where it stands rather than by where its target does."""
    page = open_page(browser, serve(SEATED_PANE_PAGE))
    resized(page, 1024, 600)
    body = page.locator("#seat-pane > div")
    pane_scroll_behavior(page, page.locator("#seat-pane"), "bounded")
    row = page.locator('.lf-margin-lane [data-lf-margin-for="seat-ask"]')
    expect(row).to_have_attribute("data-lf-place", "pin")

    def seat_at(gap):
        """The pin's offset from its obligation, laid out with the obligation `gap` below the pane's
        top, and where the pin's top stands against that top."""
        body.evaluate(
            """(body, gap) => {
              const ask = document.getElementById('seat-ask');
              body.scrollTop += ask.getBoundingClientRect().top
                - body.getBoundingClientRect().top - gap;
            }""",
            gap,
        )
        margins_laid_out(page)
        # Anchor positioning takes a scroll's offset at the next frame.
        return page.evaluate(
            """async () => {
              await new Promise((done) =>
                requestAnimationFrame(() => requestAnimationFrame(done)));
              const row = document.querySelector('[data-lf-margin-for="seat-ask"]');
              const ask = document.getElementById('seat-ask').getBoundingClientRect();
              const pane = document.querySelector('#seat-pane > div')
                .getBoundingClientRect();
              const pin = row.getBoundingClientRect();
              const hitAbove = pin.top < pane.top
                ? row.contains(document.elementFromPoint(
                    (pin.left + pin.right) / 2, Math.min(pin.bottom, pane.top) - 2))
                : false;
              return {
                withheld: row.classList.contains('lf-withheld'),
                dx: Math.round(pin.right - ask.right),
                dy: Math.round(pin.top - ask.top),
                above: Math.round(pane.top - pin.top),
                hitAbove,
              };
            }"""
        )

    far = seat_at(160)
    assert not far["withheld"], far
    near = seat_at(40)
    assert (near["dx"], near["dy"]) == (far["dx"], far["dy"]), (far, near)
    # Scrolled to the pane's top, the obligation's heading is in view, and the pin keeps
    # its seat without drawing or catching hits above the pane.
    top = seat_at(2)
    assert (top["dx"], top["dy"]) == (far["dx"], far["dy"]), (far, top)
    assert not top["hitAbove"], (far, top)


def test_scrolling_past_a_tall_target_s_withheld_pin_in_a_pane_lays_out_no_margin_pass(
    browser, serve
):
    """Scrolling past a tall target's pin in a pane clips it above the pane with no
    margin layout pass, further scrolls down that target lay out no pass either, and
    scrolling back to the top restores the pin at its original seat."""
    sticky_rows = "".join(
        f'<div class="row"><button class="gutter">{i}</button><span>line {i}</span></div>'
        for i in range(120)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "a tall pinned section in a pane",
                '<header><h1 id="t">Tall pane</h1></header>'
                '<lf-pane id="tall-pane" label="Tall"><div class="pane-body">'
                '<section id="tall-section">'
                "<h2>Tall section</h2><p>Summary above a long list.</p>"
                f'<div class="rows">{sticky_rows}</div>'
                "</section></div></lf-pane>",
                head="<style>"
                ".row { display: flex; height: 24px; }"
                ".gutter { position: sticky; top: 0; width: 48px; }"
                "</style>",
                layout="workspace",
            ),
            events=[_comment_on("tall-section")],
        ),
    )
    resized(page, 1024, 600)
    body = page.locator("#tall-pane > .pane-body")
    pane_scroll_behavior(page, page.locator("#tall-pane"), "bounded")
    margins_laid_out(page)
    row = page.locator('.lf-margin-lane [data-lf-margin-for="tall-section"]')
    expect(row).to_have_attribute("data-lf-place", "pin")
    expect(row).not_to_have_class(re.compile(r"\blf-withheld\b"))

    def seat_offset():
        return page.evaluate(
            """() => {
              const r = document.querySelector('[data-lf-margin-for="tall-section"]')
                .getBoundingClientRect();
              const t = document.getElementById('tall-section').getBoundingClientRect();
              return {dx: Math.round(r.right - t.right), dy: Math.round(r.top - t.top)};
            }"""
        )

    initial = seat_offset()
    # Scrolling past the pin's top, down the tall section, and back lays out no margin pass.
    laid_out = _scroll_passes(
        page, "#tall-pane > .pane-body", [300, 700, 1200, 1700, 2200]
    )
    assert laid_out == 0, laid_out
    away = _row_in_scroller(
        page, '[data-lf-margin-for="tall-section"]', "#tall-pane > .pane-body"
    )
    assert away["above"] and not away["hit"] and away["tabIndex"] == -1, away

    # Returning to the top restores the pin within the scroll's rendering update.
    body.evaluate("el => { el.scrollTop = 0; }")
    rendered(page)
    returned = _row_in_scroller(
        page, '[data-lf-margin-for="tall-section"]', "#tall-pane > .pane-body"
    )
    assert returned["inBand"] and returned["hit"], returned
    assert seat_offset() == initial


@pytest.mark.parametrize("target_tree", ["shadow", "slotted"])
def test_a_row_follows_its_target_through_a_scroller_inside_a_shadow_tree(
    browser, serve, target_tree
):
    """Rendered ancestry owns motion and clipping, including a light-DOM target
    slotted into a shadow scrollport. A target in the shadow tree is anchored through
    the part the document names it by, so its row keeps its seat through the shadow
    scroller's scroll, then is withheld when its target leaves the view."""
    page = open_page(browser, serve(PANEL_PAGE))
    resized(page, 1440, 900)
    page.evaluate(
        """async (tree) => {
          const { registerContribution } =
            await window.__lfCheckApi();
          const host = document.createElement('div');
          const root = host.attachShadow({mode: 'open'});
          root.innerHTML = '<div id="inner" style="height: 100px; overflow: auto">'
            + '<div style="height: 40px"></div><p id="deep">Deep target</p>'
            + '<div style="height: 400px"></div></div>'
            + '<div id="wide" style="width: 100px; overflow: auto">'
            + '<div style="display: flex; width: 600px">'
            + '<p id="side" style="flex: none; width: 80px; margin: 0">Side</p>'
            + '</div></div>'
            + '<div style="height: 100px; overflow: auto">'
            + '<div style="height: 20px"></div><slot name="moved"></slot>'
            + '<div style="height: 400px"></div></div>';
          document.querySelector('main').prepend(host);
          let target = root.getElementById('deep');
          let side = root.getElementById('side');
          if (tree === 'slotted') {
            for (const [element, name] of [[target, 'deep'], [side, 'side']]) {
              const slot = document.createElement('slot');
              slot.name = name;
              element.replaceWith(slot);
              element.slot = name;
              host.append(element);
            }
          }
          const margin = registerContribution({key: 'deep', target,
            read: () => ({entries: [{
              key: 'deep', glyph: '!', label: 'deep controls'}]}),
            activate: () => {}});
          const sideways = registerContribution({key: 'side',
            target: side,
            read: () => ({entries: [{
              key: 'side', glyph: '!', label: 'side controls'}]}),
            activate: () => {}});
          window.__deep = {host, target, inner: root.getElementById('inner'), margin,
                           wide: root.getElementById('wide'), sideways};
        }""",
        target_tree,
    )
    rendered(page)
    offset = """() => {
      const {target, margin, inner} = window.__deep;
      const row = margin.control('deep', 'margin').closest('.lf-margin-cluster');
      const r = row.getBoundingClientRect();
      const box = inner.getBoundingClientRect();
      const hit = document.elementFromPoint(
        (r.left + r.right) / 2, (r.top + r.bottom) / 2);
      return {offset: r.top - target.getBoundingClientRect().top,
              withheld: row.classList.contains('lf-withheld'),
              above: r.bottom <= box.top + 1,
              hit: row.contains(hit)};
    }"""
    before = page.evaluate(offset)
    assert not before["withheld"] and before["hit"], before
    if target_tree == "slotted":
        # Reassignment changes the geometry owner without changing any box's size.
        # The old and new roots must both hear their own subsequent scrolls.
        page.evaluate("() => { window.__deep.target.slot = 'moved'; }")
        rendered(page)
        reassigned = page.evaluate(offset)
        assert not reassigned["withheld"] and reassigned["hit"], reassigned
        assert reassigned["offset"] == pytest.approx(before["offset"], abs=1)
        page.evaluate("() => { window.__deep.target.slot = 'deep'; }")
        rendered(page)
        assert page.evaluate(offset) == before
    # A widget rendering its part attribute again takes the anchor's part with it, here
    # from the box the scroller carries beside the target, which the runtime gives back
    # before the row needs it.
    if target_tree == "shadow":
        page.evaluate(
            "() => window.__deep.inner.firstElementChild.setAttribute('part', 'own')"
        )
        rendered(page)
        page.evaluate("() => { window.__deep.inner.scrollTop = 10; }")
        rendered(page)
        kept = page.evaluate(offset)
        assert kept["offset"] == pytest.approx(before["offset"], abs=1), kept
        page.evaluate("() => { window.__deep.inner.scrollTop = 0; }")
        rendered(page)
    # A mutation remeasures placement in the scroll's own task, before another
    # frame can sample its native translation. The row must keep following.
    page.evaluate("""() => {
      window.__deep.inner.scrollTop = 20;
      window.__deep.target.classList.add('after-scroll');
    }""")
    rendered(page)
    after = page.evaluate(offset)
    assert after["offset"] == pytest.approx(before["offset"], abs=1), (before, after)
    page.evaluate("() => { window.__deep.inner.scrollTop = 200; }")
    rendered(page)
    scrolled_out = page.evaluate(offset)
    assert scrolled_out["above"] and not scrolled_out["hit"], scrolled_out

    side = """() => window.__deep.sideways.control('side', 'margin')
      .closest('.lf-margin-cluster').classList.contains('lf-withheld')"""
    assert not page.evaluate(side)
    page.evaluate(
        """async () => {
          const wide = window.__deep.wide;
          const ended = new Promise((done) =>
            wide.addEventListener('scrollend', done, {once: true}));
          wide.scrollLeft = 200;
          await ended;
        }"""
    )
    rendered(page)
    assert page.evaluate(side), "a target scrolled sideways out of view keeps its row"


LOG_ROW_FILLER = "".join(
    f"<p>Filler paragraph {n}, long enough to occupy a line of reading.</p>"
    for n in range(20)
)


LOG_ROW_PAGE = leaf_page(
    "a comment in a bounded log",
    f'<h1 id="t">Deploy</h1>{LOG_ROW_FILLER}<div id="log" data-bound="end">'
    + "".join(
        f'<p id="entry-{n}">Entry {n}: the deploy copied shard {n} to the new key.</p>'
        for n in range(60)
    )
    + f"</div>{LOG_ROW_FILLER}",
)


def test_a_row_in_a_bounded_log_stands_in_the_rail_inside_what_the_log_shows(
    browser, serve
):
    """A block that bounds its height scrolls what it holds, so its rows stand in a lane
    clipped to what the block shows. The rail beside the column is beside the block
    too, so the rows stay there rather than turning to pins over the entries; one whose
    entry the log has scrolled away is withheld, and one whose entry stands at the
    log's foot draws nothing past it."""
    page = open_page(
        browser,
        serve(LOG_ROW_PAGE, events=[_comment_on("entry-3"), _comment_on("entry-55")]),
    )
    resized(page, 1440, 900)
    log = page.locator("#log")
    page.evaluate(
        """log => { const at = log.getBoundingClientRect();
          document.scrollingElement.scrollBy({
            top: at.top + at.height / 2 - innerHeight / 2, behavior: 'instant'}); }""",
        log.element_handle(),
    )
    scroll_settled(page)
    margins_laid_out(page)
    early = page.locator('.lf-margin-cluster[data-lf-margin-for="entry-3"]')
    late = page.locator('.lf-margin-cluster[data-lf-margin-for="entry-55"]')
    expect(late).to_have_attribute("data-lf-place", "rail")
    late_start = _row_in_scroller(page, '[data-lf-margin-for="entry-55"]', "#log")
    assert late_start["inBand"] and late_start["hit"], late_start
    early_start = _row_in_scroller(page, '[data-lf-margin-for="entry-3"]', "#log")
    assert early_start["above"] and not early_start["hit"], early_start
    assert early_start["tabIndex"] == -1, early_start

    # The late entry's top a few pixels inside the log's foot: its row, level with it,
    # reaches past the foot, and nothing of it is there to see or press.
    log.evaluate(
        """log => { const entry = document.getElementById('entry-55');
          log.scrollTop += entry.getBoundingClientRect().top
            - (log.getBoundingClientRect().bottom - 12); }"""
    )
    scroll_settled(page, "#log")
    margins_laid_out(page)
    expect(late).not_to_have_class(re.compile(r"\blf-withheld\b"))
    below = page.evaluate(
        """([row, log]) => {
          const at = row.getBoundingClientRect();
          const foot = log.getBoundingClientRect().bottom;
          const hit = document.elementFromPoint(
            (at.left + at.right) / 2, Math.min(at.bottom, foot + 12) - 2);
          return {reaches: at.bottom > foot + 4, hit: row.contains(hit)};
        }""",
        [late.element_handle(), log.element_handle()],
    )
    assert below["reaches"], below
    assert not below["hit"], "the row drew past the log's foot"

    log.evaluate("log => log.scrollTop = 0")
    scroll_settled(page, "#log")
    rendered(page)
    expect(early).to_have_attribute("data-lf-place", "rail")
    early_top = _row_in_scroller(page, '[data-lf-margin-for="entry-3"]', "#log")
    assert early_top["inBand"] and early_top["hit"], early_top
    late_top = _row_in_scroller(page, '[data-lf-margin-for="entry-55"]', "#log")
    assert late_top["below"] and not late_top["hit"], late_top
    assert late_top["tabIndex"] == -1, late_top


TAB_PIN_PAGE = leaf_page(
    "a comment behind a tab",
    """
<h1 id="t">Views</h1>
<lf-tabs id="views">
  <lf-tab id="first-view" label="First"><p id="shown-para">Shown first.</p></lf-tab>
  <lf-tab id="second-view" label="Second"><p id="behind">Behind the second tab.</p></lf-tab>
</lf-tabs>
""",
)


def test_a_row_behind_an_inactive_tab_stays_withheld_until_chosen(browser, serve):
    """An inactive tab's panel is hidden, so its margin row stays withheld until the
    user selects that tab, then appears beside its passage."""
    page = open_page(browser, serve(TAB_PIN_PAGE, events=[_comment_on("behind")]))
    resized(page, 1440, 900)
    margins_laid_out(page)
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="behind"]')

    expect(row).to_have_class(re.compile(r"\blf-withheld\b"))
    expect(row).to_be_hidden()
    page.get_by_role("tab", name="Second").click()
    margins_laid_out(page)
    expect(row).not_to_have_class(re.compile(r"\blf-withheld\b"))
    expect(row).to_be_visible()
    top = page.locator("#behind").bounding_box()["y"]
    assert abs(row.bounding_box()["y"] - top) <= 2


def test_a_write_inside_a_closed_tab_lays_out_no_margin_pass(browser, serve):
    """A closed tab's panel draws nothing, so the writes a document there makes as it
    draws, once the page has presented, move no row: the
    margin lays out nothing for them. Opening the tab is heard, and seats the row of a
    passage there by where those writes left it."""
    page = open_page(
        browser,
        serve(TAB_PIN_PAGE, events=[_comment_on("shown-para"), _comment_on("behind")]),
    )
    resized(page, 1440, 900)
    margins_laid_out(page)
    # A pass the writes asked for would run after their script, so before the pass a
    # layout announced in a later task runs, which is the one pass counted.
    passes = page.evaluate(
        """async () => {
          let passes = 0;
          document.addEventListener('lf-margin-layout', () => passes++);
          const behind = document.querySelector('#behind');
          behind.classList.add('drawn');
          behind.style.marginTop = '120px';
          await new Promise((resolve) => setTimeout(resolve));
          const laidOut = new Promise((resolve) =>
            document.addEventListener('lf-margin-layout', resolve, {once: true}));
          document.body.dispatchEvent(new CustomEvent('lf-layout', {bubbles: true, composed: true}));
          await laidOut;
          return passes;
        }"""
    )
    assert passes == 1, (
        f"{passes} margin passes, where only the announced layout's runs"
    )
    page.get_by_role("tab", name="Second").click()
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="behind"]')
    expect(row).to_be_visible()
    page.wait_for_function(
        """() => {
          const row = document.querySelector('.lf-margin-cluster[data-lf-margin-for="behind"]');
          const words = document.querySelector('#behind');
          return Math.abs(row.getBoundingClientRect().top - words.getBoundingClientRect().top) <= 2;
        }"""
    )


# A deck whose script moves its slides with transitions: the next slide hidden below the
# current one by `visibility`, as reveal.js hides a fragment still to come, and the one
# before moved out of the box that clips the deck. (reveal.js hides whole slides with
# `hidden`, which Leaf's own rule draws as `display: none`.)
DECK_PAGE = leaf_page(
    "a deck that moves its slides with transitions",
    """
<header>
  <h1>Deck</h1>
  <details id="notes"><summary>Notes</summary><p id="note">A note for the speaker.</p></details>
</header>
<div id="deck">
  <section id="slide-one" class="present"><h2>First</h2><p>The slide showing now.</p></section>
  <section id="slide-two" class="future"><h2>Second</h2><p>Below it, still hidden.</p></section>
  <section id="slide-three" class="past"><h2>Third</h2><p>Above the deck's box.</p></section>
</div>
""",
    head="""<style>
  #deck { position: relative; overflow: hidden; height: 360px; }
  #deck > section { position: absolute; top: 40px; width: 100%;
                    transition: visibility 0.2s, transform 0.2s; }
  #deck > .future { visibility: hidden; transform: translateY(150%); }
  #deck > .past { transform: translateY(-400px); }
</style>""",
    layout="workspace",
)


def test_rows_follow_slides_a_transition_shows_and_hides(browser, serve):
    """A slide hidden by `visibility`, or moved out of the box that clips it, withholds
    its comment's row, as a closed disclosure does. When the deck swaps slides by a
    transition, the class change that starts it is read while the transition still holds
    the old values, and nothing after it resizes or mutates; the rows follow once the
    transitions end, without a reload."""
    page = open_page(
        browser,
        serve(
            DECK_PAGE,
            events=[
                _comment_on(slide)
                for slide in ("slide-one", "slide-two", "slide-three")
            ]
            + [_comment_on("note")],
        ),
    )
    resized(page, 1280, 800)
    margins_laid_out(page)
    row = {
        target: page.locator(f'.lf-margin-cluster[data-lf-margin-for="{target}"]')
        for target in ("slide-one", "slide-two", "slide-three", "note")
    }
    withheld = re.compile(r"\blf-withheld\b")
    expect(row["slide-one"]).to_be_visible()
    for hidden in ("slide-two", "slide-three", "note"):
        expect(row[hidden]).to_have_class(withheld)
        expect(row[hidden]).to_be_hidden()

    # Read two frames after the transitions end, not polled: some unrelated pass would
    # place the rows eventually, which is the bug.
    swapped = page.evaluate("""async () => {
      const one = document.getElementById('slide-one');
      const two = document.getElementById('slide-two');
      const ended = (slide, property) => new Promise((resolve) =>
        slide.addEventListener('transitionend', (event) => {
          if (event.target === slide && event.propertyName === property) resolve();
        }));
      const both = Promise.all([ended(one, 'transform'), ended(two, 'visibility')]);
      one.className = 'past';
      two.className = 'present';
      await both;
      for (const _ of [1, 2]) await new Promise(requestAnimationFrame);
      const held = (id) => document
        .querySelector(`[data-lf-margin-for="${id}"]`).classList.contains('lf-withheld');
      return {one: held('slide-one'), two: held('slide-two')};
    }""")
    assert swapped == {"one": True, "two": False}, swapped
    expect(row["slide-two"]).to_be_visible()

    page.get_by_text("Notes", exact=True).click()
    expect(row["note"]).not_to_have_class(withheld)
    expect(row["note"]).to_be_visible()


def test_rows_stand_by_words_a_transition_moved_once_it_ends(browser, serve):
    """A transform moves words without layout, so nothing resizes or mutates after the
    class change that starts it. Once the transition ends, the rows by those words stand
    by them again, a quoted row and a row on the moved box alike, without waiting for an
    unrelated pass."""
    filler = "".join(
        f"<p>Filler paragraph {n}, a line of reading.</p>" for n in range(8)
    )
    body = (
        f'<h1>Moved words</h1>{filler}<div id="mover"><p id="moving">Moving words to'
        f" quote, which a transition carries down.</p></div>{filler}{filler}"
    )
    head = (
        "<style>#mover { transition: transform 0.2s; }"
        " #mover.moved { transform: translateY(160px); }</style>"
    )
    events = [_comment_on("moving", quote="Moving words"), _comment_on("mover")]
    page = open_page(
        browser, serve(leaf_page("Moved words", body, head=head), events=events)
    )
    resized(page, 1440, 900)
    margins_laid_out(page)
    # Each row's marker, from the words it stands by.
    offsets = """() => {
      const words = document.getElementById('moving').getBoundingClientRect().top;
      const marker = (row) => document.querySelector(row + ' .lf-margin-marker')
        .getBoundingClientRect().top - words;
      return {
        quoted: marker('[data-lf-margin-for="moving"]'),
        box: marker('[data-lf-margin-for="mover"]'),
      };
    }"""
    before = page.evaluate(offsets)
    # Read two frames after the transition ends, not polled: some unrelated pass would
    # place the rows eventually, which is the bug.
    moved = """async () => {
      const mover = document.getElementById('mover');
      const ended = new Promise((resolve) => mover.addEventListener('transitionend',
        (event) => event.target === mover && resolve()));
      mover.classList.add('moved');
      await ended;
      for (const _ of [1, 2]) await new Promise(requestAnimationFrame);
      return (OFFSETS)();
    }"""
    after = page.evaluate(moved.replace("OFFSETS", offsets))
    assert after == pytest.approx(before, abs=1), (before, after)


STRIP_FILL = "".join(
    f"<p>Filler paragraph {n}, a line of reading.</p>" for n in range(40)
)


STRIP_PIN_PAGE = leaf_page(
    "a pin under a stuck tab strip",
    f"""
<lf-tabs id="views">
  <lf-tab id="first-view" label="First">
    {STRIP_FILL[:600]}<p id="under-strip">A finding the strip will stand over.</p>
    <pre id="under-code"><code>let answer = 42;
let question = unknown;</code></pre>{STRIP_FILL}
  </lf-tab>
  <lf-tab id="second-view" label="Second"><p>Second.</p></lf-tab>
</lf-tabs>
""",
    layout=None,
)


def test_a_pin_and_copy_pass_under_a_stuck_tab_strip(browser, serve):
    """A page's tab strip is a declared sticky header, and what scrolls under it passes
    under it: a pin whose target scrolls under the stuck strip is cut at the strip's
    foot, as the target's words are, so a press on the strip there reaches the strip,
    and so is a code block's Copy."""
    page = open_page(
        browser, serve(STRIP_PIN_PAGE, events=[_comment_on("under-strip")])
    )
    resized(page, 1280, 800)
    margins_laid_out(page)
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="under-strip"]')
    expect(row).to_have_attribute("data-lf-place", "pin")
    under = """selector => {
      const strip = document.querySelector('#views .lf-tabstrip');
      const box = document.querySelector(selector);
      const t = box.getBoundingClientRect(), s = strip.getBoundingClientRect();
      const hit = document.elementFromPoint((t.left + t.right) / 2, s.bottom - 4);
      return {top: t.top, strip: [s.top, s.bottom], hitStrip: strip.contains(hit),
              below: box.contains(document.elementFromPoint(
                (t.left + t.right) / 2, Math.min(t.bottom, s.bottom + 4) - 1))};
    }"""
    page.evaluate("""() => {
      const strip = document.querySelector('#views .lf-tabstrip');
      const t = document.querySelector('[data-lf-margin-for="under-strip"]').getBoundingClientRect();
      window.scrollBy(0, t.top - strip.getBoundingClientRect().height + 10);
    }""")
    rendered(page)
    pin = page.evaluate(under, '[data-lf-margin-for="under-strip"]')
    assert pin["strip"][0] < pin["top"] < pin["strip"][1], pin
    assert pin["hitStrip"], pin
    assert pin["below"], pin

    page.evaluate("""() => {
      const strip = document.querySelector('#views .lf-tabstrip');
      const t = document.getElementById('under-code').getBoundingClientRect();
      window.scrollBy(0, t.top - strip.getBoundingClientRect().top - 20);
    }""")
    rendered(page)
    code = page.locator("#under-code").bounding_box()
    page.mouse.move(code["x"] + 30, code["y"] + code["height"] - 4)
    expect(page.locator(".lf-code-copy")).to_have_class(
        re.compile("lf-code-copy-focused")
    )
    copy = page.evaluate(under, ".lf-code-copy")
    assert copy["strip"][0] < copy["top"] < copy["strip"][1], copy
    assert copy["hitStrip"], copy


def test_a_row_in_content_skipped_until_near_stands_once_the_page_scrolls_to_it(
    browser, serve
):
    """A section of fixed height that the browser skips until it nears the window
    (`content-visibility: auto`) withholds the row on a target inside it, and scrolling
    the page alone, which resizes and rewrites nothing, brings the row back once the
    section is drawn: whether the reader wheels toward it, which draws it before it
    shows, or jumps to it, as a key or the scrollbar does, which the page reads before
    it draws. The section keeps its size as it draws, so after a jump the row stayed
    withheld until some other change laid the margin out."""
    source = leaf_page(
        "a far section",
        '<h1 id="t">Far</h1><div style="height: 3000px"></div>'
        '<section id="far-section" style="content-visibility: auto; height: 400px; '
        'contain-intrinsic-size: auto 400px"><p id="far">Words far down the page, '
        "which the browser skips drawing until they near the window.</p></section>"
        '<div style="height: 1200px"></div>',
    )
    page = open_page(browser, serve(source, events=[_comment_on("far")]))
    resized(page, 1280, 720)
    margins_laid_out(page)
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="far"]')
    withheld = re.compile(r"\blf-withheld\b")
    far_drawn = (
        "document.getElementById('far').checkVisibility({contentVisibilityAuto: true})"
    )
    expect(row).to_have_class(withheld)
    page.mouse.move(640, 360)
    for _ in range(12):
        page.mouse.wheel(0, 250)
        page.wait_for_timeout(50)
    expect(page.locator("#far")).to_be_in_viewport()
    expect(row).not_to_have_class(withheld)

    # A pass while the section is skipped withholds the row again.
    page.evaluate("() => scrollTo(0, 0)")
    page.wait_for_function(f"() => !{far_drawn}")
    margins_laid_out(page)
    expect(row).to_have_class(withheld)
    page.evaluate(
        "() => scrollTo(0, document.getElementById('far-section').offsetTop - 200)"
    )
    page.wait_for_function(f"() => {far_drawn}")
    rendered(page)
    # Read once: a later pass for another change would stand the row whether or not
    # the section's drawing brought one.
    assert not withheld.search(row.get_attribute("class"))


def test_an_authored_anchor_scope_leaves_margin_controls_reachable(browser, serve):
    """Margin coordinates do not cross the author's CSS anchor scope. Both scoped
    and ordinary targets keep their controls reachable, with the same target and
    row identities when the scope changes."""
    source = leaf_page(
        "a scoped note",
        '<h1 id="t">Scoped</h1><p id="flow">In the flow.</p>'
        '<div id="scope" style="anchor-scope: all"><p id="fixed-note">Behind a scope.</p>'
        '<p id="sticky-note" style="position: sticky; top: 0">Sticky behind it.</p></div>',
    )
    page = open_page(
        browser,
        serve(
            source,
            events=[
                _comment_on("fixed-note"),
                _comment_on("flow"),
                _comment_on("sticky-note"),
            ],
        ),
    )
    resized(page, 1440, 900)
    margins_laid_out(page)
    stuck = page.locator('.lf-margin-cluster[data-lf-margin-for="fixed-note"]')
    flow = page.locator('.lf-margin-cluster[data-lf-margin-for="flow"]')
    expect(flow).to_be_visible()
    expect(stuck).to_be_visible()
    # A sticky target's row stands in a carrier, anchored outside the scope its own
    # name could not leave, so it stands level with its target rather than at the
    # anchor's fallback off the page.
    sticky = page.locator('.lf-margin-cluster[data-lf-margin-for="sticky-note"]')
    expect(sticky).to_be_visible()
    assert sticky.bounding_box()["y"] == pytest.approx(
        page.locator("#sticky-note").bounding_box()["y"], abs=12
    )

    # The author's scope can change while the target and its row keep their identity.
    page.locator("#scope").evaluate("el => el.style.anchorScope = 'none'")
    margins_laid_out(page)
    expect(stuck).to_be_visible()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_constrained_target_carries_its_row_through_scroll(
    request, serve, subtests, engine
):
    """A sticky or fixed box between a target and its scroller moves the target as no
    scroll alone does, so its row's carrier is anchored to the target itself, which
    carries the row in the first frame after every scroll with no pass to reseat it.

    Sticky constraints can belong to the target or an ancestor, and a fixed target
    stays put through the document's scroll. A fixed scroller stays put too, and its
    row rides what its own scroll carries. Chromium
    also reads the compositor's frames, which only it traces; Firefox and WebKit check
    the rectangles after each scroll.
    """
    page = open_page(request.getfixturevalue(engine), serve(PANEL_PAGE))
    resized(page, 1280, 900)
    # Each case adds its own scroller and row, replacing the case before; the fixed
    # cases, which also lengthen the document, go last.
    for position in ("sticky", "sticky-ancestor", "fixed", "fixed-scroller"):
        with subtests.test(position=position):
            # The last case left the pointer where this case's target will stand.
            page.mouse.move(0, 0)
            page.evaluate(
                """async (position) => {
                  const {registerContribution} =
                    await window.__lfCheckApi();
                  if (window.__nonlinear) {
                    // The case before leaves its host, or its fixed target, and its row.
                    const {host, target, contribution} = window.__nonlinear;
                    contribution.unregister();
                    host.remove();
                    target.remove();
                  }
                  const host = document.createElement('div');
                  host.style.cssText = 'height: 300px; width: 400px; overflow: auto';
                  host.dataset.bound = 'start';
                  host.innerHTML = '<div style="height: 80px"></div>'
                    + '<div id="constraint"><p id="nonlinear-target" '
                    + 'style="height: 30px; margin: 0">Constrained passage.</p></div>'
                    + '<div style="height: 700px"></div>';
                  document.querySelector('main').prepend(host);
                  const target = host.querySelector('p');
                  if (position === 'sticky') host.querySelector('#constraint').replaceWith(target);
                  const constrained = {sticky: target, fixed: target,
                    'sticky-ancestor': host.querySelector('#constraint'),
                    'fixed-scroller': host}[position];
                  const fixed = position.startsWith('fixed');
                  constrained.style.position = fixed ? 'fixed' : 'sticky';
                  constrained.style.top = fixed ? '300px' : '0';
                  if (fixed) {
                    constrained.style.left = '180px';
                    // Over the page's later positioned blocks, such as a diff's
                    // scroller, which would otherwise paint over its top.
                    constrained.style.zIndex = '1';
                    document.body.style.minHeight = '2000px';
                  }
                  if (position === 'fixed') {
                    target.style.width = '300px';
                    document.querySelector('main').append(target);
                    host.remove();
                  }
                  const contribution = registerContribution({key: 'nonlinear', target,
                    read: () => ({entries: [{key: 'nonlinear',
                      glyph: '!', label: 'Constrained controls'}]}), activate: () => {}});
                  window.__nonlinear = {host, target, position, contribution};
                }""",
                position,
            )
            rendered(page)
            # Inserting the scroller can retain the old content by scrolling the page.
            # Put the newly registered target on screen before testing its inner scroll.
            page.evaluate("window.scrollTo(0, 0)")
            rendered(page)
            reading = """() => {
              const {target, contribution} = window.__nonlinear;
              const row = contribution.control('nonlinear', 'margin').closest('.lf-margin-cluster');
              const r = row.getBoundingClientRect(), t = target.getBoundingClientRect();
              return {offset: r.top-t.top, top: r.top, target: t.top,
                hit: row.contains(document.elementFromPoint(r.left+r.width/2, r.top+r.height/2)),
                withheld: row.classList.contains('lf-withheld')};
            }"""
            before = page.evaluate(reading)
            assert before["hit"] and not before["withheld"], before
            for scroll in (30, 80, 100, 150):
                page.evaluate(
                    """scroll => {
                      const {host, position} = window.__nonlinear;
                      // The document scrolls under a fixed box. The fixed target has
                      // left its host; a fixed scroller scrolls a third as far,
                      // keeping the target inside it.
                      if (position.startsWith('fixed')) window.scrollTo(0, scroll);
                      if (position !== 'fixed')
                        host.scrollTop = position === 'fixed-scroller' ? scroll / 3 : scroll;
                    }""",
                    scroll,
                )
                rendered(page)
                after = page.evaluate(reading)
                assert after["offset"] == pytest.approx(before["offset"], abs=1), after
                assert after["hit"] and not after["withheld"], after
            if position == "fixed" or engine != "browser":
                continue
            # A rectangle read in the frame after a scroll shows where the last frame drew an
            # anchored box, so the compositor's own frames are what show it carried.
            page.evaluate(
                f"""() => {{
                  const {{host, target, contribution}} = window.__nonlinear;
                  host.scrollTop = 0;
                  host.id = 'constrained-host';
                  target.style.background = '{SUBJECT_MARK}';
                  const cluster = contribution.control('nonlinear', 'margin')
                    .closest('.lf-margin-cluster');
                  cluster.style.outline = '6px solid {FOLLOWER_MARK}';
                  cluster.style.outlineOffset = '-6px';
                }}"""
            )
            rendered(page)
            box = page.locator("#nonlinear-target").bounding_box()
            page.mouse.move(box["x"] + 20, box["y"] + 40)
            assert_follows_in_every_frame(page, "#constrained-host")


def test_a_stylesheet_in_the_head_moves_a_row_and_the_tabs_count_title_lays_out_none(
    browser, serve
):
    """A stylesheet put in the head can move a target without resizing any box, and
    the margin moves the target's row with it. The tab's title, which the runtime
    writes with On Me's count as it fills and empties (document-root.js), draws no box,
    so the margin lays out nothing for it."""
    page = open_page(
        browser,
        serve(
            leaf_page("a moved paragraph", '<p id="t">A paragraph with a comment.</p>'),
            events=[_comment_on("t")],
        ),
    )
    resized(page, 1440, 900)
    margins_laid_out(page)
    passes = page.evaluate(
        """async () => {
          let passes = 0;
          document.addEventListener('lf-margin-layout', () => passes++);
          const frame = () => new Promise(requestAnimationFrame);
          document.title = '(1) a moved paragraph';
          await frame();
          document.title = 'a moved paragraph';
          await frame();
          await frame();
          return passes;
        }"""
    )
    assert passes == 0
    top = "node => node.getBoundingClientRect().top"
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="t"]')
    stood = row.evaluate(top)
    page.evaluate(
        """() => {
          const style = document.createElement('style');
          style.textContent = '#t { position: relative; top: 60px; }';
          document.head.append(style);
        }"""
    )
    page.wait_for_function(
        """([was]) => {
          const row = document.querySelector('[data-lf-margin-for="t"]');
          return row.getBoundingClientRect().top !== was;
        }""",
        arg=[stood],
    )
    assert row.evaluate(top) == pytest.approx(stood + 60, abs=1)


def test_distant_margin_coordinates_follow_small_moves_without_restatement(
    browser, serve
):
    """Document coordinates retain layout precision beyond CSS length serialization."""
    page = open_page(browser, serve(PANEL_PAGE))
    resized(page, 1280, 900)
    page.evaluate(
        """async () => {
          const {registerContribution} =
            await window.__lfCheckApi();
          const main = document.querySelector('main');
          const space = document.createElement('div');
          space.style.cssText = 'position: relative; height: 140000px';
          const target = document.createElement('p');
          target.id = 'distant-margin-target';
          target.textContent = 'A distant passage';
          target.style.cssText = 'position: absolute; left: 40px; top: var(--target-y);'
            + 'width: 300px; height: 30px; margin: 0';
          target.style.setProperty('--target-y', '123456.578125px');
          space.append(target); main.append(space);
          const contribution = registerContribution({key: 'distant', target,
            read: () => ({entries: [{key: 'distant',
              glyph: '!', label: 'Distant controls'}]}), activate: () => {}});
          window.__distantMargin = {target, contribution};
        }"""
    )
    page.locator("#distant-margin-target").scroll_into_view_if_needed()
    rendered(page)
    reading = """() => {
      const {target, contribution} = window.__distantMargin;
      const row = contribution.control('distant', 'margin').closest('.lf-margin-cluster');
      return {target: target.getBoundingClientRect().top, row: row.getBoundingClientRect().top};
    }"""
    before = page.evaluate(reading)
    for delta in (1, 2, 4):
        page.locator("#distant-margin-target").evaluate(
            "(target, y) => target.style.setProperty('--target-y', `${y}px`)",
            123456.578125 + delta,
        )
        page.wait_for_function(
            """expected => {
              const {contribution} = window.__distantMargin;
              const row = contribution.control('distant', 'margin').closest('.lf-margin-cluster');
              return row.getBoundingClientRect().top === expected;
            }""",
            arg=before["row"] + delta,
        )
        after = page.evaluate(reading)
        assert after["target"] - before["target"] == delta, after
    # The shared browser write watch rejects any unchanged style during these passes.
    for _ in range(3):
        page.evaluate("window.dispatchEvent(new Event('resize'))")
        rendered(page)


@pytest.mark.parametrize(
    "pane",
    ['style="height:160px;overflow:auto"', 'data-bound="start" style="height:160px"'],
    ids=["box", "reading-region"],
)
def test_a_quoted_passage_scrolled_out_of_its_pane_withholds_its_row(
    browser, serve, pane
):
    """A passage's row is about its words, so where a pane shows its paragraph but has
    scrolled the quoted words out of view, the row is withheld rather than standing
    beside other words, and it comes back when the pane brings the words in."""
    text = " ".join(
        f"Sentence number {i} says something about the release." for i in range(40)
    )
    body = (
        f'<h1>Pane</h1><div id="pane" {pane}>'
        f'<p id="long">{text} Finally the last words land.</p></div>'
    )
    events = [
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "On its end",
            "anchor": {"element": "long", "quote": "the last words land"},
        }
    ]
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = open_page(
        browser, serve(leaf_page("Pane", body), events=events), context=context
    )
    margins_laid_out(page)
    before = _row_in_scroller(page, '[data-lf-margin-for="long"]', "#pane")
    assert before["below"] and not before["hit"] and before["tabIndex"] == -1, before
    # Scrolling the quoted words into view and back out again clips the row in CSS
    # through the box's lane with no margin layout pass.
    assert _scroll_passes(page, "#pane", ["end"]) == 0
    shown = _row_in_scroller(page, '[data-lf-margin-for="long"]', "#pane")
    assert shown["inBand"] and shown["hit"], shown
    # Scrolling alone, with no layout announced, takes the words away again within a
    # frame or two rather than at some later pass.
    assert _scroll_passes(page, "#pane", [0]) == 0
    after = _row_in_scroller(page, '[data-lf-margin-for="long"]', "#pane")
    assert after["below"] and not after["hit"], after
    # The rail's tab stop leaves the row once the near-band observer reports the
    # scroll and the next render reads it (margin-roving.ts, `watchNear`), which a
    # slow runner can land after the two frames above.
    expect(
        page.locator('[data-lf-margin-for="long"] .lf-margin-marker')
    ).to_have_attribute("tabindex", "-1")
