"""Charts and drawn figures: axis labels, theme colors, drawing for the room a chart
has, failed redraws, and inspecting a merge film by touch and keyboard."""

import re
from datetime import UTC, datetime, timedelta
from itertools import pairwise

import pytest
from in_page import walk_words, widgets_charts
from interact_support import append_carried_log_record, append_command
from model_folds import CELLS
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_widgets import (
    CHART_IN_A_MESSAGE_PAGE,
    CHART_MARKS,
    CHART_PAGE,
    MESSAGE_CHART,
    chart_markup,
)
from render_harness import (
    PREVIEW,
    clocked,
    consume_browser_errors,
    dwelt,
    holding,
    leaf_page,
    names,
    open_page,
    panel_control,
    panel_says,
    plant_quiet_word,
    resized,
    scroll_settled,
    sending,
    stamp_page,
    wait_for_revision,
)

from browser.threads import open_panel_thread
from browser.widgets import hear_walks, walks_said
from leaf.log import event_log as events_model
from leaf.source import render_probes as render_probes_model
from leaf_dev.browser import devtools

pytestmark = pytest.mark.shifts_unsurveyed


# Charts. Every reading here is of the composed drawing rather than of the body it was
# built from: the body is Plot's options, and what the module owns is getting them to Plot
# and the drawing onto the page.
DREW = {
    # chart: (Plot's name for the mark group, shapes drawn, the element each is drawn as)
    "c-bars": ("bar", 6, "rect"),
    "c-rows": ("bar", 2, "rect"),
    "c-stack": ("bar", 4, "rect"),
    "c-line": ("line", 1, "path"),
    "c-dots": ("dot", 3, "circle"),
}


def test_the_covered_words_gate_reads_a_chart_s_labels_and_what_is_shown(
    browser, serve, subtests
):
    """The pass hunting words drawn on other words holds a label's own lines out, still
    reports two labels on each other, and reads only the SVG state showing. The cases run
    in this order on one drawing, since the first needs the page free of findings and
    each later one adds its own."""
    page = open_page(browser, serve(CHART_PAGE))

    with subtests.test("only the visible SVG state"):
        # A timing study replaces overlapping SVG labels by hiding their group.
        page.evaluate(
            """() => {
              const box = document.createElement('div');
              box.id = 'states';
              box.innerHTML = `<svg viewBox="0 0 500 80">
                <text x="10" y="30">Editing the proposal</text>
                <g id="saved-state" style="display:none">
                  <text x="10" y="30">Original words restored</text>
                </g></svg>`;
              document.querySelector('main').append(box);
            }"""
        )
        assert render_probes_model.evaluate_probe(page, "coveredWords") == []
        page.locator("#saved-state").evaluate("node => node.style.display = 'inline'")
        assert render_probes_model.evaluate_probe(page, "coveredWords")
        page.locator("#saved-state").evaluate("node => node.style.display = 'none'")
        assert render_probes_model.evaluate_probe(page, "coveredWords") == []
        page.locator("#states").evaluate("box => box.remove()")

    with subtests.test("a tick naming its month on a second line"):
        # A dated axis names the month where one begins, on a line under the day: the
        # tick for the first week of June reads 1 over Jun. Those two lines are two
        # tspans of one <text>, offset by the dy the drawing asked for, and each reports
        # a line box carrying the font's own leading, a couple of pixels taller than
        # the step between them. So a pass reading those boxes would read every such
        # tick as a collision, and fail the gate for an ordinary axis.
        #
        # The reading is taken as the gate runs it, where the label's lines are held out,
        # and with that hold defeated, where it has to report; otherwise a pass here
        # would also be what a gate that never looked at the drawing returns. Vacuous
        # otherwise: the page has to be carrying a tick that takes two lines.
        stacked = page.evaluate(
            """() => [...document.querySelectorAll('#c-line text')]
                 .filter((t) => t.querySelectorAll('tspan').length > 1)
                 .map((t) => t.textContent)"""
        )
        assert stacked, (
            "no tick names its month on a second line, so nothing is held out"
        )
        # The overlap the second reading needs belongs to the test rather than to
        # whatever leading Plot draws with: the month is pulled onto the day above it,
        # so the two boxes land on each other whatever step the drawing asked for. `held`
        # does not move, because the hold asks which label a line belongs to and not how
        # far apart a label's lines are.
        page.evaluate(
            """() => [...document.querySelectorAll('#c-line text')]
                 .flatMap((t) => [...t.querySelectorAll('tspan')].slice(1))
                 .forEach((line) => line.setAttribute('dy', '0'))"""
        )
        # The same named reading with its same-label hold disabled.
        held, reported = (
            render_probes_model.evaluate_probe(page, "coveredWords"),
            render_probes_model.evaluate_probe(
                page, "coveredWords", {"holdLabelLines": False}
            ),
        )
        assert held == []
        assert any(names(found, "c-line") for found in reported), (
            "the lines land on nothing, so a gate that never looked would pass this too"
        )

    with subtests.test("two of a chart's labels on each other"):
        # The other half of that exemption, put back as a bug: a label's own lines are
        # one run of words the drawing lays out together, and two labels landing on each
        # other is the fault this pass exists to report. Arranged by placing one whole
        # <text> on another rather than by spreading a label's lines, because the hold
        # asks which <text> drew a line and not how far a line was moved.
        #
        # `<text>` is the case it is written for: every tick of an axis is a <text>
        # inside one <g> inside one <svg>, so a hold reaching for either of those
        # carries the whole drawing with it, every word of a chart no longer read against
        # every other, and nothing else in the suite would say so. The corpus sweeps
        # assert this pass returns nothing, which a wider hold only makes more true.
        moved = page.evaluate(
            """() => {
                const ticks = [...document.querySelectorAll('#c-line text')]
                    .filter((t) => t.hasAttribute('transform') && !t.querySelector('tspan'));
                if (ticks.length < 2) return null;
                ticks[1].setAttribute('transform', ticks[0].getAttribute('transform'));
                return [ticks[0].textContent, ticks[1].textContent];
            }"""
        )
        assert moved, (
            "no two ticks the drawing places by transform, so nothing was stacked"
        )
        # The root scrollport must not hide page-content collisions from this reading,
        # whether the chart starts below the fold or the user has scrolled to it.
        for scrolled in (False, True):
            if scrolled:
                page.locator("#c-line").scroll_into_view_if_needed()
            covered = render_probes_model.evaluate_probe(page, "coveredWords")
            assert [f for f in covered if {f["words"], f["covered"]} == set(moved)], (
                f"two of a chart's labels stood on each other unreported: {covered}",
                scrolled,
            )


def test_a_chart_wears_the_page_s_colors_and_turns_over_with_the_scheme(browser, serve):
    """A series takes the theme's token, `var(--lf-series-N)`, which Plot writes into the
    drawing as it was given. Resolved to a value in JavaScript it would freeze the scheme
    the browser was in when the chart was drawn: a copy exported from a light window
    opens as a light slab for a dark user, and a scheme flipped mid-read leaves the
    drawing behind. So this asserts both halves: that each series is painted the token it
    names, and that no hex colour was written into the drawing at all. The flip is made
    with no reload, so the nodes under it are the same nodes; a drawing that had been
    painted values would fail here and pass every static check.

    Before that, two readings of the same page. A chart that drew nothing still has a
    box and no console error, so the render check passes it: each body makes a different
    shape of call — rows handed to a mark, a faceted mark, marks stacked by Plot, a line
    over ISO dates on a time scale, dots — and each is counted rather than merely found,
    because a call that lost its data would still draw axes. And a drawing is one
    picture named by its author's `ariaLabel`: Plot names every group inside it too, on
    <g> elements carrying no role, which axe reports as a serious failure, so those
    names are kept as data a test can still ask for."""
    page = open_page(browser, serve(CHART_PAGE))
    for widget, (part, count, tag) in DREW.items():
        drew = page.evaluate(CHART_MARKS, widget)
        assert drew, f"{widget} drew nothing at all"
        shapes = drew["marks"].get(part, [])
        assert [shape[0] for shape in shapes] == [tag] * count, (widget, drew["marks"])

    drawing = page.locator("#c-bars svg[role=img]")
    assert drawing.get_attribute("aria-label") == (
        "Merged by quarter: apps 12, 19, 14; infra 7, 11, 17"
    )
    assert (
        page.evaluate("() => document.querySelectorAll('#c-bars g[aria-label]').length")
        == 0
    )
    assert (
        page.evaluate(
            "() => document.querySelectorAll('#c-bars g[data-lf-plot=bar]').length"
        )
        > 0
    )
    # A colour ramp beside the drawing is an <svg> too, and not the picture.
    ramp = page.evaluate(
        """() => [...document.querySelectorAll('#c-dots .lf-chart-drawing svg')]
             .map((svg) => svg.getAttribute('role'))"""
    )
    assert ramp.count("img") == 1 and len(ramp) > 1, ramp
    assert (
        page.locator("#c-dots svg[role=img]").get_attribute("aria-label")
        == "Review minutes against lines changed: 12 and 4, 90 and 26, 310 and 71"
    )

    def worn():
        drew = page.evaluate(CHART_MARKS, "c-bars")
        assert drew["painted"] == [], drew["painted"]
        fills = [fill for _, fill, _ in drew["marks"]["bar"]]
        return drew["tokens"], fills

    # Provider legend defaults yield to the page face without a JS inline repair.
    page.add_style_tag(content=":root { --lf-sans: Georgia; }")
    legend = page.locator('#c-bars [class*="-swatches"]').first
    expect(legend).to_have_count(1)
    assert legend.evaluate("node => getComputedStyle(node).fontFamily") == "Georgia"
    assert legend.evaluate("node => node.style.fontFamily") == ""

    tokens, fills = worn()
    assert tokens[0] != tokens[1], "two series wearing one colour proves nothing"
    assert sorted(set(fills)) == sorted(tokens), (tokens, fills)

    page.emulate_media(color_scheme="dark")
    dark, fills = worn()
    assert dark != tokens, "the dark palette must differ, or the flip proves nothing"
    assert sorted(set(fills)) == sorted(dark), (dark, fills)
    # And the paper Plot fills its halos and tips with is the page's, not its white.
    assert (
        page.evaluate(
            """() => getComputedStyle(document.querySelector('#c-bars svg[role=img]'))
             .getPropertyValue('--plot-background').trim()"""
        )
        != "white"
    )


def test_a_chart_preserves_authored_inline_presentation_over_provider_defaults(
    browser, serve
):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Authored chart",
                "<h1>Authored chart</h1>"
                + chart_markup(
                    "authored-chart",
                    """{
      ariaLabel: "One value", style: {fontSize: "23px", background: "papayawhip"},
      marks: [Plot.dot([{x:1,y:2}], {x:"x",y:"y"})]
    }""",
                ),
            )
        ),
    )
    svg = page.locator('#authored-chart svg[role="img"]')
    expect(svg).to_be_visible()
    assert svg.evaluate("node => getComputedStyle(node).fontSize") == "23px"
    assert (
        svg.evaluate("node => getComputedStyle(node).backgroundColor")
        == "rgb(255, 239, 213)"
    )


def test_a_chart_is_drawn_for_the_room_it_has_rather_than_scaled_into_it(
    browser, serve
):
    """A drawing that scales takes its labels with it. That is what a diagram does, and
    scaled well below its natural size a flowchart's labels can go under legibility; a
    chart has no natural size to keep, so it is drawn again for the width it now has and
    its text stays the size the theme set. The room changes for reasons a user never
    asked about — a window narrower than the column, the thread panel taking its strip
    out of one — so this is the ordinary case rather than a window somebody dragged.

    The body is JavaScript, so what Plot takes as a function reaches it as one — here a
    tick format — and the body reads the width the host draws at, which is how it fits
    its labels to the room: the wider label is shown only if the body was handed the
    width. And the redraw replaces only the drawing's own box, so a word the runtime
    hangs on the chart, a child of the element, survives it."""
    page = open_page(browser, serve(CHART_PAGE))
    ticks = page.locator(
        '#c-stack [data-lf-plot="y-axis tick label"] text'
    ).all_text_contents()
    assert ticks and all(tick.endswith("h") for tick in ticks), ticks
    assert page.evaluate(CHART_MARKS, "c-rows")["room"] > 500
    expect(page.locator('#c-rows [data-lf-plot="x-axis label"]')).to_contain_text(
        "open issues"
    )
    before = page.evaluate(CHART_MARKS, "c-bars")
    assert before["width"] == before["room"], before

    # A retained chart may leave and re-enter during document reconciliation. Its
    # drawing survives the move, and must keep responding to the room it has.
    page.evaluate("""() => lfUnwatched(() => {
        const chart = document.getElementById('c-bars');
        const parent = chart.parentNode;
        const next = chart.nextSibling;
        chart.remove();
        parent.insertBefore(chart, next);
    })""")
    plant_quiet_word(page, "#c-bars", "")
    notes = "() => document.getElementById('c-bars').querySelectorAll('.lf-ui').length"
    held = page.evaluate(notes)
    assert held > 0, "the chart holds no word of the runtime's"

    # Narrower than the column, which is where the room actually changes: the column is
    # capped, so a wider window leaves a chart exactly where it was. Read during resize
    # delivery, before paint: waiting for settlement would hide one frame of shrunken
    # labels from an SVG still drawn for the preceding width.
    page.evaluate("""() => {
        window.chartResizeReadings = [];
        window.chartResizeWatch = new ResizeObserver(entries => {
            for (const {target} of entries) {
                const svg = target.querySelector('svg[role=img]');
                chartResizeReadings.push({
                    room: Math.round(target.clientWidth),
                    width: Number(svg.getAttribute('width')),
                });
            }
        });
        chartResizeWatch.observe(document.getElementById('c-bars'));
    }""")
    resized(page, 620, 900)
    page.wait_for_function(
        """(id) => {
            const el = document.getElementById(id);
            const svg = el.querySelector('svg[role=img]');
            return svg && Number(svg.getAttribute('width')) === Math.round(el.clientWidth);
        }""",
        arg="c-bars",
    )
    after = page.evaluate(CHART_MARKS, "c-bars")
    assert after["room"] < before["room"], (before, after)
    readings = page.evaluate("""() => {
        chartResizeWatch.disconnect();
        return chartResizeReadings;
    }""")
    assert any(reading["room"] == after["room"] for reading in readings), readings
    assert all(reading["width"] == reading["room"] for reading in readings), readings
    # The painted box of a tick label, not its computed font-size: a drawing scaled by its
    # viewBox keeps the same computed size and renders smaller, so the property this test
    # is about is invisible to the one reading and plain in the other.
    assert after["tick"] == before["tick"], (before, after)
    assert page.evaluate(notes) == held, "the redraw took the runtime's word away"


