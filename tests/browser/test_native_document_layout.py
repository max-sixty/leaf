"""Document geometry the Layouts give natively, complete before runtime modules
activate."""

import sys

import pytest
from in_page import native_document_layout
from playwright.sync_api import expect
from render_cases_layout import SHOT_SRC, SHOTS
from render_harness import (
    displayed,
    leaf_page,
    open_page,
    page_path,
    rendered,
    resized,
    root_overflow,
    scroll_settled,
    wait_until_ready,
)

from browser.margin import _comment_on
from leaf.records import page_data as page_data_model
from leaf.source import render_probes as render_probes_model

DOCUMENT = """
<h1>Review</h1>
<section id="evidence">
  <h2>Evidence</h2>
  <p id="prose">The passage keeps its reading measure.</p>
  <lf-worktree-diffs id="wide"><lf-worktree id="tree" label="Changes" path="/work/leaf"
    status="clean" files="0" additions="0" deletions="0" open>
    <p>Readable before JavaScript.</p>
  </lf-worktree></lf-worktree-diffs>
</section>
<p id="after">The next paragraph keeps its place.</p>
"""


def test_the_native_column_is_placed_before_widget_activation(browser, serve):
    """The column Layout places its prose and a wide block before any widget module
    loads, and activation moves none of them. A widget's drawn height is its own and
    may differ from its fallback's, so only the Layout's placement is compared: each
    box's edges across, and the tops above the widget."""
    source = leaf_page("native startup", DOCUMENT)
    url = serve(source)
    # Every widget module is held, `lf-worktree.js` as well as the collection's, so
    # the first reading is of the authored fallback and never of a member drawn early.
    modules = "**/widgets/*.js"
    for width in (1600, 720):
        page = browser.new_page(viewport={"width": width, "height": 900})
        held = []
        page.route(modules, lambda route, _request, held=held: held.append(route))
        page.goto(url, wait_until="commit")
        page.locator("#prose").wait_for(state="visible")
        page.locator("#after").wait_for(state="attached")
        displayed(page)
        read = """() => Object.fromEntries(['prose','wide','after']
          .map(id => {
            const box = document.getElementById(id).getBoundingClientRect();
            return [id, {left: box.left, width: box.width,
              ...(id === 'after' ? {} : {top: box.top})}];
          }))"""
        before = page.evaluate(read)
        assert page.locator("#tree > p").count() == 1, "the worktree drew early"
        assert before["prose"]["width"] == min(720, width - 48)
        assert (before["wide"]["width"] > before["prose"]["width"]) == (width == 1600)
        for route in held:
            route.continue_()
        page.unroute(modules)
        wait_until_ready(page)
        assert page.locator("#tree > p").count() == 0, "the worktree never drew"
        assert page.evaluate(read) == before


