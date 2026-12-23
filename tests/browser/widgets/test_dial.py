"""A detail dial: Skim folds all but the lede, the gists and the headings above them
and keeps the reader's place, ⋯ unfolds one section, Everything opens every
closed detail, and Read takes back exactly what the dial changed."""

import re
from datetime import UTC, datetime, timedelta

import pytest
from playwright.sync_api import expect
from render_harness import (
    PREVIEW,
    REST_MS,
    clocked,
    dwelt,
    leaf_page,
    open_page,
    press_visible,
    resized,
    scroll_settled,
)

from leaf.source.render_probes import one_frame, rendered, wait_until_ready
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


def test_back_between_topics_returns_to_the_line(browser, serve):
    """One topic has a dial's bar at the window's top and the other none. A link between
    them lands its section clear of the bar, and Back returns the reader to the line they
    left, however often they go."""
    words = "".join(f"<p>Paragraph {n} of the overview.</p>" for n in range(60))
    dial = "".join(section(name, 3) for name in SECTIONS)
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Topics",
                '<h1>Topics</h1><lf-tabs id="topics" flow="page">'
                f'<lf-tab id="overview" label="Overview">{words}'
                '<p id="from">See <a id="to-cause" href="#cause">the cause</a>.</p>'
                f'{words}</lf-tab><lf-tab id="detail" label="Detail">'
                f'<lf-dial id="dial">{dial}</lf-dial></lf-tab></lf-tabs>',
            )
        ),
    )
    resized(page, 1440, 900)
    link = page.locator("#to-cause")
    page.locator("#from").evaluate(
        "p => scrollBy({ top: p.getBoundingClientRect().top - 400, behavior: 'instant' })"
    )
    scroll_settled(page)
    left = link.bounding_box()["y"]
    for _ in range(3):
        link.click()
        heading = page.locator("#cause h2")
        expect(heading).to_be_in_viewport()
        scroll_settled(page)
        bar = page.locator(".lf-dial-bar").bounding_box()
        assert heading.bounding_box()["y"] >= bar["y"] + bar["height"]
        page.go_back()
        expect(link).to_be_in_viewport()
        scroll_settled(page)
        assert link.bounding_box()["y"] == pytest.approx(left, abs=2)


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

    # The depths are one radio group: an arrow from Read chooses the depth beside it,
    # and keeps the place being read as a press does.
    read = page.get_by_role("radio", name=re.compile(r"^Read \d+ min$"))
    skim = page.get_by_role("radio", name=re.compile(r"^Skim \d+ min$"))
    read.focus()
    page.locator("#cause-1").evaluate(
        "p => document.scrollingElement.scrollTop += "
        "p.getBoundingClientRect().top - innerHeight * 0.25 + 10"
    )
    reading = top(page, "#cause-1")
    page.keyboard.press("ArrowLeft")
    expect(skim).to_be_focused()
    expect(skim).to_have_attribute("aria-checked", "true")
    expect(folded).to_have_count(4 * len(SECTIONS))
    assert abs(top(page, "#cause-gist") - reading) < 2
    page.keyboard.press("ArrowRight")
    expect(read).to_have_attribute("aria-checked", "true")
    expect(folded).to_have_count(0)


