"""Where the reader's view stays when a revision, news or a repaint changes the page:
lines, landmarks, active regions, panes and bounded scrollports."""

import hashlib
import json
import re
import time

import pytest
from in_page import landing, projection_reading_position
from interact_support import WIDGET_FIXTURES, add_test_widget
from playwright.sync_api import expect
from render_cases_interaction import (
    BOXLESS_SECTION_PAGE,
    KEPT_SECTION_PAGE,
    LIVE_READING,
    LIVE_V1,
    LIVE_V2,
    WRAP_TOP,
    live_url,
)
from render_cases_layout import solid_png
from render_harness import (
    EXAMPLE_PACKAGES,
    held_frames,
    hold_routes,
    holding,
    leaf_page,
    open_page,
    pane_scroll_behavior,
    panel_menu,
    panel_settled,
    panel_view,
    regions_side_by_side,
    resized,
    scroll_settled,
    stamp_page,
    told,
    wait_for_revision,
)

from leaf.source.file_bindings import bind_file
from leaf.source.render_probes import SERVED_TIMEOUT_MS, rendered, wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize(
    "where",
    [
        pytest.param("above", marks=pytest.mark.watch_shifts),
        # Unwatched: the revision rewrites the words of the text node the reader reads,
        # and the watch compares that node's lines by their order, so every line below
        # the rewrite reads as moved, though each holds other words than it did.
        "inside",
        pytest.param("figure", marks=pytest.mark.watch_shifts),
    ],
)
def test_live_revision_keeps_the_visible_semantic_reading(browser, serve, where):
    """A content revision keeps the reader on the same passage.

    Native scroll anchoring is disabled by this page's layout, so it cannot conceal
    a broken semantic carry when five paragraphs arrive above the reader. Where the
    reader stands partway into a long paragraph, its start above the window, and the
    revision also lengthens words of it above their line, the line they read stays
    where it was, not the paragraph's opening line. Where a figure taller than the
    window fills it, with no words on screen, the part of the figure at the edge stays
    there, not the old scroll offset, which now names the arriving paragraphs.
    """
    anchoring = "<style>html { overflow-anchor: none; }</style>"
    first = LIVE_V1.replace(
        "</head>",
        anchoring + "</head>",
    )
    second = LIVE_V2.replace("</head>", anchoring + "</head>")
    if where == "inside":
        words = " ".join(f"w{n:04d}" for n in range(1, 500))
        first = first.replace(LIVE_READING, words)
        second = second.replace(LIVE_READING, words).replace(
            " w0005 ", " " + "a longer phrase standing where one word stood " * 6
        )
    if where == "figure":
        figure = (
            '<svg id="live-reading" viewBox="0 0 100 300"'
            ' style="display:block;width:100%;height:auto">'
            + "".join(
                f'<rect x="0" y="{n * 10}" width="100" height="10"'
                f' fill="hsl({n * 12} 60% 60%)"/>'
                for n in range(30)
            )
            + "</svg>"
        )
        paragraph = f'<p id="live-reading">{LIVE_READING}</p>'
        first = first.replace(paragraph, figure)
        second = second.replace(paragraph, figure)
    page = open_page(browser, live_url(serve(first)))
    resized(page, 1200, 900)
    reading = page.locator("#live-reading")
    reading.scroll_into_view_if_needed()
    page.evaluate(
        """(where) => {
          const box = document.getElementById('live-reading').getBoundingClientRect();
          document.scrollingElement.scrollBy({
            top: box.top - {above: 140, inside: -300, figure: -0.4 * box.height}[where],
            behavior: 'instant'
          });
        }""",
        where,
    )
    scroll_settled(page)
    expect(reading).to_be_in_viewport()
    # The first word at or below the landing band, and where it stands; in a figure,
    # how far through its height the band cuts it.
    word_at_band = """([word, band]) => {
      const reading = document.getElementById('live-reading');
      if (reading.localName === 'svg') {
        const box = reading.getBoundingClientRect();
        return {top: (band - box.top) / box.height};
      }
      const text = reading.firstChild;
      const range = document.createRange();
      for (const match of text.data.matchAll(/\\S+/g)) {
        if (word && match[0] !== word) continue;
        range.setStart(text, match.index);
        range.setEnd(text, match.index + match[0].length);
        const rect = range.getClientRects()[0];
        if (word || (rect.top + rect.bottom) / 2 >= band)
          return {word: match[0], top: rect.top};
      }
    }"""
    before = page.evaluate(word_at_band, [None, landing.band(page)["top"]])
    # The revision lands once the resize's rendering has ended, so it reads as news.
    rendered(page)
    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("Live second")
    expect(page.locator("#live-new-4")).to_contain_text("New finding 4")
    rendered(page)
    after = page.evaluate(word_at_band, [before.get("word"), landing.band(page)["top"]])
    assert after["top"] == pytest.approx(
        before["top"], abs=0.01 if where == "figure" else 4
    ), (before, after)


def test_a_revision_keeps_the_paragraph_under_a_focused_stuck_tab(browser, serve):
    """A stuck tab strip rides over every paragraph, so it names none of them.

    The reader focused a tab and scrolled the page with no other input, so focus is
    still their last word on where they are. The strip stays in view, stuck over the
    panel's paragraphs, and a revision adding paragraphs above keeps that paragraph
    where it stood rather than the strip, which stays in view by itself.
    """

    def source(added):
        paragraphs = "".join(
            f'<p id="{name}">{name}, long enough to stand as a landmark of its own.</p>'
            for name in [f"added-{n}" for n in range(added)]
            + [f"passage-{n}" for n in range(80)]
        )
        return leaf_page(
            f"Stuck tab {added}",
            "<style>html { overflow-anchor: none; }</style>"
            f'<lf-tabs id="views" flow="page"><lf-tab id="first" label="First view">{paragraphs}'
            '</lf-tab><lf-tab id="second" label="Second view"><p>Other.</p></lf-tab>'
            "</lf-tabs>",
        )

    page = open_page(browser, live_url(serve(source(0))))
    resized(page, 1200, 700)
    tab = page.get_by_role("tab", name="First view")
    tab.focus()
    rendered(page)
    page.evaluate("document.scrollingElement.scrollTop = 2500")
    scroll_settled(page)
    rendered(page)
    expect(tab).to_be_focused()
    stuck = projection_reading_position.stuck_in(tab)
    assert stuck["box"] is not None and stuck["seen"], (
        "the tab strip did not stick over the panel"
    )
    landmark = page.evaluate("""() => [...document.querySelectorAll('#first p')].find(
        p => p.getBoundingClientRect().top >= 200).id""")
    reading = page.locator(f"#{landmark}")
    before = reading.evaluate("node => node.getBoundingClientRect().top")
    (serve.page_dir / "index.html").write_text(source(5))
    told(page)
    expect(page).to_have_title("Stuck tab 5")
    rendered(page)
    after = reading.evaluate("node => node.getBoundingClientRect().top")
    assert after == pytest.approx(before, abs=4), (before, after)


