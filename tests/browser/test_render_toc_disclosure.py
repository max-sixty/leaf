"""One native contents route across in-flow and margin presentations."""

import io

import pytest
from PIL import Image
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    leaf_page,
    open_page,
    resized,
    rgb_pixels,
    told,
)

from leaf.source.render_checks import rendered, wait_until_ready


@pytest.mark.parametrize("initially_open", [False, True])
def test_an_outline_first_paints_with_its_complete_reading_scope(
    browser, serve, initially_open
):
    """Reading proceeds during parsing; the index later includes its complete scope."""
    source = leaf_page(
        "streamed contents",
        f"""<h1 id="page-title">Field guide</h1>
<lf-tabs id="topics"><lf-tab id="topic" label="Preparation">
  <lf-toc id="contents"{" open" if initially_open else ""}></lf-toc>
  <h2 id="first">Take inventory</h2><p>Read the current counts.</p>
  <!--pause-parsing-->
  <h2 id="second">Save a snapshot</h2><p>Keep a reference.</p>
</lf-tab></lf-tabs>""",
    )
    context = browser.new_context(viewport={"width": 390, "height": 844})
    held = []
    # The parse holds on the first load. Leaf's root draws the body again from what
    # the browser parsed, and the script it draws loads again with nothing to hold.
    context.route(
        "**/parse-pause.js",
        lambda route: route.fulfill(
            status=200, content_type="text/javascript", body=""
        ),
    )
    context.route("**/parse-pause.js", lambda route: held.append(route), times=1)
    url = serve(source)

    def pause_delivery(route):
        # Authored scripts defer until parsing finishes. Interrupt the delivered
        # stream instead, to make a paint between incoming headings deterministic.
        response = route.fetch()
        route.fulfill(
            response=response,
            body=response.text().replace(
                "<!--pause-parsing-->", '<script src="/parse-pause.js"></script>'
            ),
        )

    context.route(url, pause_delivery)
    page = context.new_page()
    try:
        page.goto(url, wait_until="commit")
        page.locator("#first").wait_for(state="attached")
        page.evaluate("() => new Promise(requestAnimationFrame)")
        assert page.evaluate("document.readyState") == "loading"
        expect(page.locator("#page-title")).to_be_visible()
        expect(page.locator("#first")).to_be_visible()
        assert page.locator("#contents li").count() == 0

        held.pop().fulfill(status=200, content_type="text/javascript", body="")
        wait_until_ready(page)
        expect(page.locator("#first")).to_be_visible()
        expect(page.locator("#second")).to_be_visible()
        expect(page.locator("#contents li a")).to_have_text(
            ["Take inventory", "Save a snapshot"]
        )
        if not initially_open:
            expect(page.locator("#contents summary")).to_be_visible()
            page.locator("#contents summary").click()
        expect(page.locator("#contents li a").first).to_be_visible()
    finally:
        for route in held:
            route.abort()


@pytest.mark.parametrize("initially_open", [False, True])
def test_contents_disclosure_keeps_its_links_focus_and_open_state(
    browser, serve, initially_open
):
    source = leaf_page(
        "adaptive contents",
        '<h1>Report</h1><lf-toc id="contents"'
        + (" open" if initially_open else "")
        + "></lf-toc>"
        '<section id="evidence"><h2>Evidence</h2><p>Read the counts.</p></section>'
        '<section id="decision"><h2>Decision</h2><p>Choose the next step.</p></section>',
        layout="column",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 390, 844)
    toc = page.locator("lf-toc")
    disclosure = toc.locator("details")
    summary = toc.locator("summary")
    expect(summary).to_be_visible()
    if initially_open:
        expect(toc.get_by_role("link", name="Evidence", exact=True)).to_be_visible()
        summary.click()
    expect(disclosure).not_to_have_attribute("open", "")
    expect(toc.get_by_role("link")).to_have_count(0)
    summary.focus()
    page.keyboard.press("Enter")
    link = toc.get_by_role("link", name="Evidence", exact=True)
    expect(link).to_be_visible()
    link.focus()
    (serve.page_dir / "index.html").write_text(
        source.replace("Read the counts.", "Read the revised counts."), encoding="utf-8"
    )
    told(page)
    rendered(page)
    expect(link).to_be_focused()
    expect(disclosure).to_have_attribute("open", "")
    resized(page, 1440, 900)
    expect(summary).to_be_hidden()
    expect(link).to_be_focused()
    resized(page, 390, 844)
    expect(link).to_be_visible()
    expect(link).to_be_focused()
    summary.click()
    resized(page, 1440, 900)
    # Margin exposure is native open state, so every engine exposes the links.
    expect(disclosure).to_have_attribute("open", "")
    expect(toc.get_by_role("link", name="Evidence", exact=True)).to_be_visible()
    first_link = toc.get_by_role("link", name="Report", exact=True)
    first_link.focus()
    expect(first_link).to_be_focused()
    page.keyboard.press("Tab")
    expect(link).to_be_focused()
    resized(page, 390, 844)
    expect(disclosure).to_have_attribute("open", "")
    expect(link).to_be_focused()
    page.emulate_media(media="print")
    expect(toc.get_by_role("link", name="Report", exact=True)).to_be_visible()
    expect(link).to_be_visible()

    page.emulate_media(media="screen")
    rendered(page)
    expect(disclosure).to_have_attribute("open", "")
    summary.click()
    resized(page, 1440, 900)
    expect(disclosure).to_have_attribute("open", "")
    resized(page, 390, 844)
    expect(disclosure).not_to_have_attribute("open", "")
    page.emulate_media(media="print")
    expect(disclosure).to_have_attribute("open", "")
    expect(toc.get_by_role("link")).to_have_count(3)
    page.emulate_media(media="screen")
    expect(disclosure).not_to_have_attribute("open", "")
    expect(toc.get_by_role("link")).to_have_count(0)


