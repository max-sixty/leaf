"""A detail dial: Skim folds all but the lede, the gists and the headings above them
and keeps the reader's place, ⋯ unfolds one section, Everything opens every
closed detail, and Read takes back exactly what the dial changed."""

import re
from datetime import UTC, datetime, timedelta

import pytest
from playwright.sync_api import expect
from render_harness import (
    PREVIEW,
    clocked,
    dwelt,
    leaf_page,
    open_page,
    preview_parts,
    resized,
)

from leaf.source.render_checks import one_frame, rendered
from leaf_dev.example_data import named_source
from leaf_dev.frames import SCRIPT as FRAMES_SCRIPT
from leaf_dev.page_css import KEPT_IN_VIEW

pytestmark = pytest.mark.shifts_unsurveyed


def section(name, paragraphs):
    body = "".join(
        f'<p id="{name}-{n}">{f"Supporting detail for {name}. " * 30}</p>'
        for n in range(paragraphs)
    )
    return (
        f'<section id="{name}"><h2>{name.title()}</h2>'
        f'<p class="gist" id="{name}-gist">The {name} section concludes this.</p>'
        f'{body}<details id="{name}-more"><summary>Method</summary><p>How.</p></details>'
        "</section>"
    )


# Long enough that the page still scrolls at Skim, so the place can be kept.
SECTIONS = ("impact", "cause", "fix", "timeline", "method", "owners", "followups")
DIAL_PAGE = leaf_page(
    "Dial",
    '<h1>Report</h1><p class="lf-lede">What happened.</p><lf-dial id="dial">'
    + "".join(section(name, 3) for name in SECTIONS)
    + "</lf-dial>",
)


def depth(page, label):
    """Press a depth with the pointer where it stands, as the reader does."""
    box = page.locator("lf-dial .lf-dial-depth", has_text=label).bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)


def top(page, selector):
    """Where the node stands once the blocks have finished gliding into place."""
    page.wait_for_function("() => document.getAnimations().length === 0")
    return page.locator(selector).evaluate("node => node.getBoundingClientRect().top")


def test_depths_fold_keep_the_place_and_restore(browser, serve):
    """Skim leaves the headings, lede and gists, and the gist of the paragraph at the
    reading line lands where that paragraph stood; ⋯ shows one section; Everything opens
    the closed details; Read takes every fold, marker and opened detail back."""
    page = open_page(browser, serve(DIAL_PAGE))
    folded = page.locator("[data-lf-dial-folded][hidden]")
    markers = page.locator(".lf-dial-more")

    page.locator("#cause-1").evaluate(
        "p => document.scrollingElement.scrollTop += "
        "p.getBoundingClientRect().top - innerHeight * 0.25 + 10"
    )
    reading = top(page, "#cause-1")
    depth(page, "Skim")
    expect(page.locator("lf-dial .lf-dial-depth", has_text="Skim")).to_have_attribute(
        "aria-checked", "true"
    )
    # Each section's three paragraphs and its closed detail.
    expect(folded).to_have_count(4 * len(SECTIONS))
    for name in ("impact", "cause", "fix"):
        expect(page.locator(f"#{name} h2")).to_be_visible()
        expect(page.locator(f"#{name}-gist")).to_be_visible()
        expect(page.locator(f"#{name}-0")).to_be_hidden()
    expect(markers).to_have_count(len(SECTIONS))
    assert abs(top(page, "#cause-gist") - reading) < 2
    # A section's ⋯ is the last box its section holds, so the marks drawn on the
    # section, such as a comment's aim, hold the ⋯ whole.
    assert page.locator("#cause .lf-dial-more").evaluate(
        "m => m.getBoundingClientRect().bottom"
        " <= m.closest('section').getBoundingClientRect().bottom + 0.5"
    )

    skim_face = page.locator("lf-dial .lf-dial-depth", has_text="Skim")
    skim_ink = skim_face.evaluate("r => getComputedStyle(r).borderColor")
    page.locator("#cause .lf-dial-more button").click()
    expect(page.locator("#cause-0")).to_be_visible()
    expect(page.locator("#impact-0")).to_be_hidden()
    expect(page.locator("#cause-0")).to_be_focused()
    # The page now shows more than Skim, so Skim's selection steps back, and pressing
    # it folds the page to Skim again.
    assert skim_face.evaluate("r => getComputedStyle(r).borderColor") != skim_ink
    depth(page, "Skim")
    expect(page.locator("#cause-0")).to_be_hidden()
    expect(folded).to_have_count(4 * len(SECTIONS))
    expect(skim_face).to_have_css("border-color", skim_ink)

    depth(page, "Everything")
    expect(folded).to_have_count(0)
    expect(page.locator("details[open]")).to_have_count(len(SECTIONS))

    depth(page, "Read")
    expect(folded).to_have_count(0)
    expect(markers).to_have_count(0)
    expect(page.locator("details[open]")).to_have_count(0)
    expect(page.locator("main [hidden]")).to_have_count(0)

    # The depths are one radio group: an arrow from Read chooses the depth beside it.
    read = page.get_by_role("radio", name=re.compile(r"^Read \d+ min$"))
    skim = page.get_by_role("radio", name=re.compile(r"^Skim \d+ min$"))
    read.focus()
    page.keyboard.press("ArrowLeft")
    expect(skim).to_be_focused()
    expect(skim).to_have_attribute("aria-checked", "true")
    expect(folded).to_have_count(4 * len(SECTIONS))
    page.keyboard.press("ArrowRight")
    expect(read).to_have_attribute("aria-checked", "true")
    expect(folded).to_have_count(0)


