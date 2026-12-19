"""Options, samples, and decision presentation tests."""

import io
import math
import re

import pytest
from interact_support import (
    end_work_on,
    record_claim,
    working,
)
from playwright.sync_api import expect
from render_cases_interaction import (
    EXHIBIT_EXTENT,
    QUESTION_PAGE,
    QUESTION_WITH_CONTEXT_PAGE,
    SAMPLE_EXAMPLES,
    live_url,
)
from render_harness import (
    SAMPLE_PAGE,
    active_digit_bindings,
    available_commands,
    leaf_page,
    open_page,
    open_views_holding,
    resized,
    rgb_pixel,
    round_trip,
    sending,
    stamp_page,
    told,
    wait_for_revision,
    write,
)

from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered, start_near_work, wait_until_ready
from leaf_dev.browser import PANEL_THREAD

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_selected_question_keeps_one_action_context_while_tab_reaches_its_field(
    browser, serve
):
    """The question owns its numbered actions wherever focus stands inside it.

    Tab traverses the real controls without replacing that action map. Another option is
    the next numbered route into its shared text box rather than an Enter alias on a mark.
    """
    url = serve(QUESTION_WITH_CONTEXT_PAGE)
    page = open_page(browser, url)

    page.keyboard.press("m")
    mark = page.locator("#storage-evict .lf-pick")
    # The question's own numbered actions are what the keys reach, under the one context the
    # question owns, with Escape's way out of the current location beside them as it is
    # anywhere the user is holding something.
    assert active_digit_bindings(page) == "1–3"
    assert "Escape" in available_commands(page)["navigation.release"]
    option_hints = page.locator("#storage-options lf-option .lf-key-badge")
    expect(option_hints).to_have_text(["1", "2"])
    expect(option_hints.first).to_be_visible()
    write_hint = page.locator("#storage-options .lf-another > .lf-key-badge")
    box = page.locator("#storage-options .lf-another leaf-text")
    expect(write_hint).to_have_text("3")
    expect(write_hint).to_be_visible()

    # Enter has no invented meaning on the question or an option mark. Tab enters the real
    # controls, while the same question-owned numbers and binding badges remain visible there.
    page.keyboard.press("Enter")
    expect(page.locator("#storage-decision")).to_be_focused()
    page.keyboard.press("3")
    expect(box).to_be_focused()
    expect(write_hint).to_be_hidden()
    page.close()

    page = open_page(browser, serve(QUESTION_WITH_CONTEXT_PAGE))
    page.keyboard.press("m")
    mark = page.locator("#storage-evict .lf-pick")
    box = page.locator("#storage-options .lf-another leaf-text")
    page.keyboard.press("Tab")
    expect(mark).to_be_focused()
    expect(mark).to_have_attribute("role", "checkbox")
    expect(mark).to_have_attribute("aria-checked", "false")
    expect(
        page.locator("#storage-options lf-option .lf-key-badge:not(:empty)")
    ).to_have_text(["1", "2"])
    assert active_digit_bindings(page) == "1–3"
    assert "Escape" in available_commands(page)["navigation.release"]
    page.keyboard.press("Enter")
    expect(mark).to_be_focused()
    expect(box).not_to_be_focused()
    expect(page.locator("#storage-options lf-option[selected]")).to_have_count(0)

    # The controls remain in document order: the other mark, then the text box.
    # An option title is one line: Shift+Enter leaves it intact; Enter submits it.
    page.keyboard.press("Tab")
    expect(page.locator("#storage-stop .lf-pick")).to_be_focused()
    page.keyboard.press("Tab")
    expect(box).to_be_focused()
    write(box, "Keep both layers")
    expect(box).to_have_attribute("one-line", "")
    page.keyboard.press("Shift+Enter")
    expect(box).to_have_js_property("value", "Keep both layers")
    expect(box).to_have_attribute("aria-keyshortcuts", "Enter Meta+Enter Control+Enter")
    expect(page.locator("#storage-options lf-option[data-lf-added]")).to_have_count(0)
    page.keyboard.press("Enter")
    added = page.locator("#storage-options lf-option[data-lf-added]")
    expect(added).to_contain_text("Keep both layers")
    expect(added.locator(".lf-option-words")).to_have_css("white-space", "normal")
    expect(added.locator("br")).to_have_count(0)
    page.close()

    page = open_page(browser, serve(QUESTION_WITH_CONTEXT_PAGE))
    page.keyboard.press("m")
    page.keyboard.press("Tab")
    mark = page.locator("#storage-evict .lf-pick")
    expect(mark).to_be_focused()
    page.keyboard.press("2")
    expect(page.locator("#storage-stop")).to_have_attribute("selected", "")
    chosen = page.locator("#storage-stop .lf-pick")
    # The digit acts within the question without turning binding selection into focus
    # navigation; the user remains on the control they tabbed to.
    expect(mark).to_be_focused()
    expect(chosen).to_have_attribute("role", "checkbox")
    expect(chosen).to_have_attribute("aria-checked", "true")
    expect(page.locator("#storage-options .lf-another leaf-text")).not_to_be_focused()
    page.close()

    # Native focus scrolling reads the floating panel as part of the root scrollport's
    # unavailable foot. In a phone window the field otherwise lands underneath the panel:
    # geometrically in the viewport, but neither visible nor operable as the next stop.
    #
    # Short enough that the question's own foot is under the panel when the user arrives,
    # which is the only arrangement in which the claim can be read at all. With the whole
    # question on screen a Tab stop is already where the browser would put it, nothing
    # scrolls, and the reading goes green over the travel it is about; the assertion
    # before the presses says so rather than leaving it to the window's height to be
    # right. Chrome's focus scroll moves a stop only when it stands wholly outside the
    # padded band, so the window is one where the arrival leaves the field wholly under
    # the panel.
    page = open_page(browser, serve(QUESTION_WITH_CONTEXT_PAGE))
    resized(page, 390, 600)
    clearance = """() => document.querySelector('.lf-fp-card').getBoundingClientRect().top
      - document.querySelector('#storage-options .lf-another')
        .getBoundingClientRect().bottom"""
    # An unframed page question arrives in two document scrolls, an instant one to reveal it
    # and a glide onto its region, and a Tab pressed into the glide reads a position the
    # page is only passing through: it goes on to its own destination afterwards and takes
    # the measurement with it. Motion is not what this reads, so the arrival is asked to
    # make none — under reduced motion `scrollBehavior()` is `instant`, both scrolls land
    # inside the press, and there is no settling frame for the presses below to race.
    page.emulate_media(reduced_motion="reduce")
    page.keyboard.press("m")
    covered = page.evaluate(clearance)
    assert covered < 0, f"the arrival left the add field {covered}px clear of the panel"
    for _ in range(3):
        page.keyboard.press("Tab")
    box = page.locator("#storage-options .lf-another leaf-text")
    expect(box).to_be_focused()
    # The browser's own reveal can leave the field under the panel; Leaf lands a Tab's
    # arrival above it at the next render (readings/landing-scroll.js, `landArrival`),
    # so the reading waits for that render rather than racing it.
    rendered(page)
    landed = page.evaluate(clearance)
    assert landed >= 0, f"the panel covers the add field by {-landed}px"