def test_the_contents_follow_a_section_a_revision_recreates_unchanged(browser, serve):
    """A revision can replace a section with another element of the same id, heading
    and level, which leaves every row of the outline as it was. The reader's place
    follows the new section, not the one the revision took away."""
    tall = '<div style="height: 1200px"></div>'
    source = leaf_page(
        "recreated contents",
        '<h1>Report</h1><lf-toc id="contents"></lf-toc>'
        f'<section id="evidence"><h2>Evidence</h2>{tall}</section>'
        f'<section id="decision"><h2>Decision</h2>{tall}</section>',
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1440, 900)
    decision = page.locator('#contents a[href="#decision"]')
    expect(decision).not_to_have_attribute("aria-current", "location")
    (serve.page_dir / "index.html").write_text(
        source.replace(
            f'<section id="decision"><h2>Decision</h2>{tall}</section>',
            f'<article id="decision"><h2>Decision</h2>{tall}</article>',
        ),
        encoding="utf-8",
    )
    told(page)
    rendered(page)
    expect(page.locator("article#decision")).to_have_count(1)
    page.locator("article#decision").evaluate("(node) => node.scrollIntoView()")
    expect(decision).to_have_attribute("aria-current", "location")


def test_a_sidebar_page_track_beside_the_body_stands_its_outline_open(browser, serve):
    """The room a sidebar page gives its track is for navigation. Folded there, the
    outline left a third of the window empty beside a long review; stacked above the
    body, it folds again so the reader reaches the body."""
    sections = "".join(
        f'<section id="s{n}"><h2>Section {n}</h2><p>{"Words. " * 80}</p></section>'
        for n in range(1, 5)
    )
    source = leaf_page(
        "sidebar contents",
        '<header><h1>Review</h1></header><aside id="rail">'
        '<div class="layout-track"><section>'
        '<lf-toc id="contents"></lf-toc></section></div></aside>'
        f'<div id="body">{sections}</div>',
        layout="sidebar",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1440, 900)
    toc = page.locator("lf-toc")
    disclosure = toc.locator("details")
    rail = page.locator("#rail").bounding_box()
    body = page.locator("#body").bounding_box()
    assert rail["x"] + rail["width"] <= body["x"], (rail, body)
    expect(toc.locator("summary")).to_be_hidden()
    expect(disclosure).to_have_attribute("open", "")
    expect(toc.get_by_role("link", name="Section 3", exact=True)).to_be_visible()
    resized(page, 700, 900)
    rail = page.locator("#rail").bounding_box()
    body = page.locator("#body").bounding_box()
    assert rail["y"] + rail["height"] <= body["y"], (rail, body)
    assert rail["x"] == pytest.approx(body["x"], abs=1)
    expect(toc.locator("summary")).to_be_visible()
    expect(disclosure).not_to_have_attribute("open", "")