def test_each_gap_keeps_its_fold_after_a_gist_is_closed(browser, serve):
    """A disclosure closing between two gaps must leave each ⋯ opening its own text."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Dial",
                '<h1>Report</h1><lf-dial id="dial">'
                '<section><h2>Cause</h2><p class="gist">The cache missed.</p>'
                '<p id="a1">The key changed.</p><p id="a2">The hit rate fell.</p>'
                "<details open><summary>Key numbers</summary>"
                '<p class="gist">Every checkout read the database.</p></details>'
                '<p id="a3">The replicas fell behind.</p><p id="a4">Retries doubled.</p>'
                '<p class="gist"><a href="#a4">Read about retries</a>.</p></section>'
                "</lf-dial>",
            )
        ),
    )
    depth(page, "Skim")
    gaps = page.get_by_role("button", name="Show the rest")
    expect(gaps).to_have_count(2)
    page.locator("summary").click()
    gaps.first.click()
    for block in ("#a1", "#a2"):
        expect(page.locator(block)).to_be_visible()
    expect(page.locator("#a1")).to_be_focused()
    for block in ("#a3", "#a4"):
        expect(page.locator(block)).to_be_hidden()
    expect(gaps).to_have_count(1)

    page.get_by_role("link", name="Read about retries").click()
    expect(page.locator("#a4")).to_be_focused()
    expect(page.locator("#a3")).to_be_visible()
    expect(gaps).to_have_count(0)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_turn_that_glides_keeps_the_place_in_every_engine(request, serve, engine):
    """With motion on, Skim then Read on the detail example left the gist standing for
    the paragraph being read 360.7px below the reading line in Firefox, and Read moved it
    another 347.9px, while Chromium held it: Firefox's scroll anchoring follows a block
    to where its glide draws it, and scrolled the page by the glide. The gliding blocks
    are no anchors while they glide."""
    page = open_page(
        request.getfixturevalue(engine), serve(named_source("incident-report"))
    )
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    page.locator("#incident-cause-1").evaluate(
        "p => document.scrollingElement.scrollTop += "
        "p.getBoundingClientRect().top - innerHeight * 0.25 + 10"
    )
    reading = top(page, "#incident-cause-1")
    depth(page, "Skim")
    expect(page.locator("#incident-cause-1")).to_be_hidden()
    gist = top(page, "#incident-cause-gist")
    assert gist == pytest.approx(reading, abs=1)
    depth(page, "Read")
    expect(page.locator("#incident-cause-1")).to_be_visible()
    assert top(page, "#incident-cause-gist") == pytest.approx(gist, abs=1)


def incident_with_rows(*, disclosures=False):
    source = named_source("incident-report").read_text()
    source = re.sub(
        r'<figure class="gist" id="incident-impact-chart">.*?</figure>',
        "",
        source,
        flags=re.DOTALL,
    )
    rows = "".join(f"row {line}\n" for line in range(1, 81))
    block = f'<pre id="rows">{rows}</pre>'
    if disclosures:
        block = f"<details><summary>Supplemental rows</summary>{block}</details>"
        source = source.replace(
            '<section id="incident-cause">',
            "<details><summary>Diagnostic details</summary>"
            '<p style="height:650px">Expanded notes</p></details>'
            '<section id="incident-cause">',
        ).replace("</main>", '<p style="height:2600px">Further reading</p></main>')
    return re.sub(
        r'(<p id="incident-cause-1">.*?</p>)',
        lambda match: match[0] + block,
        source,
        flags=re.DOTALL,
    )


def read_rows_at(page, offset):
    rows = page.locator("#rows")
    rows.evaluate(
        "(rows, offset) => scrollBy({top: rows.getBoundingClientRect().top - offset, "
        "behavior: 'instant'})",
        offset,
    )
    rendered(page)
    return top(page, "#rows")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("motion", ["reduce", "no-preference"])
def test_skim_holds_the_reading_when_a_margin_mark_moves_up(
    request, serve, engine, motion
):
    """A question near the end moves up when Skim folds the incident's long log.
    Its old mark must not change the reading's scroll position after the hold."""
    page = open_page(request.getfixturevalue(engine), serve(incident_with_rows()))
    page.emulate_media(reduced_motion=motion)
    resized(page, 1440, 900)
    reading = read_rows_at(page, 150)
    page.evaluate(FRAMES_SCRIPT.read_text())
    page.evaluate(
        """() => {
          const skim = [...document.querySelectorAll('lf-dial .lf-dial-depth')]
            .find(radio => radio.textContent.startsWith('Skim'));
          const gist = document.querySelector('#incident-cause-gist');
          lfFrames.begin(() => {
            if (skim.getAttribute('aria-checked') !== 'true') return null;
            const [, y = '0px'] = getComputedStyle(gist).translate.split(' ');
            return gist.getBoundingClientRect().top - parseFloat(y);
          });
        }"""
    )

    depth(page, "Skim")
    expect(page.locator("#rows")).to_be_hidden()
    assert top(page, "#incident-cause-gist") == pytest.approx(reading, abs=1)
    rendered(page)
    frames = page.evaluate(
        "lfFrames.end().map(frame => frame.read).filter(Number.isFinite)"
    )
    assert frames
    assert frames == pytest.approx([reading] * len(frames), abs=1)

    mark = page.locator('[data-lf-margin-for="incident-fix-ask"] .lf-margin-marker')
    if motion == "reduce":
        mark.click()
    else:
        page.get_by_role("button", name="Show the rest").last.focus()
        page.keyboard.press("Tab")
        expect(mark).to_be_focused()
        page.keyboard.press("Enter")
    question = page.get_by_role(
        "group", name="How should 4.3 change the cache key?", exact=True
    )
    expect(question).to_be_focused()
    expect(question).to_be_in_viewport()