def test_a_box_fixed_in_the_window_rides_every_scroll_and_an_anchored_one_does_not(
    browser, serve
):
    """A box fixed in the window stands over whatever
    the page scrolls to, so it names no place in it, as a stuck sticky box doesn't. A
    fixed box anchored to the page's words, as the inline thread card is, moves with
    them, so a reply focused in it still marks where the reader is, as does a fixed
    box a transformed box holds."""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Fixed boxes",
                    '<p id="words">Words a card stands beside.</p>'
                    + "".join(f"<p>Paragraph {n}.</p>" for n in range(80))
                    + '<div id="column" style="position: fixed; top: 0">'
                    "<button>In the column</button></div>"
                    '<div id="card" style="position: fixed; position-anchor: --words;'
                    ' top: anchor(bottom); left: anchor(left)">'
                    "<button>In the card</button></div>"
                    '<div style="transform: translateX(0)">'
                    '<div id="held" style="position: fixed; top: 0">'
                    "<button>Held</button></div></div>"
                    "<style>#words { anchor-name: --words; }</style>",
                )
            )
        ),
    )
    page.evaluate("document.scrollingElement.scrollTop = 0")
    rendered(page)
    assert [
        projection_reading_position.stuck_in(page.locator(f"#{box} button"))["box"]
        for box in ("column", "card", "held")
    ] == ["column", None, None]


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_revision_after_revision_keeps_the_reader_on_the_same_line(
    engine, request, serve
):
    """An agent adds a paragraph above the reader in each of several revisions.

    Each restore lands the reader's line within the pixel the engine rounds a scroll
    offset to, and the next revision's reading starts from where the restore aimed
    rather than where it landed: read from where it landed, each rounding would add
    to the last, and the line would creep down the screen revision by revision.
    """
    browser = request.getfixturevalue(engine)

    def source(added):
        paragraphs = "".join(
            f'<p id="{name}">{name}, long enough to stand as a landmark of its own.</p>'
            for name in [f"added-{n}" for n in range(added)]
            + [f"passage-{n}" for n in range(80)]
        )
        # A line height whose paragraphs stand a fraction of a pixel apart, which no
        # scroll offset can match.
        return leaf_page(
            f"Arrivals {added}",
            "<style>html { overflow-anchor: none; } p { line-height: 1.37; }</style>"
            + paragraphs,
        )

    page = open_page(browser, live_url(serve(source(0))))
    resized(page, 1200, 700)
    page.evaluate("document.scrollingElement.scrollTop = 1500")
    scroll_settled(page)
    rendered(page)
    reading = page.locator("#passage-45")
    before = reading.evaluate("node => node.getBoundingClientRect().top")
    for added in range(1, 7):
        (serve.page_dir / "index.html").write_text(source(added))
        told(page)
        expect(page).to_have_title(f"Arrivals {added}")
        rendered(page)
    after = reading.evaluate("node => node.getBoundingClientRect().top")
    assert after == pytest.approx(before, abs=1), (before, after)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
@pytest.mark.parametrize(
    ("head", "reader"),
    [
        pytest.param("written-by-a-script", "reading", id="script"),
        pytest.param("written-by-the-revision", "reading", id="revision"),
        pytest.param("written-by-a-script", "in-a-card-in-a-pinned-panel", id="card"),
        pytest.param("as-served", "in-a-card-in-a-pinned-panel", id="as-served"),
    ],
)
def test_a_revision_keeps_the_reader_s_place_while_the_page_s_stylesheet_loads(
    engine, request, serve, head, reader
):
    """A page whose head differs from the revision's keeps the reader on their line.

    If the page's stylesheet loaded again, each icon it sizes would be as wide and as
    tall as the page until it had, and the reader's line would move far off. A page
    script that draws the tab's icon is enough to make the head differ. `script` and
    `revision` need no pinned panel, no open card and no change to a commented sentence.
    `card` has all three. `as-served` has them too, and its head is the one Leaf served.
    """
    browser = request.getfixturevalue(engine)
    said = "Dana has not yet verified the cause."
    carded = reader != "reading"
    icon = (
        '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true">'
        '<path d="M2 2h12v12H2z"/></svg>'
    )
    paragraphs = "".join(
        f'<p id="line-{n}">{icon} Line {n} of the report.</p>' for n in range(45)
    )
    script = (
        "<script>document.querySelector('link[rel=icon]').href = 'data:,drawn';</script>"
        if head == "written-by-a-script"
        else ""
    )

    def source(title, caveat, tab_icon="data:,"):
        return leaf_page(
            title,
            f'<div class="layout"><div>{paragraphs}</div>'
            f'<aside><p id="caveat">{caveat}</p></aside></div>{script}',
        ).replace(
            "</head>",
            f'<link rel="icon" href="{tab_icon}">'
            '<link rel="stylesheet" href="/page/style.css"></head>',
        )

    comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "When will Dana know?",
        "anchor": {"element": "caveat", "quote": said},
    }
    page = open_page(
        browser,
        live_url(
            serve(
                source("Report", said),
                events=[comment] if carded else [],
                page_files={
                    "style.css": ".layout { display: grid;"
                    " grid-template-columns: minmax(0, 1fr) 320px; align-items: start; }"
                    " .icon { width: 16px; height: 16px; }"
                    + (" aside { position: sticky; top: 20px; }" if carded else "")
                },
            )
        ),
    )
    resized(page, 1280, 800)
    if carded:
        page.keyboard.press("t")
        expect(page.locator(".lf-margin-preview")).to_be_visible()
    page.evaluate("document.scrollingElement.scrollTo({top: 172, behavior: 'instant'})")
    scroll_settled(page)
    rendered(page)
    line = page.locator("#line-12")
    before = line.evaluate("node => node.getBoundingClientRect().top")
    revised = source(
        "Report, revised",
        f"{said} A result is due at 17:30." if carded else said,
        "data:,revised" if head == "written-by-the-revision" else "data:,",
    )
    with hold_routes(page, "**/page/style.css") as asked:
        (serve.page_dir / "index.html").write_text(revised)
        while not asked and page.title() != "Report, revised":
            page.wait_for_timeout(20)
        # Time for the revision to draw while a stylesheet asked for again is held.
        page.evaluate(
            """async () => {
              for (let n = 0; n < 30; n++) await new Promise(requestAnimationFrame);
            }"""
        )
    told(page)
    expect(page).to_have_title("Report, revised")
    page.wait_for_function(
        "document.querySelector('.icon').getBoundingClientRect().width === 16"
    )
    rendered(page)
    after = line.evaluate("node => node.getBoundingClientRect().top")
    assert after == pytest.approx(before, abs=4), (before, after)