def test_contents_open_after_a_reload_as_the_reader_left_them(browser, serve):
    """The tab keeps the reader's fold of the contents, so a reload opens it as they
    left it. The opening the form makes beside the body is no fold of theirs: a reload
    taken there, narrowed back to the stacked track, finds the contents as they left
    them."""
    sections = "".join(
        f'<section id="s{n}"><h2>Section {n}</h2><p>{"Words. " * 80}</p></section>'
        for n in range(1, 4)
    )
    source = leaf_page(
        "kept contents",
        '<header><h1>Review</h1></header><aside id="rail">'
        '<div class="layout-track"><section>'
        '<lf-toc id="contents"></lf-toc></section></div></aside>'
        f'<div id="body">{sections}</div>',
        layout="sidebar",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 700, 900)
    toc = page.locator("lf-toc")
    disclosure = toc.locator("details")
    expect(disclosure).not_to_have_attribute("open", "")

    def fold():
        # The reader's press, which the shift watch credits with what it moves. The
        # widget hears the fold with the `toggle` the browser queues as a task after
        # the press, so the reload waits for it.
        disclosure.evaluate("""details => {
          window.folded = new Promise((resolve) =>
            details.addEventListener('toggle', () => setTimeout(resolve), {once: true}));
        }""")
        toc.locator("summary").click()
        page.evaluate("() => window.folded")

    fold()
    page.reload()
    rendered(page)
    expect(disclosure).to_have_attribute("open", "")
    fold()
    expect(disclosure).not_to_have_attribute("open", "")
    resized(page, 1440, 900)
    expect(toc.locator("summary")).to_be_hidden()
    expect(disclosure).to_have_attribute("open", "")
    page.reload()
    rendered(page)
    resized(page, 700, 900)
    expect(toc.locator("summary")).to_be_visible()
    expect(disclosure).not_to_have_attribute("open", "")


def test_a_column_contents_draws_its_map_only_with_gutter_room(browser, serve):
    """Below 880px the reading column lacks start-gutter room for the fixed spine, so
    the contents stays an in-flow disclosure; at 880px and above it stands fixed in the
    gutter without pushing the prose."""
    sections = "".join(
        f'<section id="s{n}"><h2>Section {n}</h2><p>{"Words. " * 80}</p></section>'
        for n in range(1, 5)
    )
    source = leaf_page(
        "margin contents",
        f'<h1>Review</h1><lf-toc id="contents"></lf-toc>{sections}',
        layout="column",
    )
    page = open_page(browser, live_url(serve(source)))
    for width, expect_map in [(800, False), (879, False), (880, True), (1440, True)]:
        resized(page, width, 900)
        reading = page.evaluate("""() => {
          const toc = document.getElementById('contents');
          return {
            pos: getComputedStyle(toc).position,
            map: getComputedStyle(toc.querySelector('.lf-toc-markers')).display === 'block',
          };
        }""")
        assert reading == {
            "pos": "fixed" if expect_map else "static",
            "map": expect_map,
        }, (width, reading)


SECTIONS = "".join(
    f'<section><h2 id="s{n}">Section {n}</h2><p>{"Words. " * 60}</p></section>'
    for n in range(1, 4)
)
MAP_TRACK = '<div class="layout-track"><lf-toc id="contents"></lf-toc></div>'


# A bar the body fixes across the window, over the sidebar.
FIXED_BAR = (
    '<div id="bar" style="position: fixed; inset: 200px 0 auto; height: 40px;'
    ' z-index: 5; background: canvas"></div>'
)


@pytest.mark.parametrize(
    "body",
    [
        pytest.param(
            f'<aside id="route">{MAP_TRACK}</aside>'
            f'<div class="layout-column" id="body">{SECTIONS}{FIXED_BAR}</div>',
            id="map-before-the-body",
        ),
        pytest.param(
            f'<div class="layout-column" id="body">{SECTIONS}{FIXED_BAR}</div>'
            f'<aside id="route">{MAP_TRACK}</aside>',
            id="map-after-the-body",
        ),
    ],
)
def test_a_sidebar_the_page_leaves_alone_keeps_the_map_s_words_shown(
    browser, serve, body
):
    """A document's sidebar keeps a column's room unless the page narrows it, so the
    contents map stands open there as an outline, its label and every section's words
    shown, whichever side of the body the aside stands on. The prose stands centred in
    the window beside it, as a column page's does. Only a narrowed track paints over
    the body, so a bar the body fixes over this sidebar takes the pointer there."""
    source = leaf_page("sidebar of a column", body, layout="sidebar")
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1440, 900)
    toc = page.locator("#contents")
    assert page.locator("#route").evaluate("node => node.offsetWidth") == 240
    off_centre = page.evaluate(
        "() => { const box = document.querySelector('#body p').getBoundingClientRect();"
        " return Math.round((box.left + box.right) / 2 - innerWidth / 2); }"
    )
    assert abs(off_centre) <= 1, off_centre
    expect(toc.locator(".lf-toc-markers")).to_be_hidden()
    expect(toc.locator(".lf-toc-heading")).to_be_visible()
    expect(toc.get_by_role("link", name="Section 1", exact=True)).to_have_css(
        "opacity", "1"
    )
    over = page.evaluate("""() => {
      const route = document.getElementById('route').getBoundingClientRect();
      const bar = document.getElementById('bar').getBoundingClientRect();
      const x = (route.left + route.right) / 2, y = bar.top + 20;
      return {inRoute: route.top < y && y < route.bottom,
              hit: document.elementFromPoint(x, y).id};
    }""")
    assert over == {"inRoute": True, "hit": "bar"}, over