# Charts with words wider than the margins Plot gives every chart. In `pushed` and
# `centred`, the room the left takes moves other words past the right.
WORDY = {
    "long": """{ariaLabel: "Watts lost", x: {label: "watts"}, y: {label: null},
      marks: [Plot.barX([{e: "single-glazed bay window", w: 410}, {e: "chimney", w: 120}],
        {x: "w", y: "e"})]}""",
    "tight": """{ariaLabel: "Watts lost", marginLeft: 60, y: {label: null},
      marks: [Plot.barX([{e: "single-glazed bay window", w: 410}, {e: "chimney", w: 120}],
        {x: "w", y: "e"})]}""",
    "titled": """{ariaLabel: "Watts lost",
      marks: [Plot.barX([{element: "single-glazed bay window", w: 410},
        {element: "chimney", w: 120}], {x: "w", y: "element"})]}""",
    "big": """{ariaLabel: "Requests", y: {label: "requests"},
      marks: [Plot.barY([{r: "us", n: 41234567890}, {r: "eu", n: 9876543210}],
        {x: "r", y: "n"})]}""",
    "ends": """{ariaLabel: "Hours", x: {label: "week"}, marks: [
      Plot.lineY([{w: 1, h: 31}, {w: 2, h: 26}, {w: 3, h: 12}], {x: "w", y: "h"}),
      Plot.text([{w: 3, h: 12}], {x: "w", y: "h", text: () => "backend, on call",
        textAnchor: "start", dx: 6})]}""",
    "values": """{ariaLabel: "Watts lost", x: {axis: null}, y: {label: null}, marks: [
      Plot.barX([{e: "bay window", w: 410}], {x: "w", y: "e"}),
      Plot.text([{e: "bay window", w: 410}], {x: "w", y: "e", text: () => "410 watts",
        textAnchor: "start", dx: 4})]}""",
    "pushed": """{ariaLabel: "Watts lost", x: {domain: [0, 500]}, y: {label: null}, marks: [
      Plot.barX([{e: "single-glazed bay window", w: 410}, {e: "chimney", w: 120}],
        {x: "w", y: "e"}),
      Plot.text([{e: "single-glazed bay window", w: 410}, {e: "chimney", w: 120}],
        {x: "w", y: "e", text: (d) => `${d.w} watts lost`, textAnchor: "start", dx: 5})]}""",
    "centred": """{ariaLabel: "Requests", x: {label: "Monthly total of completed customer requests"},
      marks: [Plot.barY([{r: "us", n: 111111111111}, {r: "eu", n: 211111111111}],
        {x: "r", y: "n"})]}""",
}


def test_a_side_axis_s_title_stands_clear_of_its_top_number(browser, serve):
    """Plot leaves room over the plot for 10px words. At Leaf's size the title of an
    axis whose top number stands at the plot's edge would touch that number."""
    body = """{
  ariaLabel: "Checkout p99 by hour",
  y: {label: "checkout p99 (ms)", domain: [0, 600]},
  marks: [Plot.lineY([[13, 181], [14, 268], [15, 404]])],
}"""
    page = open_page(
        browser,
        serve(
            leaf_page("titled axis", '<h1 id="t">p99</h1>' + chart_markup("c", body))
        ),
    )
    title = page.locator('#c [data-lf-plot="y-axis label"] text').bounding_box()
    top = page.locator('#c [data-lf-plot="y-axis tick label"] text', has_text="600")
    assert top.bounding_box()["y"] - (title["y"] + title["height"]) > 0


def test_an_axis_title_takes_a_forced_palette_s_text(browser, serve):
    """A page of light colors alone keeps its dark ink under a dark forced palette,
    where the title would be dark on black beside its axis's white numbers."""
    body = """{
  ariaLabel: "Checkout p99 by hour",
  y: {label: "checkout p99 (ms)"},
  marks: [Plot.lineY([181, 268, 404])],
}"""
    head = "<style>:root { color-scheme: only light }</style>"
    page = open_page(
        browser,
        serve(
            leaf_page(
                "forced axis", head + '<h1 id="t">p99</h1>' + chart_markup("c", body)
            )
        ),
    )
    page.emulate_media(forced_colors="active", color_scheme="dark")
    number = page.locator('#c [data-lf-plot="y-axis tick label"] text').first
    expect(page.locator('#c [data-lf-plot="y-axis label"] text')).to_have_css(
        "fill", number.evaluate("text => getComputedStyle(text).fill")
    )


def test_a_chart_with_no_side_title_keeps_plot_s_room(browser, serve):
    """Plot draws no title over values it has no name for, so the plot gives up no room."""
    body = '{ariaLabel: "Checkout p99", marks: [Plot.lineY([181, 268, 404])]}'
    page = open_page(
        browser,
        serve(
            leaf_page("untitled axis", '<h1 id="t">p99</h1>' + chart_markup("c", body))
        ),
    )
    expect(page.locator('#c [data-lf-plot="y-axis label"]')).to_have_count(0)
    line = page.locator('#c [data-lf-plot="line"] path').bounding_box()
    top = page.locator("#c svg").bounding_box()["y"]
    assert line["y"] - top == pytest.approx(20, abs=2)


def test_a_chart_makes_room_for_its_own_words(browser, serve):
    """A chart whose words don't fit Plot's margins gives them the room they take, at a
    desktop's width and a phone's. Words too long for a phone leave the bars a third of
    the drawing."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "wordy charts",
                '<h1 id="t">Wordy</h1>\n'
                + "\n".join(chart_markup(name, spec) for name, spec in WORDY.items())
                + chart_markup(
                    "short",
                    '{ariaLabel: "Counts", marks: [Plot.barX([{e: "a", w: 4}], '
                    '{x: "w", y: "e"})]}',
                )
                + chart_markup(
                    "faceted",
                    '{ariaLabel: "Two facets", marks: [Plot.dot([{x: 1, y: 2, k: "a"}, '
                    '{x: 9, y: 8, k: "b"}], {x: "x", y: "y", fy: "k"})]}',
                )
                + chart_markup(
                    "huge",
                    '{ariaLabel: "Counts", y: {label: null}, marks: [Plot.barX([{e: '
                    '"a name that runs on for longer than half of a phone is wide", w: 4}], '
                    '{x: "w", y: "e"})]}',
                )
                + chart_markup(
                    "both",
                    '{ariaLabel: "Counts", y: {label: null}, fy: {label: null}, marks: '
                    '[Plot.barX([{e: "a name that runs on along the left", w: 4, '
                    'f: "another that runs on along the right"}], '
                    '{x: "w", y: "e", fy: "f"})]}',
                )
                + chart_markup(
                    "overlong",
                    '{ariaLabel: "Counts", x: {label: "a title that runs on past both '
                    'edges of a phone, whatever room the margins give it"}, '
                    'marks: [Plot.barY([{e: "a", w: 4}], {x: "e", y: "w"})]}',
                )
                + chart_markup(
                    "ranged",
                    '{ariaLabel: "Counts", x: {domain: [1.5, 2.5]}, marks: [Plot.text('
                    "[{x: 1, y: 1}, {x: 2, y: 2}, {x: 3, y: 3}], "
                    '{x: "x", y: "y", text: ((n) => () => `row ${++n}`)(0)})]}',
                ),
            )
        ),
    )

    def cut():
        return page.evaluate(
            """ids => ids.flatMap(id => {
              const svg = document.querySelector(`#${id} svg[role=img]`);
              const {left, right} = svg.getBoundingClientRect();
              const rows = '[data-lf-plot="y-axis tick label"] text';
              const title = id === 'titled' && svg.querySelector(
                '[data-lf-plot="y-axis label"] text').getBoundingClientRect();
              return [...svg.querySelectorAll('text')].flatMap(text => {
                const box = text.getBoundingClientRect();
                const covered = title && text.matches(rows) &&
                  box.left < title.right && box.top < title.bottom;
                return covered || box.left < left - 1 || box.right > right + 1
                  ? [[id, text.textContent]] : [];
              });
            })""",
            list(WORDY),
        )

    for width in (1280, 390):
        resized(page, width, 900)
        for name in WORDY:
            chart = page.locator(f"#{name}")
            room = chart.evaluate("el => String(Math.round(el.clientWidth))")
            expect(chart.locator("svg[role=img]")).to_have_attribute("width", room)
        assert cut() == []
    bar = page.locator("#short [data-lf-plot=bar] rect")
    assert float(bar.get_attribute("x")) == 40
    faceted = page.locator("#faceted")
    dots = faceted.locator("[data-lf-plot=dot] circle")
    room = faceted.evaluate("el => Math.round(el.clientWidth)")
    assert float(dots.last.get_attribute("cx")) == pytest.approx(room - 40, abs=1)
    huge = page.locator("#huge")
    room = huge.evaluate("el => Math.round(el.clientWidth)")
    expect(huge.locator("svg[role=img]")).to_have_attribute("width", str(room))
    bar = huge.locator("[data-lf-plot=bar] rect")
    assert float(bar.get_attribute("x")) == pytest.approx(room * 2 / 3 - 20, abs=1)
    bar = page.locator("#both [data-lf-plot=bar] rect")
    assert float(bar.get_attribute("width")) == pytest.approx(room / 3, abs=2)
    bar = page.locator("#overlong [data-lf-plot=bar] rect")
    assert float(bar.get_attribute("width")) == pytest.approx(
        (room - 40 - 20) * 9 / 11, abs=2
    )
    middle = page.locator("#ranged [data-lf-plot=text] text", has_text="row 2")
    assert float(middle.evaluate("el => el.transform.baseVal[0].matrix.e")) == (
        pytest.approx((40 + room - 20) / 2, abs=1)
    )


def test_a_chart_draws_into_the_box_its_data_height_states(browser, serve):
    """The page lays a chart's box out before Plot draws (`height`), so the drawing fills
    that box rather than sizing it: with a legend Plot sets above it, the legend and the
    drawing together end at the box's foot, and the box keeps the height it had at first
    paint. Drawn at the options' own height instead, the legend overhangs the box."""
    body = """{
  ariaLabel: "Merged by team: backend 12, frontend 19",
  color: {legend: true, range: ["var(--lf-series-1)", "var(--lf-series-2)"]},
  marks: [Plot.barY([{team: "backend", n: 12}, {team: "frontend", n: 19}],
                    {x: "team", y: "n", fill: "team"})],
}"""
    source = leaf_page(
        "tall chart",
        '<h1 id="t">Merged</h1>\n'
        + chart_markup("c-tall", body).replace(
            '<lf-chart id="c-tall">', '<lf-chart id="c-tall" data-height="240">'
        ),
    )
    page = open_page(browser, serve(source))
    box = page.evaluate(
        """() => {
            const el = document.getElementById('c-tall');
            const own = el.getBoundingClientRect();
            const drawing = el.querySelector('.lf-chart-drawing').getBoundingClientRect();
            const svg = el.querySelector('svg[role=img]').getBoundingClientRect();
            return {height: own.height, bottom: own.bottom,
                    drawing: drawing.bottom, svg: svg.bottom,
                    legends: el.querySelectorAll('svg:not([role=img]), div[class$=swatches]').length};
        }"""
    )
    assert box["height"] == 240, box
    assert box["legends"], box
    assert box["svg"] == box["drawing"] == box["bottom"], box
    # The drawing keeps its height even before resize delivery redraws it, so measuring
    # the new room cannot move everything below the chart.
    narrowed = page.evaluate(
        """() => {
            const el = document.getElementById('c-tall');
            el.style.width = `${el.clientWidth / 2}px`;
            return el.getBoundingClientRect().height;
        }"""
    )
    assert narrowed == 240, narrowed


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_height_in_the_page_s_css_sets_the_chart_s(engine, request, serve):
    """A chart draws at the height the page's CSS gives it, over its `data-height`, and
    again as that height follows the window, with its legend inside the box."""
    body = """{
  ariaLabel: "Merged by team: backend 12, frontend 19",
  color: {legend: true},
  marks: [Plot.barY([{team: "backend", n: 12}, {team: "frontend", n: 19}],
                    {x: "team", y: "n", fill: "team"})],
}"""
    source = leaf_page(
        "a chart half the window high",
        '<h1 id="t">Merged</h1>\n'
        + chart_markup("c", body).replace(
            '<lf-chart id="c">', '<lf-chart id="c" data-height="240">'
        ),
        head="<style>#c { height: 50vh; }</style>",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    drawn = """high => {
        const el = document.getElementById('c');
        const svg = el.querySelector('svg[role=img]');
        const box = el.getBoundingClientRect();
        const drawing = svg.getBoundingClientRect();
        return box.height === high && drawing.bottom === box.bottom
            && Number(svg.getAttribute('height')) === Math.round(drawing.height)
            && drawing.height > high * 0.8;
    }"""
    for window in (900, 600):
        resized(page, 1200, window)
        page.wait_for_function(drawn, arg=window / 2)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_chart_s_drawing_never_sizes_its_box(engine, request, serve):
    """A height that comes from what a box holds, `auto` or a share of a row its content
    sizes, takes the chart's 400px once, whatever its legend and margins add."""
    body = """{
  ariaLabel: "Merged by team: backend 12, frontend 19",
  color: {legend: true},
  marks: [Plot.barY([{team: "backend", n: 12}, {team: "frontend", n: 19}],
                    {x: "team", y: "n", fill: "team"})],
}"""
    charts = {
        "c-auto": "height: auto",
        "c-share": "height: 100%",
        "c-row": "height: 100%",
    }
    source = leaf_page(
        "charts with no height of their own",
        '<h1 id="t">Merged</h1>\n'
        + "\n".join(
            f'<div class="{name}">{chart_markup(name, body)}</div>' for name in charts
        ),
        head="<style>.c-row { display: grid; grid-template-rows: 1fr; height: 300px; }\n"
        + "\n".join(f"#{name} {{ {css}; }}" for name, css in charts.items())
        + "</style>",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    draws = page.evaluate_handle("""() => {
        const seen = { count: 0 };
        for (const chart of document.querySelectorAll('.lf-chart-drawing'))
            new MutationObserver(() => seen.count++).observe(chart, { childList: true });
        return seen;
    }""")
    for _ in range(2):
        render_probes_model.rendered(page)
    assert draws.evaluate("seen => seen.count") == 0
    boxes = page.evaluate(
        """names => Object.fromEntries(names.map(name => {
            const el = document.getElementById(name);
            const box = el.getBoundingClientRect();
            const drawing = el.querySelector('svg[role=img]').getBoundingClientRect();
            return [name, [box.height, drawing.bottom - box.bottom]];
        }))""",
        list(charts),
    )
    assert [over for _, over in boxes.values()] == [0, 0, 0]
    assert boxes["c-auto"][0] == boxes["c-share"][0] == 400


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_chart_gives_its_legend_the_room_a_late_font_takes(engine, request, serve):
    """A legend's height comes from its type as well as its width: a font that arrives
    after the chart has drawn, as the wider spacing set here does, wraps the swatches
    onto more lines at the same width. The drawing gives the legend that room and still
    ends at the box's foot. Measured once per width, the legend would run past the box
    onto the paragraph below."""
    body = """{
  ariaLabel: "Merged by team",
  color: {legend: true},
  marks: [Plot.barY(Array.from({length: 14}, (_, n) => ({team: `team ${n + 1}`, n})),
                    {x: "team", y: "n", fill: "team"})],
}"""
    source = leaf_page(
        "legend chart",
        '<h1 id="t">Merged</h1>\n'
        + chart_markup("c-legend", body).replace(
            '<lf-chart id="c-legend">', '<lf-chart id="c-legend" data-height="300">'
        )
        + "<p>After the chart.</p>",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    measured = """() => {
        const el = document.getElementById('c-legend');
        const svg = el.querySelector('svg[role=img]').getBoundingClientRect();
        const legend = el.querySelector('div[class*="-swatches"]').getBoundingClientRect();
        return {legend: legend.height, overhang: svg.bottom - el.getBoundingClientRect().bottom};
    }"""
    before = page.evaluate(measured)
    assert abs(before["overhang"]) <= 0.5, before
    page.locator("#c-legend").evaluate("el => el.style.letterSpacing = '0.5em'")
    page.wait_for_function(
        f"(before) => ({measured})().legend > before + 4", arg=before["legend"]
    )
    page.evaluate(
        "() => new Promise((done) => requestAnimationFrame(() =>"
        " requestAnimationFrame(done)))"
    )
    after = page.evaluate(measured)
    assert abs(after["overhang"]) <= 0.5, (before, after)


def test_a_chart_keeps_its_stated_height_beside_a_taller_one(browser, serve):
    """A row of tiles stretches each cell to the row's tallest, but not a chart, whose box
    holds the height it states, drawn at first and again for a new width.

    Plot loads here before the charts' module does, so their room is delivered after
    the bundle is in, the order a CPU-starved machine can give them. A first drawing run
    inside that ResizeObserver delivery would have the browser report a ResizeObserver
    loop."""
    body = """{
  ariaLabel: "Merged by team: backend 12, frontend 19",
  marks: [Plot.barY([{team: "backend", n: 12}, {team: "frontend", n: 19}],
                    {x: "team", y: "n"})],
}"""
    tiles = "".join(
        chart_markup(chart_id, body).replace(
            f'<lf-chart id="{chart_id}">',
            f'<lf-chart id="{chart_id}" data-height="{height}">',
        )
        for chart_id, height in (("c-short", 200), ("c-tall", 420))
    )
    source = leaf_page(
        "tiled charts",
        f'<h1 id="t">Merged</h1><div class="cells">{tiles}</div>',
        head=CELLS,
    )
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    held = []
    page.route("**/widgets/lf-chart.js", lambda route: held.append(route))
    page.goto(serve(source), wait_until="commit")
    holding(page, held, 1, "the chart module")
    page.evaluate("() => import('/vendor/plot.esm.js').then(() => true)")
    held.pop().continue_()
    page.unroute("**/widgets/lf-chart.js")
    render_probes_model.wait_until_ready(page)
    heights = """() => Object.fromEntries(['c-short', 'c-tall'].map(id => [id,
        Number(document.querySelector(`#${id} svg[role=img]`).getAttribute('height'))]))"""
    drawn_for_room = """() => ['c-short', 'c-tall'].every(id => {
        const el = document.getElementById(id);
        const svg = el.querySelector('svg[role=img]');
        return Number(svg.getAttribute('width')) === Math.round(el.clientWidth);
    })"""
    assert page.evaluate(heights) == {"c-short": 200, "c-tall": 420}
    widths = []
    for width in (640, 1280):
        resized(page, width, 900)
        page.wait_for_function(drawn_for_room)
        widths.append(page.locator("#c-short").evaluate("el => el.clientWidth"))
    assert widths[0] != widths[1], "the charts were never drawn again"
    assert page.evaluate(heights) == {"c-short": 200, "c-tall": 420}


def test_a_chart_that_fails_on_a_redraw_recovers_once_drawn_again(browser, serve):
    """A failed drawing leaves its source readable. The failure stands until the chart
    is drawn again, as from the source a revision rewrites, which may now have room for
    the chart."""

    def source(label):
        body = (
            f'{{ariaLabel: "{label}", '
            "marks: [width < 560 ? Plot.barz() : Plot.dot([[1, 2]])]}"
        )
        return leaf_page(
            "narrow chart",
            f'<h1 id="t">Narrow</h1>\n<lf-chart id="c-narrow"><pre>\n{body}\n</pre>'
            "</lf-chart>",
        )

    page = open_page(browser, live_url(serve(source("merged"))))
    chart = page.locator("#c-narrow")
    expect(chart.locator("svg[role=img]")).to_be_visible()
    chart.focus()
    page.keyboard.press("Home")
    expect(chart.locator(".lf-chart-at circle")).to_be_visible()
    part = widgets_charts.part_here(chart)
    assert part
    resized(page, 480, 900)
    expect(chart.locator(".lf-error")).to_contain_text("Plot.barz")
    expect(chart.locator(":scope > pre")).to_be_visible()
    assert not widgets_charts.finds_part(chart, part)
    resized(page, 1000, 900)
    expect(chart.locator(".lf-error")).to_be_visible()
    stamp_page(serve.page_dir, source("merged, relabelled"), "relabel the chart")
    wait_for_revision(page, 2)
    expect(chart.locator("svg[role=img]")).to_be_visible()
    expect(chart.locator(".lf-error")).to_have_count(0)
    errors = consume_browser_errors(page, '<lf-chart id="c-narrow"> failed: ')
    assert len(errors) == 1, errors


def test_a_chart_in_a_closed_thread_draws_at_its_visible_width_when_opened(
    browser, serve
):
    """A chart an agent sends in a reply is markup like any other: its body is a Plot
    expression that the widget evaluates, so the message needs no script of its own.
    While its thread is closed it has no box, and it must draw at its visible width once
    the user opens the thread in the panel.

    Read the visible drawing after the thread opens; an intermediate absence of SVG
    cannot distinguish a closed thread from a drawing that has not finished.
    """
    url = serve(CHART_IN_A_MESSAGE_PAGE)
    d = serve.page_dir
    append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "c-chart",
            "author": "user",
            "revision": 1,
            "text": "How did the quarter go?",
        },
    )
    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "parent": "c-chart",
            "revision": 1,
            "text": "Like this:\n\n"
            + chart_markup("msg-chart", MESSAGE_CHART).replace("><pre>", ">\n<pre>"),
        },
    )
    page = open_page(browser, url)
    assert (
        page.evaluate("() => document.getElementById('msg-chart')?.clientWidth ?? 0")
        == 0
    ), "the thread must be closed, or there was a box all along"

    open_panel_thread(page, "c-chart")
    expect(page.locator("#msg-chart svg[role=img]")).to_be_visible()
    page.wait_for_function(
        """() => {
            const el = document.getElementById('msg-chart');
            const svg = el.querySelector('svg[role=img]');
            return svg && Number(svg.getAttribute('width')) === Math.round(el.clientWidth);
        }"""
    )
    drawn = page.evaluate(CHART_MARKS, "msg-chart")
    assert drawn["room"] > 100, drawn
    assert len(drawn["marks"]["bar"]) == 2, drawn