ICON_SIZE = ".icon { width: 16px; height: 16px; }"


def sheet_edits_page(browser, serve):
    """A page read at its line 12, whose sheet sizes an icon in every line, so the line
    moves far off in any frame the page stands unstyled. `window.seen` holds each
    distinct frame since: where the line stood, its icon's width and its colour."""
    icon = '<svg class="icon" viewBox="0 0 16 16"><path d="M2 2h12v12H2z"/></svg>'
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Report",
                    "".join(
                        f'<p id="line-{n}">{icon} Line {n}.</p>' for n in range(45)
                    ),
                    # The sheet has to go in ahead of a node the revision keeps.
                    head='<link rel="stylesheet" href="/page/style.css">'
                    "<style>#line-0 { margin-top: 0; }</style>",
                ),
                page_files={
                    "style.css": f"{ICON_SIZE} p {{ color: rgb(1, 0, 0); }}",
                    "notes.txt": "One",
                },
            )
        ),
    )
    resized(page, 1280, 800)
    page.evaluate("document.scrollingElement.scrollTo({top: 172, behavior: 'instant'})")
    scroll_settled(page)
    rendered(page)
    page.evaluate(
        """() => {
          const line = document.getElementById('line-12');
          window.seen = [];
          const read = () => {
            const frame = JSON.stringify([
              Math.round(line.getBoundingClientRect().top),
              line.firstElementChild.getBoundingClientRect().width,
              getComputedStyle(line).color,
            ]);
            if (window.seen.at(-1) !== frame) window.seen.push(frame);
            requestAnimationFrame(read);
          };
          read();
        }"""
    )
    return page


def sheet_frames(page):
    """The place and colour of each distinct frame so far, all of them styled."""
    rendered(page)
    frames = [json.loads(frame) for frame in page.evaluate("window.seen")]
    assert {width for _, width, _ in frames} == {16}, frames
    assert len({top for top, _, _ in frames}) == 1, frames
    return [color for _, _, color in frames]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_revision_waits_for_its_stylesheet(engine, request, serve):
    """The page stands as it was, styled, until a revision's changed sheet has loaded,
    and then shows it. A newer revision takes the place of one still waiting, so
    neither that one's sheet nor its colour is ever shown, and what it added to the
    head leaves with it."""
    page = sheet_edits_page(request.getfixturevalue(engine), serve)
    style = serve.page_dir / "page" / "style.css"
    first = style.read_text()
    links = page.locator('link[href$="/page/style.css"]')
    waiting = page.locator('link[media="not all"]')

    def color(red):
        # Firefox asks for a sheet that applies to nothing only once the one before it
        # has loaded, so the link says a revision has arrived, not its request.
        before = waiting.get_attribute("href") if waiting.count() else ""
        style.write_text(f"{ICON_SIZE} p {{ color: rgb({red}, 0, 0); }}")
        expect(waiting).not_to_have_attribute("href", before)
        expect(links).to_have_count(2)

    # Any file under `page/` gives the sheet a new address.
    address = links.get_attribute("href")
    (serve.page_dir / "page" / "notes.txt").write_text("Two")
    told(page)
    expect(links).not_to_have_attribute("href", address)
    assert sheet_frames(page) == ["rgb(1, 0, 0)"]

    with hold_routes(page):
        page.route("**/page/style.css", lambda route: None)
        color(2)
        assert sheet_frames(page) == ["rgb(1, 0, 0)"]
        color(3)
        assert sheet_frames(page) == ["rgb(1, 0, 0)"]
        # The undo brings back the sheet the page wears, so it has nothing to wait for.
        style.write_text(first)
        told(page)
        expect(links).to_have_count(1)
        assert sheet_frames(page) == ["rgb(1, 0, 0)"]
        color(4)
        color(5)
        # Lets the held requests go, and gives the browser back the cache that routing
        # turns off, which WebKit answers a link from when its `media` changes.
        page.unroute_all()
    told(page)
    expect(page.locator("#line-12")).to_have_css("color", "rgb(5, 0, 0)")
    expect(links).to_have_count(1)
    assert links.get_attribute("media") is None
    assert sheet_frames(page) == ["rgb(1, 0, 0)", "rgb(5, 0, 0)"]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_revision_draws_when_its_stylesheet_fails_to_load(engine, request, serve):
    page = sheet_edits_page(request.getfixturevalue(engine), serve)
    with hold_routes(page):
        page.route("**/page/style.css", lambda route: route.abort("aborted"))
        (serve.page_dir / "page" / "style.css").write_text(ICON_SIZE)
        source = serve.page_dir / "index.html"
        source.write_text(source.read_text().replace("Line 12.", "Line twelve."))
        told(page)
        expect(page.locator("#line-12")).to_contain_text("Line twelve.")