@pytest.mark.parametrize("direction", ["ltr", "rtl"])
def test_a_contents_spine_rests_beside_the_prose_and_reveals_its_labels_over_it(
    browser, serve, direction
):
    """A contents map in a reading column fixes itself in the start gutter in either
    direction while the prose stays centred in the window. At rest the map lays nothing
    over the prose, and pointing at its spine shows its labels over the page past the
    spine, inside the window. On paper, where nothing points at it, the outline reads
    whole in flow."""
    source = leaf_page(
        "contents spine",
        f'<h1>Review</h1><lf-toc id="contents"></lf-toc>{SECTIONS}',
        layout="column",
    ).replace('<html lang="en">', f'<html lang="en" dir="{direction}">')
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1440, 900)
    expect(page.locator("#contents")).to_have_css("position", "fixed")
    geometry = page.evaluate("""() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const toc = box('#contents'), prose = box('section p'), rows = box('#contents .lf-toc-rows');
      const rtl = getComputedStyle(document.body).direction === 'rtl';
      return {
        forward: rtl ? -1 : 1,
        tocWidth: toc.width,
        tocEnd: rtl ? toc.left : toc.right,
        tocBeforeProse: rtl ? toc.left >= prose.right : toc.right <= prose.left,
        proseStart: rtl ? prose.right : prose.left,
        proseOffCentre: Math.round((prose.left + prose.right) / 2 - innerWidth / 2),
        proseY: prose.top + prose.height / 2,
        spine: rtl ? rows.right : rows.left,
        rowsY: rows.top + rows.height / 2,
      };
    }""")
    forward = geometry["forward"]
    assert forward == (-1 if direction == "rtl" else 1)
    assert geometry["tocWidth"] <= 64, geometry
    assert geometry["tocBeforeProse"], geometry
    assert abs(geometry["proseOffCentre"]) <= 1, geometry
    covered = page.evaluate(
        """([forward, proseStart, y]) => {
          const toc = document.getElementById('contents');
          return Array.from({length: 9}, (_, step) => proseStart + forward * (4 + step * 40))
            .filter(x => toc.contains(document.elementFromPoint(x, y)));
        }""",
        [forward, geometry["proseStart"], geometry["proseY"]],
    )
    assert covered == []
    spine_x = geometry["spine"] + forward * 3
    assert page.evaluate(
        "([x, y]) => document.getElementById('contents')"
        ".contains(document.elementFromPoint(x, y))",
        [spine_x, geometry["rowsY"]],
    )

    page.mouse.move(spine_x, geometry["rowsY"])
    label = page.locator("#contents").get_by_role("link", name="Section 2", exact=True)
    expect(page.locator("#contents .lf-toc-labels")).to_have_css("opacity", "1")
    revealed = label.evaluate(
        """(link, tocEnd) => {
          const box = link.getBoundingClientRect();
          const rtl = getComputedStyle(link).direction === 'rtl';
          return {
            inWindow: box.left >= 0 && box.right <= innerWidth,
            pastTrack: rtl ? box.left < tocEnd : box.right > tocEnd,
            scrollsSideways: document.documentElement.scrollWidth > innerWidth,
          };
        }""",
        geometry["tocEnd"],
    )
    assert revealed == {"inWindow": True, "pastTrack": True, "scrollsSideways": False}

    page.emulate_media(media="print")
    expect(page.locator("#contents")).to_have_css("position", "static")
    expect(page.locator("#contents .lf-toc-start")).to_be_visible()


