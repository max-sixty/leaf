"""Drawing-comment browser journeys."""

import math
import re
from io import BytesIO

import pytest
from in_page import render_drawing
from interact_support import append_carried_log_record, wait_for
from PIL import Image, ImageChops
from playwright.sync_api import expect
from render_cases_interaction import (
    THREAD_DIFF_PAGE,
    live_url,
)
from render_cases_layout import solid_png
from render_cases_navigation import (
    TARGETS_PAGE,
)
from render_harness import (
    DESIGN_LEGEND,
    LONG_PAGE,
    PANEL,
    cursor_at,
    cursor_over,
    delivered,
    expect_design_mode,
    hold_routes,
    holding,
    leaf_page,
    mode_exit,
    open_page,
    open_threads,
    panel_settled,
    press_draft_control,
    resized,
    sending,
    stored_drafts,
    told,
    write,
)

from browser.drafts import choose_comment_target
from browser.threads import dispatch_paste, open_panel_thread, paste_image
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import PANEL_THREAD, devtools, text_field

pytestmark = pytest.mark.shifts_unsurveyed


STROKE = ((0.22, 0.62), (0.5, 0.25), (0.78, 0.62))


def pressed(box, point):
    """The viewport pixel a gesture presses for `point`, a fraction of `box`.

    Firefox delivers a pointer at whole CSS pixels, dropping any fraction, where
    Chromium keeps it, so the drawing gestures here press whole pixels and both engines
    hear the point asked for. A test reads where its stroke started from here.
    """
    x, y = point
    return round(box["x"] + box["width"] * x), round(box["y"] + box["height"] * y)


def stroke_over(page, locator, *, steps=8, points=STROKE):
    """Drag one stroke through `points`, fractions of the locator's box, in Draw mode.

    Returns the stroke's starting point in the viewport.
    """
    locator.scroll_into_view_if_needed()
    box = locator.bounding_box()
    start, middle, end = [pressed(box, point) for point in points]
    page.mouse.move(*start)
    page.mouse.down()
    page.mouse.move(*middle, steps=steps)
    page.mouse.move(*end, steps=steps)
    page.mouse.up()
    return start


def draw_over(page, locator, *, steps=8, points=STROKE):
    """Enter Draw mode with the pointer at the stroke's start, then draw it."""
    locator.scroll_into_view_if_needed()
    start = pressed(locator.bounding_box(), points[0])
    page.mouse.move(*start)
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    assert cursor_at(page, *start) == "crosshair"
    expect(page.locator("[data-lf-aimed]")).to_have_count(0)
    return stroke_over(page, locator, steps=steps, points=points)


# Two options of one question, with prose around them so the page scrolls them
# into the middle of the window and on past it.
FILLER = "\n".join(
    f"<p id='filler-{i}'>Paragraph {i}. " + "Filler. " * 20 + "</p>" for i in range(12)
)
MAP_CHOICE_PAGE = leaf_page(
    "map choice",
    """
<h1 id="title">Field day</h1>
"""
    + FILLER.replace("filler-", "before-")
    + """
<lf-group id="map-ask" label="Which map should the sample team carry?">
  <h3 id="map-ask-h">Which map should the sample team carry?</h3>
  <lf-options id="map">
    <lf-option id="map-street">Street map</lf-option>
    <lf-option id="map-trail">Trail map</lf-option>
  </lf-options>
</lf-group>
"""
    + FILLER.replace("filler-", "after-"),
)


READ_BOX = """selector => {
  const box = document.querySelector(selector).getBoundingClientRect();
  return {x: box.x, y: box.y, width: box.width, height: box.height, scrollY};
}"""

DATA_REVISION_DIFF_PAGE = leaf_page(
    "data revision drawing",
    '<h1 id="title">Review</h1><lf-diff id="drawing-diff" source="drawing-patch">'
    "</lf-diff>",
)
DATA_REVISION_DIFF = """diff --git a/review.py b/review.py
--- a/review.py
+++ b/review.py
@@ -1,2 +1,2 @@
 def route():
-    return "courtyard"
+    return "terrace"
"""
# The drawings stand on the removed line, which keeps its place while its words do.
UPDATED_DATA_REVISION_DIFF = DATA_REVISION_DIFF.replace("courtyard", "cloister")


def open_data_revision_diff(browser, serve):
    """Open one live data-backed diff at the first source revision."""
    url = serve(DATA_REVISION_DIFF_PAGE)
    page_data_model.cmd_data_set(serve.page_dir, "drawing-patch", DATA_REVISION_DIFF)
    return open_page(browser, url)


def mark_box(page, selector):
    """Read a drawing mark's box, resolving and measuring it in one page-side call.

    A paint that moves the ink replaces the node that carried it, so a two-step read —
    Playwright resolves the element, then measures the handle it got — can measure a node
    a scroll or a layout change has already detached, and a detached box reads as all
    zeros.
    """
    return page.evaluate(READ_BOX, selector)


def mark_relation(page, mark, target):
    """Read the mark's offset from its anchor and its size, in one page-side call."""
    return page.evaluate(
        """([mark, target]) => {
          const drawn = document.querySelector(mark).getBoundingClientRect();
          const anchored = document.querySelector(target).getBoundingClientRect();
          return [
            drawn.x - anchored.x,
            drawn.y - anchored.y,
            drawn.width,
            drawn.height,
          ];
        }""",
        [mark, target],
    )


NATIVE_FRAME_PAGE = leaf_page(
    "anonymous visual frames",
    '<h1 id="title">Sketches</h1><figure id="visuals">'
    '<svg viewBox="20 30 400 160"><path d="M20 110 H420" stroke="blue" /></svg>'
    '<svg viewBox="20 30 400 160"><path d="M20 110 H420" stroke="red" /></svg>'
    "<figcaption>Two independently framed sketches.</figcaption></figure>",
    head="<style>#visuals {width:80vw;margin:0}"
    "#visuals svg {display:block;width:100%;height:auto}</style>",
)


def native_ink_start(page, selector, mark=".lf-drawing-pending"):
    """Read ink back in the native SVG viewport, independent of page layout."""
    return page.evaluate(
        """([selector, mark]) => {
          const svg = document.querySelector(selector);
          const path = document.querySelector(`${mark} path`);
          const point = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
          const local = point.matrixTransform(svg.getScreenCTM().inverse());
          return [local.x, local.y];
        }""",
        [selector, mark],
    )


def test_a_drawing_uses_its_anonymous_svg_inside_its_semantic_figure(browser, serve):
    """Two native visuals share one semantic comment seat. The selected visual's
    user space carries ink through camera pan, resize, addition and replay, even
    with a nonzero viewBox origin and a zero-height path."""
    url = serve(NATIVE_FRAME_PAGE)
    page = open_page(browser, url)
    second = page.locator("#visuals svg").nth(1)

    def pressed_in_view(point, left, top):
        """Where a stroke's `point` was pressed in the viewBox `left top 400 160`, which
        the svg's box shows whole."""
        box = second.bounding_box()
        x, y = pressed(box, point)
        return [
            left + (x - box["x"]) * 400 / box["width"],
            top + (y - box["y"]) * 160 / box["height"],
        ]

    draw_over(page, second)
    start = native_ink_start(page, "#visuals svg:nth-of-type(2)")
    assert start == pytest.approx(pressed_in_view(STROKE[0], 20, 30), abs=0.03)
    render_drawing.pan_to(second, "50 50 400 160")
    # The ink stands again in the rendering pass the layout change asks for.
    rendered(page)
    assert native_ink_start(page, "#visuals svg:nth-of-type(2)") == pytest.approx(
        start, abs=0.03
    ), "a camera pan moves the graphic and its ink together"
    page.locator("#visuals").evaluate("""el => {
      el.querySelector('figcaption').textContent += ' Longer caption.'.repeat(20);
      const chrome = document.createElement('aside');
      chrome.dataset.lfRuntime = '';
      el.prepend(chrome);
    }""")
    page.set_viewport_size({"width": 680, "height": 720})
    rendered(page)
    assert native_ink_start(page, "#visuals svg:nth-of-type(2)") == pytest.approx(
        start, abs=0.03
    )
    # Draw on the same graphic points after the camera moved by 30x20 user units, each
    # as near as a whole pixel's press comes.
    moved = tuple((x - 30 / 400, y - 20 / 160) for x, y in STROKE)
    stroke_over(page, second, points=moved)
    again = pressed_in_view(moved[0], 50, 50)
    with sending(page, "the second anonymous sketch"):
        page.keyboard.press("ControlOrMeta+Enter")
    event = events_model.read_events(serve.page_dir)[-1]
    assert event["anchor"] == {"element": "visuals"}
    assert event["drawing"]["box"] == [400, 160]
    assert event["drawing"]["frame"] == {
        "root": "figure",
        "path": [{"tag": "svg", "index": 1, "siblings": 3}],
    }
    assert event["drawing"]["strokes"][0][0] == pytest.approx(start, abs=0.03)
    assert event["drawing"]["strokes"][1][0] == pytest.approx(again, abs=0.03)
    page.reload(wait_until="load")
    wait_until_ready(page)
    posted = f'.lf-drawing-posted[data-lf-thread="{event["id"]}"]'
    assert native_ink_start(
        page, "#visuals svg:nth-of-type(2)", posted
    ) == pytest.approx(start, abs=0.03)