def test_a_questions_words_keep_the_column_beside_a_wider_block(browser, serve):
    """A question's section draws no box of its own around its blocks, so they stand
    in the page's flow: its words and its options keep the prose's edge, and a block
    declaring more room takes it. A div keeps what it holds in the column, inside a
    question or round it. A section in an open disclosure stands in the page's flow
    as well, so a comment on its heading stands by its words."""
    options = (
        '<lf-options id="{id}-options">'
        '<lf-option id="{id}-yes">Yes</lf-option></lf-options>'
    )
    question = (
        '<lf-group id="{id}" label="Ship it?"><h2 id="{id}-head">Ship it?</h2>'
        '<p id="{id}-premise">Because it fits.</p>{held}' + options + "</lf-group>"
    )
    evidence = '<div id="{id}-evidence" data-width="available">Evidence.</div>'
    source = leaf_page(
        "Questions in the flow",
        '<h1>Questions in the flow</h1><p id="prose">Prose sets the column.</p>'
        "<section>"
        + question.format(id="plain", held="")
        + question.format(id="holds", held=evidence.format(id="holds"))
        + question.format(
            id="wrapped",
            held="<div>" + evidence.format(id="wrapped") + "</div>",
        )
        + "</section><div>"
        + question.format(id="kept", held=evidence.format(id="kept"))
        + "</div>"
        + '<details open><summary>More</summary><section id="disclosed">'
        + '<h2 id="disclosed-head">Held in a disclosure</h2>'
        + evidence.format(id="disclosed")
        + "</section></details>",
    )
    page = open_page(browser, serve(source, events=[_comment_on("disclosed-head")]))
    resized(page, 1728, 900)
    boxes = page.evaluate("""() => Object.fromEntries(
      [...document.querySelectorAll('[id]')].filter(el => el.closest('main'))
        .map(el => {
          const box = el.getBoundingClientRect();
          return [el.id, [Math.round(box.left), Math.round(box.right)]];
        }))""")
    column = boxes["prose"]
    assert column == [384, 1104]
    for question_id in ("plain", "holds", "wrapped", "kept"):
        for part in ("head", "premise", "options"):
            assert boxes[f"{question_id}-{part}"] == column, (question_id, part, boxes)
    assert boxes["plain"] == column, boxes
    # The block takes the room and the question's box, which its marks stand on, holds it.
    assert boxes["holds-evidence"][0] < 100 and boxes["holds-evidence"][1] > 1628, boxes
    assert boxes["holds"] == boxes["holds-evidence"], boxes
    # A div keeps what it holds, as it does outside a question, and the question's box
    # keeps to the column with it.
    for question_id in ("wrapped", "kept"):
        assert boxes[f"{question_id}-evidence"] == boxes[question_id] == column, boxes
    # What the question asks stands by its words, not at the edge of the evidence.
    marker = page.locator("[data-lf-margin-for='holds']")
    expect(marker).to_have_attribute("data-lf-place", "rail")
    assert marker.bounding_box()["x"] < column[1] + 100
    assert boxes["disclosed-evidence"][1] > 1628, boxes
    expect(page.locator("[data-lf-margin-for='disclosed-head']")).to_have_attribute(
        "data-lf-place", "rail"
    )


@pytest.mark.parametrize("direction", ["ltr", "rtl"])
def test_a_flow_written_the_other_way_stays_in_the_column(browser, serve, direction):
    """A question or section written in the opposite direction from an asymmetric
    reading column keeps its blocks at the prose measure rather than breaking out
    across mismatched margins, while the page's own LTR or RTL blocks still reach the
    full room with zero sideways overflow."""
    other = "rtl" if direction == "ltr" else "ltr"
    options = '<lf-options id="{id}-o"><lf-option id="{id}-y">Yes</lf-option>'
    question = (
        f'<lf-group id="{{id}}" dir="{other}" label="Ship it?">'
        '<h3 id="{id}-h">Ship it?</h3>'
        '<div id="{id}-block" data-width="{width}">Evidence.</div>'
        + options
        + "</lf-options></lf-group>"
    )
    source = leaf_page(
        "Flows written the other way",
        '<h1>Flows written the other way</h1><p id="prose">Prose sets the column.</p>'
        '<div id="room" data-width="available">Room.</div>'
        + question.format(id="reaches", width="available")
        + question.format(id="widens", width="wide")
        + f'<section dir="{other}">'
        '<div id="section-block" data-width="available">Evidence.</div></section>',
    ).replace('<html lang="en">', f'<html lang="en" dir="{direction}">', 1)
    page = open_page(browser, serve(source))
    resized(page, 1726, 900)
    boxes = page.evaluate("""() => Object.fromEntries(
      [...document.querySelectorAll('main [id]')].map(el => {
        const box = el.getBoundingClientRect();
        return [el.id, [Math.round(box.left), Math.round(box.right)]];
      }))""")
    prose, room = boxes["prose"], boxes["room"]
    assert room != prose and 0 <= room[0] and room[1] <= 1726, boxes
    for held in (
        "reaches-block",
        "reaches",
        "widens-block",
        "widens",
        "section-block",
        "reaches-h",
        "widens-h",
    ):
        assert boxes[held] == prose, (held, boxes)
    assert (
        page.evaluate(
            "() => document.documentElement.scrollWidth - document.documentElement.clientWidth"
        )
        == 0
    )