def test_a_chart_in_a_shut_tab_draws_when_the_tab_opens(browser, serve):
    """A shut tab's panel draws nothing, so a chart there has no room to read: it waits
    for the user to open the tab, and its bundle waits with it, whichever of its module
    and the view holder's upgrades first."""
    url = serve(
        leaf_page(
            "chart in a shut tab",
            '<h1 id="t">Views</h1><lf-tabs id="views">'
            '<lf-tab id="words" label="Words"><p id="p">Some words.</p></lf-tab>'
            '<lf-tab id="numbers" label="Numbers">'
            f"{chart_markup('tab-chart', MESSAGE_CHART)}</lf-tab></lf-tabs>",
        )
    )
    context = browser.new_context()

    # The chart's module is held until the view holder has hidden its panel, so the chart
    # first meets its panel shut.
    def late(route):
        expect(route.request.frame.page.locator("#numbers[hidden]")).to_be_attached()
        route.continue_()

    context.route("**/lf-chart.js", late)
    page = open_page(browser, url, context=context)
    expect(page.locator("#views [role=tablist]")).to_be_attached()
    expect(page.locator("#tab-chart svg")).to_have_count(0)
    assert not page.evaluate(
        "() => performance.getEntriesByType('resource')"
        ".some((entry) => entry.name.includes('plot.esm'))"
    ), "the shut tab's chart loaded its bundle"

    page.get_by_role("tab", name="Numbers").click()
    expect(page.locator("#tab-chart svg[role=img]")).to_be_visible()


def test_a_chart_first_laid_out_on_paper_draws_at_its_stated_height(browser, serve):
    """Paper prints a shut tab's panel open, where the theme holds no undrawn box at its
    stated height and the box is its source's. A chart there still waits for the user to
    open the tab (`measure`), so it takes the stated height once they do. Drawn for the
    box paper gave it, it would keep the source's height, and a source shorter than
    Plot's margins would draw bars of negative height."""
    url = serve(
        leaf_page(
            "chart printed from a shut tab",
            '<h1 id="t">Views</h1><lf-tabs id="views">'
            '<lf-tab id="words" label="Words"><p id="p">Some words.</p></lf-tab>'
            '<lf-tab id="numbers" label="Numbers">'
            + chart_markup("tab-chart", MESSAGE_CHART).replace(
                '<lf-chart id="tab-chart">',
                '<lf-chart id="tab-chart" data-height="200">',
            )
            + "</lf-tab></lf-tabs>",
        )
    )
    page = open_page(browser, url)
    expect(page.locator("#views [role=tablist]")).to_be_attached()
    page.emulate_media(media="print")
    # Two frames: the layout paper gives the open panel, and its delivery.
    page.evaluate(
        "() => new Promise((done) => requestAnimationFrame(() =>"
        " requestAnimationFrame(done)))"
    )
    page.emulate_media(media="screen")
    page.get_by_role("tab", name="Numbers").click()
    expect(page.locator("#tab-chart svg[role=img]")).to_have_attribute("height", "200")


# A chart's values, which a chart says to the pointer, the keyboard and a finger
# (lf-chart.js, chart-points.js). Two series stacked in two weeks, so a step runs along
# a series and across to the other, and a stack's share is what a segment measures.
HOURS = chart_markup(
    "hours",
    """{
  ariaLabel: "Hours by week: features 21 and 18, fixes 9 and 14",
  y: {label: "hours"},
  color: {range: ["var(--lf-series-1)", "var(--lf-series-2)"]},
  marks: [
    Plot.barY(
      [
        {week: "w1", kind: "features", hours: 21},
        {week: "w2", kind: "features", hours: 18},
        {week: "w1", kind: "fixes", hours: 9},
        {week: "w2", kind: "fixes", hours: 14},
      ],
      {x: "week", y: "hours", fill: "kind"},
    ),
  ],
}""",
)
VALUES_PAGE = leaf_page(
    "chart values", f'<h1 id="t">Hours</h1><button id="before">Before</button>{HOURS}'
)


def said(page):
    """What the tooltip says, its name line and its detail lines, or None while none
    stands."""
    preview = page.locator(PREVIEW)
    if not preview.count():
        return None
    return [
        preview.locator(".lf-preview-word").inner_text(),
        *preview.locator(".lf-preview-detail").all_inner_texts(),
    ]


def waited_out(page):
    """Wait past the rest a pointer takes before it opens a tooltip, and what it drew."""
    dwelt(page)


def touch(cdp, kind, at=None):
    """Send one touch event through Chromium's DevTools session `cdp`, with a finger
    at `at` or, for an end, none."""
    points = [{"x": at[0], "y": at[1]}] if at else []
    cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": points})


def column(page, chart, week, height=0.15):
    """A point over `week`'s column of `chart`, `height` of the way down its drawing."""
    ticks = page.locator(f"#{chart} [data-lf-plot='x-axis tick label'] text")
    box = ticks.get_by_text(week, exact=True).bounding_box()
    drawing = page.locator(f"#{chart} svg[role=img]").bounding_box()
    return box["x"] + box["width"] / 2, drawing["y"] + drawing["height"] * height


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_chart_says_the_value_under_the_pointer_and_the_keyboard(
    engine, request, serve
):
    """A pointer reads the point nearest it at once, the tooltip standing by the ring on
    that point, and moving along the drawing reads each point it comes to; leaving the
    drawing puts both away. The tooltip
    takes no pointer, so the pointer over it goes on reading the drawing. After
    Escape puts them away, the pointer reads nothing on that point and reads the next
    point it reaches. Focus
    the browser shows lands on the first point, the arrows step along a series and
    across to the other, and Home and End reach a series' ends. Escape puts the tooltip
    and the ring away, a redraw brings back neither, and an arrow steps on from where
    Escape left it and shows both again. With the tooltip put away, Escape leaves the
    chart. Each line the tooltip says is one of Plot's rows."""
    page = open_page(clocked(request.getfixturevalue(engine)), serve(VALUES_PAGE))
    chart = page.locator("#hours")
    preview = page.locator(PREVIEW)
    ring = chart.locator(".lf-chart-at circle")
    expect(chart.locator("svg[role=img]")).to_be_visible()

    page.mouse.move(*column(page, "hours", "w2", 0.2))
    page.mouse.move(*column(page, "hours", "w2", 0.15))
    expect(preview).to_be_visible()
    assert said(page) == ["kind fixes", "hours 14", "week w2"]
    tip, at = preview.bounding_box(), ring.bounding_box()
    # It stands clear of the point it tells of.
    assert tip["y"] >= at["y"] + at["height"] or tip["y"] + tip["height"] <= at["y"], (
        tip,
        at,
    )
    expect(preview).to_have_css("pointer-events", "none")
    page.mouse.move(*column(page, "hours", "w1", 0.85))
    expect(preview.locator(".lf-preview-detail")).to_have_text(["hours 21", "week w1"])
    assert said(page) == ["kind features", "hours 21", "week w1"]
    # Escape puts the preview and the ring away; the pointer still on that point reads
    # nothing, and the next point it reaches reads at once.
    page.keyboard.press("Escape")
    expect(preview).to_be_hidden()
    expect(ring).to_be_hidden()
    page.mouse.move(*column(page, "hours", "w1", 0.8))
    waited_out(page)
    expect(preview).to_be_hidden()
    page.mouse.move(*column(page, "hours", "w2", 0.15))
    expect(preview.locator(".lf-preview-detail")).to_have_text(["hours 14", "week w2"])
    expect(ring).to_be_visible()
    page.mouse.move(2, 2)
    expect(preview).to_be_hidden()
    expect(ring).to_be_hidden()

    page.locator("#before").focus()
    page.keyboard.press("Tab")
    expect(chart).to_be_focused()
    expect(preview).to_be_visible()
    assert said(page) == ["kind features", "hours 21", "week w1"]
    hear_walks(page)
    for key, words in (
        ("ArrowRight", ["kind features", "hours 18", "week w2"]),
        ("ArrowDown", ["kind fixes", "hours 14", "week w2"]),
        ("Home", ["kind fixes", "hours 9", "week w1"]),
        ("ArrowUp", ["kind features", "hours 21", "week w1"]),
        ("End", ["kind features", "hours 18", "week w2"]),
        ("End", ["kind features", "hours 18", "week w2"]),
    ):
        page.keyboard.press(key)
        expect(preview.locator(".lf-preview-detail")).to_have_text(words[1:])
        assert said(page) == words, key
    # Each step said its point's place in its series to the page, from the shape Plot
    # drew for the point, and a step onto the point the last one reached says it again.
    walk_words.heard_at_least.wait(page, 6)
    assert walks_said(page) == [
        "Point 2 of 2",
        "Point 2 of 2",
        "Point 1 of 2",
        "Point 1 of 2",
        "Point 2 of 2",
        "Point 2 of 2",
    ]

    # Focus arriving on a point the pointer reads takes it over: the pointer leaving
    # leaves it, and the arrows step on from it.
    page.keyboard.press("Shift+Tab")
    expect(preview).to_be_hidden()
    page.mouse.move(*column(page, "hours", "w2", 0.2))
    page.mouse.move(*column(page, "hours", "w2", 0.15))
    expect(preview.locator(".lf-preview-detail")).to_have_text(["hours 14", "week w2"])
    page.keyboard.press("Tab")
    expect(chart).to_be_focused()
    page.mouse.move(2, 2)
    waited_out(page)
    assert said(page) == ["kind fixes", "hours 14", "week w2"]
    page.keyboard.press("ArrowLeft")
    expect(preview.locator(".lf-preview-detail")).to_have_text(["hours 9", "week w1"])
    page.keyboard.press("Escape")
    expect(preview).to_be_hidden()
    expect(ring).to_be_hidden()
    expect(chart).to_be_focused()
    # A redraw for a new width brings back neither.
    svg = chart.locator("svg[role=img]")
    width = svg.get_attribute("width")
    chart.evaluate("el => { el.style.width = `${el.clientWidth - 80}px`; }")
    expect(svg).not_to_have_attribute("width", width)
    render_probes_model.rendered(page)
    expect(preview).to_be_hidden()
    expect(ring).to_be_hidden()
    # A key's step is the user aiming again: it steps on from the point Escape put
    # away and shows the preview again.
    page.keyboard.press("ArrowRight")
    expect(preview).to_be_visible()
    expect(ring).to_be_visible()
    assert said(page) == ["kind fixes", "hours 14", "week w2"]
    page.keyboard.press("Escape")
    expect(preview).to_be_hidden()
    page.keyboard.press("Escape")
    expect(chart).not_to_be_focused()