def test_an_opened_gap_and_its_place_outlast_a_reload_and_back(browser, serve):
    """A gap opened at Skim, by its ⋯ or by a link into it, is still open with the reader
    where they were after a reload and after going to another page and Back; pressing
    Skim folds it for good."""
    url = serve(DIAL_PAGE.replace("What happened.", '<a href="#owners-2">Owners</a>'))
    page = open_page(browser, url)
    depth(page, "Skim")
    page.get_by_role("link", name="Owners").click()
    expect(page.locator("#owners-2")).to_be_focused()
    page.locator("#cause .lf-dial-more button").click()
    expect(page.locator("#cause-0")).to_be_focused()
    page.locator("#owners-2").evaluate(
        "p => document.scrollingElement.scrollTop += "
        "p.getBoundingClientRect().top - innerHeight * 0.25 + 10"
    )
    reading = top(page, "#owners-2")

    def returned():
        wait_until_ready(page)
        for block in ("#cause-0", "#owners-2"):
            expect(page.locator(block)).to_be_visible()
        expect(page.locator("#impact-0")).to_be_hidden()
        assert abs(top(page, "#owners-2") - reading) < 2

    page.reload()
    returned()
    page.goto("about:blank")
    page.go_back()
    returned()

    depth(page, "Skim")
    expect(page.locator("#owners-2")).to_be_hidden()
    page.reload()
    wait_until_ready(page)
    expect(page.locator("[data-lf-dial-folded][hidden]")).to_have_count(
        4 * len(SECTIONS)
    )


def words(count, word="word"):
    return " ".join([word] * count)


def test_each_depth_s_time_counts_the_words_and_pictures_it_shows(browser, serve):
    """Each depth's time is its words at 238 a minute and 12 seconds a picture: Skim
    counts the heading and the gist it keeps, Read the page as written with a closed
    detail's summary but not its body, and Everything the detail's body too."""
    picture = '<img alt="The hit rate" width="40" height="30">'
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Dial",
                '<h1>Report</h1><lf-dial id="dial"><section><h2>Cause</h2>'
                f'<p class="gist">{words(475)}</p><p>{words(714)}</p>'
                f"<figure>{picture * 3}</figure>"
                f"<details><summary>Method</summary><p>{words(952)}</p></details>"
                "</section></lf-dial>",
            )
        ),
    )
    # Skim: 476 words, 2.0 min. Read: 1,191 words and three pictures, 5.6 min.
    # Everything: 2,143 words and three pictures, 9.6 min.
    expect(page.locator("lf-dial .lf-dial-time")).to_have_text(
        ["2 min", "6 min", "10 min"]
    )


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


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_turn_that_glides_brings_the_questions_mark_along(request, serve, engine):
    """The question a margin mark stands beside glides to its new place as the user
    turns to Skim and back, and the mark stands beside it again each time."""
    page = open_page(
        request.getfixturevalue(engine), serve(named_source("incident-report"))
    )
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    page.locator("#incident-fix-ask").evaluate(
        "ask => scrollBy({top: ask.getBoundingClientRect().top - innerHeight * 0.3, "
        "behavior: 'instant'})"
    )
    rendered(page)
    mark = '[data-lf-margin-for="incident-fix-ask"] .lf-margin-marker'

    def beside():
        ask = top(page, "#incident-fix-ask")
        rendered(page)
        return top(page, mark) - ask

    stood = beside()
    for label in ("Skim", "Read"):
        depth(page, label)
        assert beside() == pytest.approx(stood, abs=2), label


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


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
@pytest.mark.parametrize("nested", [False, True])
def test_read_stands_a_closed_disclosure_where_its_words_were_read(
    request, serve, engine, nested
):
    """Read closes the long disclosure being read and one above it, and the summary
    left showing takes the place of the words folded under it. One already in view
    stays where it is."""
    source = incident_with_rows(disclosures=True)
    if nested:
        source = source.replace(
            "<details><summary>Supplemental rows</summary>",
            "<details><summary>Supplemental</summary><details><summary>Rows</summary>",
        ).replace("row 80\n</pre></details>", "row 80\n</pre></details></details>")
    page = open_page(request.getfixturevalue(engine), serve(source))
    resized(page, 1440, 900)
    summary = page.locator("summary", has_text="Supplemental")

    depth(page, "Everything")
    read_rows_at(page, -700)
    depth(page, "Read")
    expect(page.locator("#rows")).to_be_hidden()
    rendered(page)
    assert 0 < summary.bounding_box()["y"] < page.viewport_size["height"] / 3

    depth(page, "Everything")
    read_rows_at(page, 180)
    stood = summary.bounding_box()["y"]
    assert stood > 0
    depth(page, "Read")
    expect(page.locator("#rows")).to_be_hidden()
    rendered(page)
    assert summary.bounding_box()["y"] == pytest.approx(stood, abs=2)