def test_a_block_in_a_workspace_question_fills_its_region(browser, serve):
    """A workspace caps prose, a prose diff's frame and stacked options at the reading
    measure while ignoring `data-width` so wide blocks and across options fill their
    region; text in its header keeps no measure, and `lf-toc` stays inline rather than
    taking a column gutter spine."""
    source = leaf_page(
        "Question in a workspace",
        """<header><h1>Question in a workspace</h1>
          <p id="head-bar" style="white-space: nowrap">"""
        + ("status-token " * 14)
        + """</p></header>
        <div id="region"><lf-toc id="ws-toc"></lf-toc>
          <lf-group id="asked" label="Ship it?"><h2 id="asked-h">Ship it?</h2>
          <p id="prose">Prose inside a wide workspace region stays within the reading measure.</p>
          <div id="wide-evidence" data-width="wide">Evidence.</div>
          <lf-prose-diff id="prose-diff" before="draft-before" after="draft-after"></lf-prose-diff>
          <lf-options id="choice"><lf-option id="yes">Yes</lf-option></lf-options>
          <lf-options id="choice-across" across>
            <lf-option id="a">Option A</lf-option>
            <lf-option id="b">Option B</lf-option>
          </lf-options>
        </lf-group></div>""",
        layout="workspace",
    )
    url = serve(source)
    for name, text in [
        ("draft-before", "Ship it.\n"),
        ("draft-after", "Ship it now.\n"),
    ]:
        page_data_model.cmd_data_set(
            serve.page_dir, name, {"name": "notes.md", "text": text}
        )
    page = open_page(browser, url)
    resized(page, 1728, 900)
    readings = page.evaluate(
        """() => ({
          width: document.getElementById("region").getBoundingClientRect().width,
          measure: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--lf-col")),
          tocPosition: getComputedStyle(document.getElementById("ws-toc")).position,
        })"""
    )
    width, measure = readings["width"], readings["measure"]
    assert readings["tocPosition"] != "fixed", readings
    for block in ("asked", "wide-evidence", "choice-across"):
        box = page.locator(f"#{block}").bounding_box()
        assert box["width"] == pytest.approx(width, abs=1), block
    for capped in ("prose", "prose-diff", "choice"):
        box = page.locator(f"#{capped}").bounding_box()
        assert box["width"] == pytest.approx(measure, abs=1), capped
    assert page.locator("#head-bar").bounding_box()["width"] > measure


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_framed_image_keeps_its_height_as_it_loads(request, serve, engine):
    src = SHOT_SRC["before"]
    image = f'<img src="{src}" loading="lazy" width="600" height="300" alt="Wide">'
    source = leaf_page(
        "Loading",
        f"""<h1>Loading</h1><div id="room" style="width: 320px">
<p>{image}</p><table><tr><td>{image}</td><td>Beside it</td></tr></table>
<span style="display: inline-block">{image}</span></div>""",
        head="<style>#room img { border: 2px solid; padding: 12px; }</style>",
    )
    context = request.getfixturevalue(engine).new_context()
    held = []
    context.route(f"**{src}", lambda route: held.append(route))
    page = open_page(
        context.browser, serve(source, media={src: SHOTS["before"]}), context=context
    )

    def sizes():
        return page.evaluate("""() => [...document.querySelectorAll("#room img")].map(
          (image) => [image.offsetWidth, image.offsetHeight, image.naturalWidth])""")

    before = sizes()
    assert all(0 < width <= 348 and not natural for width, _, natural in before), before
    for route in held:
        route.continue_()
    page.wait_for_function("""() =>
      [...document.querySelectorAll("#room img")].every((image) => image.naturalWidth)""")
    assert [size[:2] for size in sizes()] == [size[:2] for size in before]


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_lazy_image_far_down_the_page_waits_for_the_reader(request, serve, engine):
    """The page draws every image in one task, so once the near one has arrived a far
    one that was asked for with it would have been asked for too."""
    near, far = SHOT_SRC["before"], SHOT_SRC["after"]
    source = leaf_page(
        "Pictures",
        f"""<h1>Pictures</h1><p><img id="near" src="{near}" alt="Near"></p>
<div style="height: 20000px"></div>
<p><img id="far" src="{far}" loading="lazy" alt="Far"></p>""",
    )
    context = request.getfixturevalue(engine).new_context()
    asked = []
    context.on("request", lambda sent: asked.append(page_path(sent.url)))
    page = open_page(
        context.browser,
        serve(source, media={near: SHOTS["before"], far: SHOTS["after"]}),
        context=context,
    )
    drawn = "id => document.getElementById(id).naturalWidth > 0"
    page.wait_for_function(drawn, arg="near")
    assert near in asked and far not in asked
    page.locator("#far").scroll_into_view_if_needed()
    page.wait_for_function(drawn, arg="far")