def test_a_chart_s_place_goes_as_the_pointer_takes_the_reader_to_another_point(
    browser, serve, request
):
    """A key's step on a chart whose rows run past the window says its place in Leaf's
    panel, "Point 2 of 12", for the step's moment. The pointer reaching another point
    takes the reader off the point that step landed on, and the chart says so, so the
    panel stops saying the place at once, where it would otherwise name a point the
    reader has left for the rest of the moment. The page's clock stands still from the
    step on, so the moment can't end the place here."""
    # Firefox warns of a scroll-linked effect while the page scrolls under an open
    # preview popup, which Effect UI places from its scroll listener (#10213). The
    # mark is strict, so this fails again once an Effect release ends the warning.
    if browser.browser_type.name == "firefox":
        request.applymarker(
            pytest.mark.xfail(
                strict=True,
                reason="Effect-TS/effect#12041: Effect UI places its popup during scroll",
            )
        )
    body = """{
  ariaLabel: "Deploys by month, over twelve months",
  marks: [
    Plot.barX(
      [14, 18, 11, 22, 27, 19, 24, 30, 26, 21, 33, 29].map((deploys, i) => ({
        month: `M${String(i + 1).padStart(2, "0")}`,
        deploys,
      })),
      {y: "month", x: "deploys"},
    ),
  ],
}"""
    source = leaf_page(
        "chart rows",
        '<h1 id="t">Deploys</h1><button id="before">Before</button>'
        + chart_markup("deploys", body).replace(
            '<lf-chart id="deploys">', '<lf-chart id="deploys" data-height="1600">'
        ),
    )
    page = open_page(clocked(browser), serve(source))
    chart = page.locator("#deploys")
    expect(chart.locator("svg[role=img]")).to_be_visible()
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    expect(chart).to_be_focused()
    # Focus by Tab puts the reader on the first point, so the step below goes to the
    # second; its ring says the chart has taken that focus in.
    expect(chart.locator(".lf-chart-at circle")).to_be_visible()
    render_probes_model.rendered(page)

    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.keyboard.press("ArrowDown")
    page.clock.run_for(100)
    assert "Point 2 of 12" in panel_says(page)
    chart.locator("[data-lf-plot=bar] rect").nth(3).hover()
    page.clock.run_for(100)
    assert "Point 2 of 12" not in panel_says(page), (
        "the panel names the point the keys left the reader on, "
        "with the pointer on another"
    )


def queue_line(chart_id, depths):
    """A line chart of a queue's depth by hour, one point an hour."""
    body = f"""{{
  ariaLabel: "Queue depth by hour",
  marks: [
    Plot.line(
      {depths}.map((depth, hour) => ({{hour, depth}})),
      {{x: "hour", y: "depth"}},
    ),
  ],
}}"""
    return chart_markup(chart_id, body)


def test_a_line_chart_s_step_says_its_place_while_its_series_runs_past_the_window(
    browser, serve
):
    """A key's step on a line chart says its place in Leaf's panel unless the series'
    first and last points both stand in the window, where the ring on the point shows
    the place among points the user sees. A line draws no shape of each point's own, so
    its points, and not the drawing holding them, decide it: on a chart taller than the
    window, scrolled so its drawing fills the window, the series runs past both edges
    and a step says "Point 2 of 12", while on a short chart in view it says nothing.
    The page's clock stands still from the first step on, so no step's moment ends."""
    source = leaf_page(
        "line charts",
        '<h1 id="t">Queues</h1>'
        + queue_line("short", [3, 9, 14, 22, 30, 41])
        + '<p id="between">Between the charts.</p>'
        + queue_line("tall", [3, 5, 8, 12, 17, 23, 30, 38, 47, 57, 68, 80]).replace(
            '<lf-chart id="tall">', '<lf-chart id="tall" data-height="1600">'
        ),
    )
    page = open_page(clocked(browser), serve(source))
    expect(page.locator("#short svg[role=img]")).to_be_visible()
    expect(page.locator("#tall svg[role=img]")).to_be_visible()
    hear_walks(page)
    drawing = """el => { const r = el.querySelector('svg[role=img]').getBoundingClientRect();
                         return [r.top, r.bottom, innerHeight]; }"""

    tall = page.locator("#tall")
    tall.evaluate(
        """el => { const r = el.querySelector('svg[role=img]').getBoundingClientRect();
                   scrollBy(0, r.top + r.height / 2 - innerHeight / 2);
                   el.focus({preventScroll: true}); }"""
    )
    top, bottom, height = tall.evaluate(drawing)
    assert top < 0 and bottom > height, (
        "the tall chart's drawing doesn't fill the window"
    )
    render_probes_model.rendered(page)
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.keyboard.press("ArrowRight")
    page.clock.run_for(100)
    assert walks_said(page)[-1] == "Point 2 of 12"
    assert "Point 2 of 12" in panel_says(page), (
        "a step along a series running past the window said no place"
    )

    short = page.locator("#short")
    short.evaluate("el => { el.scrollIntoView(); el.focus({preventScroll: true}); }")
    top, bottom, height = short.evaluate(drawing)
    assert 0 <= top and bottom <= height, "the short chart isn't whole in the window"
    page.keyboard.press("ArrowRight")
    page.clock.run_for(100)
    assert walks_said(page)[-1] == "Point 2 of 6"
    assert "Point 2 of" not in panel_says(page), (
        "a step along a series standing in the window said its place"
    )


def test_a_bar_chart_s_step_stands_its_walk_stop_on_the_bar_plot_drew(browser, serve):
    """A key's step on a bar chart stands Leaf's walk stop on the bar Plot drew for the
    point it reached (`WalkStop`, which the chart runs on its drawing's node), so the
    place the panel says names that bar. The chart is taller than the window, so its
    series runs past both edges and the step says its place. The page's clock stands
    still from the step on, so the step's moment doesn't end."""
    loads = [3, 5, 8, 12, 17, 23, 30, 38, 47, 57, 68, 80]
    body = f"""{{
  ariaLabel: "Load by hour",
  marks: [Plot.barY({loads}.map((load, hour) => ({{hour, load}})), {{x: "hour", y: "load"}})],
}}"""
    source = leaf_page(
        "a bar chart",
        '<h1 id="t">Load</h1>'
        + chart_markup("tall", body).replace(
            '<lf-chart id="tall">', '<lf-chart id="tall" data-height="1600">'
        ),
    )
    page = open_page(clocked(browser), serve(source))
    tall = page.locator("#tall")
    expect(tall.locator("svg[role=img]")).to_be_visible()
    tall.evaluate(
        """el => { const r = el.querySelector('svg[role=img]').getBoundingClientRect();
                   scrollBy(0, r.top + r.height / 2 - innerHeight / 2);
                   el.focus({preventScroll: true}); }"""
    )
    render_probes_model.rendered(page)
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.keyboard.press("ArrowRight")
    page.clock.run_for(100)
    assert "Point 2 of 12" in panel_says(page)
    bar = tall.locator("svg[role=img] g[data-lf-plot=bar] rect").nth(1)
    assert walk_words.stands_on(bar), (
        "the walk stop stands somewhere other than the bar the step reached"
    )


def test_a_tap_on_a_chart_reads_the_point_under_it(browser, serve):
    """A tap reads the value under it until the next press, and a slide across the chart
    each value it comes to. A drag that scrolls the page reads nothing."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, serve(VALUES_PAGE), context=context)
    chart = page.locator("#hours")
    ring = chart.locator(".lf-chart-at")
    details = page.locator(PREVIEW).locator(".lf-preview-detail")
    expect(chart.locator("svg[role=img]")).to_be_visible()

    page.touchscreen.tap(*column(page, "hours", "w2", 0.2))
    expect(details).to_have_text(["hours 14", "week w2"])
    expect(ring).to_be_visible()
    page.touchscreen.tap(*column(page, "hours", "w1", 0.85))
    expect(details).to_have_text(["hours 21", "week w1"])

    cdp = devtools(page)
    touch(cdp, "touchStart", column(page, "hours", "w1", 0.85))
    touch(cdp, "touchMove", column(page, "hours", "w2", 0.85))
    expect(details).to_have_text(["hours 18", "week w2"])
    touch(cdp, "touchEnd")
    x, y = column(page, "hours", "w1", 0.85)
    touch(cdp, "touchStart", (x, y))
    for step in range(1, 7):
        touch(cdp, "touchMove", (x, y - 20 * step))
    touch(cdp, "touchEnd")
    expect(ring).to_be_hidden()
    expect(page.locator(PREVIEW)).to_have_count(0)
    scroll_settled(page)

    page.touchscreen.tap(*column(page, "hours", "w2", 0.2))
    expect(ring).to_be_visible()
    heading = page.locator("#t").bounding_box()
    page.touchscreen.tap(heading["x"] + 4, heading["y"] + 4)
    expect(ring).to_be_hidden()
    expect(page.locator(PREVIEW)).to_have_count(0)


def test_a_faceted_chart_says_no_name_of_plot_s(browser, serve):
    """A chart split into rows whose title its author hides says a bar's row by its own
    words, and names the rows' labels as such where a reader comments on them."""
    split = chart_markup(
        "split",
        """{
  ariaLabel: "Minutes by day, 8 sorting and 5 printing",
  x: {label: "minutes"},
  fy: {label: null},
  marks: [
    Plot.barX(
      [{queue: "sorting", day: "Mon", minutes: 8}, {queue: "printing", day: "Mon", minutes: 5}],
      {x: "minutes", y: "day", fy: "queue"},
    ),
  ],
}""",
    )
    page = open_page(
        browser, serve(leaf_page("split", f'<h1 id="t">Minutes</h1>{split}'))
    )
    bar = page.locator("#split [data-lf-plot=bar] rect").nth(1)
    expect(bar).to_be_visible()
    bar.hover()
    expect(page.locator(PREVIEW)).to_be_visible()
    assert said(page) == ["minutes 8", "day Mon", "sorting"]
    expect(page.locator(".lf-visual-action")).to_have_text(
        [
            "Respond to chart",
            "Respond to row labels",
            "Respond to y axis, day",
            "Respond to x axis, minutes",
        ]
    )


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_finger_comments_on_the_point_it_taps(engine, request, serve):
    """In Select mode, a tap on a line's vertex comments on that point."""
    lent = request.getfixturevalue(engine)
    page = open_page(
        lent,
        live_url(serve(POINTS_PAGE)),
        context=lent.new_context(
            viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
        ),
    )
    chart = page.locator("#p-line")
    expect(chart.locator("svg[role=img]")).to_be_visible()
    panel_control(page, "command:select.mode.open", at="annotate").tap()
    drawing = chart.locator("svg[role=img]").bounding_box()
    x, y = page.evaluate(DATUM_AT, ["p-line", None, None])["at"]
    page.touchscreen.tap(drawing["x"] + x, drawing["y"] + y)
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    page.keyboard.insert_text("What happened here?")
    with sending(page, "the comment"):
        page.locator(".lf-anchored-comment-box").get_by_role(
            "button", name="Comment", exact=True
        ).tap()
    [comment] = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert comment["anchor"]["element"] == "p-line"
    assert comment["anchor"]["part"] == POINT_IDS["p-line"]


CLIMBS_PAGE = leaf_page(
    "climbs",
    '<h1 id="t">Climbs</h1>'
    + chart_markup(
        "climbs",
        """{
  ariaLabel: "Metres climbed each day",
  marks: [
    Plot.barY([120, 780], {x: ["Sat", "Sun"], y: [120, 780]}),
    Plot.text(["fourteen", "nineteen"], {x: ["Sat", "Sun"], y: [120, 780], dy: -8}),
  ],
}""",
    ),
)
SELECTED = "() => getSelection().toString().trim()"


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_finger_on_a_bar_selects_no_other_bar_s_words(engine, request, serve):
    """Under a finger, a press that would select a word selects nothing on a bar, where the
    browser would take the first label the drawing holds, and still selects a label."""
    lent = request.getfixturevalue(engine)
    page = open_page(
        lent,
        live_url(serve(CLIMBS_PAGE)),
        context=lent.new_context(
            viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
        ),
    )
    page.locator("#climbs [data-lf-plot=bar] rect").nth(1).dblclick()
    assert page.evaluate(SELECTED) == ""
    page.locator("#climbs [data-lf-plot=text] text", has_text="nineteen").dblclick()
    page.wait_for_function(f"({SELECTED})() === 'nineteen'")