@pytest.mark.parametrize("change", ["remove", "insert"])
def test_a_missing_native_frame_cannot_retarget_another_svg(browser, serve, change):
    """A removed frame or inserted same-tag sibling parks draft ink rather than
    transferring the mark to whichever visual now occupies its child index."""
    page = open_page(browser, serve(NATIVE_FRAME_PAGE))
    draw_over(page, page.locator("#visuals svg").nth(1))
    before = mark_box(page, ".lf-drawing-pending")
    page.locator("#visuals").evaluate(
        """(el, change) => {
          const svg = el.querySelectorAll('svg')[1];
          if (change === 'remove') svg.remove();
          else el.prepend(svg.cloneNode(true));
        }""",
        change,
    )
    page.set_viewport_size({"width": 1000, "height": 720})
    rendered(page)
    expect(page.locator(".lf-drawing-pending")).to_have_count(0)
    expect(page.locator(".lf-drawing-parked")).to_have_count(1)
    after = mark_box(page, ".lf-drawing-parked")
    assert [after[key] for key in ("width", "height")] == pytest.approx(
        [before[key] for key in ("width", "height")], abs=0.03
    )
    page.get_by_role("button", name="Remove drawing").click()
    expect(page.locator(".lf-drawing-mark")).to_have_count(0)


def test_native_image_frames_follow_object_fit_and_position(browser, serve):
    """The painted content, including letterboxing and CSS edge offsets, owns
    native image points through resizing instead of the semantic figure's box. The
    offsets are written as calc(), of which `right 10px bottom 20px` is a case."""
    position = "calc(100% - 10px) calc(100% - 20px)"
    source = (
        "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' "
        "width='400' height='100'%3E%3Cpath d='M0 50H400' stroke='red'/%3E%3C/svg%3E"
    )
    html = leaf_page(
        "positioned image",
        f'<h1 id="title">Image</h1><figure id="visuals"><img src="{source}" '
        'alt="Horizontal reference line"></figure>',
        head="<style>#visuals {margin:0;width:80vw} #visuals img {display:block;"
        f"width:100%;height:400px;object-fit:contain;object-position:{position}"
        "}</style>",
    )
    page = open_page(browser, serve(html))
    image = page.locator("#visuals img")
    image.evaluate("el => el.decode()")
    box = image.bounding_box()
    x, y = round(box["x"] + 100), round(box["y"] + 100)
    page.mouse.move(x, y)
    page.keyboard.press("w")
    trace(page, [(x, y), (x + 50, y + 10)])
    expect(page.locator(".lf-drawing-pending")).to_have_count(1)
    page.set_viewport_size({"width": 680, "height": 720})
    rendered(page)
    current = image.bounding_box()
    relation = mark_relation(page, ".lf-drawing-pending", "#visuals img")
    # contain's scale is width/400 here; y includes bottom20px letterboxing.
    old_scale = box["width"] / 400
    new_scale = current["width"] / 400
    local_x = (x - box["x"] + 10) / old_scale
    local_y = (y - box["y"] - (400 - 100 * old_scale - 20)) / old_scale
    assert relation[:2] == pytest.approx(
        [local_x * new_scale - 10, local_y * new_scale + 400 - 100 * new_scale - 20],
        abs=0.03,
    )
    with sending(page, "the positioned image"):
        page.keyboard.press("ControlOrMeta+Enter")
    drawing = events_model.read_events(serve.page_dir)[-1]["drawing"]
    assert drawing["box"] == [400, 100]
    assert drawing["frame"]["path"] == [{"tag": "img", "index": 0, "siblings": 1}]


@pytest.mark.parametrize("engine", ["firefox_browser", "webkit_browser"])
def test_native_frames_resolve_css_positions_in_supported_engines(
    request, serve, engine
):
    """Browser CSS math resolves native offsets, including negative cover space,
    without experimental Typed OM or repeat geometry-read DOM mutations."""
    source = (
        "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' "
        "width='400' height='100'%3E%3C/svg%3E"
    )
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Native offsets",
                f'<h1>Offsets</h1><img id="pixels" src="{source}" alt="Reference" style="width:300px;height:200px">',
            )
        ),
    )
    results = render_drawing.frames(page.locator("#pixels"))
    for result in results:
        cover = result["fit"] == "cover"
        free_x, free_y = (-500, 0) if cover else (0, 125)
        if result["position"].startswith("min"):
            expected = [min(free_x, 30), max(0, free_y - 20)]
        elif result["position"].startswith("clamp"):
            expected = [max(10, min(free_x / 2, 30)), max(-20, min(free_y / 2, 20))]
        else:
            expected = [free_x - 10, free_y - 20]
        assert result["origin"] == pytest.approx(expected, abs=0.03), result
        assert result["scale"] == pytest.approx([2, 2] if cover else [0.75, 0.75])
        assert result["size"] == [400, 100]
        assert result["repeatMutations"] == 0


WORDS_PAGE = leaf_page(
    "drawn words",
    '<h1 id="t">Words</h1>'
    '<p id="line">Alpha bravo charlie delta echo foxtrot golf.</p>'
    # Longer than a drawing may say, so the reading's cut is what reaches the door.
    f'<p id="para">Arrow {"lorem ipsum dolor sit amet " * 20}target.</p>'
    # Rows the box has cut away still have coordinates, and they are the paragraph's below.
    # The words sit in the box directly, so the clip over them is their own holder's.
    f'<div id="pit">{"buried " * 80}</div>'
    '<p id="under">India juliet kilo.</p>',
    head="<style>#pit { height: 2em; overflow: hidden }</style>",
)

WORDS_BOX = """([selector, words]) => {
  const node = document.querySelector(selector).firstChild;
  const at = node.data.indexOf(words);
  const range = document.createRange();
  range.setStart(node, at);
  range.setEnd(node, at + words.length);
  const box = range.getBoundingClientRect();
  return {x: box.x, y: box.y, width: box.width, height: box.height};
}"""


def trace(page, points):
    """Drag one stroke through viewport `points`, each at its nearest whole pixel
    (`pressed`)."""
    first, *rest = [(round(x), round(y)) for x, y in points]
    page.mouse.move(*first)
    page.mouse.down()
    for point in rest:
        page.mouse.move(*point, steps=6)
    page.mouse.up()


def strike(page, selector, words, *, below=None):
    """Drag one level stroke along `words`, from inside its first letter to its last:
    through their middle, or `below` pixels under their box."""
    box = page.evaluate(WORDS_BOX, [selector, words])
    y = box["y"] + (box["height"] / 2 if below is None else box["height"] + below)
    trace(
        page,
        [
            (box["x"] + 2, y),
            (box["x"] + box["width"] / 2, y),
            (box["x"] + box["width"] - 2, y),
        ],
    )


def around(page, box):
    """Ring a box: one stroke just inside it that ends where it began."""
    left, top = box["x"] + 2, box["y"] + 2
    right, bottom = box["x"] + box["width"] - 2, box["y"] + box["height"] - 2
    trace(
        page,
        [(left, top), (right, top), (right, bottom), (left, bottom), (left, top + 2)],
    )


@pytest.mark.parametrize("change", ["wrap", "grow"])
def test_drawing_ink_keeps_its_coordinates_when_its_target_changes_size(
    browser, serve, change
):
    """A one-pixel wrap and unrelated growth cannot stretch a drawing's pixels."""
    page = open_page(browser, serve(WORDS_PAGE))
    line = page.locator("#line")
    line.evaluate("""el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      el.style.width = `${range.getBoundingClientRect().width + 0.5}px`;
    }""")
    drawn_at = line.bounding_box()
    draw_over(page, line)
    mark = ".lf-drawing-pending"
    expect(page.locator(mark)).to_have_count(1)
    relation = mark_relation(page, mark, "#line")
    if change == "wrap":
        line.evaluate("el => el.style.width = `${parseFloat(el.style.width) - 1}px`")
    else:
        line.evaluate("el => el.style.paddingBottom = '40px'")
    rendered(page)
    changed = line.bounding_box()
    assert changed["height"] > drawn_at["height"] + 10, (drawn_at, changed)
    assert mark_relation(page, mark, "#line") == pytest.approx(relation, abs=0.02)