def test_media_keeps_its_written_size_until_a_theme_fits_it(browser, serve):
    """A page with no theme draws a picture at the width and height its author wrote, as
    HTML does. A theme fits each picture to its container, as Leaf's own drawing idiom
    and an option's card do on either page."""
    picture = (
        "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' "
        "width='300' height='100'/%3E"
    )
    source = leaf_page(
        "Sizes",
        f"""<h1>Sizes</h1><div style="width: 800px">
        <svg id="full" width="100%" height="400" viewBox="0 0 100 100"></svg>
        <svg id="wide" width="1000" height="50" viewBox="0 0 1000 50"></svg>
        <img id="square" width="200" height="200" src="{picture}" alt="Square" />
        <svg id="drawing" class="lf-drawing" width="1000" viewBox="0 0 1000 50"></svg>
        </div><lf-group id="pick"><h2>Which?</h2><lf-options id="screens" across>
        <lf-option id="one"><h3>One</h3><svg id="screen" width="1400" height="300"
          viewBox="0 0 1400 300"></svg></lf-option>
        <lf-option id="two"><h3>Two</h3></lf-option></lf-options></lf-group>""",
        layout=None,
    )
    for packages, sizes in (
        ((), {"full": [800, 400], "wide": [1000, 50], "square": [200, 200]}),
        (("ui",), {"full": [800, 800], "wide": [800, 40], "square": [200, 67]}),
    ):
        page = open_page(browser, serve(source, packages=packages, reading=False))
        for name, size in sizes.items():
            box = page.locator(f"#{name}").bounding_box()
            assert box and [round(box["width"]), round(box["height"])] == size, name
        card, screen = (page.locator(at).bounding_box() for at in ("#one", "#screen"))
        assert card and screen
        assert screen["x"] + screen["width"] <= card["x"] + card["width"]
        drawing = page.locator("#drawing").bounding_box()
        assert drawing and [drawing["width"], drawing["height"]] == [800, 40]


def test_lf_scroll_uncaps_direct_media_but_keeps_table_images_fitted(browser, serve):
    """`.lf-scroll` lets direct-child media keep its drawn width and scroll sideways,
    while images nested inside a scrolling table keep `max-width: 100%` and fit their
    columns."""
    img_uri = (
        "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' "
        "width='1200' height='900'%3E%3Crect width='1200' height='900'/%3E%3C/svg%3E"
    )
    source = leaf_page(
        "Scroll media scoping",
        f"""<h1>Scroll media</h1>
        <div id="direct" class="lf-scroll">
          <svg id="wide-svg" width="1600" height="80" role="img" aria-label="Wide timeline"></svg>
        </div>
        <div id="table-scroll" class="lf-scroll">
          <table><tbody><tr>
            <td><img id="cell-before" src="{img_uri}" alt="Before" /></td>
            <td><img id="cell-after" src="{img_uri}" alt="After" /></td>
          </tr></tbody></table>
        </div>""",
    )
    page = open_page(browser, serve(source, packages=("ui",), reading=False))
    resized(page, 1280, 900)
    readings = page.evaluate(
        """() => {
          const direct = document.getElementById("direct");
          const tableScroll = document.getElementById("table-scroll");
          return {
            directScrollW: direct.scrollWidth,
            directClientW: direct.clientWidth,
            svgW: Math.round(document.getElementById("wide-svg").getBoundingClientRect().width),
            tableScrollW: tableScroll.scrollWidth,
            tableClientW: tableScroll.clientWidth,
            imgW: Math.round(document.getElementById("cell-before").getBoundingClientRect().width),
          };
        }"""
    )
    assert readings["svgW"] == 1600, readings
    assert readings["directScrollW"] > readings["directClientW"], readings
    assert readings["tableScrollW"] <= readings["tableClientW"] + 1, readings
    assert readings["imgW"] < readings["tableClientW"] / 2, readings


@pytest.mark.parametrize("direction", ["ltr", "rtl"])
def test_annotations_read_the_native_prose_track_with_authored_geometry(
    browser, serve, direction
):
    source = leaf_page(
        "authored tracks",
        '<h1>Reading</h1><p id="prose">A paragraph on the prose track.</p>',
        head=f"""<style>main {{direction:{direction};width:1000px;max-width:100%;
          box-sizing:border-box;padding-inline:43px;--lf-col:34rem;
          transform:scale(.85);transform-origin:top left}}</style>""",
    )
    page = open_page(browser, serve(source))
    reading = native_document_layout.prose_track(page.locator("#prose"))
    assert reading["computed"]["left"] == pytest.approx(
        reading["actual"]["left"], abs=0.5
    )
    assert reading["computed"]["right"] == pytest.approx(
        reading["actual"]["right"], abs=0.5
    )