def test_a_click_on_a_bar_lets_go_of_the_words_selected_before_it(browser, serve):
    """So a comment begun after the click is about the bar, not the earlier words."""
    page = open_page(browser, serve(CLIMBS_PAGE))
    page.locator("#t").select_text()
    assert page.evaluate(SELECTED) == "Climbs"
    page.locator("#climbs [data-lf-plot=bar] rect").nth(1).click()
    assert page.evaluate(SELECTED) == ""


def test_escape_takes_the_ring_off_whichever_route_read_the_point(browser, serve):
    """Focus lands on a chart's first point, the pointer then reads another, and Escape
    puts the tooltip away: the ring comes off the point it read, whichever route first
    showed the tooltip."""
    page = open_page(browser, serve(VALUES_PAGE))
    chart = page.locator("#hours")
    preview = page.locator(PREVIEW)
    ring = chart.locator(".lf-chart-at circle")
    expect(chart.locator("svg[role=img]")).to_be_visible()
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    expect(chart).to_be_focused()
    expect(preview).to_be_visible()
    assert said(page) == ["kind features", "hours 21", "week w1"]
    page.mouse.move(*column(page, "hours", "w2", 0.2))
    page.mouse.move(*column(page, "hours", "w2", 0.15))
    expect(preview.locator(".lf-preview-detail")).to_have_text(["hours 14", "week w2"])
    page.keyboard.press("Escape")
    expect(preview).to_be_hidden()
    expect(ring).to_be_hidden()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_after_a_click_on_the_chart_the_next_point_shows_its_preview(
    engine, request, serve
):
    """A press on the chart puts its tooltip away and gives it focus the browser doesn't
    show; the pointer moving on to another point reads that point."""
    page = open_page(request.getfixturevalue(engine), serve(VALUES_PAGE))
    chart = page.locator("#hours")
    preview = page.locator(PREVIEW)
    expect(chart.locator("svg[role=img]")).to_be_visible()
    page.mouse.move(*column(page, "hours", "w2", 0.2))
    page.mouse.move(*column(page, "hours", "w2", 0.15))
    expect(preview.locator(".lf-preview-detail")).to_have_text(["hours 14", "week w2"])
    page.mouse.down()
    page.mouse.up()
    expect(preview).to_be_hidden()
    expect(chart).to_be_focused()
    page.mouse.move(*column(page, "hours", "w1", 0.85))
    expect(preview.locator(".lf-preview-detail")).to_have_text(["hours 21", "week w1"])


def test_a_chart_s_author_picks_which_marks_say_their_values_and_their_words(
    browser, serve
):
    """Where an author gives some marks Plot's `tip` or a `title` channel, only those say
    their values; a mark's `title` channel says its own words, its first line as the name
    and the rest beneath, with no platform tooltip beside them."""
    picked = chart_markup(
        "picked",
        """{
  ariaLabel: "Hours by week: 21, 18 and 30, the third the release",
  marks: [
    Plot.lineY(
      [{week: "w1", hours: 21}, {week: "w2", hours: 18}, {week: "w3", hours: 30}],
      {x: "week", y: "hours"},
    ),
    Plot.dot([{week: "w3", hours: 30}], {
      x: "week",
      y: "hours",
      tip: true,
      title: (d) => `Release ${d.week}\\nshipped on time`,
    }),
  ],
}""",
    )
    page = open_page(
        clocked(browser),
        serve(leaf_page("picked", f'<h1 id="t">Hours</h1>{picked}')),
    )
    preview = page.locator(PREVIEW)
    expect(page.locator("#picked svg[role=img]")).to_be_visible()
    expect(page.locator("#picked title")).to_have_count(0)
    # `tip: true` is Plot's nearest point in both axes, so the pointer comes to the dot.
    dot = page.locator("#picked [data-lf-plot=dot] circle").bounding_box()
    page.mouse.move(dot["x"] + 12, dot["y"] + 12)
    page.mouse.move(dot["x"] + dot["width"] / 2, dot["y"] + dot["height"] / 2)
    expect(preview).to_be_visible()
    assert said(page) == ["Release w3", "shipped on time"]
    # The line's points say nothing, so over w1 the dot's reading stays.
    page.mouse.move(*column(page, "picked", "w1", 0.25))
    waited_out(page)
    assert said(page) == ["Release w3", "shipped on time"]
    page.mouse.move(2, 2)
    expect(preview).to_be_hidden()
    expect(page.locator("#picked .lf-chart-at")).to_be_hidden()


# Each chart drawn twice, by lf-chart and by Plot alone with Plot's tip on each mark set
# to read as lf-chart reads it: the axis the author named or the mark's points stand
# along, and the mark's frame anchor, which Plot's own tip leaves at the frame's middle.
# Each datum's title names it, so the chart's reading and Plot's `input` name one datum.
FACETED_ROWS = (
    "[0, 2, 4, 6, 8].map((x) => ({id: `a${x}`, k: 'a', x, y: x % 4}))"
    ".concat([1, 3, 5, 7, 9].map((x) => ({id: `b${x}`, k: 'b', x: x + 0.1, y: 9 - x})))"
)
LINE_ROWS = "[0, 1, 2, 3, 4, 5].map((x) => ({id: `l${x}`, x, y: (x * 7) % 5}))"
DOT_ROWS = "[0.5, 2.5, 4.5].map((x) => ({id: `d${x}`, x, y: x}))"
ANCHORED_ROWS = "[1, 2, 4, 7].map((x) => ({id: `n${x}`, x}))"
BAR_ROWS = "[3, 9, 4, 12, 7].map((v, i) => ({id: `b${i}`, i, v}))"
TWICE_ROWS = "[1, 4, 6, 9].map((x) => ({id: `t${x}`, x, y: (x * 3) % 10}))"
PICK_ROWS = '[{id: "left", x: 2, y: 5, pickX: 8}, {id: "right", x: 8, y: 5, pickX: 2}]'
SHARE_ROWS = (
    '[{id: "low", x: 0.2, y: 1, pick: 0.8}, {id: "high", x: 0.8, y: 2, pick: 0.2}]'
)
# Stacks of different heights, so that no aim below stands near halfway between two
# segments' middles.
STACK_ROWS = (
    '["a", "b", "c"].flatMap((k, n) => [{id: `${k}1`, k, s: "one", v: 2 + 2 * n},'
    ' {id: `${k}2`, k, s: "two", v: 6 - n}])'
)
LINKED_ROWS = (
    '[{x: 2, y: 3, c: "red", u: "https://a.example/one"},'
    ' {x: 7, y: 8, c: "blue", u: "https://a.example/two"}]'
)
POINTER_CASES = {
    "faceted": (
        f'Plot.dot({FACETED_ROWS}, {{x: "x", y: "y", fy: "k", title: "id", tip: "x"}})',
        f'Plot.dot({FACETED_ROWS}, {{x: "x", y: "y", fy: "k", title: "id", tip: "x"}})',
    ),
    "anchored": (
        f'Plot.dotX({ANCHORED_ROWS}, {{x: "x", frameAnchor: "bottom", title: "id"}})',
        f'Plot.dotX({ANCHORED_ROWS}, {{x: "x", frameAnchor: "bottom", title: "id",'
        ' tip: {frameAnchor: "bottom"}})',
    ),
    "along-y": (
        'Plot.dot([{id: "low", x: 0, y: 0}, {id: "high", x: 10, y: 10}],'
        ' {x: "x", y: "y", title: "id", tip: "y"})',
        'Plot.dot([{id: "low", x: 0, y: 0}, {id: "high", x: 10, y: 10}],'
        ' {x: "x", y: "y", title: "id", tip: "y"})',
    ),
    "bars": (
        f'Plot.barY({BAR_ROWS}, {{x: "i", y: "v", title: "id"}})',
        f'Plot.barY({BAR_ROWS}, {{x: "i", y: "v", title: "id", tip: "x"}})',
    ),
    # Two marks, each of whose tips Plot shows: the chart reads the nearer.
    "two-marks": (
        f'Plot.lineY({LINE_ROWS}, {{x: "x", y: "y", title: "id", tip: "x"}}),'
        f' Plot.dot({DOT_ROWS}, {{x: "x", y: "y", title: "id", tip: "xy"}})',
        f'Plot.lineY({LINE_ROWS}, {{x: "x", y: "y", title: "id", tip: "x"}}),'
        f' Plot.dot({DOT_ROWS}, {{x: "x", y: "y", title: "id", tip: "xy"}})',
    ),
    # One data drawn twice, each mark picking by its own tip: along x where the first
    # reads both axes, and within a reach the first's doesn't have, one no aim below
    # comes within 3px of, since the two drawings stand at different fractions of a
    # pixel.
    **{
        name: (marks, marks)
        for name, marks in {
            "twice-along": (
                f'Plot.dot({TWICE_ROWS}, {{x: "x", y: "y", title: "id", tip: true}}),'
                f' Plot.dot({TWICE_ROWS}, {{x: "x", y: "y", title: "id", tip: "x"}})'
            ),
            "twice-reach": (
                f'Plot.dot({TWICE_ROWS}, {{x: "x", y: "y", title: "id",'
                " tip: {maxRadius: 1}}),"
                f' Plot.dot({TWICE_ROWS}, {{x: "x", y: "y", title: "id",'
                " tip: {maxRadius: 75}})"
            ),
            # Picked by values of its own, wherever each datum stands, on a scale
            # that transforms them as it does the data.
            "picked": (
                f'Plot.dot({PICK_ROWS}, {{x: "x", y: "y", title: "id",'
                ' tip: {px: "pickX"}})'
            ),
            "picked-share": (
                f'Plot.dot({SHARE_ROWS}, {{x: "x", y: "y", title: "id",'
                ' tip: {px: "pick"}})'
            ),
            # Stacked segments, each read at the middle of its extent.
            "stacked": (
                f'Plot.barY({STACK_ROWS}, {{x: "k", y: "v", fill: "s", title: "id",'
                ' tip: "x"})'
            ),
            # Words chosen by the tip's format: a colour written as a colour and a
            # link, which Plot's tip leaves out unless named, and a channel left out.
            "formatted": (
                f'Plot.dot({LINKED_ROWS}, {{x: "x", y: "y", fill: "c", href: "u",'
                ' tip: {format: {fill: true, href: true, y: ".1f", x: false}}})'
            ),
            # Two channels under one label, which Plot's tip says once.
            "one-label": (
                "Plot.dot([{a: 1, b: 2}, {a: 6, b: 8}],"
                ' {x: "a", y: "b", fill: "a", tip: true})'
            ),
            # A format that gives a value nothing, which Plot's tip leaves at its label.
            "blank-value": (
                "Plot.dot([{x: 1, y: 2}, {x: 6, y: 8}],"
                ' {x: "x", y: "y", tip: {format: {y: () => null}}})'
            ),
            # Two rows whose values read the same, each still its own line.
            "same-values": (
                'Plot.dot([{district: "A", team: "A", sales: 2},'
                ' {district: "B", team: "C", sales: 5}],'
                ' {x: "district", y: "sales", fill: "team", tip: true})'
            ),
        }.items()
    },
}
# Scale options a case's chart and Plot's beside it are drawn with.
# The two match only where the labels fit Plot's own margins.
CASE_SCALES = {
    "picked": "y: {domain: [0, 10]}, ",
    "picked-share": "x: {percent: true, domain: [0, 100]}, ",
}
# A mark moved by its offsets, which Plot's pointer leaves out: the chart reads the
# datum Plot draws under the pointer.
MOVED = (
    'Plot.dot([{id: "p", x: 2, y: 2}, {id: "q", x: 5, y: 3}, {id: "r", x: 7, y: 6}],'
    ' {x: "x", y: "y", dx: 40, dy: -24, r: 6, title: "id"})'
)
POINTER_PAGE = leaf_page(
    "pointer cases",
    '<h1 id="t">Pointer cases</h1>'
    + "".join(
        chart_markup(
            name,
            f'{{ariaLabel: "{name}", x: {{domain: [0, 10]}}, y: {{domain: [0, 10]}},'
            f" marks: [{marks}]}}"
            if name == "moved"
            else f'{{ariaLabel: "{name}", {CASE_SCALES.get(name, "")}marks: [{marks}]}}',
        ).replace("<lf-chart ", '<lf-chart data-height="200" ')
        for name, marks in [
            *((name, ours) for name, (ours, _) in POINTER_CASES.items()),
            ("moved", MOVED),
        ]
    ),
)
# What a drawing shows picked, in the svg's coordinates: lf-chart's ring and the lines
# its preview says, or each tip Plot's own pointer shows, where it points from and the
# row each of its lines says: the label Plot sets in bold, and the value after it, the
# whole value where Plot cuts a line short, less the zero-width space it starts each
# line with.
PICKED = """(svg) => {
    const box = svg.getBoundingClientRect();
    const where = (node) => {
      const at = node.getScreenCTM();
      return [at.e - box.left, at.f - box.top];
    };
    const ring = svg.querySelector('.lf-chart-at:not([display=none])');
    const chart = svg.closest('lf-chart');
    if (chart) {
      const lines = [...chart.querySelectorAll('.lf-preview-word, .lf-preview-detail')]
        .map((line) => line.textContent);
      return ring ? [{at: where(ring), lines}] : [];
    }
    const clean = (text) => text.replaceAll('\\u200b', '').trim();
    return [...svg.querySelectorAll('[aria-label=tip] path')].map((path) => ({
      at: where(path.parentElement),
      lines: [...path.parentElement.querySelectorAll('text > tspan')].map((line) => [
        clean(line.querySelector('tspan[font-weight=bold]')?.textContent ?? ''),
        clean(line.querySelector('title')?.textContent ??
          [...line.childNodes].filter((node) => node.nodeType === 3)
            .map((node) => node.textContent).join('')),
      ].filter(Boolean).join(' ')),
    }));
}"""


def _picked(page, svg, box, fx, fy):
    page.mouse.move(box["x"] + box["width"] * fx, box["y"] + box["height"] * fy)
    page.evaluate(
        "() => new Promise((done) => requestAnimationFrame(() =>"
        " requestAnimationFrame(done)))"
    )
    return page.locator(svg).evaluate(PICKED)