def test_a_revision_keeps_the_pane_read_over_a_pane_holding_offscreen_focus(
    browser, serve
):
    """Focus left in a pane the reader scrolled away from does not name their region.

    Two panes share the page scroller at a narrow width. The reader typed in the
    first, then scrolled on into the second; a revision adding paragraphs above keeps
    the paragraph they read in the second where it stood."""

    def source(added):
        notes = "".join(f"<p>Note {n}, kept with the draft.</p>" for n in range(12))
        log = "".join(
            f'<p id="{name}">{name}, long enough to stand as a landmark of its own.</p>'
            for name in [f"added-{n}" for n in range(added)]
            + [f"entry-{n}" for n in range(60)]
        )
        return leaf_page(
            f"Two panes {added}",
            "<style>html { overflow-anchor: none; }</style>"
            '<lf-pane id="notes" label="Notes"><div>'
            '<textarea aria-label="Working draft"></textarea>'
            f'{notes}</div></lf-pane><lf-pane id="log" label="Log"><div>{log}</div></lf-pane>',
            layout="workspace",
        )

    page = open_page(browser, live_url(serve(source(0))))
    resized(page, 390, 760)
    field = page.get_by_role("textbox", name="Working draft")
    field.click()
    page.keyboard.type("Words kept in the notes")
    rendered(page)
    page.locator("#entry-30").evaluate(
        "node => document.scrollingElement.scrollBy({top: node.getBoundingClientRect().top - 200, behavior: 'instant'})"
    )
    box = page.locator("#entry-30").bounding_box()
    page.mouse.move(box["x"] + 20, box["y"] + 5)
    page.mouse.wheel(0, 40)
    scroll_settled(page)
    rendered(page)
    expect(field).to_be_focused()
    expect(field).not_to_be_in_viewport()
    landmark = page.evaluate("""() => [...document.querySelectorAll('#log p')].find(
        p => p.getBoundingClientRect().top >= 200).id""")
    reading = page.locator(f"#{landmark}")
    before = reading.evaluate("node => node.getBoundingClientRect().top")
    (serve.page_dir / "index.html").write_text(source(5))
    told(page)
    expect(page).to_have_title("Two panes 5")
    rendered(page)
    expect(field).to_be_focused()
    after = reading.evaluate("node => node.getBoundingClientRect().top")
    assert after == pytest.approx(before, abs=4), (landmark, before, after)


@pytest.mark.parametrize("edge", ["heading", "wrapped-heading", "padded-code"])
def test_taking_back_a_place_just_read_moves_nothing(browser, serve, edge):
    """A place restored with nothing changed leaves the page where it stood.

    Every in-place revision restores the place it read just before, so a capture and a
    restore that disagree move the user on revisions that changed nothing above them.
    On real pages a heading the edge cut was recorded at the edge and taken back whole,
    moving the user by up to its height; a line whose inline code is padded was
    measured with the padding and taken back without it.
    """
    blocks = {
        "heading": "<h2 id='cut'>A heading the user has scrolled partly past</h2>",
        "wrapped-heading": (
            "<h2 id='cut' style='max-width: 12em'>A heading long enough to wrap"
            " onto several lines in a narrow column</h2>"
        ),
        "padded-code": (
            # One line at any font, so the edge cuts the line holding the code.
            "<p id='cut'>Words before <code style='padding-top: 32px;"
            " display: inline-block'>/tmp</code> and after it.</p>"
        ),
    }
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Round trip",
                    "<div style='height: 900px'></div>"
                    + blocks[edge]
                    + "<p>Words that follow, long enough to name a place.</p>"
                    "<div style='height: 1500px'></div>",
                )
            )
        ),
    )
    resized(page, 900, 700)
    # The edge stands a third of the way down the block's last line of text.
    moved = projection_reading_position.place_round_trip(page.locator("#cut"))
    assert moved == pytest.approx(0, abs=1)


def test_a_place_in_a_wrapped_heading_follows_the_line_the_user_saw(browser, serve):
    """Where the edge cuts the last line of a heading that wraps, the place is that
    line's words, so when the heading rewraps onto fewer lines those words stay where
    the user saw them, rather than the heading's first word."""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Wrapped heading",
                    "<div style='height: 900px'></div>"
                    "<h2 id='cut' style='max-width: 10em'>A heading long enough to wrap"
                    " onto several lines in a narrow column ends here</h2>"
                    "<p>Words that follow, long enough to name a place.</p>"
                    "<div style='height: 1500px'></div>",
                )
            )
        ),
    )
    resized(page, 900, 700)
    moved = projection_reading_position.place_through_rewrap(
        page.locator("#cut"), "ends here"
    )
    assert moved == pytest.approx(0, abs=1)


def test_a_heading_the_user_scrolled_partly_past_stays_where_they_left_it(
    browser, serve
):
    """A revision, and travel back to an earlier version, leave a heading the user has
    scrolled partly past where it stood, whether the revision changed only what lies
    below or rewrote the heading itself."""
    title = "The page should own the complete one-off playground"
    revised_title = "The complete one-off playground belongs to the page"

    def source(heading, filler):
        return leaf_page(
            "Heading continuity",
            f"""
<header id="summary">
  <p>Playground replacement audit</p>
  <h1>{heading}</h1>
  <p>The opening account is long enough to become the next reading landmark.</p>
</header>
<div style="height: {filler}px"></div>
""",
        )

    first = source(title, 1200)
    page = open_page(browser, live_url(serve(first)))
    resized(page, 668, 704)
    clip_heading = """() => {
          const heading = document.querySelector('#summary h1');
          const inset = parseFloat(
            getComputedStyle(document.scrollingElement).scrollPaddingTop
          );
          document.scrollingElement.scrollBy({
            top: heading.getBoundingClientRect().top - inset + 12,
            behavior: 'instant',
          });
          return heading.getBoundingClientRect().top;
        }"""
    heading_top = "document.querySelector('#summary h1').getBoundingClientRect().top"
    clipped = page.evaluate(clip_heading)

    stamp_page(serve.page_dir, source(title, 1201), "Changed what lies below")
    wait_for_revision(page, 2)
    assert page.evaluate(heading_top) == pytest.approx(clipped, abs=1)

    stamp_page(serve.page_dir, source(revised_title, 1201), "Rewrote the heading")
    wait_for_revision(page, 3)
    assert page.evaluate(heading_top) == pytest.approx(clipped, abs=1)

    clipped = page.evaluate(clip_heading)
    panel_menu(page, "versions").locator(".lf-fp-version").filter(
        has_text=re.compile(r"^\s*v1(?!\d)")
    ).locator(".lf-fp-item").click()
    page.wait_for_url(re.compile(r"/versions/v1\.html"))
    wait_until_ready(page)
    assert page.evaluate(heading_top) == pytest.approx(clipped, abs=1)