def test_read_leaves_native_anchoring_to_keep_a_place_without_a_stand_in(
    firefox_browser, serve
):
    """Read closes the disclosure being read and one above it. The next section
    comes into view by native anchoring even though the folded page still scrolls."""
    page = open_page(firefox_browser, serve(incident_with_rows(disclosures=True)))
    resized(page, 1440, 900)
    depth(page, "Everything")
    expect(page.locator("#rows")).to_be_visible()
    read_rows_at(page, -100)

    depth(page, "Read")
    expect(page.locator("#rows")).to_be_hidden()
    rendered(page)
    expect(page.locator("#incident-missed h2")).to_be_in_viewport()


def centre_x(locator):
    box = locator.bounding_box()
    return box["x"] + box["width"] / 2


def test_pointing_at_a_depth_hangs_each_depth_s_page_under_its_button(serve, browser):
    """Each depth says under its word how long it takes to read. Pointing at one hangs
    each depth's page under its own button, Skim's shortest and Everything's longest,
    with Leaf's own preview face unseen, and fades on the page what Skim would fold. A
    press on another depth keeps them up the whole time it is held and as it is let go,
    however long it was held, and moves the frame to it; Escape puts them away and
    leaves focus on the depth."""
    page = open_page(clocked(browser), serve(DIAL_PAGE))
    buttons = page.locator("lf-dial .lf-dial-depth")
    expect(buttons.locator(".lf-dial-time")).to_have_text([re.compile(r"\d+ min")] * 3)
    panel = page.locator(".lf-dial-hang-panel")
    sheets = panel.locator(".lf-dial-hang-page")
    frame = panel.locator(".lf-dial-hang-frame")
    read = buttons.filter(has_text="Read")
    read.hover()
    expect(panel).to_have_attribute("data-lf-open", "")
    expect(page.locator(PREVIEW)).to_have_attribute("data-lf-face", "unseen")
    expect(page.locator(PREVIEW)).to_be_hidden()
    page.wait_for_function("() => document.getAnimations().length === 0")
    for i in range(3):
        assert centre_x(sheets.nth(i)) == pytest.approx(centre_x(buttons.nth(i)), abs=1)
    heights = [sheets.nth(i).bounding_box()["height"] for i in range(3)]
    assert heights[0] < heights[1] <= heights[2]
    assert centre_x(frame) == pytest.approx(centre_x(read), abs=1)
    buttons.filter(has_text="Skim").hover()
    expect(page.locator('[data-lf-dial-ghost="goes"]').first).to_be_attached()

    everything = buttons.filter(has_text="Everything")
    everything.hover()
    page.mouse.down()
    # The sheets would go a frame after the press puts Leaf's preview away.
    one_frame(page)
    one_frame(page)
    expect(panel).to_have_attribute("data-lf-open", "")
    panel.evaluate(
        """panel => new MutationObserver(() => {
          if (!panel.hasAttribute("data-lf-open")) panel.dataset.closed = "";
        }).observe(panel, {attributes: true, attributeFilter: ["data-lf-open"]})"""
    )
    page.mouse.up()
    expect(page.locator("details[open]")).to_have_count(len(SECTIONS))
    # Past the dwell that would bring back sheets the release had put away.
    dwelt(page)
    expect(panel).to_have_attribute("data-lf-open", "")
    assert panel.get_attribute("data-closed") is None
    page.wait_for_function("() => document.getAnimations().length === 0")
    assert centre_x(frame) == pytest.approx(centre_x(everything), abs=1)

    page.keyboard.press("Escape")
    expect(panel).not_to_have_attribute("data-lf-open", "")
    expect(page.get_by_role("radio", name=re.compile("^Everything"))).to_be_focused()