def test_a_drawing_says_the_words_it_stands_over_and_the_box_it_was_drawn_in(
    browser, serve
):
    """An agent reads a drawing without the page in front of it, so the comment carries
    the page's words inside the ink's extents, first to last, and the size of the box the
    offsets were measured in. Words the page has cut away from under the ink are not
    among them."""
    page = open_page(browser, serve(WORDS_PAGE))
    line = page.locator("#line")
    line.scroll_into_view_if_needed()
    start = page.evaluate(WORDS_BOX, ["#line", "bravo charlie"])
    page.mouse.move(start["x"] + 2, start["y"] + start["height"] / 2)
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    field = page.locator(".lf-response-control")

    def sent(what):
        # Pressed on the field rather than on whatever holds focus: a later stroke reopens
        # the box, and focus is another test's subject.
        expect(field).to_be_focused()
        with sending(page, what):
            field.press("ControlOrMeta+Enter")
        # The sent card opens under its whole element from the element's left edge, over
        # the start of the next stroke; Escape puts it away and keeps Draw mode.
        page.keyboard.press("Escape")
        expect(page.locator(".lf-margin-preview")).to_be_hidden()
        return events_model.read_events(serve.page_dir)[-1]

    # Two strokes are one drawing, which says everything between its first word and last.
    strike(page, "#line", "bravo charlie")
    expect(field).to_be_focused()
    strike(page, "#line", "foxtrot")
    expect(page.locator(".lf-drawing-pending path")).to_have_attribute(
        "d", re.compile(r"^M[^M]*M[^M]*$")
    )
    event = sent("the drawing over two runs of words")
    assert event["anchor"] == {"element": "line"}
    drawing = event["drawing"]
    assert len(drawing["strokes"]) == 2
    assert drawing["says"] == "bravo charlie delta echo foxtrot"
    box = line.bounding_box()
    assert drawing["box"] == pytest.approx([box["width"], box["height"]], abs=0.01)

    # A line under a word is its underline, though it touches none of the word's box.
    strike(page, "#line", "delta", below=3)
    assert sent("the underline")["drawing"]["says"] == "delta"

    # An arrow can capture a long paragraph from its first word to its far corner.
    para = page.locator("#para")
    para.scroll_into_view_if_needed()
    # Read before the send, which adds the block's comment note to what it holds.
    whole = " ".join(para.inner_text().split())
    first = page.evaluate(WORDS_BOX, ["#para", "Arrow"])
    box = para.bounding_box()
    assert box["height"] > 3 * first["height"], "the paragraph must wrap"
    trace(
        page,
        [
            (first["x"] + 2, first["y"] + first["height"] / 2),
            (
                box["x"] + box["width"] - 2,
                box["y"] + box["height"] - first["height"] / 2,
            ),
        ],
    )
    capture = sent("the arrow")["drawing"]["says"]
    assert isinstance(capture, str) and capture.startswith("Arrow ")
    assert whole.startswith(capture.removesuffix("…"))

    # The cut-away rows of the box above lie under this ring's coordinates.
    page.locator("#under").scroll_into_view_if_needed()
    hidden = page.evaluate(
        """() => {
          const under = document.querySelector("#under").getBoundingClientRect();
          const rows = document.createRange();
          rows.selectNodeContents(document.querySelector("#pit"));
          return [...rows.getClientRects()].some(
            (row) => row.bottom > under.top && row.top < under.bottom);
        }"""
    )
    assert hidden, "the control: a hidden row must share the ring's coordinates"
    around(page, page.locator("#under").bounding_box())
    assert (
        sent("the ring under cut-away rows")["drawing"]["says"] == "India juliet kilo."
    )


# The swatch is taller than the pane that scrolls it, and its foot is a blue band: the
# user scrolls the pane to the bottom and draws on the band, so a picture opened with the
# pane at its top has to bring the ink, not just the swatch, back into view.
SWATCH_PAGE = leaf_page(
    "drawn swatch",
    '<h1 id="t">Swatch</h1><p id="lede">The swatch below is half the window wide.</p>'
    '<div id="pane"><div id="filler"></div><div id="swatch"></div></div>',
    head="<style>#pane { height: 320px; overflow: auto }"
    " #filler { height: 600px }"
    " #swatch { width: 50vw; height: 600px;"
    " background: linear-gradient(rgb(0, 200, 0) 84%, rgb(0, 0, 220) 84%) }</style>",
)
# Across the band, which runs from 84% of the swatch's height to its foot.
BAND_STROKE = ((0.22, 0.95), (0.5, 0.88), (0.78, 0.95))


def test_an_active_stroke_keeps_its_start_when_its_pane_scrolls(browser, serve):
    """Sampling another point cannot move earlier ink off its scrolled content."""
    page = open_page(browser, serve(SWATCH_PAGE))
    page.locator("#pane").evaluate("el => el.scrollTop = 600")
    rendered(page)
    swatch = page.locator("#swatch")
    box = swatch.bounding_box()
    x, y = box["x"] + 40, box["y"] + 50
    page.mouse.move(x, y)
    page.keyboard.press("w")
    page.mouse.down()
    page.mouse.move(x + 50, y + 10)
    expect(page.locator(".lf-drawing-active")).to_have_count(1)

    def start():
        return page.evaluate("""() => {
          const path = document.querySelector('.lf-drawing-active path');
          const point = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
          const box = document.querySelector('#swatch').getBoundingClientRect();
          return [point.x - box.x, point.y - box.y];
        }""")

    before = start()
    page.locator("#pane").evaluate("el => el.scrollTop += 30")
    rendered(page)
    moved = swatch.bounding_box()
    assert moved["y"] == pytest.approx(box["y"] - 30, abs=0.02)
    page.mouse.move(x + 70, y + 20)
    rendered(page)
    assert start() == pytest.approx(before, abs=0.02)
    page.mouse.up()


def test_a_keyboard_send_reaches_send_while_the_stroke_still_owes_its_press(
    browser, serve
):
    """Draw mode swallows the presses the user's own stroke still owes the page, so a
    stroke lifting over a control does not press that control as well. A keyboard
    activation is not one of those presses: `Ctrl+Enter` in the anchored comment box the stroke just
    opened is Send's own click, and it has to reach Send whatever the pointer did the
    moment before.

    The claim comes off on a zero-delay timer, so which of the two arrives first is a
    race — and the user loses it whenever the release's own work runs long, the send
    eaten with nothing said, the drawing still pending and Send still reading enabled.
    So the arrangement holds that macrotask rather than racing it: every zero-delay
    callback the release schedules is held until the press has been made, which is the
    window the rule is about, stated rather than waited for.
    """
    page = open_page(browser, serve(TARGETS_PAGE))
    point = page.evaluate(
        """() => {
          const x = 40;
          const y = Math.min(innerHeight - 80, 420);
          const hit = document.elementFromPoint(x, y);
          return {x, y, tag: hit?.tagName ?? "", item: hit?.closest("main > *")?.id ?? ""};
        }"""
    )
    assert point["tag"] in {"HTML", "BODY", "MAIN"} and not point["item"], point

    page.mouse.move(point["x"], point["y"])
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    page.mouse.down()
    page.mouse.move(point["x"] + 70, point["y"] - 60, steps=8)
    page.mouse.move(point["x"] + 130, point["y"] + 30, steps=8)
    page.evaluate(
        """() => {
          const schedule = globalThis.setTimeout;
          const held = [];
          window.__releaseHeldTimers = () => {
            globalThis.setTimeout = schedule;
            for (const callback of held.splice(0)) schedule(callback, 0);
            return true;
          };
          globalThis.setTimeout = (callback, delay, ...rest) =>
            delay ? schedule(callback, delay, ...rest) : (held.push(callback), -1);
        }"""
    )
    page.mouse.up()
    submit = page.locator(".lf-anchored-comment-box-draft .lf-compose-submit")
    expect(submit).to_have_attribute("aria-disabled", "false")
    # Applying its answer waits on the held timers, so the trip ends at the answer.
    with sending(page, "the drawing the keyboard sent", until=delivered):
        page.keyboard.press("ControlOrMeta+Enter")
    assert page.evaluate("() => window.__releaseHeldTimers()")

    event = events_model.read_events(serve.page_dir)[-1]
    assert event["kind"] == "comment", event
    assert event["drawing"]["strokes"], event


def test_a_margin_start_uses_the_addressable_element_alongside_it_as_context(
    browser, serve
):
    """Starting beside content keeps that horizontal item's semantic anchor, so opening
    its anchored comment box or reflowing the page cannot separate the ink from what it marks."""
    page = open_page(browser, serve(TARGETS_PAGE))
    target = page.locator("#prose")
    box = target.bounding_box()
    page.evaluate(
        """y => {
          const hidden = document.createElement('p');
          hidden.id = 'hidden-draw-target';
          hidden.dataset.lfProjection = 'prose';
          hidden.dataset.lfDatum = 'hidden';
          Object.assign(hidden.style, {
            position: 'fixed', left: `${innerWidth - 80}px`, top: `${y - 10}px`,
            width: '40px', height: '20px', visibility: 'hidden',
          });
          document.querySelector('main').append(hidden);
        }""",
        box["y"] + box["height"] / 2,
    )
    point = page.evaluate(
        """y => {
          const x = innerWidth - 16;
          const hit = document.elementFromPoint(x, y);
          return {
            x, y,
            tag: hit?.tagName ?? "",
            chrome: Boolean(hit?.closest(".lf-chrome")),
            item: hit?.closest("main > *")?.id ?? "",
          };
        }""",
        box["y"] + box["height"] / 2,
    )
    assert point["tag"] in {"HTML", "BODY", "MAIN"}, point
    assert not point["chrome"] and not point["item"], point

    page.mouse.move(point["x"], point["y"])
    page.keyboard.press("w")
    expect(page.locator("[data-lf-aimed]")).to_have_count(0)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * 0.75, point["y"] - 30, steps=8)
    page.mouse.move(box["x"] + box["width"] * 0.35, point["y"] + 20, steps=8)
    page.mouse.up()

    expect(page.locator(".lf-response-control")).to_be_focused()
    with sending(page, "the margin drawing"):
        page.locator(
            ".lf-anchored-comment-box-draft .lf-compose-field .lf-compose-submit"
        ).evaluate("button => button.click()")
    event = events_model.read_events(serve.page_dir)[-1]
    assert event["anchor"] == {"element": "prose"}
    assert "text" not in event
    expect(
        page.locator(f'.lf-drawing-posted[data-lf-thread="{event["id"]}"]')
    ).to_have_count(1)