def test_revision_changes_follow_authored_text_into_declared_shadow_trees(
    browser, serve, tmp_path, monkeypatch
):
    """The semantic reading walk and resolver share the composed page reading.

    A declared shadow root is allowed to render the page's authored words. If continuity
    searches only light-DOM blocks, it records a raw page offset even though the passage
    resolver can find the rendered words, so material inserted above the widget displaces
    the user on the next revision.
    """
    monkeypatch.chdir(tmp_path)
    package = tmp_path / ".leaf"
    add_test_widget(package, "lf-shadow-reading", upgrade=True)
    registry_path = package / "registry.json"
    declarations = json.loads(registry_path.read_text())
    declarations["lf-shadow-reading"]["shadow"] = True
    registry_path.write_text(json.dumps(declarations))
    (package / "widgets" / "lf-shadow-reading.js").write_text(
        (WIDGET_FIXTURES / "shadow-reading.js").read_text()
    )
    reading = "The shadow-rendered passage is the user's stable semantic landmark."
    first = leaf_page(
        "Shadow reading continuity",
        f"""
<h1 id="title">Shadow reading continuity</h1>
<div style="height: 700px"></div>
<lf-shadow-reading id="shadow-reading">{reading}</lf-shadow-reading>
<div style="height: 1000px"></div>
""",
    )
    page = open_page(
        browser,
        live_url(serve(first, packages=(*EXAMPLE_PACKAGES, "./.leaf"))),
    )
    paragraph = page.locator("lf-shadow-reading").locator("p")
    paragraph.scroll_into_view_if_needed()
    page.evaluate(
        """() => document.scrollingElement.scrollBy({
          top: document.querySelector('lf-shadow-reading').shadowRoot
            .querySelector('p').getBoundingClientRect().top - 150,
          behavior: 'instant',
        })"""
    )
    before = paragraph.evaluate("el => el.getBoundingClientRect().top")

    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide'))")
    saved = projection_reading_position.saved_place(page)
    assert saved["quote"].startswith(reading), saved
    assert saved["element"] == "shadow-reading", saved

    revised = first.replace(
        '<lf-shadow-reading id="shadow-reading">',
        '<div style="height: 320px"></div><lf-shadow-reading id="shadow-reading">',
    )
    stamp_page(serve.page_dir, revised, "add context above the shadow reading")
    wait_for_revision(page, 2)
    after = paragraph.evaluate("el => el.getBoundingClientRect().top")
    assert abs(after - before) <= 4, (before, after)


def test_revision_remembers_the_active_region_when_a_workspace_reflows(browser, serve):
    """One active semantic reading wins when several regions begin sharing the page.

    The revision puts prose before the workspace, so it stops being the page and flows,
    and every pane's reading moves onto the one page scroll."""

    def pane(side):
        return f"""
    <lf-pane id="{side}-reading" label="{side.title()} reading"><div>
      <p id="{side}-start">{side.title()} start with enough words for a landmark.</p>
      <div style="height: 320px"></div>
      <p id="{side}-landmark">The current {side} reading has a stable semantic landmark.
        {'<button id="right-subject">Right subject</button>' if side == "right" else ""}
      </p>
      <div style="height: 700px"></div>
      <p>{side.title()} end.</p>
    </div></lf-pane>"""

    workspace_markup = f"""
<header><h1>Reading workspace</h1></header>
<div id="reading-split">
  {pane("left")}
  {pane("right")}
</div>
"""
    split = regions_side_by_side("reading-split")
    first = leaf_page(
        "Active region continuity", workspace_markup, head=split, layout="workspace"
    )
    page = open_page(browser, live_url(serve(first)))
    resized(page, 900, 760)
    right_pane = page.locator("#right-reading")
    pane_scroll_behavior(page, right_pane, "bounded")
    left = page.locator("#left-reading > div")
    right = page.locator("#right-reading > div")
    left.evaluate("el => el.scrollTop = 180")
    right.evaluate("el => el.scrollTop = 360")
    page.locator("#right-subject").click()
    before = page.locator("#right-subject").evaluate(
        """el => el.getBoundingClientRect().top -
          el.closest('lf-pane > div').getBoundingClientRect().top"""
    )

    revised = leaf_page(
        "Active region continuity",
        "<p>The revision adds context before the workspace.</p>" + workspace_markup,
        head=split,
    )
    stamp_page(serve.page_dir, revised, "put the workspace in the document")
    wait_for_revision(page, 2)
    pane_scroll_behavior(page, right_pane, "flow")
    # The page's band starts where scroll-padding says; the control pressed
    # keeps its distance below the top of what the user can see.
    after = page.locator("#right-subject").evaluate(
        """el => el.getBoundingClientRect().top -
          parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop)"""
    )
    assert abs(after - before) <= 4, (before, after)