def test_the_sheets_hang_once_the_pointer_rests_and_never_while_it_crosses(
    browser, serve
):
    """The sheets are part of the dial (`lfDrawsPreview`), so they hang once a pointer
    has rested on a depth for `SETTLE`, short of the `DWELL` a tooltip waits, and never
    while the pointer is still moving, however long it takes to cross a depth
    (annotations/preview.js)."""
    page = open_page(clocked(browser), serve(DIAL_PAGE))
    timers = page.evaluate("async () => (await window.__lfCheckApi()).PREVIEW_TIMERS")
    assert timers["SETTLE"] < timers["DWELL"]
    tip = page.locator(PREVIEW)
    panel = page.locator(".lf-dial-hang-panel")
    depths = page.locator("lf-dial .lf-dial-depth")
    first, read, last = (depths.nth(i).bounding_box() for i in range(3))
    y = read["y"] + read["height"] / 2
    start, end = first["x"] - 40, last["x"] + last["width"] + 40
    page.mouse.move(start, y)
    rendered(page)
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    # Half a pixel a millisecond, so the pointer spends longer than `SETTLE` on each depth.
    x = start
    while x < end:
        x = min(x + 8, end)
        page.mouse.move(x, y)
        page.clock.run_for(16)
        assert not tip.evaluate("tip => tip.matches(':popover-open')"), x
    assert read["width"] / 0.5 > timers["SETTLE"]
    page.clock.run_for(timers["DWELL"])
    assert not tip.evaluate("tip => tip.matches(':popover-open')")

    # A move onto another element inside the depth, which the platform tells as a
    # `pointerover` before the `pointermove`, at the same whole pixel, starts the rest
    # again too. The depth's own children lie under its face, so a test element stands
    # over its right half.
    depths.nth(1).evaluate(
        """depth => {
          const half = document.createElement("b");
          half.style.cssText = "position: absolute; inset-block: 0; " +
            "inset-inline-end: 0; inline-size: 50%; z-index: 1";
          depth.append(half);
        }"""
    )
    page.mouse.move(round(read["x"] + read["width"] / 4), round(y))
    page.clock.run_for(timers["SETTLE"] - 20)
    page.mouse.move(round(read["x"] + read["width"] * 3 / 4), round(y))
    page.clock.run_for(timers["SETTLE"] - 1)
    assert not tip.evaluate("tip => tip.matches(':popover-open')")
    page.clock.run_for(1)
    assert tip.evaluate("tip => tip.matches(':popover-open')")
    expect(tip).to_have_attribute("data-lf-face", "unseen")
    page.clock.resume()
    expect(panel).to_have_attribute("data-lf-open", "")