def test_a_contents_map_label_keeps_a_long_unbroken_heading_on_its_paper(
    browser, serve
):
    """A heading of one word wider than the map's labels, such as a long identifier,
    wraps within the labels' paper rather than painting over the page past it, even
    where the page keeps its own words from breaking."""
    word = "lf_toc_" + "unbroken_identifier_" * 8
    source = leaf_page(
        "contents long label",
        f'<h1>Review</h1><lf-toc id="contents"></lf-toc>{SECTIONS}'
        f'<section><h2 id="long">{word}</h2><p>{"Words. " * 60}</p></section>',
        head="<style>main { overflow-wrap: normal; }</style>",
        layout="column",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1440, 900)
    expect(page.locator("#contents")).to_have_css("position", "fixed")
    page.locator("#contents").hover()
    expect(page.locator("#contents .lf-toc-labels")).to_have_css("opacity", "1")
    fit = page.locator("#contents .lf-toc-labels a[href='#long']").evaluate(
        """link => {
          const paper = link.closest('.lf-toc-labels').getBoundingClientRect();
          const words = document.createRange();
          words.selectNodeContents(link);
          const lines = [...words.getClientRects()];
          return {
            wraps: lines.length > 1,
            onPaper: lines.every(line =>
              line.left >= paper.left - 0.5 && line.right <= paper.right + 0.5),
          };
        }"""
    )
    assert fit == {"wraps": True, "onPaper": True}, fit


# Pauses each CSS transition the next gesture starts, in the frame the browser starts
# it, and collects them in `window.heldFades` until `window.stopHolding()`. A
# transition's `transitionrun` event is dispatched in the frame after the style change
# that created it, well inside a fade, and before the third frame after the gesture,
# when FADES_HELD counts them.
HOLD_FADES = """() => {
  window.heldFades = new Set();
  const holding = new AbortController();
  window.stopHolding = () => holding.abort();
  document.addEventListener('transitionrun', () => {
    for (const fade of document.getAnimations()) {
      if (!(fade instanceof CSSTransition) || window.heldFades.has(fade)) continue;
      fade.pause();
      window.heldFades.add(fade);
    }
  }, {capture: true, signal: holding.signal});
}"""
FADES_HELD = """async () => {
  for (let frame = 0; frame < 3; frame++)
    await new Promise(requestAnimationFrame);
  return window.heldFades.size;
}"""