def test_a_click_draws_nothing_and_escape_leaves_the_mode(browser, serve):
    """Drawing is a drag, not a new click meaning. A click is swallowed without
    opening a comment or activating the page, and Escape restores ordinary reading. A
    listener hears the keys that leave the mode as it begins."""
    page = open_page(browser, serve(TARGETS_PAGE))
    target = page.locator("#prose")
    target.evaluate(
        "el => el.addEventListener('click', () => { el.dataset.activated = ''; })"
    )
    box = target.bounding_box()
    point = (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.move(*point)
    page.keyboard.press("w")
    expect(page.locator(".lf-live")).to_contain_text("w or Escape exit Draw mode")

    page.mouse.click(*point)

    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    expect(page.locator(".lf-drawing-mark")).to_have_count(0)
    expect(page.locator(".lf-response-control")).to_be_hidden()
    assert target.get_attribute("data-activated") is None
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "version"
    page.mouse.move(*point)
    page.mouse.down()
    page.keyboard.press("Escape")
    page.mouse.up()
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(page.locator(".lf-live")).to_contain_text("Draw mode off")
    assert target.get_attribute("data-activated") is None


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_z_in_draw_mode_takes_back_the_last_stroke_though_its_box_is_away(
    request, serve, engine
):
    """In Draw mode `z` takes back the stroke drawn last, though its box is put away,
    and Escape then leaves the mode. Escape in the box closes the box first, keeping its
    ink and the mode."""
    page = open_page(request.getfixturevalue(engine), serve(TARGETS_PAGE))
    mode = page.locator("html")
    ink = page.locator(".lf-drawing-pending, .lf-drawing-parked")
    draw_over(page, page.locator("#prose"))
    expect(ink).to_have_count(1)
    expect(page.locator(".lf-response-control")).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator(".lf-response-control")).to_be_hidden()
    expect(mode).to_have_attribute("data-lf-draw-mode", "")
    expect(ink).to_have_count(1)
    page.keyboard.press("z")
    expect(ink).to_have_count(0)
    expect(page.locator(".lf-live")).to_contain_text("Last stroke undone")
    page.keyboard.press("Escape")
    expect(mode).not_to_have_attribute("data-lf-draw-mode", "")
    expect(page.locator(".lf-live")).to_contain_text("Draw mode off")


def test_two_fingers_pan_and_zoom_in_draw_mode_while_one_draws(browser, serve):
    """Draw mode lasts while the user moves about the page, so on a phone two fingers
    still scroll and zoom it, and one finger draws. A mode that set `touch-action:
    none` on the whole document would leave neither scrolling nor zoom working until
    the user left it."""
    filler = "".join(f"<p>Paragraph {n}. " + "Filler. " * 30 + "</p>" for n in range(8))
    html = TARGETS_PAGE.replace("</main>", filler + "</main>")
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, serve(html), context=context)
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    cdp = devtools(page)

    def fingers(*paths):
        """Touch down at each path's first point, move along them together, lift."""

        def points(step):
            return [
                {"x": path[step][0], "y": path[step][1], "id": n}
                for n, path in enumerate(paths, 1)
            ]

        cdp.send(
            "Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": points(0)}
        )
        for step in range(1, len(paths[0])):
            cdp.send(
                "Input.dispatchTouchEvent",
                {"type": "touchMove", "touchPoints": points(step)},
            )
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

    view = "() => ({scale: visualViewport.scale, top: visualViewport.pageTop})"
    still = page.evaluate(view)
    # One finger draws, and moves nothing.
    box = page.locator("#prose").bounding_box()
    x, y = box["x"] + 20, box["y"] + box["height"] / 2
    fingers([(x + 10 * n, y + 2 * n) for n in range(12)])
    expect(page.locator(".lf-live")).to_contain_text("Drawing captured")
    expect(page.locator(".lf-drawing-mark")).to_have_count(1)
    assert page.evaluate(view) == still

    # Each two-finger gesture lands on the page's text, where its first finger begins a
    # stroke for the second to take back. The drag goes before the zoom: on a zoomed
    # page, where a dispatched touch lands depends on where the zoom left the visual
    # viewport, which differs between Chromium builds, and on macOS it landed on the
    # floating panel, which begins no stroke.
    # Two fingers drag up together: the page scrolls.
    fingers(
        [(150, 700 - 30 * n) for n in range(12)],
        [(240, 700 - 30 * n) for n in range(12)],
    )
    page.wait_for_function(f"visualViewport.pageTop > {still['top'] + 100}")
    # A pan the browser takes at once begins no stroke, so it may say nothing; what it
    # leaves is no stroke under way and the drawing as it was.
    expect(page.locator(".lf-drawing-active")).to_have_count(0)
    expect(page.locator(".lf-drawing-mark")).to_have_count(1)
    # Two fingers spread apart: the page zooms. What the live region says from here on
    # is the zoom's.
    page.locator(".lf-live").evaluate(
        """live => {
          window.__lfSaid = [];
          new MutationObserver(() => window.__lfSaid.push(live.textContent))
            .observe(live, {childList: true, characterData: true, subtree: true});
        }"""
    )
    fingers(
        [(180 - 12 * n, 500) for n in range(12)],
        [(210 + 12 * n, 500) for n in range(12)],
    )
    page.wait_for_function("visualViewport.scale > 1.5")
    page.wait_for_function(
        "() => window.__lfSaid.some((said) => said.includes('Stroke canceled'))"
    )
    expect(page.locator(".lf-drawing-mark")).to_have_count(1)
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")