def test_nothing_around_the_dial_previews_between_its_depths(browser, serve):
    """Between its depths, before the pointer has rested on one, the dial says that
    nothing previews (`false`), so an element around it previews nothing there, after a
    tooltip's `DWELL` too."""
    page = open_page(clocked(browser), serve(DIAL_PAGE))
    timers = page.evaluate("async () => (await window.__lfCheckApi()).PREVIEW_TIMERS")
    tip = page.locator(PREVIEW)
    depths = page.locator("lf-dial .lf-dial-depth")
    first, read = (depths.nth(i).bounding_box() for i in range(2))
    y = read["y"] + read["height"] / 2
    page.mouse.move(first["x"] - 40, y)
    rendered(page)
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.mouse.move((first["x"] + first["width"] + read["x"]) / 2, y)
    # Standing by the dial, so the window has room for it wherever the pointer reads it.
    page.evaluate(
        """() => {
          const dial = document.querySelector("lf-dial");
          dial.parentElement.lfPreview = () => ({ name: "Around the dial", at: dial });
        }"""
    )
    page.clock.run_for(timers["DWELL"] * 2)
    assert not tip.evaluate("tip => tip.matches(':popover-open')")

    page.mouse.move(first["x"] - 40, y)
    page.clock.run_for(timers["DWELL"])
    expect(tip).to_contain_text("Around the dial")
    page.clock.resume()


def test_pointing_at_read_after_turning_to_skim_outlines_the_gaps(browser, serve):
    page = open_page(clocked(browser), serve(DIAL_PAGE))
    resized(page, 1200, 900)
    depth(page, "Skim")
    gaps = page.locator(".lf-dial-more")
    expect(gaps).to_have_count(len(SECTIONS))

    page.locator('lf-dial .lf-dial-depth[value="read"]').hover()
    expect(page.locator(".lf-dial-hang-panel")).to_have_attribute("data-lf-open", "")
    expect(gaps.and_(page.locator('[data-lf-dial-ghost="comes"]'))).to_have_count(
        len(SECTIONS)
    )