@pytest.mark.parametrize("sections", [3, 80], ids=["map", "long"])
def test_a_contents_spine_fades_its_words_as_one_and_frees_the_prose_at_once(
    browser, serve, sections
):
    """Leaving the revealed map fades all its words at one pace: the part of each word
    over the prose fades with the part in the spine's track. From the first frame of the fade, the prose past
    the track takes the pointer, so a pointer that returns there reaches the page
    rather than reopening the map, while a pointer on the track at rest stands on its
    row's link, so the link's hover and preview need no further move. Mid-fade, a label
    past the track still shows."""
    body = "".join(
        f'<section><h2 id="s{n}">Section {n}</h2><p>{"Words. " * 20}</p>'
        f'<h3 id="s{n}-detail">Detail {n}</h3><p>{"Words. " * 20}</p></section>'
        for n in range(1, sections + 1)
    )
    source = leaf_page(
        "contents spine fade",
        f'<h1>Review</h1><lf-toc id="contents"></lf-toc>{body}',
        layout="column",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1440, 900)
    toc = page.locator("#contents")
    if sections > 3:
        expect(toc.locator(".lf-toc-labels a[data-lf-toc-off]").first).to_be_attached()
    track = toc.bounding_box()
    y = track["y"] + 200
    page.mouse.move(track["x"] + 3, y)
    expect(toc.locator(".lf-toc-labels")).to_have_css("opacity", "1")
    # The browser holds each transition the gesture starts as it starts, so a driver
    # that pauses between the gesture and its next call can't let the fade finish
    # before it is read at its start, midway and its end.
    page.evaluate(HOLD_FADES)
    page.mouse.move(track["x"] + 900, y)
    assert page.evaluate(FADES_HELD) > 0, "leaving the map started no transition"
    frames = page.evaluate(
        """([x, y]) => {
          window.stopHolding();
          const toc = document.getElementById('contents');
          const words = [...toc.querySelectorAll('.lf-toc-link')]
            .filter(node => node.checkVisibility({visibilityProperty: true}));
          return [0, 120, 240].map(time => {
            for (const fade of window.heldFades) fade.currentTime = time;
            // What the reader sees of a word is its opacity times its ancestors'.
            const opacities = words.map(node => {
              let seen = 1;
              for (let at = node; at && at !== toc; at = at.parentElement)
                seen *= Number(getComputedStyle(at).opacity);
              return seen;
            });
            return {
              time,
              least: Math.min(...opacities),
              most: Math.max(...opacities),
              mapTakesProse: toc.contains(document.elementFromPoint(x, y)),
            };
          });
        }""",
        [track["x"] + track["width"] + 150, y],
    )
    start, middle, end = frames
    assert start["most"] == 1 and 0 < middle["most"] < 1 and end["most"] == 0, frames
    wrong = [f for f in frames if f["most"] > f["least"] or f["mapTakesProse"]]
    assert wrong == [], frames
    page.evaluate("window.heldFades.forEach(fade => fade.finish())")
    in_track = page.evaluate(
        """trackEnd => {
          const nav = document.querySelector('#contents .lf-toc-nav');
          const shown = nav.getBoundingClientRect();
          return [...nav.querySelectorAll('li .lf-toc-link')].flatMap(link => {
            const box = link.getBoundingClientRect();
            if (!link.checkVisibility({visibilityProperty: true}) || box.left >= trackEnd - 4
              || box.top < shown.top || box.bottom > shown.bottom)
              return [];
            const y = box.top + Math.min(box.height, 16) / 2;
            const hit = document.elementFromPoint(trackEnd - 4, y);
            return [{depth: link.parentElement.dataset.lfDepth, lands: hit === link}];
          });
        }""",
        track["x"] + track["width"],
    )
    # A long route leaves its subsections off the map.
    depths = {"0", "1"} if sections == 3 else {"0"}
    assert {row["depth"] for row in in_track} == depths, in_track
    assert all(row["lands"] for row in in_track), in_track

    page.mouse.move(track["x"] + 3, y)
    expect(toc.locator(".lf-toc-labels")).to_have_css("opacity", "1")
    page.evaluate(HOLD_FADES)
    page.mouse.move(track["x"] + 900, y)
    assert page.evaluate(FADES_HELD) > 0, "leaving the map started no transition"
    label = page.evaluate(
        """trackEnd => {
          window.stopHolding();
          for (const fade of window.heldFades) fade.currentTime = 100;
          const range = document.createRange();
          range.selectNodeContents(document.querySelector('#contents li .lf-toc-link'));
          const text = range.getClientRects()[0];
          const start = Math.max(text.left, trackEnd + 2);
          return {x: start, y: text.top, width: text.right - start, height: text.height};
        }""",
        track["x"] + track["width"],
    )
    assert label["width"] > 10, label
    past_track = Image.open(io.BytesIO(page.screenshot(clip=label))).convert("RGB")
    assert len(set(rgb_pixels(past_track))) > 1, label