# A comment on one of a chart's points (lf-chart.js, chart-points.js `datumOf`): a line
# through two series, which draws no element for a datum, a dot chart, and a binned
# bar chart, whose point is a bin.
POINT_CHARTS = {
    "p-line": """{
  ariaLabel: "Hours to first review by week: backend fell from 31 to 12, frontend rose to 21 then fell",
  x: {type: "utc", label: null},
  y: {label: "hours"},
  marks: [
    Plot.lineY(
      [
        {week: "2026-05-04", team: "backend", hours: 31},
        {week: "2026-05-11", team: "backend", hours: 26},
        {week: "2026-05-18", team: "backend", hours: 12},
        {week: "2026-05-04", team: "frontend", hours: 18},
        {week: "2026-05-11", team: "frontend", hours: 21},
        {week: "2026-05-18", team: "frontend", hours: 11},
      ],
      {x: "week", y: "hours", stroke: "team"},
    ),
  ],
}""",
    "p-dots": """{
  ariaLabel: "Sessions by week, rising from 4,100 to 9,300",
  x: {label: "week"},
  y: {label: "sessions"},
  marks: [
    Plot.dot(
      [4100, 5200, 8412, 9300].map((sessions, i) => ({week: i + 1, sessions})),
      {x: "week", y: "sessions"},
    ),
  ],
}""",
    "p-bins": """{
  ariaLabel: "Requests by response time, most between 10 and 20 ms",
  x: {label: "ms"},
  y: {label: "requests"},
  marks: [
    Plot.rectY(
      [1, 2, 12, 13, 14, 25].map((ms) => ({ms})),
      Plot.binX({y: "count"}, {x: "ms", thresholds: [0, 10, 20, 30]}),
    ),
  ],
}""",
}
POINTS_PAGE = leaf_page(
    "chart points",
    '<h1 id="t">Points</h1><button id="before">Before</button>'
    + "".join(
        chart_markup(chart, body).replace("<lf-chart ", '<lf-chart data-height="200" ')
        for chart, body in POINT_CHARTS.items()
    ),
)
# Each chart's point a comment takes, by its id, and the shape Plot draws for it where it
# draws one: the reader reaches the line's by keyboard and the others' by pointer.
POINT_IDS = {
    "p-line": "point:0;stroke=frontend;x=2026-05-11;y=21;z=frontend",
    "p-dots": "point:0;x=3;y=8412",
    "p-bins": "point:0;x1=10;y1=0;x2=20;y2=3",
}
POINT_SHAPES = {
    "p-dots": "[data-lf-plot=dot] circle",
    "p-bins": "[data-lf-plot=rect] rect",
}
# Where a chart's point stands in its drawing, from what Plot drew for it: the dot's or
# bin's middle and box, or the frontend line's second vertex; and the box of the mark
# round the point a comment names, its middle and its size.
DATUM_AT = """([chart, shapes, index]) => {
  const el = document.getElementById(chart);
  const svg = el.querySelector('svg[role=img]');
  const middle = (box) => [box.x + box.width / 2, box.y + box.height / 2];
  let at, size = null;
  if (shapes) {
    const box = [...svg.querySelectorAll(shapes)][index].getBBox();
    [at, size] = [middle(box), [box.width, box.height]];
  } else {
    const [, frontend] = svg.querySelectorAll('[data-lf-plot=line] path');
    at = frontend.getAttribute('d').match(/-?[\\d.]+,-?[\\d.]+/g)[1].split(',').map(Number);
  }
  const marks = [...el.querySelectorAll('.lf-chart-marks > circle')];
  return {at, size, marks: marks.map((mark) => {
    const box = mark.getBBox();
    return {at: middle(box), size: [box.width, box.height]};
  })};
}"""


def _shape_middle(page, chart, index):
    box = page.locator(f"#{chart} svg[role=img] {POINT_SHAPES[chart]}").nth(index)
    box = box.bounding_box()
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def test_a_comment_takes_the_point_a_chart_s_ring_is_on(browser, serve):
    """Alt over a chart aims at the point the pointer reads, a mark round its ring wearing
    the aim, while its reading stays up, or after Escape put the reading away, and Alt
    and a click comment on that point, named in the box by what its preview says. With
    the chart focused, the point the arrow keys reach is where `c` comments, on a line
    that draws no shape for it. Each comment names its point by its datum."""
    page = open_page(clocked(browser), serve(POINTS_PAGE))
    expect(page.locator("#p-bins svg[role=img]")).to_be_visible()
    quote = page.locator("#lf-anchored-comment-box-quote")

    # The pointer's comments come before the line's, since the card a send opens beside
    # the line's point stands over the dots below it. The reader reads the dot's value, which stays up under Alt, and puts the bin's
    # reading and its ring away with Escape before pressing Alt.
    preview = page.locator(PREVIEW)
    for chart, index, words, escaped in (
        ("p-dots", 2, "week 3, sessions 8,412", False),
        ("p-bins", 1, "ms 10\u201320, requests 3", True),
    ):
        x, y = _shape_middle(page, chart, index)
        page.mouse.move(x - 2, y - 2)
        page.mouse.move(x, y)
        waited_out(page)
        expect(preview).to_be_visible()
        if escaped:
            page.keyboard.press("Escape")
            expect(preview).to_be_hidden()
        page.keyboard.down("Alt")
        if not escaped:
            render_probes_model.rendered(page)
            assert said(page) == words.split(", "), chart
        # The aim stands on the mark round a dot, and on the bar Plot drew for a bin.
        aimed = page.locator("[data-lf-aimed]")
        expect(aimed).to_have_count(1)
        expected = (
            page.locator(f"#{chart} svg[role=img] {POINT_SHAPES[chart]}").nth(index)
            if chart == "p-bins"
            else page.locator(f"#{chart} .lf-chart-marks > [data-lf-aimed]")
        )
        assert aimed.evaluate(
            "(node, other) => node === other", expected.element_handle()
        ), chart
        page.mouse.click(x, y)
        page.keyboard.up("Alt")
        expect(quote).to_have_text(f"\u00a7 chart \u00b7 {words}")
        page.keyboard.type("Why here?")
        with sending(page, f"{chart}'s comment"):
            page.keyboard.press("Enter")

    page.locator("#before").focus()
    page.keyboard.press("Tab")
    expect(page.locator("#p-line")).to_be_focused()
    for key in ("ArrowRight", "ArrowDown"):
        page.keyboard.press(key)
    assert said(page) == ["team frontend", "week 2026-05-11", "hours 21"]
    # The points the keys reached join no list a reader picks from: each chart offers a
    # screen reader a response to the whole chart and to each of its axes.
    render_probes_model.rendered(page)
    expect(page.locator(".lf-visual-action")).to_have_text(
        [
            *("Respond to chart", "Respond to y axis, hours", "Respond to x axis"),
            *(
                "Respond to chart",
                "Respond to y axis, sessions",
                "Respond to x axis, week",
            ),
            *(
                "Respond to chart",
                "Respond to y axis, requests",
                "Respond to x axis, ms",
            ),
        ]
    )
    page.keyboard.press("c")
    expect(quote).to_have_text(
        "\u00a7 chart \u00b7 team frontend, week 2026-05-11, hours 21"
    )
    page.keyboard.type("Why did frontend rise?")
    with sending(page, "the line's comment"):
        page.keyboard.press("Enter")

    anchors = [
        event["anchor"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert anchors == [
        {"element": chart, "part": POINT_IDS[chart]}
        for chart in ("p-dots", "p-bins", "p-line")
    ]


@pytest.mark.parametrize(
    ("chart", "keys", "ringed", "words"),
    [
        ("p-dots", ["End"], "week 4", "week 3, sessions 8,412"),
        (
            "p-line",
            ["ArrowRight", "ArrowDown"],
            "week 2026-05-04",
            "team frontend, week 2026-05-11, hours 21",
        ),
    ],
)
def test_alt_takes_the_point_under_the_pointer_while_the_ring_is_on_another(
    browser, serve, chart, keys, ringed, words
):
    """With the pointer resting on a dot or a line's vertex and the keys' ring on
    another point, on a line another vertex of the same line, Alt pressed right after
    the keys aims at the point under the pointer, and Alt and a click comment on it."""
    page = open_page(clocked(browser), serve(POINTS_PAGE))
    drawing = page.locator(f"#{chart} svg[role=img]")
    expect(drawing).to_be_visible()
    corner = drawing.bounding_box()
    x, y = page.evaluate(DATUM_AT, [chart, POINT_SHAPES.get(chart), 2])["at"]
    x, y = corner["x"] + x, corner["y"] + y
    page.mouse.move(x - 2, y - 2)
    page.mouse.move(x, y)
    page.mouse.click(x, y)
    for key in keys:
        page.keyboard.press(key)
    page.keyboard.down("Alt")
    aim = page.locator(f"#{chart} .lf-chart-marks > [data-lf-aimed]")
    expect(aim).to_have_count(1)
    assert ringed in said(page)
    box = aim.bounding_box()
    assert box["x"] + box["width"] / 2 == pytest.approx(x, abs=1.5)
    page.mouse.click(x, y)
    page.keyboard.up("Alt")
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        f"\u00a7 chart \u00b7 {words}"
    )


def test_a_comment_box_opening_on_a_point_shows_no_other_point_s_tooltip(
    browser, serve
):
    """Escape from a comment on the chart puts the ring on its first point. Alt and a
    click on the dot the pointer still rests on then open a comment box there, and the
    ring's point says nothing as the box takes focus."""
    page = open_page(clocked(browser), serve(POINTS_PAGE))
    expect(page.locator("#p-dots svg[role=img]")).to_be_visible()
    field = page.locator(".lf-response-control")
    x, y = _shape_middle(page, "p-dots", 2)
    page.mouse.move(x - 2, y - 2)
    page.mouse.move(x, y)
    page.mouse.click(x, y)
    page.keyboard.press("c")
    expect(field).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator("#p-dots .lf-chart-at")).to_be_visible()
    page.keyboard.down("Alt")
    page.mouse.click(x, y)
    page.keyboard.up("Alt")
    expect(field).to_be_focused()
    waited_out(page)
    assert said(page) is None