def test_revision_keeps_a_focused_control_visible_without_a_text_landmark(
    browser, serve
):
    """A focused control remains the place when its pane has no quotable text."""
    content = """
<header><h1>Control workspace</h1></header>
<div id="reading-split">
  <lf-pane id="left-reading" label="Left reading"><div>
    <p>Another pane's reading does not name the active control.</p>
  </div></lf-pane>
  <lf-pane id="right-reading" label="Right reading"><div>
    <div style="height: 1100px"></div>
    <button id="right-subject">Right subject</button>
    <div style="height: 500px"></div>
  </div></lf-pane>
</div>
"""
    split = regions_side_by_side("reading-split")
    first = leaf_page(
        "Focused control continuity", content, head=split, layout="workspace"
    )
    page = open_page(browser, live_url(serve(first)))
    resized(page, 900, 760)
    pane_scroll_behavior(page, page.locator("#right-reading"), "bounded")
    page.locator("#right-subject").click()

    revised = leaf_page(
        "Focused control continuity",
        '<div style="height: 1000px"></div>' + content,
        head=split,
    )
    stamp_page(serve.page_dir, revised, "put the workspace in the document")
    wait_for_revision(page, 2)
    pane_scroll_behavior(page, page.locator("#right-reading"), "flow")
    visible = page.locator("#right-subject").evaluate(
        """el => {
          const rect = el.getBoundingClientRect();
          return rect.top >= 0 && rect.bottom <= innerHeight;
        }"""
    )
    assert visible


def test_revision_reveals_a_page_landmark_around_an_empty_active_region(browser, serve):
    """An empty flow region does not displace the page reading that contains it.

    The page is read a little past its top, so the title is its reading place; a page
    at its very top would stay there, and the result the revision adds above the title
    would push the title down."""
    content = """
<h1 id="reading-title">The page landmark surrounding these controls remains stable.</h1>
<lf-pane id="controls-pane" label="Controls">
  <button id="focused-control">Change setting</button>
</lf-pane>
<div style="height: 1000px"></div>
    """
    first = leaf_page("Empty active region continuity", content)
    page = open_page(browser, live_url(serve(first)))
    page.evaluate("scrollTo({top: 20, behavior: 'instant'})")
    page.locator("#focused-control").focus()
    before = page.locator("#reading-title").evaluate(
        "heading => heading.getBoundingClientRect().top"
    )

    revised = leaf_page(
        "Empty active region continuity",
        f"""
<p>The arriving revision adds a result above the prior content.</p>
<details id="prior-controls">
  <summary>Prior controls</summary>
  {content}
</details>
""",
    )
    stamp_page(serve.page_dir, revised, "wrap the prior controls")
    wait_for_revision(page, 2)

    expect(page.locator("#prior-controls")).to_have_attribute("open", "")
    # The revision wrapped the control, so the element the user was on is gone and
    # focus went to the page with it. What the region still owes them is the way back
    # to it: revealed rather than shut inside a disclosure they never closed.
    expect(page.locator("#focused-control")).to_be_visible()
    after = page.locator("#reading-title").evaluate(
        "heading => heading.getBoundingClientRect().top"
    )
    assert abs(after - before) <= 4, (before, after)


def test_revision_reveals_an_active_region_without_any_reading_landmark(browser, serve):
    """A surviving active region remains reachable even when no passage names it."""
    content = """
<lf-pane id="controls-pane" label="Controls">
  <button id="focused-control">Change setting</button>
</lf-pane>
<div style="height: 1000px"></div>
    """
    first = leaf_page("Textless active region continuity", content)
    page = open_page(browser, live_url(serve(first)))
    page.locator("#focused-control").focus()

    revised = leaf_page(
        "Textless active region continuity",
        f"""
<details id="prior-controls">
  <summary>Prior controls</summary>
  {content}
</details>
""",
    )
    stamp_page(serve.page_dir, revised, "wrap the textless active region")
    wait_for_revision(page, 2)

    expect(page.locator("#prior-controls")).to_have_attribute("open", "")
    # Reachable, not focused: the revision wrapped the control, so the element the
    # user was located on is gone and the region owes them the way back to its replacement.
    expect(page.locator("#focused-control")).to_be_visible()


def test_question_repaints_keep_the_on_me_view_s_reading(browser, serve):
    """Question repaint keeps the reading of the panel's On Me view the user scrolled."""
    questions = "".join(
        f'<lf-group id="ask-{index}" label="Question {index} about this project"><h2 id="ask-{index}-h">Question {index} about this project</h2>'
        f'<lf-options id="options-{index}">'
        f'<lf-option id="yes-{index}">Proceed with this choice</lf-option>'
        f'<lf-option id="no-{index}">Leave this choice for now</lf-option>'
        "</lf-options></lf-group>"
        for index in range(30)
    )
    page = open_page(
        browser, serve(leaf_page("Reading the Question inventory", questions))
    )
    resized(page, 1200, 900)
    # With nothing focused, the walk enters the first Ask the reader sees.
    page.keyboard.press("m")
    expect(page.locator("#ask-0")).to_be_focused()
    page.keyboard.press("g")
    page.keyboard.press("Shift+m")
    panel_settled(page, view="on-list")
    list_selector = panel_view("on-list")
    view = page.locator(list_selector)
    view.evaluate(
        """list => list.addEventListener('scroll', () => {
          if (list.scrollTop > 100) window.readLaterQuestions = true;
        })"""
    )
    box = view.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.wheel(0, 700)
    page.wait_for_function("() => window.readLaterQuestions")
    scroll_settled(page, list_selector)
    reading = view.evaluate("list => list.scrollTop")
    assert reading > 100, "painting the current card must not undo scrolling the list"

    resized(page, 1180, 900)
    scroll_settled(page, list_selector)
    assert view.evaluate("list => list.scrollTop") == reading