def test_the_revealed_contents_spine_covers_every_box_the_body_paints(browser, serve):
    """On a window narrow enough that the prose stands just past the spine, the revealed
    map lies over the body's start edge and covers every box the body paints there: a
    table, which the theme makes a positioned scroll box, bullets the page draws in
    positioned boxes, and a box the page lifts with its own z-index."""
    source = leaf_page(
        "contents spine over positioned boxes",
        '<h1>Review</h1><lf-toc id="contents"></lf-toc>'
        '<section id="s1"><h2>Steps</h2><ul class="steps" id="steps">'
        "<li>Drain the queue</li><li>Rotate the key</li></ul></section>"
        '<section id="s2"><h2>Owners</h2><table id="owners"><tr><th>Step</th>'
        "<th>Owner</th></tr><tr><td>Drain</td><td>Payments</td></tr></table></section>"
        '<section id="s3"><h2>Notes</h2><p id="lifted">Check the replicas.</p>'
        f"<p>{'Words. ' * 400}</p></section>",
        head="<style>.steps li { position: relative; list-style: none; }"
        ' .steps li::before { content: ""; position: absolute; inset: 0.6em auto auto'
        " -1em; width: 0.4em; height: 0.4em; border-radius: 50%; background: currentColor; }"
        " #lifted { position: relative; z-index: 3; }</style>",
        layout="column",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 960, 900)
    rows = page.locator("#contents .lf-toc-rows").bounding_box()
    page.mouse.move(rows["x"] + 2, rows["y"] + rows["height"] / 2)
    expect(page.locator("#contents .lf-toc-labels")).to_have_css("opacity", "1")
    uncovered = page.evaluate("""() => {
      const toc = document.getElementById('contents');
      const map = toc.querySelector('.lf-toc-labels').getBoundingClientRect();
      return ['#steps li', '#owners td', '#lifted'].flatMap(selector => {
        const box = document.querySelector(selector).getBoundingClientRect();
        const x = box.left + 4, y = box.top + box.height / 2;
        if (x > map.right || y > map.bottom) return [`${selector} lies outside the map`];
        return toc.contains(document.elementFromPoint(x, y)) ? [] : [selector];
      });
    }""")
    assert uncovered == []


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_resting_contents_spine_yields_to_an_available_breakout_and_lifts_over_it_when_revealed(
    request, serve, engine
):
    """At rest a later positioned `data-width="available"` breakout paints over the
    spine and keeps pointer hits along its start edge; hovering an uncovered stretch,
    tabbing into the map or arming Go-to lifts the map over the breakout, and the lift
    holds until the label fade completes."""
    source = leaf_page(
        "contents spine behind available breakout",
        '<h1>Study</h1><lf-toc id="contents"></lf-toc>'
        '<section id="s1"><h2>Intro</h2>'
        f"<p>{'Words. ' * 40}</p></section>"
        '<section id="s2"><h2>Breakout</h2>'
        '<div id="breakout" data-width="available" style="background: var(--lf-card);'
        ' padding: 12px 16px; min-height: 220px;">'
        '<button id="edge-action" type="button">Edge control</button>'
        f"</div><p>{'More words. ' * 200}</p></section>",
        layout="column",
    )
    page = open_page(request.getfixturevalue(engine), live_url(serve(source)))
    resized(page, 1280, 900)
    button = page.locator("#edge-action")
    btn_box = button.bounding_box()
    toc_box = page.locator("#contents").bounding_box()
    assert btn_box and toc_box
    # Verify the button actually overlaps the spine's 40px resting strip (x = 32..72px).
    overlap_x = max(btn_box["x"], toc_box["x"]) + 4
    overlap_y = btn_box["y"] + btn_box["height"] / 2
    assert overlap_x < min(
        btn_box["x"] + btn_box["width"], toc_box["x"] + toc_box["width"]
    )

    def point_owner():
        return page.evaluate(
            """([x, y]) => {
              const hit = document.elementFromPoint(x, y);
              const toc = document.getElementById('contents');
              return {
                hitButton: hit?.id === 'edge-action',
                hitToc: Boolean(hit && toc.contains(hit)),
              };
            }""",
            [overlap_x, overlap_y],
        )

    # At rest, the breakout owns pointer hits along its start edge and clicking works.
    assert point_owner() == {"hitButton": True, "hitToc": False}
    page.mouse.click(overlap_x, overlap_y)
    expect(button).to_be_focused()
    expect(page.locator("#contents .lf-toc-labels")).to_have_css("opacity", "0")

    # Hovering an uncovered stretch of the spine above the breakout lifts it over the
    # breakout, and leaving holds z-index: 5 during the label fade before dropping to 0.
    breakout_box = page.locator("#breakout").bounding_box()
    assert breakout_box and breakout_box["y"] > toc_box["y"] + 20
    page.mouse.move(toc_box["x"] + 2, toc_box["y"] + 10)
    expect(page.locator("#contents .lf-toc-labels")).to_have_css("opacity", "1")
    assert point_owner() == {"hitButton": False, "hitToc": True}
    page.evaluate("""() => {
      const toc = document.getElementById('contents');
      window.__heldZ = null;
      toc.addEventListener('transitionstart', event => {
        if (
          event.target === toc &&
          event.propertyName === 'z-index' &&
          window.__heldZ === null
        )
          window.__heldZ = getComputedStyle(toc).zIndex;
      });
    }""")
    page.mouse.move(900, 100)
    expect(page.locator("#contents .lf-toc-labels")).to_have_css("opacity", "0")
    expect(page.locator("#contents")).to_have_css("z-index", "0")
    assert page.evaluate("() => window.__heldZ") == "5"
    assert point_owner() == {"hitButton": True, "hitToc": False}

    # Tabbing back from the focused breakout button into the map lifts it over the breakout.
    page.keyboard.press("Shift+Tab")
    expect(page.locator("#contents")).to_have_attribute("data-lf-focus-within", "")
    expect(page.locator("#contents .lf-toc-labels")).to_have_css("opacity", "1")
    assert point_owner() == {"hitButton": False, "hitToc": True}
    page.keyboard.press("Escape")
    expect(page.locator("#contents")).to_have_css("z-index", "0")

    # Arming Go-to lifts the map immediately over the breakout.
    page.keyboard.press("g")
    expect(page.locator("body")).to_have_attribute("data-lf-go-to-active", "")
    assert point_owner() == {"hitButton": False, "hitToc": True}
    page.keyboard.press("Escape")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_single_heading_parts_keep_their_contents_in_the_window(request, serve, engine):
    """A single-heading part works in both fixed-spine and sidebar-outline forms, holds
    still through scroll, and stays within the window on arrival without adding a page
    scrollbar."""
    source = leaf_page(
        "single-heading parts",
        '<header><h1>Study</h1></header><lf-parts id="parts">'
        '<lf-part id="short-spine" label="Short spine">'
        '<article class="layout-column"><lf-toc id="toc-short-spine"></lf-toc>'
        '<h2 id="h-short">Only one heading</h2>'
        "<p>Short paragraph.</p></article></lf-part>"
        '<lf-part id="hidden-spine" label="Hidden spine">'
        '<article class="layout-column"><lf-toc id="toc-hidden-spine"></lf-toc>'
        "<p>Intro before details.</p>"
        '<details id="hidden-details"><summary>More</summary>'
        '<h2 id="h-hidden">Hidden single heading</h2>'
        '<div style="height: 1200px"></div></details></article></lf-part>'
        '<lf-part id="outline-part" label="Outline part">'
        '<div class="layout-sidebar"><aside><div class="layout-track">'
        '<lf-toc id="toc-outline"></lf-toc></div></aside>'
        '<article class="layout-column"><h2 id="h-outline">Only outline heading</h2>'
        f"<p>{'Paragraph. ' * 250}</p></article></div></lf-part></lf-parts>",
        layout=None,
    )
    page = open_page(request.getfixturevalue(engine), live_url(serve(source)))
    resized(page, 1440, 900)

    def read_spine(toc_id):
        return page.evaluate(
            """id => {
              const tocEl = document.getElementById(id);
              const toc = tocEl.getBoundingClientRect();
              const labels = Array.from(
                document.querySelectorAll(`#${id} .lf-toc-labels a`)
              ).map(link => ({
                text: link.textContent.trim(),
                off: link.hasAttribute('data-lf-toc-off'),
                current: link.getAttribute('aria-current'),
              }));
              return {
                scrollHeight: document.documentElement.scrollHeight,
                innerHeight: window.innerHeight,
                position: getComputedStyle(tocEl).position,
                tocWidth: toc.width,
                tocTop: toc.top,
                tocHeight: toc.height,
                tocBottom: toc.bottom,
                labels,
              };
            }""",
            toc_id,
        )

    short = read_spine("toc-short-spine")
    assert short["position"] == "fixed", short
    assert short["tocWidth"] <= 64, short
    assert short["tocTop"] == pytest.approx(24, abs=1), short
    assert short["tocHeight"] >= 700, short
    assert short["scrollHeight"] == short["innerHeight"], short
    assert short["tocBottom"] <= short["innerHeight"], short
    assert short["labels"] == [
        {"text": "Short spine", "off": False, "current": None},
        {"text": "Only one heading", "off": False, "current": "location"},
    ], short

    page.get_by_role("tab", name="Hidden spine").click()
    hidden_heading = page.locator(
        "#toc-hidden-spine .lf-toc-labels a", has_text="Hidden single heading"
    )
    expect(hidden_heading).to_have_attribute("data-lf-toc-off", "")
    hidden = read_spine("toc-hidden-spine")
    assert hidden["position"] == "fixed", hidden
    assert hidden["tocWidth"] <= 64, hidden
    assert hidden["scrollHeight"] == hidden["innerHeight"], hidden
    assert hidden["tocBottom"] <= hidden["innerHeight"], hidden
    assert hidden["labels"] == [
        {"text": "Hidden spine", "off": False, "current": "location"},
        {"text": "Hidden single heading", "off": True, "current": None},
    ], hidden

    page.locator("#hidden-details summary").click()
    expect(hidden_heading).not_to_have_attribute("data-lf-toc-off", "")
    expect(hidden_heading).to_have_attribute("aria-current", "location")
    page.evaluate("window.scrollTo(0, 300)")
    after_scroll = read_spine("toc-hidden-spine")
    assert after_scroll["tocTop"] == pytest.approx(24, abs=1), after_scroll
    assert after_scroll["labels"] == [
        {"text": "Hidden spine", "off": False, "current": None},
        {"text": "Hidden single heading", "off": False, "current": "location"},
    ]

    page.get_by_role("tab", name="Outline part").click()
    expect(page.locator("#toc-outline .lf-toc-heading")).to_be_visible()
    expect(
        page.locator("#toc-outline .lf-toc-labels ol a[aria-current='location']")
    ).to_have_text("Only outline heading")