@pytest.mark.parametrize("spread", [True, False])
def test_a_second_finger_takes_back_the_stroke_the_first_began(browser, serve, spread):
    """A finger already drawing when a second lands is the start of a pan or a zoom,
    not a stroke. The browser takes the gesture without always cancelling the first
    finger's pointer, which then lifts as an ordinary release, and the stroke it drew,
    the zoom's own moves included, became a drawing. Whether the fingers spread or
    stay still, the second one takes the stroke back."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, serve(TARGETS_PAGE), context=context)
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    cdp = devtools(page)

    def touch(kind, *points):
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": kind,
                "touchPoints": [{"x": x, "y": y, "id": n} for n, (x, y) in points],
            },
        )

    box = page.locator("#prose").bounding_box()
    x, y = box["x"] + 20, box["y"] + box["height"] / 2
    touch("touchStart", (1, (x, y)))
    for n in range(1, 8):
        touch("touchMove", (1, (x + 10 * n, y + 2 * n)))
    first = (x + 70, y + 14)
    second = (first[0] + 40, first[1] + 60)
    touch("touchStart", (1, first), (2, second))
    for n in range(1, 10 if spread else 1):
        touch(
            "touchMove",
            (1, (first[0] - 8 * n, first[1] - 8 * n)),
            (2, (second[0] + 8 * n, second[1] + 8 * n)),
        )
    touch("touchEnd")

    expect(page.locator(".lf-live")).to_contain_text("Stroke canceled")
    if spread:
        page.wait_for_function("visualViewport.scale > 1.2")
    # Every repaint the release queued has run, so a drawing it made would show.
    rendered(page)
    expect(page.locator(".lf-drawing-mark")).to_have_count(0)
    expect(page.locator(".lf-live")).not_to_contain_text("Drawing captured")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")


def test_draw_mode_leaves_chrome_controls_usable(browser, serve):
    """The document plane is drawable, but a press on Leaf's chrome remains the
    control's gesture rather than becoming a drawing; opening the Leaf menu keeps Draw
    mode standing, while jumping to Threads via `g T` exits Draw mode cleanly."""
    page = open_page(browser, serve(TARGETS_PAGE))
    page.keyboard.press("w")

    exit_mode = mode_exit(page)
    expect(exit_mode).to_be_visible()
    page.locator(".lf-fp-leaf").click()
    panel_settled(page, view="menu")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    expect(page.locator(".lf-drawing-mark")).to_have_count(0)
    page.locator(".lf-fp-leaf").click()
    panel_settled(page, open=False)
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")

    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    panel_settled(page, view="threads")
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(page.locator(".lf-drawing-mark")).to_have_count(0)
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)

    page.keyboard.press("w")
    expect(exit_mode).to_be_visible()
    exit_mode.click()
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    open_threads(page)


def test_draw_mode_keeps_the_separate_design_mode_binding(browser, serve):
    """Pressing l toggles Design mode and leaves Draw mode off."""
    page = open_page(browser, serve(TARGETS_PAGE))

    page.keyboard.press("l")
    expect_design_mode(page)
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    page.keyboard.press("l")
    expect_design_mode(page, on=False)


def test_draw_mode_stands_a_comment_box_down_and_keeps_its_words(browser, serve):
    """Entering Draw mode stands an open comment box down (dom/page-modes.js), and the
    words written in it stay its draft: once Draw mode ends, selecting the passage
    again shows them in its box."""
    page = open_page(browser, serve(LONG_PAGE))
    resized(page, 1600, 900)
    passage = page.locator("#p30")
    passage.scroll_into_view_if_needed()
    passage.click(click_count=3)
    page.locator(".lf-response-control").click()
    box = page.locator(".lf-anchored-comment-box-draft")
    expect(box).to_have_count(1)
    write(page.locator(".lf-anchored-comment-box-draft leaf-text"), "held through ink")
    page.keyboard.press("Shift+Tab")
    expect(box).to_have_count(1)
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    expect(box).to_have_count(0)
    page.keyboard.press("w")
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    passage.click(click_count=3)
    expect(page.locator(".lf-response-control")).to_have_js_property(
        "value", "held through ink"
    )


def test_draw_mode_leaves_inline_thread_controls_usable(browser, serve):
    """A page-widget shadow root retargets document pointer events to its host. The
    inline thread it contains remains Leaf chrome, not a drawable widget control."""
    url = serve(THREAD_DIFF_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "cd-q"},
            "text": "Can we discuss this line?",
        },
    )
    page = open_page(browser, live_url(url))
    reply = text_field(page, name="Reply", exact=True)
    reply.scroll_into_view_if_needed()

    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    assert cursor_over(page, reply) != "crosshair"
    reply.click()

    expect(reply).to_be_focused()
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    expect(page.locator(".lf-drawing-mark")).to_have_count(0)


def test_draw_mode_captures_widget_controls(browser, serve):
    """A page widget remains drawable; a Draw press never answers its question."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Drawing over a choice",
                '<lf-group id="route-q" label="Choose a route">'
                '<h1 id="route-h">Choose a route</h1><lf-options id="route">'
                '<lf-option id="trail">Trail</lf-option>'
                '<lf-option id="street">Street</lf-option></lf-options></lf-group>',
            )
        ),
    )
    option = page.locator("#trail")
    control = option.locator(".lf-pick")
    control.scroll_into_view_if_needed()
    box = control.bounding_box()
    point = (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.move(*point)
    page.keyboard.press("w")

    page.mouse.click(*point)

    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    assert option.get_attribute("selected") is None
    expect(page.locator(".lf-drawing-mark")).to_have_count(0)
    assert cursor_at(page, *point) == "crosshair"
    stroke_over(page, control)
    expect(page.locator(".lf-drawing-mark")).to_have_count(1)
    assert option.get_attribute("selected") is None


def test_pointer_modes_leave_document_editing_controls_usable(browser, serve):
    """A widget's source editor is Leaf apparatus wherever the widget seats it, in draw
    mode and then in design mode on one page."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Drawing beside a document editor",
                '<h1>Review the draft</h1><lf-draft id="draft"><pre>Original words.</pre></lf-draft>',
            )
        ),
    )
    draft = page.locator("#draft")
    for mode, key, stands in (
        ("draw", "w", "html[data-lf-draw-mode]"),
        ("design", "l", DESIGN_LEGEND),
    ):
        page.keyboard.press(key)
        expect(page.locator(stands).first).to_be_attached()
        edit = draft.get_by_role("button", name="Edit", exact=True)
        assert cursor_over(page, edit) != "crosshair"
        edit.click()
        expect(page.locator(".lf-response-control")).to_be_hidden()
        editor = draft.locator("leaf-text")
        expect(editor).to_be_focused()
        assert cursor_over(page, editor) != "crosshair"
        editor.click()
        write(editor, f"Revised words in {mode} mode.")
        with sending(page, f"document edit in {mode} mode"):
            press_draft_control(page, "save", "draft")
        expect(draft.locator(".lf-draft-body")).to_have_text(
            f"Revised words in {mode} mode."
        )
        expect(page.locator(stands).first).to_be_attached()
        expect(page.locator(".lf-drawing-mark")).to_have_count(0)
        page.keyboard.press("Escape")
        expect(page.locator(stands)).to_have_count(0)


def test_an_active_stroke_re_resolves_a_replaced_target(browser, serve):
    """Projection may replace an anchored element during pointer capture; the stroke
    follows the same semantic target without minting invalid geometry."""
    page = open_page(browser, serve(TARGETS_PAGE))
    target = page.locator("#prose")
    box = target.bounding_box()
    start = (box["x"] + 30, box["y"] + box["height"] / 2)
    page.mouse.move(*start)
    page.keyboard.press("w")
    page.mouse.down()
    # Marked, so the replacement is a different element and not the same one written
    # again.
    target.evaluate(
        "el => { const next = el.cloneNode(true); next.dataset.replaced = ''; "
        "el.replaceWith(next); }"
    )
    page.mouse.move(start[0] + 120, start[1], steps=8)
    page.mouse.up()

    expect(page.locator(".lf-drawing-pending")).to_have_count(1)
    write(page.locator(".lf-response-control"), "The replaced target still owns this.")
    with sending(page, "the replacement drawing"):
        page.keyboard.press("ControlOrMeta+Enter")
    (stroke,) = events_model.read_events(serve.page_dir)[-1]["drawing"]["strokes"]
    assert all(coordinate is not None for point in stroke for coordinate in point)
    assert len(stroke) >= 2


@pytest.mark.parametrize("late", ["drawing", "text"])
def test_ink_and_words_written_apart_reach_both_comment_boxes(
    browser, serve, one_user, late
):
    url = serve(TARGETS_PAGE)
    local = open_page(browser, url, context=one_user)
    other = open_page(browser, url, context=one_user)
    words = "Leave this paragraph."

    def draw(page):
        draw_over(page, page.locator("#prose"))

    def type_comment(page):
        choose_comment_target(page, "#prose")
        write(page.locator(".lf-response-control"), words)

    first, second = (draw, type_comment) if late == "drawing" else (type_comment, draw)
    with hold_routes(local, "**/api/draft") as held:
        first(local)
        holding(local, held, 1, "the first tab's draft")
        second(other)
        stored_drafts(other)

    for page in (local, other):
        expect(page.locator(".lf-response-control")).to_have_js_property("value", words)
        expect(page.locator(".lf-drawing-pending path")).to_have_count(1)

    other.get_by_role("button", name="Remove drawing").click()
    (record,) = stored_drafts(other).values()
    assert record["text"] == words
    assert record["payload"]["drawing"] is None
    expect(local.locator(".lf-drawing-pending path")).to_have_count(0)


def test_an_unsent_drawing_survives_reload_before_it_has_words(browser, serve):
    """The stroke is part of the comment draft. It persists as soon as it is captured,
    even when the optional explanatory text is still empty."""
    page = open_page(browser, serve(TARGETS_PAGE))

    draw_over(page, page.locator("#prose"))
    expect(page.locator(".lf-drawing-pending")).to_have_count(1)
    expect(page.locator(".lf-response-control")).to_have_js_property("value", "")

    page.reload(wait_until="load")
    wait_until_ready(page)

    expect(page.locator(".lf-drawing-pending")).to_have_count(1)
    expect(page.locator(".lf-response-control")).to_be_visible()
    expect(page.locator(".lf-response-control")).to_have_js_property("value", "")
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "version"


def test_a_drawing_can_be_sent_without_words(browser, serve):
    """The ink is the comment's content, so its normal send action works while the
    accompanying text field is empty. Its thread still names the drawing."""
    page = open_page(browser, serve(TARGETS_PAGE))

    draw_over(page, page.locator("#prose"))
    field = page.locator(".lf-response-control")
    expect(field).to_have_js_property("value", "")
    expect(field).to_be_focused()
    expect(
        page.locator(
            ".lf-anchored-comment-box-draft .lf-compose-field .lf-compose-submit"
        )
    ).to_have_attribute("aria-disabled", "false")
    with sending(page, "the drawing-only comment"):
        page.keyboard.press("ControlOrMeta+Enter")

    event = events_model.read_events(serve.page_dir)[-1]
    assert event["kind"] == "comment"
    assert "text" not in event
    assert event["drawing"]["strokes"]
    thread = page.get_by_role("dialog", name=re.compile("Thread for"))
    expect(thread).to_be_visible()
    expect(thread.locator(".lf-drawing-reference")).to_have_text("Drawing comment")
    # The thread the user is in draws, so its target wears no contour.
    expect(page.locator("#prose")).not_to_have_attribute("data-lf-mark")


def test_an_inline_thread_keeps_drawing_context_on_the_page(browser, serve):
    """A widget-owned thread keeps the drawing over its page target and names it
    in the inline transcript."""
    url = serve(THREAD_DIFF_PAGE)
    drawing = {
        "strokes": [[[-20, 74], [50, 10], [120, 74]]],
        "box": [640.5, 96],
        "viewport": [1280, 720],
        "scheme": "light",
    }
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "cd-q"},
            "drawing": drawing,
        },
    )

    page = open_page(browser, live_url(url))
    expect(page.locator("#cd-q .lf-drawing-reference")).to_have_text("Drawing comment")
    expect(page.locator(".lf-drawing-posted")).to_have_count(1)
    expect(page.locator("#cd-q")).not_to_have_attribute("data-lf-mark")


def test_an_unsent_drawing_stays_where_it_was_when_its_data_revision_changes(
    browser, serve
):
    """A revision that takes a draft's element away leaves its ink where the element
    last stood, dimmed as a box put away leaves it, rather than stretched over the
    widget its anchor now falls back to or vanishing; the box can still take it off."""
    page = open_data_revision_diff(browser, serve)
    target = page.locator(
        "lf-diff [data-line-type='change-deletion'][data-lf-datum]"
    ).first

    draw_over(page, target)
    expect(page.locator(".lf-drawing-pending")).to_have_count(1)
    before = mark_box(page, ".lf-drawing-pending")
    page_data_model.cmd_data_set(
        serve.page_dir,
        "drawing-patch",
        UPDATED_DATA_REVISION_DIFF,
    )
    told(page)

    expect(page.locator(".lf-drawing-pending")).to_have_count(0)
    expect(page.locator(".lf-drawing-parked")).to_have_count(1)
    after = mark_box(page, ".lf-drawing-parked")
    for side in ("x", "width", "height"):
        assert after[side] == pytest.approx(before[side], abs=1), (before, after)
    assert after["y"] + after["scrollY"] == pytest.approx(
        before["y"] + before["scrollY"], abs=1
    )
    expect(page.locator(".lf-response-control")).to_be_visible()
    page.get_by_role("button", name="Remove drawing").click()
    expect(page.locator(".lf-drawing-mark")).to_have_count(0)


def test_a_posted_drawing_stands_down_without_a_false_page_reference(browser, serve):
    """When a data revision detaches a drawing target, its thread still names the
    drawing without claiming that the suppressed stroke is visible on the page."""
    page = open_data_revision_diff(browser, serve)
    target = page.locator(
        "lf-diff [data-line-type='change-deletion'][data-lf-datum]"
    ).first

    draw_over(page, target)
    expect(page.locator(".lf-response-control")).to_be_focused()
    with sending(page, "the data-anchored drawing"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator(".lf-drawing-posted")).to_have_count(1)

    page_data_model.cmd_data_set(
        serve.page_dir,
        "drawing-patch",
        UPDATED_DATA_REVISION_DIFF,
    )
    told(page)

    expect(page.locator(".lf-drawing-posted")).to_have_count(0)
    [comment] = [
        e["id"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "comment"
    ]
    # Out of Draw mode, by the ✕ at the panel row's end, to reach Threads.
    mode_exit(page).click()
    references = open_panel_thread(page, comment).locator(".lf-drawing-reference")
    expect(references.first).to_have_text("Drawing comment")
    assert set(references.all_text_contents()) == {"Drawing comment"}


def test_page_mode_keeps_visible_native_ink_and_exact_drawing_comment(browser, serve):
    source = leaf_page(
        "Page ink",
        '<h1>Page ink</h1><p id="subject" style="height:160px">Draw the bend beside these words.</p>',
    ).replace("<body>", '<body data-annotations="page">')
    page = open_page(browser, serve(source))
    target = page.locator("#subject")
    draw_over(page, target)
    pending = page.locator(".lf-drawing-pending")
    expect(pending).to_have_count(1)
    assert pending.evaluate(
        "el => el.getBoundingClientRect().width > 0 && getComputedStyle(el.querySelector('path')).strokeWidth === '3px'"
    )
    editor = page.locator(".lf-response-control")
    expect(editor).to_be_focused()
    write(editor, "The bend I mean")
    with sending(page, "the exact page-owned drawing"):
        page.keyboard.press("ControlOrMeta+Enter")
    event = events_model.read_events(serve.page_dir)[-1]
    assert event["kind"] == "comment"
    assert event["anchor"] == {"element": "subject"}
    assert event["drawing"]["strokes"]
    expect(page.locator(".lf-drawing-pending")).to_have_count(0)
    expect(page.locator(".lf-drawing-posted")).to_have_count(0)
    expect(
        page.locator(f"{PANEL_THREAD} .lf-msg").filter(has_text="The bend I mean")
    ).to_be_visible()
    expect(page.locator(".lf-margin-cluster, .lf-margin-preview")).to_have_count(0)
    expect(page.locator('[data-lf-command="annotations.toggle"]')).to_have_count(0)


CLIPPED_DRAWING_PAGE = leaf_page(
    "drawing clips",
    '<h1 id="title">Inspect a captured detail</h1>'
    '<div id="viewport"><div id="pixels">Captured pixels</div></div>',
    head="<style>#viewport { width: 360px; height: 200px; overflow: hidden; }"
    "#pixels { width: 360px; height: 200px; background: var(--lf-paper); }</style>",
)


@pytest.mark.parametrize("transform", ["rotate(90deg)", "ancestor scale(.5)"])
def test_drawing_ink_follows_its_targets_transform(browser, serve, transform):
    """A page transform moves marked visual features and their ink together."""
    page = open_page(browser, serve(CLIPPED_DRAWING_PAGE))
    target = page.locator("#pixels")
    target.evaluate("el => el.style.transformOrigin = '0 0'")
    draw_over(page, target, points=((0.2, 0.4), (0.4, 0.4), (0.7, 0.4)))
    expect(page.locator(".lf-drawing-pending")).to_have_count(1)
    box = target.bounding_box()
    # Where the press stood from the surface's corner, the transforms' origin.
    x, y = pressed(box, (0.2, 0.4))
    x, y = x - box["x"], y - box["y"]
    transformed = (
        page.locator("#viewport") if transform.startswith("ancestor") else target
    )
    render_drawing.transform_to(transformed, transform.removeprefix("ancestor "))
    rendered(page)
    point = page.evaluate("""() => {
      const path = document.querySelector('.lf-drawing-pending path');
      const point = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
      return [point.x, point.y];
    }""")
    if "scale" in transform:
        expected = [box["x"] + x / 2, box["y"] + y / 2]
    else:
        expected = [box["x"] - y, box["y"] + x]
    # Firefox measures at its 1/60 px layout unit and Leaf writes the ink's insets at
    # 1/64 px (71.96875 px there for the turned ink's 72 px drop), so in Firefox the ink
    # stands up to two of its units off the frame.
    assert point == pytest.approx(expected, abs=0.05)


def test_a_drawing_captured_on_a_scaled_svg_keeps_its_local_feature(browser, serve):
    """SVG viewBox scale and a CSS transform are both part of the drawing frame."""
    source = CLIPPED_DRAWING_PAGE.replace(
        '<div id="pixels">Captured pixels</div>',
        '<svg id="pixels" viewBox="0 0 180 100" role="img" aria-label="Sample">'
        '<rect width="180" height="100" fill="var(--lf-paper)"/></svg>',
    )
    page = open_page(browser, serve(source))
    target = page.locator("#pixels")
    target.evaluate(
        "el => { el.style.transformOrigin = '0 0'; el.style.transform = 'scale(.5)'; }"
    )
    draw_over(page, target)
    expect(page.locator(".lf-drawing-pending")).to_have_count(1)
    # Where the press stood across the scaled svg, as a fraction of each side.
    scaled = target.bounding_box()
    x, y = pressed(scaled, STROKE[0])
    x = (x - scaled["x"]) / scaled["width"]
    y = (y - scaled["y"]) / scaled["height"]
    with sending(page, "the drawing on the scaled SVG"):
        page.keyboard.press("ControlOrMeta+Enter")
    drawing = events_model.read_events(serve.page_dir)[-1]["drawing"]
    assert drawing["box"] == pytest.approx([180, 100], abs=0.02)
    assert drawing["strokes"][0][0] == pytest.approx([180 * x, 100 * y], abs=0.02)
    render_drawing.transform_to(target, "none")
    rendered(page)
    box = target.bounding_box()
    point = page.evaluate("""() => {
      const path = document.querySelector('.lf-drawing-posted path');
      const point = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
      return [point.x, point.y];
    }""")
    assert point == pytest.approx(
        [box["x"] + box["width"] * x, box["y"] + box["height"] * y], abs=0.02
    )


def test_drawing_ink_follows_pixels_inside_their_ancestor_viewport(browser, serve):
    """Panning a marked surface moves its ink, while its viewport cuts the paint.

    The complete surface remains the drawing's coordinate frame: clipping must
    not renormalize the mark to only the pixels currently visible. Completed
    draft ink uses the same clipping owner as posted ink; measuring it before
    sending keeps a second drawing thumbnail and moving thread card out of the
    pixel comparison.
    """
    page = open_page(browser, serve(CLIPPED_DRAWING_PAGE))
    target = page.locator("#pixels")
    draw_over(page, target, points=((0.2, 0.4), (0.4, 0.4), (0.7, 0.4)))
    mark = page.locator(".lf-drawing-pending")
    expect(mark).to_have_count(1)
    expect(page.locator(".lf-response-control")).to_be_focused()
    # The page says each pan, as a rearrangement inside an unchanged box does: Firefox's
    # anchor positioning leaves an anchor's transform out, so there the ink moves only
    # when Leaf measures again on that word.
    for pan in (-100, 180):
        render_drawing.transform_to(target, f"translateX({pan}px)")
        rendered(page)
        viewport = page.locator("#viewport").bounding_box()
        pixels = target.bounding_box()
        # The horizontal stroke's full band, including the hidden part of the
        # surface. Whole-page chrome can change independently between captures.
        left = min(viewport["x"], pixels["x"]) - 4
        top = pixels["y"] + pixels["height"] * 0.4 - 4
        clip = {
            "x": left,
            "y": top,
            "width": max(
                viewport["x"] + viewport["width"], pixels["x"] + pixels["width"]
            )
            + 4
            - left,
            "height": 8,
        }
        # Read painted pixels rather than the mark's deliberately uncut SVG box.
        shown = Image.open(
            BytesIO(page.screenshot(clip=clip, animations="disabled"))
        ).convert("RGB")
        mark.evaluate("el => { el.style.visibility = 'hidden'; }")
        bare = Image.open(
            BytesIO(page.screenshot(clip=clip, animations="disabled"))
        ).convert("RGB")
        mark.evaluate("el => { el.style.visibility = ''; }")
        difference = ImageChops.difference(shown, bare).getbbox()
        assert difference is not None, "the visible part of the stroke must remain"
        assert difference[0] + left >= viewport["x"] - 1
        assert difference[2] + left <= viewport["x"] + viewport["width"] + 1
        assert difference[1] + top >= viewport["y"] - 1
        assert difference[3] + top <= viewport["y"] + viewport["height"] + 1
        # Panning moves the full stroke's coordinates; clipping must not refit it.
        assert difference[0] + left == pytest.approx(
            max(viewport["x"], pixels["x"] + pixels["width"] * 0.2 - 1.5), abs=1
        )
        assert difference[2] + left == pytest.approx(
            min(
                viewport["x"] + viewport["width"],
                pixels["x"] + pixels["width"] * 0.7 + 1.5,
            ),
            abs=1,
        )


# Comment length and device are independent, so each length takes one device. In a
# 1000×700 window the card caps its height to keep its subject clear
# (comment-placement.ts, `clearHeight`), so its transcript is shorter than the draft's
# field was: there, keeping the draft's distance from the end differs from keeping its
# offset from the top.
@pytest.mark.parametrize(
    "long, touch, window",
    [
        (False, True, None),
        (True, False, None),
        (True, False, {"width": 1000, "height": 700}),
    ],
    ids=["short-touch", "scrolled-desktop", "scrolled-capped"],
)
def test_sent_drawing_keeps_its_reference_in_the_transcript_after_the_text(
    browser, serve, long, touch, window
):
    """The transcript carries the editor's place and holds its drawing reference."""
    size = {"viewport": window} if window else {}
    context = browser.new_context(has_touch=touch, is_mobile=touch, **size)
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Drawing feedback",
                '<h1>Review</h1><p id="target">Evidence to annotate.</p>',
            )
        ),
        context=context,
    )
    draw_over(page, page.locator("#target"))
    field = page.locator(".lf-response-control")
    write(
        field, "still a gap here!" if not long else "A line of drawing feedback.\n" * 60
    )
    rendered(page)
    # Where the field's first line of words stands: inside its padding, which the box
    # a field running to its frame's edges takes in (browser/AGENTS.md).
    before = field.evaluate(
        "node => ({fromEnd:node.scrollHeight - node.clientHeight - node.scrollTop, "
        "words:node.getBoundingClientRect().top"
        " + parseFloat(getComputedStyle(node).paddingTop)})"
    )
    with sending(page, "the drawing comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    rendered(page)
    body = card.locator(".lf-msg-body").first
    reading = body.evaluate("""body => {
      const reference = body.querySelector('.lf-drawing-reference').getBoundingClientRect();
      const text = body.querySelector('.lf-msg-text').getBoundingClientRect();
      return {height: body.clientHeight, extent: body.scrollHeight,
              textBottom: text.bottom, referenceTop: reference.top,
              referenceBottom: reference.bottom, bodyBottom:body.getBoundingClientRect().bottom};
    }""")
    assert reading["extent"] <= reading["height"] + 1, reading
    assert reading["referenceTop"] >= reading["textBottom"], reading
    assert reading["referenceBottom"] <= reading["bodyBottom"] + 1, reading
    text = body.locator(".lf-msg-text")
    if not long:
        words = text.evaluate(
            "node => { const range = document.createRange();"
            " range.selectNodeContents(node);"
            " return range.getClientRects()[0].top; }"
        )
        assert words == pytest.approx(before["words"], abs=1)
    transcript = card.locator(".lf-thread-transcript")
    assert (
        transcript.evaluate("node => node.scrollHeight > node.clientHeight + 1") == long
    )
    after = transcript.evaluate(
        "node => ({limit:node.scrollHeight - node.clientHeight,"
        " fromEnd:node.scrollHeight - node.clientHeight - node.scrollTop})"
    )
    # The sent transcript keeps how far the draft's words stood above their end
    # (margin-card.ts, `showArrival`), clamped to its own scroll range, whatever
    # height the card's placement gives it.
    assert after["fromEnd"] == pytest.approx(
        min(before["fromEnd"], after["limit"]), abs=1
    )
    if long:
        resized(page, 1280, 600)
        rendered(page)
        reference = body.locator(".lf-drawing-reference").bounding_box()
        viewport = card.locator(".lf-thread-transcript").bounding_box()
        assert reference["y"] >= viewport["y"] - 1
        assert reference["y"] + reference["height"] <= (
            viewport["y"] + viewport["height"] + 1
        )


def test_a_sent_drawing_keeps_its_pasted_photo_outside_the_text_viewport(
    browser, serve
):
    """The attachment remains visible and clickable beside a retained short comment."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Drawing with photo", '<h1>Review</h1><p id="target">Evidence.</p>'
            )
        ),
    )
    draw_over(page, page.locator("#target"))
    field = page.locator(".lf-response-control")
    pixels = BytesIO()
    Image.new("RGB", (640, 480), "teal").save(pixels, "PNG")
    paste_image(field, pixels.getvalue())
    write(field, "The photo shows the gap.")
    with sending(page, "the drawing and photo"):
        page.keyboard.press("ControlOrMeta+Enter")
    card = page.locator(".lf-margin-preview")
    rendered(page)
    text = card.locator(".lf-msg-text").first
    assert text.evaluate("node => node.scrollHeight <= node.clientHeight + 1")
    photo = card.get_by_role("button", name="View image", exact=True)
    wait_for(
        lambda: photo.evaluate("""node => {
          const box = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        }"""),
        bool,
        failure="The pasted photo's center remains clipped after the card reveals",
    )
    box = photo.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(page.get_by_role("dialog", name="Image viewer", exact=True)).to_be_visible()


def test_a_stroke_from_another_tab_leaves_a_picture_uploading(browser, serve, one_user):
    """Another tab adds a stroke to the comment while a picture pasted here uploads. The
    picture still joins the comment, and undo here takes back the picture alone."""
    url = serve(TARGETS_PAGE)
    page = open_page(browser, url, context=one_user)
    draw_over(page, page.locator("#prose"))
    ink = page.locator(".lf-drawing-pending path")
    expect(ink).to_have_count(1)
    held = []
    page.route("**/api/media", lambda route: held.append(route))
    box = page.locator(".lf-response-control")
    dispatch_paste(box, solid_png(40, 30, (255, 128, 64)))
    holding(page, held, 1, "the pasted picture")
    drawn = ink.get_attribute("d")

    other = open_page(browser, url, context=one_user)
    draw_over(
        other, other.locator("#prose"), points=((0.3, 0.3), (0.5, 0.7), (0.7, 0.3))
    )
    expect(ink).not_to_have_attribute("d", drawn)
    both = ink.get_attribute("d")
    held.pop().continue_()
    expect(box).not_to_have_attribute("aria-busy", "true")
    shelf = page.locator(".lf-compose-media img")
    expect(shelf).to_have_count(1)
    for _ in range(2):
        page.keyboard.press("ControlOrMeta+z")
        expect(shelf).to_have_count(0)
        expect(ink).to_have_attribute("d", both)


def test_drawing_strokes_keep_their_pixels_across_resize_addition_send_and_replay(
    browser, serve
):
    """Every stroke keeps its target-local pixels even when later strokes are drawn
    after a paragraph reflows, and sending, undoing and reloading use that same frame.
    """
    url = serve(TARGETS_PAGE)
    page = open_page(browser, url)
    prose = page.locator("#prose")
    wide = page.viewport_size
    added = ((0.3, 0.3), (0.5, 0.7), (0.7, 0.3))

    def local(box, point):
        """Where a stroke's `point` was pressed, from `box`'s corner."""
        x, y = pressed(box, point)
        return [x - box["x"], y - box["y"]]

    draw_over(page, prose)
    expect(page.locator(".lf-drawing-pending")).to_have_count(1)
    original_path = page.locator(".lf-drawing-pending path").get_attribute("d")
    drawn_at = prose.bounding_box()
    original_relation = mark_relation(page, ".lf-drawing-pending", "#prose")

    page.set_viewport_size({"width": 420, "height": wide["height"]})
    rendered(page)
    narrow = prose.bounding_box()
    assert narrow["width"] < 0.8 * drawn_at["width"]
    assert narrow["height"] > drawn_at["height"], "the paragraph must reflow"
    assert mark_relation(page, ".lf-drawing-pending", "#prose") == pytest.approx(
        original_relation, abs=0.02
    )
    stroke_over(page, prose, points=added)
    path = page.locator(".lf-drawing-pending path").get_attribute("d")
    assert mark_relation(page, ".lf-drawing-pending", "#prose")[2] == pytest.approx(
        max(local(drawn_at, STROKE[2])[0], local(narrow, added[2])[0])
        - min(local(drawn_at, STROKE[0])[0], local(narrow, added[0])[0]),
        abs=0.02,
    ), "a pending drawing wider than the viewport keeps its full width"
    assert path.startswith(original_path + " M"), (
        "adding ink cannot reframe earlier ink"
    )
    page.get_by_role("button", name="Undo last stroke").click()
    expect(page.locator(".lf-drawing-pending path")).to_have_attribute(
        "d", original_path
    )
    stroke_over(page, prose, points=added)
    with sending(page, "the resized drawing"):
        page.keyboard.press("ControlOrMeta+Enter")

    event = events_model.read_events(serve.page_dir)[-1]
    drawing = event["drawing"]
    first, second = drawing["strokes"]
    assert first[0] == pytest.approx(local(drawn_at, STROKE[0]), abs=0.02)
    assert second[0] == pytest.approx(local(narrow, added[0]), abs=0.02)
    posted = f'.lf-drawing-posted[data-lf-thread="{event["id"]}"]'
    expect(page.locator(posted)).to_have_count(1)
    relation = mark_relation(page, posted, "#prose")
    page.set_viewport_size(wide)
    rendered(page)
    assert mark_relation(page, posted, "#prose") == pytest.approx(relation, abs=0.02)
    page.reload()
    wait_until_ready(page)
    expect(page.locator(posted)).to_have_count(1)
    assert mark_relation(page, posted, "#prose") == pytest.approx(relation, abs=0.02)


def test_a_stroke_in_empty_space_belongs_to_the_nearest_element(browser, serve):
    """Whitespace is part of the drawable page plane. A stroke that starts over no
    addressable element belongs to the nearest one on screen, so its comment box opens
    beside the ink rather than in Threads, and the drawing persists, joins and undoes as
    any other."""
    page = open_page(browser, serve(TARGETS_PAGE))
    fig = page.locator("#fig")
    box = fig.bounding_box()
    point = page.evaluate(
        """([x, y]) => {
          const hit = document.elementFromPoint(x, y);
          return {
            x, y,
            tag: hit?.tagName ?? "",
            item: hit?.closest("main > *")?.id ?? "",
          };
        }""",
        [box["x"] + 40, box["y"] + box["height"] + 50],
    )
    assert point["tag"] in {"HTML", "BODY", "MAIN"}, point
    assert not point["item"], point
    scroll_width = page.evaluate("document.documentElement.scrollWidth")

    page.mouse.move(point["x"], point["y"])
    page.keyboard.press("w")
    assert (
        page.evaluate(
            "([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor",
            [point["x"], point["y"]],
        )
        == "crosshair"
    )
    page.mouse.down()
    page.mouse.move(point["x"] + 90, point["y"] - 30, steps=8)
    page.mouse.move(point["x"] + 150, point["y"] + 20, steps=8)
    page.mouse.up()

    pending = page.locator(".lf-drawing-pending path")
    expect(pending).to_have_count(1)
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile("."))

    page.reload(wait_until="load")
    wait_until_ready(page)
    expect(page.locator(".lf-drawing-mark")).to_have_count(1)
    # The reloaded page reopens the draft's box with the user in it, so `w` would be a
    # letter there; Escape puts the box away first. The new Draw mode session's stroke
    # then joins the kept drawing.
    expect(field).to_be_focused()
    page.keyboard.press("Escape")
    page.mouse.move(point["x"], point["y"])
    page.keyboard.press("w")
    page.mouse.down()
    page.mouse.move(point["x"] + 60, point["y"] + 30, steps=8)
    page.mouse.up()
    expect(pending).to_have_attribute("d", re.compile(r"^M[^M]*M[^M]*$"))
    page.mouse.move(point["x"], point["y"] - 20)
    page.mouse.down()
    page.mouse.move(point["x"] + 40, point["y"] + 40, steps=8)
    page.mouse.up()
    expect(pending).to_have_attribute("d", re.compile(r"^M[^M]*M[^M]*M[^M]*$"))
    page.get_by_role("button", name="Undo last stroke").click()
    expect(pending).to_have_attribute("d", re.compile(r"^M[^M]*M[^M]*$"))

    expect(field).to_have_js_property("value", "")
    with sending(page, "the drawing beside the figure"):
        page.locator(
            ".lf-anchored-comment-box-draft .lf-compose-field .lf-compose-submit"
        ).evaluate("button => button.click()")
    event = events_model.read_events(serve.page_dir)[-1]
    assert event["kind"] == "comment"
    assert event["anchor"] == {"element": "fig"}
    assert "text" not in event and "at" not in event["drawing"]
    assert len(event["drawing"]["strokes"]) == 2
    expect(
        page.locator(f'.lf-drawing-posted[data-lf-thread="{event["id"]}"]')
    ).to_have_count(1)
    assert page.evaluate("document.documentElement.scrollWidth") == scroll_width


def test_a_draw_press_uses_the_exact_target_under_its_start(browser, serve):
    """Neighbouring options use the target under the pointer when the stroke starts."""
    page = open_page(browser, serve(MAP_CHOICE_PAGE))
    trail = page.locator("#map-trail")
    trail.scroll_into_view_if_needed()
    box = trail.bounding_box()
    # The first whole pixel inside the trail's top edge: a gesture presses whole pixels
    # (`pressed`), and the pixel the edge falls in can be the seam's gap between options.
    point = (round(box["x"] + box["width"] * 0.5), math.ceil(box["y"]))
    target = page.evaluate(
        "([x, y]) => document.elementFromPoint(x, y)?.closest('lf-option')?.id",
        point,
    )
    assert target in {"map-street", "map-trail"}
    page.mouse.move(*point)
    page.keyboard.press("w")
    expect(page.locator("[data-lf-aimed]")).to_have_count(0)

    page.mouse.down()
    page.mouse.move(point[0] + 80, point[1], steps=8)
    page.mouse.up()
    write(page.locator(".lf-response-control"), "The seam I pointed at.")
    with sending(page, "the seam drawing"):
        page.keyboard.press("ControlOrMeta+Enter")

    event = events_model.read_events(serve.page_dir)[-1]
    assert event["anchor"] == {"element": target}
    assert page.locator("#map-street").get_attribute("selected") is None
    assert page.locator("#map-trail").get_attribute("selected") is None


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_hiding_the_annotations_hides_sent_ink_and_no_other(request, serve, engine):
    """A sent drawing is an annotation, so it goes and comes back with the rest, a reload
    between included. The ink of a drawing being made still shows."""
    page = open_page(request.getfixturevalue(engine), serve(TARGETS_PAGE))
    draw_over(page, page.locator("#prose"))
    with sending(page, "the drawing"):
        page.keyboard.press("ControlOrMeta+Enter")
    posted = page.locator(".lf-drawing-posted")
    expect(posted).to_have_count(1)
    page.keyboard.press("Escape")

    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+h")
    expect(posted).to_have_count(0)
    page.reload()
    wait_until_ready(page)
    expect(page.locator(".lf-chrome")).to_have_attribute(
        "data-lf-annotations-hidden", ""
    )
    expect(posted).to_have_count(0)

    draw_over(page, page.locator("#prose"))
    expect(page.locator(".lf-drawing-pending")).to_be_visible()
    expect(posted).to_have_count(0)
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+h")
    expect(posted).to_have_count(1)