def test_column_centres_its_wide_band_with_start_floor_and_isolates_nested_and_print(
    browser, serve
):
    """On screen, a page `layout-column` centres its 960px wide band with a 56px start
    margin floor once the shell exceeds the prose measure, clamping to 0px below it.
    Nested `.layout-column` boxes and print keep `margin-inline: auto` and zero room."""
    source = leaf_page(
        "Wide band spine",
        '<h1>Spine</h1><p id="prose">Prose at 720px.</p>'
        '<div id="wide" data-width="wide">Wide band.</div>'
        '<div id="wrap" data-width="available"><div id="nested" class="layout-column">'
        '<p id="nested-prose">Nested column.</p>'
        '<div id="nested-wide" data-width="wide">Nested wide.</div></div></div>',
    )
    page = open_page(browser, serve(source))
    read = """() => {
      const box = (sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) };
      };
      return {
        prose: box('#prose'),
        wide: box('#wide'),
        wrap: box('#wrap'),
        nestedProse: box('#nested-prose'),
        nestedWide: box('#nested-wide'),
        panel: box('.lf-floating-panel'),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    }"""
    # Narrow viewport (< 768px): non-negative start room, zero overflow.
    resized(page, 600, 900)
    at = page.evaluate(read)
    assert at["prose"]["left"] == 24 and at["overflow"] == 0, at
    # Mid-width (964px): 56px start-margin floor (prose at 80..800), wide grows rightward to right gutter (940).
    resized(page, 964, 900)
    at = page.evaluate(read)
    assert at["prose"] == {"left": 80, "right": 800, "width": 720}, at
    assert at["wide"] == {"left": 80, "right": 940, "width": 860}, at
    # Desktop (1728px): 960px wide band centred symmetrically; prose starts flush with wide band.
    resized(page, 1728, 900)
    at = page.evaluate(read)
    assert at["prose"] == {"left": 384, "right": 1104, "width": 720}, at
    assert at["wide"] == {"left": 384, "right": 1344, "width": 960}, at
    assert at["wide"]["left"] == 1728 - at["wide"]["right"], at
    assert at["overflow"] == 0, at
    # Nested `.layout-column` stays centred in its wrapper, gives no breakout room, and
    # does not claim the `--lf-column` anchor from `main`.
    assert at["nestedProse"]["left"] - at["wrap"]["left"] == (
        at["wrap"]["right"] - at["nestedProse"]["right"]
    ), at
    assert at["nestedWide"] == at["nestedProse"], at
    panel_centre = (at["panel"]["left"] + at["panel"]["right"]) / 2
    prose_centre = (at["prose"]["left"] + at["prose"]["right"]) / 2
    assert panel_centre == pytest.approx(prose_centre, abs=1), at
    # Print media centres `main` symmetrically and drops breakout room.
    page.emulate_media(media="print")
    printed = page.evaluate(read)
    assert printed["prose"]["left"] == 1728 - printed["prose"]["right"], printed
    assert printed["wide"] == printed["prose"], printed


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_box_hidden_until_found_takes_no_room_until_opened(request, serve, engine):
    """An author's box that is `hidden="until-found"` takes no more room than a plain
    `hidden` one, whatever size, border and spacing the page gives it. A link into it, a
    link to its words and paper each bring it back as the page drew it."""
    browser = request.getfixturevalue(engine)
    listed = '<div class="list" id="{}"><p>One.</p><div class="card" {}</div><p>Two.</p></div>'
    folded = 'id="folded" hidden="until-found"><p id="inside">A quokka.</p>'
    url = serve(
        leaf_page(
            "Folded",
            '<h1>Report</h1><p><a href="#inside">Box</a> <a href="#:~:text=quokka">Words'
            f"</a></p>{listed.format('until-found', folded)}"
            f"{listed.format('plain', 'hidden>')}<p id='end'>End.</p>",
            head="<style>p { margin: 0; } #end { margin-block: 2000px; } .card { display: grid;"
            " box-sizing: content-box; block-size: 240px; min-block-size: 170px;"
            " margin: 30px; padding: 16px; border: 4px solid; }</style>",
        )
    )

    def height(page, id):
        return page.locator(f"#{id}").evaluate("el => el.offsetHeight")

    page = open_page(browser, url)
    assert height(page, "until-found") == height(page, "plain")
    page.emulate_media(media="print")
    assert height(page, "folded") == 280
    for link in ("Box", "Words"):
        page = open_page(browser, url)
        page.get_by_role("link", name=link).click()
        expect(page.locator("#folded")).to_be_visible()
        assert height(page, "folded") == 280