def test_a_folded_block_that_sets_its_own_height_takes_no_room(browser, serve):
    """A folded `lf-diagram` kept the 170px its package's `min-block-size` reserved, so
    Skim left a blank gap where the drawing was. A block Skim folds takes no room
    whatever height the page or its package gave it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Dial",
                '<h1>Report</h1><lf-dial id="dial">'
                '<section id="flow"><h2>Flow</h2>'
                '<p class="gist" id="flow-gist">Every order ends in one queue.</p>'
                '<div id="drawn">A sized block.</div></section>'
                '<section id="next"><h2 id="next-heading">Next</h2>'
                '<p class="gist">The warehouse picks in order.</p></section>'
                "</lf-dial>",
                head="<style>#drawn { block-size: 240px; min-block-size: 170px; }</style>",
            )
        ),
    )
    depth(page, "Skim")
    expect(page.locator("#drawn")).to_have_attribute("hidden", "until-found")
    expect(page.locator("#drawn")).to_be_hidden()


SQUARE = '<svg viewBox="0 0 10 10" width="40" height="40"><rect width="10" height="10"/></svg>'


def test_skim_keeps_what_the_author_marks_whatever_it_is(browser, serve):
    """Skim kept every picture by a list of tags, so it folded a video or a canvas a
    skimmer needed and kept pictures one didn't. Skim keeps whatever the author marks
    `.gist`, of any kind, and the heading above it: a figure with its caption, a chart, a
    video, a canvas, a picture in a tab, a picture marked inside a figure, with the
    figure's caption, and a paragraph or list item holding a gist, whole, words and
    links beside it included. A picture the author didn't mark folds with the words
    around it, headings inside it included, and so does an `aside`. A section, list
    item or aside of blocks is laid out in place, a button among its blocks included,
    so a gist in one keeps its support folded. A gist or heading inside a closed
    disclosure stays closed, since Skim shows nothing Read doesn't, so a section
    holding only those folds whole."""
    chart = (
        '<lf-chart class="gist" id="latency-chart"><pre>{ ariaLabel: "p99 by hour", '
        "marks: [Plot.lineY([1, 3, 2])] }"
        "</pre></lf-chart>"
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Dial",
                '<h1>Report</h1><p class="lf-lede">What happened.</p>'
                '<lf-dial id="dial">'
                '<section id="cause"><h2 id="cause-heading">Cause</h2>'
                '<p class="gist" id="cause-gist">The key changed.</p>'
                '<p id="cause-0">How the key changed.</p>'
                f'<figure class="gist" id="key-figure">{SQUARE}'
                '<figcaption id="key-caption">The key, before and after.</figcaption>'
                "</figure>"
                f'<figure id="cause-aside">{SQUARE}</figure>'
                '<p id="cause-1">More detail.</p>'
                '<button id="cause-copy" type="button">Copy the key</button>'
                '<p id="shot-line">The dashboard then: <img class="gist" id="shot" '
                'alt="The dashboard" width="40" height="30"> at 3%.</p>'
                '<p id="unmarked-line"><img alt="The cache" width="40" height="30">'
                " The cache at 16:30.</p>"
                '<ul><li><p class="gist" id="finding-gist">4.2 changed the key.</p>'
                '<p id="finding-support">Found by diffing the releases.</p></li>'
                '<li><img class="gist" alt="Run 3" width="40" height="30"> '
                '<a id="run-link" href="#key-figure">Run 3</a> '
                '<em id="run-rate">hit rate 3%</em></li></ul>'
                '<aside id="cause-note"><p>The canary missed it.</p></aside>'
                '<aside><p class="gist" id="aside-gist">No flag guarded the key.</p>'
                '<p id="aside-support">Cache keys ship unflagged.</p></aside>'
                '<details id="cause-raw" open><summary id="cause-raw-summary">Raw'
                f'</summary><figure class="gist" id="cause-raw-figure">{SQUARE}'
                "</figure></details></section>"
                '<section id="latency"><h2 id="latency-heading">Latency</h2>'
                f'<figure id="latency-figure"><h4>Before</h4>{SQUARE}<h4>After</h4>'
                f"{SQUARE}<figcaption>p99 before and after.</figcaption></figure>"
                f'{chart}<p id="latency-0">p99 doubled.</p></section>'
                '<section id="demo"><h2 id="demo-heading">Demo</h2>'
                '<video class="gist" id="demo-video" width="40" height="30"></video>'
                '<canvas class="gist" id="demo-canvas" width="40" height="30"></canvas>'
                '<figure><img class="gist" id="demo-shot" alt="The checkout" '
                'width="40" height="30"><figcaption id="demo-caption">The checkout '
                "after the fix.</figcaption></figure>"
                '<p id="demo-0">Recorded on staging.</p></section>'
                '<section id="views"><h2 id="views-heading">Views</h2>'
                '<lf-tabs id="views-tabs"><lf-tab id="views-a" label="Before">'
                f'<figure class="gist" id="views-figure">{SQUARE}</figure></lf-tab>'
                '</lf-tabs><p id="views-0">Both views.</p></section>'
                '<section id="method" style="border: 1px solid">'
                '<h2 id="method-heading">Method</h2>'
                f'<figure id="method-figure">{SQUARE}</figure>'
                '<details id="method-raw"><summary>Raw</summary><h3>Runs</h3>'
                f'<figure class="gist" id="raw-figure">{SQUARE}</figure></details>'
                "</section></lf-dial>",
            )
        ),
    )
    depth(page, "Skim")
    for kept in (
        "#cause-heading",
        "#cause-gist",
        "#key-figure",
        "#key-caption",
        "#shot-line",
        "#finding-gist",
        "#aside-gist",
        "#run-link",
        "#run-rate",
        "#cause-raw-summary",
        "#cause-raw-figure",
        "#latency-heading",
        "#latency-chart",
        "#demo-heading",
        "#demo-video",
        "#demo-canvas",
        "#demo-shot",
        "#demo-caption",
        "#views-heading",
        "#views-figure",
    ):
        expect(page.locator(kept)).to_be_visible()
    for folded in (
        "#cause-0",
        "#cause-aside",
        "#cause-1",
        "#cause-copy",
        "#unmarked-line",
        "#finding-support",
        "#cause-note",
        "#aside-support",
        "#latency-figure",
        "#latency-0",
        "#demo-0",
        "#views-0",
        "#method",
        "#method-heading",
        "#method-figure",
        "#method-raw",
    ):
        expect(page.locator(folded)).to_be_hidden()
    depth(page, "Everything")
    expect(page.locator("#raw-figure")).to_be_visible()
    depth(page, "Read")
    expect(page.locator("main [hidden]")).to_have_count(0)


def test_a_dial_in_a_page_s_body_governs_the_body_alone(browser, serve):
    """A dial in the body of a page that keeps an aside beside it governs the body:
    Skim folds the body's blocks, leaves the aside's contents shown, sets no ⋯ among
    the page's regions, and leaves the aside and the body where they stood."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Dial",
                '<div id="body"><h1>Report</h1>'
                '<p class="lf-lede">What happened.</p><lf-dial id="dial">'
                + "".join(section(name, 3) for name in SECTIONS)
                + "</lf-dial></div>"
                '<aside id="route"><lf-toc id="contents"></lf-toc></aside>',
                head=KEPT_IN_VIEW,
                layout=None,
            )
        ),
    )
    resized(page, 1400, 900)
    regions = page.locator("main > *")
    across = "nodes => nodes.map(n => [n.getBoundingClientRect().x, n.offsetWidth])"
    before = regions.evaluate_all(across)
    depth(page, "Skim")
    expect(page.locator("#impact-0")).to_be_hidden()
    expect(page.locator("#contents")).to_be_visible()
    expect(page.locator("#route [data-lf-dial-folded]")).to_have_count(0)
    expect(regions).to_have_count(2)
    assert regions.evaluate_all(across) == before