def test_a_widget_without_a_thread_says_what_the_agent_is_doing(browser, serve):
    """A page widget is a first-class work subject even before anybody comments.

    A board card receives its page-edge margin entry without inventing a comment
    thread. Unrelated versions leave the board claim in force, while a claim made on v2
    does not leak backward into a pinned v1 tab.
    """
    work_page = QUESTION_PAGE.replace(
        '<h1 id="h">Three jobs</h1>',
        '<h1 id="h">Three jobs</h1>\n'
        # A board left at its own width is wider than the column, so its card's row
        # would be a pin, which a status-only row never is; one within the column
        # stands its row in the rail.
        '<lf-board id="work-board" style="max-width: 20rem">'
        '<lf-column id="work-now" label="In flight">\n'
        '  <lf-card id="card-migration" label="Run the migration"><strong>Run the migration</strong> '
        "Check the shard before cutover.</lf-card>\n"
        '</lf-column><lf-column id="work-next" label="Next"></lf-column>\n'
        '<lf-column id="work-done" label="Done"></lf-column></lf-board>',
    )
    url = serve(work_page)
    page = open_page(browser, live_url(url))
    d = serve.page_dir
    record_claim(d)

    def claim(subject, detail):
        working(d, detail, subject=subject)
        told(page)

    claim("card-migration", "checking the shard")

    card_button = page.locator(
        '[data-lf-margin-for="card-migration"] > .lf-margin-marker'
    )
    expect(card_button).to_have_attribute("data-lf-kinds", "activity")
    expect(card_button).to_be_visible()
    expect(card_button.locator(".lf-margin-entry-icon")).to_have_attribute(
        "data-lf-icon", "activity"
    )
    expect(card_button).to_have_attribute(
        "aria-label", re.compile("checking the shard")
    )
    card_button.click()
    expect(page.locator(".lf-live")).to_contain_text("checking the shard")
    expect(page.locator(".lf-page-thread")).to_have_count(0)
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    expect(page.locator("#card-migration .lf-msg-sending")).to_have_count(0)
    expect(card_button).to_have_class(re.compile(r"\blf-margin-entry\b"))
    card_button.evaluate("node => { node.dataset.identityProbe = 'kept' }")

    # An unrelated version leaves the card coordinate in force.
    stamp_page(d, work_page, "Elsewhere")
    wait_for_revision(page, 2)
    expect(card_button).to_have_attribute("data-identity-probe", "kept")

    # A task opened on v2 belongs to v2 and does not appear in a pinned v1 page.
    end_work_on(d, "card-migration")
    claim("card-migration", "checking the fallback")
    expect(card_button).to_have_attribute(
        "aria-label", re.compile("checking the fallback")
    )
    pinned = open_page(browser, url, pin=True)
    expect(
        pinned.locator('[data-lf-margin-for="card-migration"] > .lf-margin-marker')
    ).to_have_count(0)
    pinned.close()

    end_work_on(d, "card-migration")
    stamp_page(d, work_page, "Local work complete")
    wait_for_revision(page, 3)
    expect(page.locator(".lf-msg-sending")).to_have_count(0)