@pytest.mark.parametrize("newer_reading", [False, True])
def test_a_panes_scroll_behavior_change_keeps_the_reading_after_scrolling_past_focus(
    browser, serve, newer_reading
):
    """An automatic scroll-container change preserves reading rather than stale focus."""
    paragraphs = "".join(
        f'<p id="line-{index}">Reading paragraph {index}. '
        + "Words holding the current reading. " * 10
        + "</p>"
        for index in range(30)
    )
    source = leaf_page(
        "Reading beyond the focused control",
        '<lf-pane id="reading" label="Reading"><div id="reading-body">'
        '<button id="control">Earlier focused control</button>'
        f"{paragraphs}</div></lf-pane>",
        head="""<style>
#reading-body { height: 400px; overflow: auto; }
@media (width < 720px) { #reading-body { height: auto; overflow: visible; } }
</style>""",
    )
    page = open_page(browser, serve(source))
    resized(page, 1200, 900)
    body = page.locator("#reading-body")
    control = page.locator("#control")
    control.focus()
    body.evaluate("body => body.scrollTop = 900")
    scroll_settled(page, "#reading-body")
    assert control.evaluate("control => control.getBoundingClientRect().bottom") < 0
    landmark_id = body.evaluate(
        """body => [...body.querySelectorAll('p')].find(paragraph =>
          paragraph.getBoundingClientRect().top >= body.getBoundingClientRect().top).id"""
    )
    if newer_reading:
        # The user wheels on as the handover is announced, while what it restores is
        # still settling.
        projection_reading_position.await_handover(page, "reading")
        with held_frames(page) as step:
            page.set_viewport_size({"width": 520, "height": 900})
            deadline = time.monotonic() + SERVED_TIMEOUT_MS / 1000
            while not projection_reading_position.handed_over(page):
                assert time.monotonic() < deadline, "the pane was never handed over"
                step()
            page.mouse.move(260, 450)
            later = page.evaluate("scrollY") + 700
            page.mouse.wheel(0, 700)
            page.wait_for_function("later => scrollY === later", arg=later)
    else:
        resized(page, 520, 900)
    pane_scroll_behavior(page, page.locator("#reading"), "flow")
    scroll_settled(page)

    expect(control).to_be_focused()
    if newer_reading:
        assert page.evaluate("() => scrollY") == later, (
            "a queued scroll behavior restore must yield to the user's later reading"
        )
        return
    landmark = page.locator(f"#{landmark_id}")
    assert landmark.evaluate(
        "paragraph => paragraph.getBoundingClientRect().top < innerHeight"
    ), "changing scroll behavior must keep the passage being read on screen"
    assert control.evaluate("control => control.getBoundingClientRect().bottom") < 0


def test_revision_does_not_move_a_page_offset_into_a_new_bounded_region(browser, serve):
    """A raw offset belongs to the scrollport that supplied it.

    The workspace flows under prose in the first version and is the page in the second,
    so the scroll the user left on the page has no place in the pane that now scrolls.
    """

    def pane(name, *, with_control=False):
        control = (
            '<button id="focused-control">Change setting</button>'
            if with_control
            else ""
        )
        return f"""
<lf-pane id="{name}-pane" label="{name.title()}">
  <div>{control}<div style="height: 1100px"></div></div>
</lf-pane>
"""

    workspace_markup = f"""
<div id="all-panes">
  {pane("active", with_control=True)}
  {pane("second")}
</div>
"""
    split = regions_side_by_side("all-panes")
    first = leaf_page(
        "Changing offset ownership",
        "<p>Context before the workspace.</p>" + workspace_markup,
        head=split,
    )
    page = open_page(browser, live_url(serve(first)))
    resized(page, 900, 760)
    active = page.locator("#active-pane")
    pane_scroll_behavior(page, active, "flow")
    page.locator("#focused-control").evaluate(
        "control => control.focus({preventScroll: true})"
    )
    page.evaluate("document.scrollingElement.scrollTop = 300")
    before = page.evaluate("document.scrollingElement.scrollTop")
    assert before == 300

    revised = leaf_page(
        "Changing offset ownership", workspace_markup, head=split, layout="workspace"
    )
    stamp_page(serve.page_dir, revised, "make the workspace the page")
    wait_for_revision(page, 2)

    pane_scroll_behavior(page, active, "bounded")
    assert page.locator("#active-pane > div").evaluate("pane => pane.scrollTop") == 0


def test_revision_does_not_move_an_offset_between_bounded_region_owners(browser, serve):
    """A nested flow region cannot carry one parent's offset into another parent."""
    entry = {
        "description": "A test-owned reading scroller.",
        "attributes": {
            "properties": {},
            "required": ["id"],
        },
        "content": "markup",
        "example": '<lf-owned-scroll id="example">'
        "<div data-scroll-body><button>Control</button></div>"
        "</lf-owned-scroll>",
    }
    module = (WIDGET_FIXTURES / "owned-scroll.js").read_text()
    active = """
<div style="height: 250px"></div>
<lf-owned-scroll id="active-region">
  <div data-scroll-body>
    <section id="removed-landmark">
      <p>The nested region landmark disappears in the arriving revision.</p>
    </section>
    <button id="focused-control">Change setting</button>
  </div>
</lf-owned-scroll>
"""
    active_without_landmark = active.replace(
        """    <section id="removed-landmark">
      <p>The nested region landmark disappears in the arriving revision.</p>
    </section>
""",
        "",
    )

    def parent(name, content=""):
        return f"""
<lf-owned-scroll id="{name}-region">
  <div data-scroll-body style="height: 240px; overflow: auto">
    {content}<div style="height: 700px"></div>
  </div>
</lf-owned-scroll>
"""

    first = leaf_page(
        "Nested offset ownership",
        parent("left", active) + parent("right"),
    )
    page = open_page(
        browser,
        live_url(
            serve(
                first,
                layer_registry={"lf-owned-scroll": entry},
                layer_widgets={"lf-owned-scroll.js": module},
            )
        ),
    )
    left = page.locator("#left-region [data-scroll-body]").first
    right = page.locator("#right-region [data-scroll-body]").first
    left.evaluate("scroller => scroller.scrollTop = 150")
    page.locator("#focused-control").evaluate(
        "control => control.focus({preventScroll: true})"
    )
    assert left.evaluate("scroller => scroller.scrollTop") == 150
    assert right.evaluate("scroller => scroller.scrollTop") == 0

    revised = leaf_page(
        "Nested offset ownership",
        parent("left") + parent("right", active_without_landmark),
    )
    stamp_page(serve.page_dir, revised, "move the active region")
    wait_for_revision(page, 2)

    assert right.evaluate("scroller => scroller.scrollTop") == 0
    # The region moved parents, so its control is a new element under the other one.
    expect(page.locator("#right-region #focused-control")).to_be_visible()