def test_alt_off_a_chart_s_marks_takes_the_whole_chart(browser, serve):
    """Alt aims at a dot's point while the pointer stands on the dot, and at the whole
    chart once the pointer moves off it, though the dot's reading still stands there,
    so Alt and a click a little way from any mark comment on the chart."""
    page = open_page(clocked(browser), serve(POINTS_PAGE))
    expect(page.locator("#p-dots svg[role=img]")).to_be_visible()
    chart = page.locator("#p-dots")
    aimed = page.locator("[data-lf-aimed]")
    x, y = _shape_middle(page, "p-dots", 2)
    page.mouse.move(x - 2, y - 2)
    page.mouse.move(x, y)
    waited_out(page)
    page.keyboard.down("Alt")
    expect(chart.locator(".lf-chart-marks > [data-lf-aimed]")).to_have_count(1)
    # Within the 40px a dot's reading reaches, and clear of its mark.
    page.mouse.move(x, y + 25)
    waited_out(page)
    expect(aimed).to_have_count(1)
    assert aimed.evaluate("(node, chart) => node === chart", chart.element_handle())
    assert said(page) == ["week 3", "sessions 8,412"]
    page.mouse.click(x, y + 25)
    page.keyboard.up("Alt")
    expect(page.locator("#lf-anchored-comment-box-quote")).not_to_have_text(
        re.compile("week")
    )
    page.keyboard.type("Why does it rise?")
    with sending(page, "the chart's comment"):
        page.keyboard.press("Enter")
    anchors = [
        event["anchor"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert anchors == [{"element": "p-dots"}]


def test_alt_inside_a_stacked_bar_takes_that_bar(browser, serve):
    """Alt inside a tall stacked segment aims at that segment, though the thin one on
    top of it stands nearer by Plot's pointer and its reading shows."""
    stack = """{
  ariaLabel: "Requests by region, mostly from the low tier",
  y: {label: "requests"},
  marks: [Plot.barY(
    [{k: "a", s: "low", v: 20}, {k: "a", s: "high", v: 1},
     {k: "b", s: "low", v: 5}, {k: "b", s: "high", v: 10}],
    {x: "k", y: "v", fill: "s"},
  )],
}"""
    page = open_page(
        clocked(browser),
        serve(leaf_page("stacked", chart_markup("p-stack", stack))),
    )
    bars = page.locator("#p-stack [data-lf-plot=bar] rect")
    expect(bars).to_have_count(4)
    tall = max(bars.all(), key=lambda bar: bar.bounding_box()["height"])
    box = tall.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + 15)
    waited_out(page)
    page.keyboard.down("Alt")
    aimed = page.locator("[data-lf-aimed]")
    expect(aimed).to_have_count(1)
    assert aimed.evaluate("(node, tall) => node === tall", tall.element_handle())
    page.keyboard.up("Alt")


def test_alt_takes_a_chart_s_axis_legend_entry_or_text(browser, serve):
    """Alt over an axis's tick labels aims at the axis, over a legend entry at that
    entry, and over a text the chart draws, such as the axis's title or a label, at
    that text, and Alt and a click comment on each, named by the axis or by its words.
    A label whose words the chart says twice names neither copy, so Alt there aims at
    the whole chart. Select mode and a screen reader's responses offer the axes
    and the legend's entries."""
    body = """{
  ariaLabel: "Hours by week for two teams, both peaking in week 2",
  color: {legend: true},
  x: {label: "week"},
  y: {label: "hours"},
  marks: [
    Plot.lineY(
      [
        {week: 1, team: "backend", hours: 12}, {week: 2, team: "backend", hours: 31},
        {week: 1, team: "frontend", hours: 8}, {week: 2, team: "frontend", hours: 21},
      ],
      {x: "week", y: "hours", stroke: "team"},
    ),
    Plot.text([[1, 30], [1, 25], [1, 20]], {text: ["peak", "dip", "dip"]}),
  ],
}"""
    page = open_page(
        clocked(browser),
        serve(leaf_page("chart parts", chart_markup("p-parts", body))),
    )
    chart = page.locator("#p-parts")
    expect(chart.locator("svg[role=img]")).to_be_visible()
    render_probes_model.rendered(page)
    expect(page.locator(".lf-visual-action")).to_have_text(
        [
            "Respond to chart",
            "Respond to legend, backend",
            "Respond to legend, frontend",
            "Respond to y axis, hours",
            "Respond to x axis, week",
        ]
    )
    quote = page.locator("#lf-anchored-comment-box-quote")
    # The picker's hint stands by its target's upper-left corner
    # (readings/key-badges/hints.js, `seatHints`).
    axis = chart.locator(".lf-chart-axis").nth(1).bounding_box()
    page.keyboard.press("s")
    hints = page.locator(".lf-select-mode-hint[data-lf-hint-code]")
    expect(hints).not_to_have_count(0)
    code = page.evaluate(
        """({x, y}) => [...document.querySelectorAll(
            '.lf-select-mode-hint[data-lf-hint-code]')].find((hint) => {
          const box = hint.getBoundingClientRect();
          return Math.abs(box.top - y) < 40 && Math.abs(box.left - x) < 60;
        })?.dataset.lfHintCode""",
        axis,
    )
    assert code, "the x axis took no hint"
    page.keyboard.type(code)
    expect(quote).to_have_text("\u00a7 chart \u00b7 x axis, week")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()
    aimed = page.locator("[data-lf-aimed]")
    for shown, words, visual in (
        (
            chart.locator("[data-lf-plot='x-axis tick label'] text").first,
            "x axis, week",
            "axis:x",
        ),
        (chart.locator("[data-lf-plot=text] text").first, "peak", "text:peak"),
        (chart.locator("[data-lf-plot='y-axis label'] text"), "hours", "text:hours"),
        (
            chart.locator('[class$="-swatch"]').nth(1),
            "legend, frontend",
            "legend:frontend",
        ),
    ):
        box = shown.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        waited_out(page)
        page.keyboard.down("Alt")
        expect(aimed, visual).to_have_count(1)
        page.mouse.click(x, y)
        page.keyboard.up("Alt")
        expect(quote).to_have_text(f"§ chart · {words}")
        page.keyboard.type("Why?")
        with sending(page, visual):
            page.keyboard.press("Enter")
        # The thread's card stands beside its part, over the next one.
        page.keyboard.press("Escape")
        expect(page.locator(".lf-margin-preview")).to_be_hidden()
    dip = chart.locator("[data-lf-plot=text] text").nth(1).bounding_box()
    page.mouse.move(dip["x"] + dip["width"] / 2, dip["y"] + dip["height"] / 2)
    waited_out(page)
    page.keyboard.down("Alt")
    expect(aimed).to_have_count(1)
    assert aimed.evaluate("(node, chart) => node === chart", chart.element_handle())
    page.keyboard.up("Alt")
    anchors = [
        event["anchor"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert anchors == [
        {"element": "p-parts", "part": visual}
        for visual in ("axis:x", "text:peak", "text:hours", "legend:frontend")
    ]


@pytest.mark.parametrize("chart", ["p-dots", "p-bins"])
def test_c_after_a_click_on_a_point_takes_that_point(browser, serve, chart):
    """The pointer reads one point and moves on to another before the click, as a hand
    does crossing the chart."""
    page = open_page(browser, serve(POINTS_PAGE))
    quote = page.locator("#lf-anchored-comment-box-quote")
    expect(page.locator(f"#{chart} svg[role=img]")).to_be_visible()
    page.mouse.move(*_shape_middle(page, chart, 0))
    x, y = _shape_middle(page, chart, 1)
    page.mouse.move(x - 2, y - 2)
    page.mouse.move(x, y)
    expect(page.locator(PREVIEW)).to_be_visible()
    words = ", ".join(said(page))
    page.mouse.click(x, y)
    expect(page.locator(PREVIEW)).to_be_hidden()
    page.keyboard.press("c")
    expect(quote).to_have_text(f"\u00a7 chart \u00b7 {words}")


def test_c_after_escape_takes_the_whole_chart_under_a_resting_pointer(browser, serve):
    """With the pointer resting on one dot, `c` takes the whole chart once Escape has
    put away the reading of the point the keys reached, rather than the dot."""
    page = open_page(clocked(browser), serve(POINTS_PAGE))
    expect(page.locator("#p-bins svg[role=img]")).to_be_visible()
    chart = page.locator("#p-dots")
    quote = page.locator("#lf-anchored-comment-box-quote")
    page.mouse.move(*_shape_middle(page, "p-dots", 0))
    waited_out(page)
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    expect(chart).to_be_focused()
    for _ in range(2):
        page.keyboard.press("ArrowRight")
    assert said(page) == ["week 3", "sessions 8,412"]
    page.keyboard.press("Escape")
    expect(page.locator(PREVIEW)).to_be_hidden()
    expect(chart.locator(".lf-chart-at")).to_be_hidden()
    page.keyboard.press("c")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    expect(quote).not_to_have_text(re.compile("week"))


def test_c_after_a_click_the_keys_and_escape_takes_the_whole_chart(browser, serve):
    page = open_page(clocked(browser), serve(POINTS_PAGE))
    chart = page.locator("#p-bins")
    expect(chart.locator("svg[role=img]")).to_be_visible()
    page.mouse.click(*_shape_middle(page, "p-bins", 0))
    page.keyboard.press("ArrowRight")
    expect(chart.locator(".lf-chart-at")).to_be_visible()
    page.keyboard.press("Escape")
    expect(chart.locator(".lf-chart-at")).to_be_hidden()
    page.keyboard.press("c")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    expect(page.locator("#lf-anchored-comment-box-quote")).not_to_contain_text("ms")


def test_a_comment_on_a_chart_s_point_stays_on_its_datum(browser, serve):
    """A comment on a point is marked on its datum when the page opens, though Leaf
    lists no other point, and again when a narrower window draws the chart afresh, and
    opening the comment from the margin takes the reader to its point, which its mark
    then stands for. A comment whose datum the chart doesn't draw marks no point."""
    url = serve(POINTS_PAGE)
    for n, (chart, visual) in enumerate(
        [*POINT_IDS.items(), ("p-dots", "point:0;x=9;y=1")]
    ):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "id": f"on-{n}",
                "author": "user",
                "revision": 1,
                "text": "Why here?",
                "anchor": {"element": chart, "part": visual},
            },
        )
    page = open_page(browser, url)
    expect(page.locator("#p-bins svg[role=img]")).to_be_visible()
    index = {"p-line": None, "p-dots": 2, "p-bins": 1}

    # A dot's and a vertex's comment wears a ring round its datum; a bin's is marked on
    # the bar Plot drew, and takes no ring.
    def stands_on_its_datum():
        render_probes_model.rendered(page)
        for chart in POINT_IDS:
            drawn = page.evaluate(
                DATUM_AT, [chart, POINT_SHAPES.get(chart), index[chart]]
            )
            if chart == "p-bins":
                assert drawn["marks"] == [], drawn
                continue
            assert len(drawn["marks"]) == 1, (chart, drawn)
            [mark] = drawn["marks"]
            assert mark["at"] == pytest.approx(drawn["at"], abs=0.5), (chart, drawn)
            assert mark["size"] == pytest.approx([14, 14], abs=1.5), (chart, drawn)
            ringed = drawn
        return ringed

    before = stands_on_its_datum()
    svg = page.locator("#p-bins").locator("svg[role=img]")
    width = svg.get_attribute("width")
    resized(page, 700, 900)
    expect(svg).not_to_have_attribute("width", width)
    assert stands_on_its_datum()["at"] != before["at"], "the chart drew afresh"

    # Each point's comment has a margin entry of its own, named by its point.
    page.locator(
        '[data-lf-margin-for="p-dots"] .lf-margin-marker[aria-label$="week 3, sessions 8,412"]'
    ).click()
    expect(page.locator("#p-dots .lf-chart-marks > circle")).to_have_attribute(
        "data-lf-mark", re.compile(r"\bhere\b")
    )
    page.locator('[data-lf-margin-for="p-bins"] .lf-margin-marker').click()
    expect(
        page.locator(f"#p-bins svg[role=img] {POINT_SHAPES['p-bins']}").nth(1)
    ).to_have_attribute("data-lf-mark", re.compile(r"\bhere\b"))


def test_a_comment_whose_chart_has_gone_is_headed_by_the_chart_alone(browser, serve):
    """A point's id is its datum's values, which only its chart can word, so once a
    version has dropped the chart, the thread's head names the chart and no point."""
    url = serve(POINTS_PAGE)
    comment = append_command(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Why here?",
            "anchor": {"element": "p-dots", "part": POINT_IDS["p-dots"]},
        },
    )
    page = open_page(browser, live_url(url))
    head = open_panel_thread(page, comment["id"]).locator(".lf-quote-label")
    expect(head).to_have_text("§ chart · week 3, sessions 8,412")
    stamp_page(
        serve.page_dir,
        leaf_page("chart points", '<h1 id="t">Points</h1>'),
        "Dropped the charts",
    )
    wait_for_revision(page, 2)
    expect(head).to_have_text("Not on the page now · § chart")


def test_a_comment_on_a_point_in_a_shut_tab_stands_on_its_chart_until_it_draws(
    browser, serve
):
    """A chart in a shut tab has drawn no point, so a comment on one stands on the
    chart, and going to it opens the tab, where the chart draws and the comment's mark
    stands on its point."""
    dots = chart_markup("p-dots", POINT_CHARTS["p-dots"])
    url = serve(
        leaf_page(
            "a chart in a tab",
            '<h1 id="t">Tabs</h1><lf-tabs id="views">'
            '<lf-tab id="words" label="Words"><p id="w">Words first.</p></lf-tab>'
            f'<lf-tab id="numbers" label="Numbers">{dots}</lf-tab></lf-tabs>',
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "on-dot",
            "author": "user",
            "revision": 1,
            "text": "Why week 3?",
            "anchor": {"element": "p-dots", "part": POINT_IDS["p-dots"]},
        },
    )
    page = open_page(browser, url)
    expect(page.locator('[data-lf-margin-for="p-dots"]')).to_be_attached()
    expect(page.locator("#p-dots svg[role=img]")).to_have_count(0)
    page.keyboard.press("t")
    mark = page.locator("#p-dots .lf-chart-marks > circle")
    expect(mark).to_have_attribute("data-lf-mark", re.compile(r"\bhere\b"))
    drawn = page.evaluate(DATUM_AT, ["p-dots", POINT_SHAPES["p-dots"], 2])
    assert [mark["at"] for mark in drawn["marks"]] == [
        pytest.approx(drawn["at"], abs=0.5)
    ]


def test_going_to_a_point_in_a_shut_tab_lands_there_at_once(browser, serve):
    """Going to a comment on a point in a shut tab, from far down a long tab, opens
    the chart's tab and moves the page once, to the point: it doesn't glide there from
    the offset the long tab was read at, over the tab that just replaced it. The tab
    opens before the chart can draw the point, so the landing that follows the draw
    finds the tab already open."""
    dots = chart_markup("p-dots", POINT_CHARTS["p-dots"])
    url = serve(
        leaf_page(
            "a chart behind a long tab",
            '<h1 id="t">Tabs</h1><div style="height: 1200px"></div><section>'
            '<lf-tabs id="views"><lf-tab id="words" label="Words">'
            '<div style="height: 6000px"></div></lf-tab>'
            f'<lf-tab id="numbers" label="Numbers">{dots}</lf-tab></lf-tabs></section>'
            '<div style="height: 3000px"></div>',
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "on-dot",
            "author": "user",
            "revision": 1,
            "text": "Why week 3?",
            "anchor": {"element": "p-dots", "part": POINT_IDS["p-dots"]},
        },
    )
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="no-preference")
    page.evaluate("scrollTo(0, 4000)")
    scroll_settled(page)
    # Where the page stands in each frame the Numbers tab shows, from the key on.
    page.evaluate("""() => {
      window.shownAt = [];
      const numbers = document.getElementById('numbers');
      const record = () => {
        if (numbers.checkVisibility()) shownAt.push(scrollY);
        window.recording = requestAnimationFrame(record);
      };
      addEventListener('keydown', () => requestAnimationFrame(record),
        {capture: true, once: true});
    }""")
    page.keyboard.press("t")
    mark = page.locator("#p-dots .lf-chart-marks > circle")
    expect(mark).to_have_attribute("data-lf-mark", re.compile(r"\bhere\b"))
    scroll_settled(page)
    landed = page.evaluate("scrollY")
    shown = page.evaluate("() => { cancelAnimationFrame(recording); return shownAt; }")
    assert 4000 - landed > 1000, landed
    moves = [at for before, at in pairwise(shown) if at != before]
    assert moves in ([], [landed]), shown


def test_c_on_a_chart_takes_the_keys_point_and_hands_focus_back_to_it(browser, serve):
    """With the chart focused, `c` comments on the point the keys stand on, though the
    chart holds a comment on another point, and on the whole chart once Escape has put
    the point away; leaving the comment box hands focus back to the chart, on the point
    it was about. Where the keys stand on the commented point, `c` continues its
    thread."""
    url = serve(POINTS_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "on-week-3",
            "author": "user",
            "revision": 1,
            "text": "Why week 3?",
            "anchor": {"element": "p-dots", "part": POINT_IDS["p-dots"]},
        },
    )
    page = open_page(browser, url)
    expect(page.locator("#p-bins svg[role=img]")).to_be_visible()
    chart = page.locator("#p-dots")
    anchored_comment_box = page.locator(".lf-anchored-comment-box-draft")
    quote = page.locator("#lf-anchored-comment-box-quote")
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    expect(chart).to_be_focused()
    page.keyboard.press("ArrowRight")
    assert said(page) == ["week 2", "sessions 5,200"]
    page.keyboard.press("c")
    expect(anchored_comment_box).to_be_visible()
    expect(quote).to_have_text("\u00a7 chart \u00b7 week 2, sessions 5,200")
    page.keyboard.press("Escape")
    expect(anchored_comment_box).to_be_hidden()
    expect(chart).to_be_focused()
    # A focus handed back opens no tooltip, and the ring stands on the point.
    expect(chart.locator(".lf-chart-at")).to_be_visible()
    expect(page.locator(PREVIEW)).to_have_count(0)

    page.keyboard.press("ArrowLeft")
    assert said(page) == ["week 1", "sessions 4,100"]
    page.keyboard.press("Escape")
    expect(page.locator(PREVIEW)).to_be_hidden()
    expect(chart.locator(".lf-chart-at")).to_be_hidden()
    page.keyboard.press("c")
    expect(anchored_comment_box).to_be_visible()
    expect(quote).not_to_have_text(re.compile("week"))
    page.keyboard.press("Escape")
    expect(chart).to_be_focused()

    for _ in range(2):
        page.keyboard.press("ArrowRight")
    assert said(page) == ["week 3", "sessions 8,412"]
    page.keyboard.press("c")
    expect(page.locator(".lf-page-thread .lf-thread-reply leaf-text")).to_be_focused()
    expect(anchored_comment_box).to_be_hidden()


def _seeded(serve, *anchors):
    """A served points page whose log holds a user's comment on each anchor."""
    url = serve(POINTS_PAGE)
    for n, anchor in enumerate(anchors):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "id": f"seeded-{n}",
                "author": "user",
                "revision": 1,
                "text": f"Seeded {n}",
                "anchor": anchor,
            },
        )
    return url


def _stands_on(page, chart, name, index):
    """Focus a command placed put the ring on the `index`th dot, named `name`, with no
    tooltip over it; a key back from its neighbour says that point."""
    ring = chart.locator(".lf-chart-at circle")
    expect(ring).to_be_visible()
    expect(page.locator(PREVIEW)).to_have_count(0)
    x, _ = _shape_middle(page, "p-dots", index)
    at = ring.bounding_box()
    assert abs(at["x"] + at["width"] / 2 - x) <= 1.5, name
    page.keyboard.press("ArrowLeft")
    page.keyboard.press("ArrowRight")
    assert said(page)[0] == name


def test_leaving_a_pointed_comment_hands_focus_to_its_point(browser, serve):
    """A comment box opened with Alt on a point hands focus back to the chart on that
    point, though the pointer has left the chart since."""
    page = open_page(browser, serve(POINTS_PAGE))
    expect(page.locator("#p-dots svg[role=img]")).to_be_visible()
    chart = page.locator("#p-dots")
    x, y = _shape_middle(page, "p-dots", 2)
    page.mouse.move(x - 2, y - 2)
    page.mouse.move(x, y)
    page.keyboard.down("Alt")
    page.mouse.click(x, y)
    page.keyboard.up("Alt")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    page.mouse.move(2, 2)
    page.keyboard.press("Escape")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()
    expect(chart).to_be_focused()
    _stands_on(page, chart, "week 3", 2)