@pytest.mark.parametrize(
    "engine",
    [
        "browser",
        "firefox_browser",
        pytest.param(
            "webkit_browser",
            marks=pytest.mark.xfail(
                sys.platform == "darwin",
                strict=True,
                reason="browser/browser-support.md, 'An anchored box ends scroll"
                " anchoring in WebKit'",
            ),
        ),
    ],
)
@pytest.mark.parametrize("hidden", ["", "until-found"])
def test_hiding_a_box_above_the_reader_leaves_what_they_read_in_place(
    request, serve, engine, hidden
):
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Hidden above",
                '<h1>Report</h1><div id="box"><p>A quokka.</p></div><p id="end">End.</p>',
                head="<style>#box { block-size: 240px; }"
                " #end { margin-block: 2000px; }</style>",
            )
        ),
    )
    end = page.locator("#end")
    end.scroll_into_view_if_needed()
    scroll_settled(page)
    rendered(page)
    read = end.bounding_box()
    page.locator("#box").evaluate(
        "(el, hidden) => el.setAttribute('hidden', hidden)", hidden
    )
    rendered(page)
    assert end.bounding_box() == read


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_overflow_a_page_sets_on_its_body_goes_to_the_window(request, serve, engine):
    """A page's `body { overflow }` reaches the window, as it does in a plain file: its
    sticky header stays, its scroll listeners hear the scroll, a reload keeps the place,
    the reading keys still move the page after a click in it, and its own modal's lock
    on `body` holds the page still. A body as tall as the window is the hard case, since
    its box ends where the words on screen begin."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Body overflow",
                '<header id="top">Header</header>'
                + "".join(f"<p>Paragraph {i} of the text.</p>" for i in range(80)),
                layout=None,
                head="""<style>
                  html, body { height: 100%; } body { margin: 0; overflow-x: hidden; }
                  body.modal-open { overflow: hidden; }
                  #top { position: sticky; top: 0; }</style>
                <script>addEventListener("scroll", () => { window.heard = true; });
                  addEventListener("wheel", () => { window.wheeled = true; });</script>""",
            )
        ),
    )
    page.mouse.move(300, 300)
    page.mouse.wheel(0, 400)
    page.wait_for_function("() => scrollY >= 300 && window.heard")
    scroll_settled(page)
    assert (
        page.evaluate(
            "() => document.getElementById('top').getBoundingClientRect().top"
        )
        == 0
    )
    page.mouse.click(300, 300)
    before = page.evaluate("() => scrollY")
    page.keyboard.press("d")
    page.wait_for_function("(before) => scrollY > before + 100", arg=before)
    scroll_settled(page)

    left = page.evaluate("() => scrollY")
    page.reload()
    wait_until_ready(page)
    assert page.evaluate("() => scrollY") == pytest.approx(left, abs=2)

    page.evaluate(
        "() => { document.body.className = 'modal-open'; window.wheeled = false; }"
    )
    page.mouse.wheel(0, 400)
    page.wait_for_function("() => window.wheeled")
    rendered(page)
    assert page.evaluate("() => scrollY") == pytest.approx(left, abs=2)


def test_the_check_reports_no_sideways_scroll_where_the_page_hides_it(browser, serve):
    """A `body { overflow-x: hidden }` hides what runs past the window, so the render
    check says nothing of a page that scrolls sideways and names the words cut off;
    without it, the user can scroll to them."""
    wide = '<div style="width: 3000px; text-align: right">Wide</div>'
    for head, past in (
        ("", True),
        ("<style>body { overflow-x: hidden; }</style>", False),
    ):
        page = open_page(
            browser, serve(leaf_page("Wide", wide, layout=None, head=head))
        )
        assert (root_overflow(page) > 0) == past
        boxes = render_probes_model.evaluate_probe(page, "misplacedBoxes")
        assert ("clipped-out" in {box["code"] for box in boxes}) != past