@pytest.mark.parametrize(
    "source",
    [SAMPLE_PAGE, *SAMPLE_EXAMPLES],
    ids=["fixture", *(p.stem for p in SAMPLE_EXAMPLES)],
)
def test_the_gutter_runs_beside_the_exhibit_and_no_further(source, browser, serve):
    """The gutter marks what is quoted and nothing else, at both ends, and two separate
    things had to be true for that. The "quoted" note over the bar is the theme's word
    *about* the region rather than a word in it, and the bar opened at the note, drawing
    the marking around a line the page never said. And a table cell is a margin barrier,
    so the room the exhibit's outermost blocks reserve against neighbours they haven't
    got could not collapse out and was painted as bar instead — sixteen pixels of it
    over the first card and under the last, on every sample shipped.

    Geometry can't answer the top. The element's own rect is the table wrapper's and
    takes in the caption, while the bar is painted on the table box inside it, which
    nothing in the DOM is a handle on — so a rect comparison passes exactly as well
    with the note back inside the marking. The pixels in the bar's own column are the
    reading, and each edge is read in a strip of its own with that edge brought to the
    middle of the window: a clip is the viewport's, so one strip over the whole bar
    would cap the sweep at the tallest exhibit a window can hold.

    Driven over every sample in the corpus rather than the fixture alone, because
    what the theme can reach is the sample's direct children and what it cannot is
    whichever widget hands its boxes to the flow instead. That gap is invisible in the
    stylesheet and shows only as a bar longer than what it marks, so the corpus is
    where the next one gets caught."""
    from PIL import Image  # a dev dependency already, for the demo recorder

    # Serve each example with its data and history: live samples can select
    # authored threads as part of the exhibit.
    page = open_page(browser, serve(source))
    # A live sample's frame takes its child's height once the child starts, which it
    # does as it nears the window, so every one starts before the gutters are read.
    start_near_work(page)
    scale = page.evaluate("() => devicePixelRatio")
    # Rendered, not merely present. A sample inside a tab panel the page is not
    # showing sits in skipped content, which still reports its last laid-out rect — a
    # position the page cannot be scrolled to, since the room it names is not in the
    # document's height. `checkVisibility` is the question `lf-suggestion` already asks
    # for the same reason.
    samples = page.locator("lf-sample").evaluate_all(
        "elements => elements.map(sample => sample.id)"
    )
    assert samples, "this page declares no sample: the reading below asserts nothing"

    for spec in samples:
        sample = page.locator(f"#{spec}")
        open_views_holding(page, sample)
        assert sample.evaluate("el => el.checkVisibility()"), (
            f"{spec} remained hidden after opening its tabs"
        )
        # A live sample paints its gutter on the exhibit around its frame, since its
        # host controls cannot be the table's second caption.
        painter = page.locator(f"#{spec}").evaluate(
            "el => el.querySelector(':scope > .lf-sample-view > .lf-sample-exhibit')"
            " ? `#${el.id} .lf-sample-exhibit` : `#${el.id}`"
        )
        # Computed style can write the bar's colour in oklab, so it is painted on a
        # canvas to read its sRGB channels.
        ink = tuple(
            page.locator(painter).evaluate(
                """el => {
                    const context = document.createElement('canvas')
                        .getContext('2d', {willReadFrequently: true});
                    context.fillStyle = getComputedStyle(el).borderLeftColor;
                    context.fillRect(0, 0, 1, 1);
                    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
                }"""
            )
        )
        found = {}
        for edge in ("top", "bottom"):
            # `instant`, because the page asks for smooth scrolling and a read taken
            # while one is still gliding is of wherever it had got to — which passes on
            # a short page, where the glide is over before the next call lands, and
            # failed on the corpus, where the same delta is thousands of pixels.
            # Align the viewport with the pixel grid. Firefox keeps a fractional
            # scroll offset in the rects but paints the strip at whole pixels.
            page.evaluate(
                """([id, edge]) => {
                    const r = document.getElementById(id).getBoundingClientRect();
                    const y = edge === 'top' ? r.top : r.bottom;
                    document.scrollingElement.scrollTo({
                        top: Math.round(scrollY + y - innerHeight / 2),
                        behavior: 'instant',
                    });
                }""",
                [spec, edge],
            )
            box = page.locator(f"#{spec}").bounding_box()
            exhibit = page.evaluate(EXHIBIT_EXTENT, spec)

            # A column one pixel wide inside the 3px bar, running from outside the
            # marking to well inside it, and read from the inside out: stopping at the
            # first pixel that isn't the bar's keeps a glyph of the note's that happens
            # to antialias through this colour from being a bar the run can reach.
            #
            # The clip's top is floored first and the reading counts from the floored
            # value, because a clip is asked for in CSS pixels and Chrome truncates the
            # rect before it scales — a pixel of unmodelled bias, against a gap of four.
            REACH = 40  # far enough inside the bar to start in it, and to give a number
            near, far = (
                (box["y"], exhibit["top"] + REACH)
                if edge == "top"
                else (exhibit["bottom"] - REACH, box["y"] + box["height"] + REACH)
            )
            clip = {
                "x": box["x"] + 1,
                "y": math.floor(near),
                "width": 1,
                "height": math.ceil(far) - math.floor(near),
            }
            on_screen = page.evaluate(
                "([y, h]) => y >= 0 && y + h <= innerHeight",
                [clip["y"], clip["height"]],
            )
            assert on_screen, (
                f"#{spec}'s {edge} strip is not wholly on screen ({clip}): a "
                f"screenshot clip is the viewport's, so the scan would read a "
                f"truncated image"
            )
            strip = Image.open(io.BytesIO(page.screenshot(clip=clip))).convert("RGB")
            # The pixels answer for the geometry only if nothing moved between the two
            # reads: a layout change landing between them makes the strip read as a bar
            # of the wrong length, which the edge asserts below would blame on the theme.
            settled = (
                page.locator(f"#{spec}").bounding_box(),
                page.evaluate(EXHIBIT_EXTENT, spec),
            )
            assert settled == (box, exhibit), (
                f"#{spec} moved while its {edge} strip was taken: {(box, exhibit)} "
                f"before the screenshot, {settled} after — the page was still "
                f"settling, so the strip does not read the gutter the rects describe"
            )
            assert strip.height == clip["height"] * scale, (
                f"the clip asked for {clip['height']} CSS px at dpr {scale} and came "
                f"back {strip.height} device px: the arithmetic below no longer "
                f"locates its edge"
            )
            rows = [rgb_pixel(strip, (0, y)) for y in range(strip.height)]
            if edge == "bottom":
                rows.reverse()  # both edges read from the far end of the strip inward
            painted = 0
            while painted < len(rows) and all(
                abs(a - b) <= 6 for a, b in zip(rows[-1 - painted], ink, strict=True)
            ):
                painted += 1
            # Where the bar's colour shows anywhere in the strip separates a bar that
            # ends short of the exhibit from a strip taken of a frame painted before the
            # scroll above, whose bar stands where the page stood before it.
            inked = [
                y / scale
                for y in range(strip.height)
                if all(
                    abs(a - b) <= 6
                    for a, b in zip(rgb_pixel(strip, (0, y)), ink, strict=True)
                )
            ]
            assert painted, (
                f"#{spec}: no gutter painted in the column beside the exhibit at the "
                f"{edge} ({rows[-1]}) — the bar is unpainted, or it is more than "
                f"{REACH}px away from the exhibit it marks. The strip ({clip}) holds "
                f"the bar's colour "
                + (f"from {inked[0]} to {inked[-1]}px down it" if inked else "nowhere")
            )
            found[edge] = (
                clip["y"] + (len(rows) - painted) / scale
                if edge == "top"
                else clip["y"] + painted / scale
            )
            found[f"{edge}-exhibit"] = exhibit[edge]

        assert abs(found["top"] - found["top-exhibit"]) <= 1, (
            f"#{spec}'s marking begins at {found['top']} and the exhibit at "
            f"{found['top-exhibit']}: the bar runs beside something the page did not "
            f"say, or begins after what it marks"
        )
        assert abs(found["bottom"] - found["bottom-exhibit"]) <= 1, (
            f"#{spec}'s marking ends at {found['bottom']} and the exhibit at "
            f"{found['bottom-exhibit']}: the bar outlives what it marks — most likely "
            f"a trailing margin inside a child that generates no box, which the "
            f"theme's rule for the sample's last child cannot reach"
        )