def centre_x(locator):
    box = locator.bounding_box()
    return box["x"] + box["width"] / 2


def test_pointing_at_a_depth_hangs_each_depth_s_page_under_its_button(serve, browser):
    """Each depth says under its word how long it takes to read. Pointing at one hangs
    each depth's page under its own button, all one width, Skim's shortest and
    Everything's longest, and fades on the page what Skim would fold. A press on another
    depth keeps them up the whole time it is held and as it is let go,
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
    expect(page.locator(PREVIEW)).to_have_count(0)
    page.wait_for_function("() => document.getAnimations().length === 0")
    for i in range(3):
        assert centre_x(sheets.nth(i)) == pytest.approx(centre_x(buttons.nth(i)), abs=1)
    boxes = [sheets.nth(i).bounding_box() for i in range(3)]
    heights = [box["height"] for box in boxes]
    assert heights[0] < heights[1] <= heights[2]
    assert [box["width"] for box in boxes] == pytest.approx([boxes[0]["width"]] * 3)
    assert centre_x(frame) == pytest.approx(centre_x(read), abs=1)
    buttons.filter(has_text="Skim").hover()
    expect(page.locator('[data-lf-dial-ghost="goes"]').first).to_be_attached()

    everything = buttons.filter(has_text="Everything")
    everything.hover()
    page.mouse.down()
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
    """The sheets hang once a pointer has held still on a depth, sooner than a tooltip
    would open, and never while the pointer is still moving, however long it takes to
    cross a depth."""
    page = open_page(clocked(browser), serve(DIAL_PAGE))
    panel = page.locator(".lf-dial-hang-panel[data-lf-open]")
    depths = page.locator("lf-dial .lf-dial-depth")
    first, read, last = (depths.nth(i).bounding_box() for i in range(3))
    y = read["y"] + read["height"] / 2
    start, end = first["x"] - 40, last["x"] + last["width"] + 40
    page.mouse.move(start, y)
    rendered(page)
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    # Half a pixel a millisecond, so the pointer spends over a tenth of a second on each.
    x = start
    while x < end:
        x = min(x + 8, end)
        page.mouse.move(x, y)
        page.clock.run_for(16)
        assert not panel.count(), x
    assert read["width"] / 0.5 > 100
    page.clock.run_for(REST_MS)
    assert not panel.count()
    page.mouse.move(read["x"] + read["width"] / 2, y)
    page.clock.run_for(REST_MS // 4)
    page.clock.resume()
    expect(panel).to_have_count(1)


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


def test_a_phones_dial_leaves_no_letters_beside_it(webkit_browser, serve):
    """Stuck over a phone's column, the dial covers each passing line whole, and a tap
    there still turns it."""
    paragraphs = "".join(
        f"<p>{'The heater shared a breaker with the lights. ' * 6}</p>"
        for _ in range(12)
    )
    context = webkit_browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(
        webkit_browser,
        serve(
            leaf_page(
                "Outage",
                "<h1>Outage</h1>"
                '<lf-dial id="depth"><section id="cause"><h2>Cause</h2>'
                f'<p class="gist">A frozen sensor.</p>{paragraphs}</section></lf-dial>',
            ),
            packages=("reading", "detail"),
        ),
        context=context,
    )
    page.evaluate("scrollTo(0, 900)")
    rendered(page)
    dial = page.locator("#depth").get_by_role("radiogroup")
    strip, column = dial.bounding_box(), page.locator("#cause").bounding_box()
    assert strip["y"] >= 0
    assert strip["x"] <= column["x"]
    assert strip["x"] + strip["width"] >= column["x"] + column["width"]
    skim = dial.get_by_role("radio", name="Skim")
    press_visible(page, skim, touch=True)
    expect(skim).to_have_attribute("aria-checked", "true")