def test_a_link_to_a_chart_s_point_puts_the_reader_on_it(browser, serve):
    """A link naming a point by the chart's id and the point's own lands focus on the
    chart, standing on that point."""
    url = serve(
        POINTS_PAGE.replace(
            '<button id="before">Before</button>',
            f'<a id="to-point" href="#p-dots:{POINT_IDS["p-dots"]}">Week 3</a>',
        )
    )
    page = open_page(browser, url)
    expect(page.locator("#p-dots svg[role=img]")).to_be_visible()
    page.locator("#to-point").focus()
    page.keyboard.press("Enter")
    chart = page.locator("#p-dots")
    expect(chart).to_be_focused()
    _stands_on(page, chart, "week 3", 2)


def test_a_link_to_another_point_moves_a_focused_chart_s_reading_to_it(browser, serve):
    """A chart the keys hold on one point, followed to another of its points by a
    link, reads the point the link names, though focus arrives as no new focus."""
    page = open_page(browser, serve(POINTS_PAGE))
    expect(page.locator("#p-dots svg[role=img]")).to_be_visible()
    chart = page.locator("#p-dots")
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    expect(chart).to_be_focused()
    page.keyboard.press("ArrowRight")
    assert said(page) == ["week 2", "sessions 5,200"]
    page.evaluate("hash => { location.hash = hash; }", f"#p-dots:{POINT_IDS['p-dots']}")
    expect(page).to_have_url(re.compile("#p-dots:"))
    expect(chart).to_be_focused()
    _stands_on(page, chart, "week 3", 2)


def test_c_on_a_commented_point_continues_its_thread_beside_one_on_the_chart(
    browser, serve
):
    """A thread on the point the keys stand on is the thread there, ahead of one on the
    whole chart, so `c` continues it rather than starting a second on the point."""
    url = _seeded(
        serve,
        {"element": "p-dots"},
        {"element": "p-dots", "part": POINT_IDS["p-dots"]},
    )
    page = open_page(browser, url)
    expect(page.locator("#p-bins svg[role=img]")).to_be_visible()
    chart = page.locator("#p-dots")
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    expect(chart).to_be_focused()
    for _ in range(2):
        page.keyboard.press("ArrowRight")
    assert said(page)[0] == "week 3"
    page.keyboard.press("c")
    reply = page.locator(".lf-page-thread", has_text="Seeded 1").locator(
        ".lf-thread-reply leaf-text"
    )
    expect(reply).to_be_focused()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()


def _on_week_one_beside_a_commented_week_three(browser, serve):
    """A focused points chart whose third point holds a thread, its keys on the first."""
    page = open_page(
        browser, _seeded(serve, {"element": "p-dots", "part": POINT_IDS["p-dots"]})
    )
    expect(page.locator("#p-bins svg[role=img]")).to_be_visible()
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    expect(page.locator("#p-dots")).to_be_focused()
    return page


def test_c_s_title_names_the_thread_while_the_keys_stand_on_its_point(browser, serve):
    """The title `?` lists for `c` says where its press writes as the keys step across
    the chart, though a step moves the point with no draw: the point's thread while they
    stand on the commented point, and no thread on either side of it."""
    page = _on_week_one_beside_a_commented_week_three(browser, serve)
    for week, on_thread in (("week 2", False), ("week 3", True), ("week 4", False)):
        page.keyboard.press("ArrowRight")
        assert said(page)[0] == week
        widgets_charts.comment_title_names_thread.wait(page, on_thread)


def test_c_as_focus_arrives_takes_the_point_the_chart_settles_on(browser, serve):
    """A chart settles on its first point as focus arrives, with no draw and no step of
    its walk, and `c` pressed then comments on that point, which its tooltip names."""
    page = open_page(browser, serve(POINTS_PAGE))
    expect(page.locator("#p-bins svg[role=img]")).to_be_visible()
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    expect(page.locator("#p-dots")).to_be_focused()
    expect(page.locator(PREVIEW).locator(".lf-preview-word")).to_have_text("week 1")
    page.keyboard.press("c")
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        "\u00a7 chart \u00b7 week 1, sessions 4,100"
    )


def test_after_a_key_step_c_writes_where_its_title_says(browser, serve):
    """After a key step, the title `?` lists for `c` and what its press writes name the
    same point: a new comment on the point beside the commented one, and the point's
    thread on the commented one."""
    page = _on_week_one_beside_a_commented_week_three(browser, serve)
    chart = page.locator("#p-dots")
    page.keyboard.press("ArrowRight")
    assert said(page)[0] == "week 2"
    widgets_charts.comment_title_names_thread.wait(page, False)
    page.keyboard.press("c")
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        "\u00a7 chart \u00b7 week 2, sessions 5,200"
    )
    page.keyboard.press("Escape")
    expect(chart).to_be_focused()
    page.keyboard.press("ArrowRight")
    assert said(page)[0] == "week 3"
    widgets_charts.comment_title_names_thread.wait(page, True)
    page.keyboard.press("c")
    expect(page.locator(".lf-page-thread .lf-thread-reply leaf-text")).to_be_focused()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()


def test_escape_from_a_point_s_card_goes_back_to_the_point(browser, serve):
    """Escape from the card of a comment on a point the keys reached puts the user back
    on that point, where the ring stands and the arrows go on along the line. Escape
    there lets go of the point and then of the chart, as it does wherever the keys
    stand on one."""
    page = open_page(clocked(browser), serve(POINTS_PAGE))
    expect(page.locator("#p-line svg[role=img]")).to_be_visible()
    chart = page.locator("#p-line")
    ring = chart.locator(".lf-chart-at")
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    expect(chart).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(page.locator(PREVIEW)).to_contain_text("hours 26")
    page.keyboard.press("c")
    page.keyboard.type("Why did backend fall?")
    with sending(page, "the line's comment"):
        page.keyboard.press("Enter")
    page.keyboard.press("Escape")
    expect(chart).to_be_focused()
    expect(ring).to_be_visible()
    page.keyboard.press("ArrowRight")
    expect(page.locator(PREVIEW)).to_contain_text("hours 12")
    page.keyboard.press("Escape")
    expect(ring).to_be_hidden()
    page.keyboard.press("Escape")
    expect(chart).not_to_be_focused()
    expect(chart.locator("[data-lf-aimed]")).to_have_count(0)


def test_categorical_charts_default_to_leaf_series_tokens_without_affecting_other_scales(
    browser, serve
):
    """A categorical color scale defaults to Leaf's `--lf-series-1..N` tokens (following
    light/dark themes) while continuous, explicit ordinal, and explicit scheme scales
    retain Observable Plot's own defaults without passing CSS custom properties into
    color interpolators."""
    source = leaf_page(
        "Chart color defaults",
        """<h1>Chart color defaults</h1>
<lf-chart id="cat" data-height="200"><pre>
{
  ariaLabel: "Default categorical series",
  color: {legend: true},
  marks: [
    Plot.barY(
      [{k: "alpha", v: 10}, {k: "beta", v: 20}, {k: "gamma", v: 15}],
      {x: "k", y: "v", fill: "k"},
    ),
  ],
}
</pre></lf-chart>
<lf-chart id="cont" data-height="200"><pre>
{
  ariaLabel: "Continuous linear color scale",
  color: {type: "linear"},
  marks: [
    Plot.dot(
      [{x: 1, y: 1, z: 0}, {x: 2, y: 2, z: 50}, {x: 3, y: 3, z: 100}],
      {x: "x", y: "y", fill: "z", r: 6},
    ),
  ],
}
</pre></lf-chart>
<lf-chart id="ord" data-height="200"><pre>
{
  ariaLabel: "Explicit ordinal color scale",
  color: {type: "ordinal"},
  marks: [
    Plot.barY(
      [{k: "low", v: 1}, {k: "mid", v: 2}, {k: "high", v: 3}],
      {x: "k", y: "v", fill: "k"},
    ),
  ],
}
</pre></lf-chart>
<lf-chart id="explicit" data-height="200"><pre>
{
  ariaLabel: "Explicit observable10 scheme",
  color: {scheme: "observable10"},
  marks: [
    Plot.barY([{k: "alpha", v: 10}], {x: "k", y: "v", fill: "k"}),
  ],
}
</pre></lf-chart>
<lf-chart id="many" data-height="200"><pre>
{
  ariaLabel: "Seven categorical series",
  marks: [
    Plot.barY(
      ["a", "b", "c", "d", "e", "f", "g"].map((k, i) => ({k, v: i + 1})),
      {x: "k", y: "v", fill: "k"},
    ),
  ],
}
</pre></lf-chart>""",
    )
    page = open_page(browser, serve(source))
    for chart_id in ("cat", "cont", "ord", "explicit", "many"):
        expect(page.locator(f"#{chart_id} svg[role=img]")).to_be_visible()

    def read_fills():
        return page.evaluate("""() => {
          const probe = document.createElement('span');
          document.body.append(probe);
          const token = (n) => {
            probe.style.color = `var(--lf-series-${n})`;
            return getComputedStyle(probe).color;
          };
          const series = [1, 2, 3].map(token);
          probe.remove();
          const bars = (id) =>
            [...document.querySelectorAll(`#${id} [data-lf-plot="bar"] rect`)].map((r) => ({
              attr: r.getAttribute('fill'),
              computed: getComputedStyle(r).fill,
            }));
          const dots = [...document.querySelectorAll('#cont [data-lf-plot="dot"] circle')].map(
            (c) => getComputedStyle(c).fill,
          );
          const swatches = [...document.querySelectorAll('#cat [class$="-swatch"] svg')].map(
            (svg) => getComputedStyle(svg).fill,
          );
          return {
            series,
            cat: bars('cat'),
            ord: bars('ord'),
            explicit: bars('explicit'),
            many: bars('many'),
            dots,
            swatches,
          };
        }""")

    light = read_fills()
    assert [b["attr"] for b in light["cat"]] == [
        "var(--lf-series-1)",
        "var(--lf-series-2)",
        "var(--lf-series-3)",
    ], light
    assert [b["computed"] for b in light["cat"]] == light["series"], light
    assert light["swatches"] == light["series"], light
    # Domains past $series.steps (5) fall back to Plot's palette rather than repeating.
    assert len({b["computed"] for b in light["many"]}) == 7, light["many"]
    # Continuous, explicit ordinal, and explicit scheme scales must not use var(--lf-series-*).
    assert len(set(light["dots"])) == 3 and all(
        c.startswith("rgb") for c in light["dots"]
    ), light
    assert all("var(" not in (b["attr"] or "") for b in light["ord"]), light
    assert all("var(" not in (b["attr"] or "") for b in light["explicit"]), light
    assert light["explicit"][0]["computed"] != light["series"][0], light

    page.emulate_media(color_scheme="dark")
    dark = read_fills()
    assert dark["series"] != light["series"], (light["series"], dark["series"])
    assert [b["computed"] for b in dark["cat"]] == dark["series"], dark
    assert dark["swatches"] == dark["series"], dark


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_horizontal_axis_labels_clear_ticks(engine, request, serve):
    """An axis's title, at the top or the bottom, stays clear of its tick labels, two-line
    dates included, in Firefox too, whose font box is the taller. `shared >= 1` ensures
    each title sits directly over or under a tick."""
    source = leaf_page(
        "Chart axis clearance",
        """<h1>Chart axis clearance</h1>
<lf-chart id="bar" data-height="200"><script type="text/plain">
{
  ariaLabel: "Share of runs passed by suite",
  marginLeft: 150,
  x: {domain: [0, 1], grid: true, label: "share of runs passed", tickFormat: "%"},
  y: {label: null},
  marks: [
    Plot.barX([{suite: "Alpha", s: 1}, {suite: "Beta", s: 0.67}], {x: "s", y: "suite"}),
  ],
}
</script></lf-chart>
<lf-chart id="top" data-height="200"><script type="text/plain">
{
  ariaLabel: "Top axis score",
  x: {axis: "top", domain: [0, 100], label: "Score (%)", grid: true},
  y: {label: null},
  marks: [Plot.line([{x: 0, y: 0}, {x: 100, y: 10}], {x: "x", y: "y"})],
}
</script></lf-chart>
<lf-chart id="fx" data-height="220"><script type="text/plain">
{
  ariaLabel: "Faceted pass rate",
  fx: {label: "Group"},
  x: {domain: [0, 100], label: "Pass rate (%)"},
  y: {label: null},
  marks: [
    Plot.frame(),
    Plot.dot(
      [{g: "Alpha", x: 50, y: 1}, {g: "Beta", x: 75, y: 1}, {g: "Gamma", x: 100, y: 1}],
      {fx: "g", x: "x", y: "y"},
    ),
  ],
}
</script></lf-chart>
<lf-chart id="dates" data-height="220"><script type="text/plain">
{
  ariaLabel: "Runs by day",
  x: {type: "utc", ticks: ["2026-01-01", "2026-02-01", "2026-03-01"], label: "day"},
  marks: [Plot.lineY([{d: "2026-01-01", n: 3}, {d: "2026-03-01", n: 5}], {x: "d", y: "n"})],
}
</script></lf-chart>""",
        layout=None,
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    for chart_id in ("bar", "top", "fx", "dates"):
        expect(page.locator(f"#{chart_id} svg[role=img]")).to_be_visible()

    assert render_probes_model.evaluate_probe(page, "coveredWords") == [], engine
    axes = page.evaluate("""() => {
      const box = (text) => {
        const range = document.createRange();
        range.selectNodeContents(text.firstChild);
        return range.getClientRects()[0];
      };
      const clearance = (id, scale, side) => {
        const svg = document.querySelector(`#${id} svg[role=img]`);
        const label = svg.querySelector(`[data-lf-plot="${scale}-axis label"] text`);
        const ticks = [...svg.querySelectorAll(`[data-lf-plot="${scale}-axis tick label"] text`)];
        const lb = box(label);
        const overlappingX = ticks.map(box).filter(
          (tb) => Math.min(tb.right, lb.right) - Math.max(tb.left, lb.left) > 2,
        );
        const gaps = overlappingX.map((tb) =>
          side === "top" ? tb.top - lb.bottom : lb.top - tb.bottom,
        );
        return { shared: overlappingX.length, minGap: gaps.length ? Math.min(...gaps) : null };
      };
      return {
        bar: clearance("bar", "x", "bottom"),
        top: clearance("top", "x", "top"),
        fx_x: clearance("fx", "x", "bottom"),
        fx_fx: clearance("fx", "fx", "top"),
      };
    }""")
    for name, axis in axes.items():
        assert axis["shared"] >= 1, (engine, name, axis)
        assert axis["minGap"] > 0, (engine, name, axis)