def test_a_settled_pick_reads_from_the_log_across_versions_export_and_undo(
    browser, serve, tmp_path
):
    """Settling a page pick via `leaf task status … done` without echoing `selected`
    into markup keeps the pick in `<lf-options settled>`, `/versions/vN.html`, and
    `--export`, and lets ⌘Z withdraw the pick cleanly."""
    from click.testing import CliRunner

    from leaf.commands import cli as cli_model

    source = leaf_page(
        "Rollout choice",
        '<lf-group id="rollout-q" label="How should it roll out?">'
        "<h2>How should it roll out?</h2>"
        '<lf-options id="rollout">'
        '<lf-option id="flag-first" label="Flag first">'
        "<strong>Flag first</strong> Ship behind a flag.</lf-option>"
        '<lf-option id="backfill-first" label="Backfill first">'
        "<strong>Backfill first</strong> Run the backfill first.</lf-option>"
        "</lf-options></lf-group>",
    )
    v1_url = serve(source)
    page = open_page(browser, live_url(v1_url))
    d = serve.page_dir

    # User picks an option; no `selected` is written back into markup.
    with sending(page, "the pick"):
        page.locator("#backfill-first").click()
    round_trip(page)
    [pick] = [
        event
        for event in events_model.read_events(d)
        if event["kind"] == "action" and event["widget"] == "rollout"
    ]

    # Agent marks the group `settled` without echoing `selected`, stamps v2, and
    # settles the pick explicitly with `leaf task status … done`.
    settled_source = source.replace(
        '<lf-options id="rollout">', '<lf-options id="rollout" settled>'
    )
    stamp_page(d, settled_source, "Applied backfill-first")
    wait_for_revision(page, 2)
    done = CliRunner().invoke(
        cli_model.cli, ["task", "status", str(d), pick["id"], "done"]
    )
    assert done.exit_code == 0, done.output
    told(page)

    # Settled row reads the pick from the log, not from markup.
    settled_row = page.locator("#rollout .lf-settled")
    expect(settled_row).to_contain_text("Settled: Backfill first")

    # `/versions/v2.html` and `--export --runtime` also render the pick from the log.
    pinned = open_page(
        browser, v1_url.replace("/versions/v1.html", "/versions/v2.html")
    )
    expect(pinned.locator("#rollout .lf-settled")).to_contain_text(
        "Settled: Backfill first"
    )
    pinned.close()

    exported = tmp_path / "rollout-choice.html"
    res = CliRunner().invoke(
        cli_model.cli, ["page", "export", str(d), "--runtime", "-o", str(exported)]
    )
    assert res.exit_code == 0, res.output
    offline = browser.new_page()
    offline.goto(exported.as_uri(), wait_until="load")
    wait_until_ready(offline, fixed_server=True)
    expect(offline.locator("#rollout .lf-settled")).to_contain_text(
        "Settled: Backfill first"
    )
    offline.close()

    # ⌘Z Undo on the settled pick withdraws it cleanly from the log and UI.
    page.keyboard.press("ControlOrMeta+z")
    round_trip(page)
    assert any(
        event["kind"] == "undo" and event["undoes"] == pick["id"]
        for event in events_model.read_events(d)
    )
    expect(settled_row).to_have_text("Settled")
    settled_row.click()
    expect(page.locator("#rollout lf-option[selected]")).to_have_count(0)