def test_the_reading_position_restores_onto_a_section_that_draws_no_box(browser, serve):
    """The landmark a reading position falls back to is an element like any other, and
    an element that generates no box measures (0,0) at the document's origin.

    Read raw, that answer arrives on both sides of the subtraction — once when the
    place is written down and once when it is put back — so the correction would come
    out 0 and a restore that had somewhere to land would do nothing at all, leaving the
    user at the top of a page they had been thirty paragraphs into. It is quiet twice
    over: only a user whose quote the new version rewrote reaches this branch, and a
    page whose sections all draw boxes never sees it."""
    url = serve(BOXLESS_SECTION_PAGE)
    d = serve.page_dir
    page = open_page(browser, live_url(url))
    resized(page, 900, 600)

    # Read from inside the wrapper, so every block on screen is one of its own and the
    # nearest id above them is the wrapper: its second block's opening words stand at
    # the top of the band the page shows, which scroll-padding declares.
    page.evaluate("""() => {
      const scroller = document.scrollingElement;
      const block = document.querySelectorAll('#wrap p')[1];
      scroller.scrollTop += block.getBoundingClientRect().top
        - parseFloat(getComputedStyle(scroller).scrollPaddingTop); }""")
    before = page.evaluate(WRAP_TOP)

    # The branch under test, stated rather than assumed. In-place activation carries this
    # object directly; pagehide stores the same capture for document travel, which gives
    # the test a view of it without adding a second diagnostic representation.
    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide'))")
    saved = projection_reading_position.saved_place(page)
    assert saved["element"] == "wrap", (
        f"the landmark was not the boxless wrapper: {saved}"
    )
    assert saved["quote"].startswith("Held"), (
        f"v2 still holds this quote, so the section branch never ran: {saved}"
    )

    stamp_page(d, KEPT_SECTION_PAGE, "two")
    wait_for_revision(page, 2)

    after = page.evaluate(WRAP_TOP)
    assert abs(after - before) <= 4, (
        f"the user left the wrapper's words {before}px from the top of the window and "
        f"was put back at {after}px"
    )


def test_an_arrival_keeps_a_readable_native_fragment_where_the_browser_landed_it(
    browser, serve
):
    """Startup does not centre a static fragment that is already wholly readable."""
    url = serve(
        leaf_page(
            "native fragment arrival",
            """
<h1>Native fragment arrival</h1>
<div style="height: 900px"></div>
<section id="arrival"><h2>Arrival</h2><p>The whole destination is visible.</p></section>
<div style="height: 900px"></div>
""",
        )
    )
    page = open_page(browser, f"{url}#arrival")
    arrival = page.locator("#arrival")
    position = arrival.evaluate(
        """element => ({
          top: element.getBoundingClientRect().top,
          clear: parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop),
        })"""
    )
    assert abs(position["top"] - position["clear"]) < 2, position


@pytest.mark.parametrize("late", ["picture", "widget"])
def test_startups_landing_waits_for_late_geometry(browser, serve, tmp_path, late):
    """A fresh URL aimed at a section lands it at the landing edge, and it stays there
    as something above it draws only once the page has arrived: a picture whose file
    comes late, or a widget whose drawing waits on a file it reads."""
    picture = solid_png(600, 900, (154, 170, 187))
    picture_path = f"/media/{hashlib.sha256(picture).hexdigest()[:16]}.png"
    notes = tmp_path / "notes.md"
    notes.write_text("".join(f"Line {n} of the notes.\n" for n in range(60)))
    above = (
        f'<p><img src="{picture_path}" alt="A late picture"></p>'
        if late == "picture"
        else '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>'
    )
    url = serve(
        leaf_page(
            "Late geometry",
            f"""
<h1>Late geometry</h1>
{above}
<div style="height: 900px"></div>
<section id="arrival"><h2>Arrival</h2><p>The destination of the address.</p></section>
<div style="height: 1800px"></div>
""",
        ),
        packages=["file-editor"],
        media={picture_path: picture},
    )
    bind_file(serve.page_dir, "notes", notes)
    held = []
    page = browser.new_page()
    page.route(
        f"**{picture_path}" if late == "picture" else "**/api/files/notes",
        lambda route: held.append(route),
    )
    # In Firefox the held picture keeps the document's load event from firing, so the
    # navigation ends at its commit and the test waits on the hold.
    page.goto(f"{live_url(url)}#arrival", wait_until="commit")
    holding(page, held, 1, "the late file")
    # The page arrives, and lands the section, before what stands above it draws.
    wait_until_ready(page, through="presented")
    for route in held:
        route.continue_()
    wait_until_ready(page)
    scroll_settled(page)
    if late == "picture":
        assert page.locator("img").evaluate("img => img.naturalHeight") == 900
    else:
        expect(
            page.get_by_role("textbox", name="File contents", exact=True)
        ).to_contain_text("Line 59 of the notes.")
    landed = (
        page.locator("#arrival").evaluate(
            "arrival => arrival.getBoundingClientRect().top"
        )
        - landing.band(page)["top"]
    )
    assert abs(landed) < 2, f"the section stands {landed}px from the landing edge"


def test_a_drawing_beside_a_document_out_of_view_stays_the_place(browser, serve):
    """The window's top edge cuts a tall chart whose section also holds a text document
    below the window. The section holds that document's words whether or not the
    window shows them, so the chart, not the section, is the place, and restoring it
    after the heading above grows and the document grows below keeps the chart where
    it was. The browser's own scroll anchoring is off, so only the restore holds it."""
    url = serve(
        leaf_page(
            "drawing beside a document",
            """
<style>html { overflow-anchor: none; }</style>
<h1 id="title">Drawing beside a document</h1>
<p>A paragraph above the figure section, long enough to read as a place in the page.</p>
<section id="fig">
<svg id="chart" width="600" height="1200" viewBox="0 0 600 1200" role="img"
  aria-label="Tall chart"><rect width="600" height="1200" fill="#9ab"></rect></svg>
<lf-text-document id="notes" label="notes.txt"><pre>
first line of the notes document, long enough to quote as a reading place
second line of the notes document, also long enough to quote as a place
</pre></lf-text-document>
</section>
<p>The outro paragraph closes the page with a sentence long enough to read as a place.</p>
""",
        )
    )
    page = open_page(browser, url)
    moved = projection_reading_position.place_through_growth(
        page.locator("#chart"), "title", "notes"
    )
    assert moved == 0, f"restoring the place moved the chart {moved}px"