def test_a_section_without_a_gist_folds_whole(browser, serve):
    """Skim kept every heading, so a section the author gave no gist still showed its
    heading over nothing. A heading stands only for a lede or gist it heads, in a
    `section`, in flat markup or inside a `header`, so such a section folds whole. It
    joins the gap before it, under one ⋯ whose preview names the sections it holds:
    a gist-less section after a nested one drew a second ⋯ under the first."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Dial",
                '<hgroup id="title"><h1>Report</h1></hgroup>'
                '<p class="lf-lede">What happened.</p><lf-dial id="dial">'
                '<section id="cause"><h2>Cause</h2>'
                '<p class="gist" id="cause-gist">The key changed '
                '(<a id="cause-link" href="#impact">see impact</a>).</p>'
                '<section id="detail"><h3 id="detail-heading">Detail</h3>'
                '<p id="detail-0">How the key changed.</p></section></section>'
                '<section id="method"><h2 id="method-heading">Method</h2>'
                '<p id="method-0">How we measured.</p></section>'
                '<section id="impact"><header><h2 id="impact-heading">Impact</h2>'
                '<p id="impact-byline">By the on-call team.</p></header>'
                '<p class="gist">Checkout slowed.</p></section>'
                '<h2 id="fix-heading">Fix</h2><p class="gist">Roll back.</p>'
                '<h3 id="steps-heading">Steps</h3><p id="steps-0">First this.</p>'
                '<h2 id="appendix-heading">Appendix</h2><p id="appendix-0">Raw.</p>'
                "</lf-dial>",
            )
        ),
    )
    depth(page, "Skim")
    for kept in (
        "#title h1",
        "#cause h2",
        "#cause-gist",
        "#impact-heading",
        "#fix-heading",
    ):
        expect(page.locator(kept)).to_be_visible()
    for folded in (
        "#detail-heading",
        "#method-heading",
        "#method-0",
        "#impact-byline",
        "#steps-heading",
        "#appendix-heading",
        "#appendix-0",
    ):
        expect(page.locator(folded)).to_be_hidden()
    # One ⋯ for each gap: Cause's rest with Method, the byline, and Fix's rest.
    expect(page.locator("main .lf-dial-more")).to_have_count(3)
    gap = page.locator("#cause .lf-dial-more button")
    assert preview_parts(gap) == ["Show the rest", "Detail", "Method"]
    assert preview_parts(page.locator("#impact .lf-dial-more button")) == [
        "Show the rest"
    ]
    # A top-level ⋯ sibling and authored link inside the flat dial keep Leaf's preview face.
    assert preview_parts(page.locator("lf-dial > .lf-dial-more button")) == [
        "Show the rest",
        "Steps",
        "Appendix",
    ]
    assert "Impact" in preview_parts(page.locator("#cause-link"))
    gap.click()
    expect(page.locator("#detail-heading")).to_be_visible()
    expect(page.locator("#method-heading")).to_be_visible()
    expect(page.locator("#appendix-heading")).to_be_hidden()
    depth(page, "Read")
    expect(page.locator("main [hidden]")).to_have_count(0)
