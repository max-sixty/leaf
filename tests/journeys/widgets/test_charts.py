"""Tests scheduled by the measured cost of their boundary."""

import pytest
from in_page import widgets_charts
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_widgets import chart_markup
from render_harness import PREVIEW, consume_browser_errors, leaf_page, open_page

from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed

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
    "two-marks": (
        f'Plot.lineY({LINE_ROWS}, {{x: "x", y: "y", title: "id", tip: "x"}}),'
        f' Plot.dot({DOT_ROWS}, {{x: "x", y: "y", title: "id", tip: "xy"}})',
        f'Plot.lineY({LINE_ROWS}, {{x: "x", y: "y", title: "id", tip: "x"}}),'
        f' Plot.dot({DOT_ROWS}, {{x: "x", y: "y", title: "id", tip: "xy"}})',
    ),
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
            "picked": (
                f'Plot.dot({PICK_ROWS}, {{x: "x", y: "y", title: "id",'
                ' tip: {px: "pickX"}})'
            ),
            "picked-share": (
                f'Plot.dot({SHARE_ROWS}, {{x: "x", y: "y", title: "id",'
                ' tip: {px: "pick"}})'
            ),
            "stacked": (
                f'Plot.barY({STACK_ROWS}, {{x: "k", y: "v", fill: "s", title: "id",'
                ' tip: "x"})'
            ),
            "formatted": (
                f'Plot.dot({LINKED_ROWS}, {{x: "x", y: "y", fill: "c", href: "u",'
                ' tip: {format: {fill: true, href: true, y: ".1f", x: false}}})'
            ),
            "one-label": (
                "Plot.dot([{a: 1, b: 2}, {a: 6, b: 8}],"
                ' {x: "a", y: "b", fill: "a", tip: true})'
            ),
            "blank-value": (
                "Plot.dot([{x: 1, y: 2}, {x: 6, y: 8}],"
                ' {x: "x", y: "y", tip: {format: {y: () => null}}})'
            ),
            "same-values": (
                'Plot.dot([{district: "A", team: "A", sales: 2},'
                ' {district: "B", team: "C", sales: 5}],'
                ' {x: "district", y: "sales", fill: "team", tip: true})'
            ),
        }.items()
    },
}
CASE_SCALES = {
    "picked": "y: {domain: [0, 10]}, ",
    "picked-share": "x: {percent: true, domain: [0, 100]}, ",
    "same-values": 'color: {label: "Team"}, ',
}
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


@pytest.mark.watch_shifts
def test_merge_film_inspection_has_touch_and_keyboard_routes(browser, serve):
    """Readable part details survive a tap, including a move across commit branches."""
    example = named_source("wt-merge")
    context = browser.new_context(
        viewport={"width": 320, "height": 844}, has_touch=True
    )
    page = open_page(browser, live_url(serve(example)), context=context)
    film = page.locator("lf-merge-film")
    inspector = film.locator(".film-inspect")
    inspect_next = film.get_by_role("button", name="Inspect next element")
    graph = film.locator("svg:visible")
    commits = graph.locator('g[data-label^="commit "]')
    first, last = commits.first, commits.last
    labels = [first.get_attribute("data-label"), last.get_attribute("data-label")]
    assert labels[0] != labels[1]
    # Read at the frame after the click, which the click's result has to reach
    # (AGENTS.md, "Responsiveness"), before later provider work can turn an initially
    # empty response into an eventual success. A read in the click itself would see
    # nothing in Firefox: Playwright's Firefox dispatches a tap's events from its own
    # script, so the handlers' microtasks run only once the whole tap has dispatched.
    inspect_next.evaluate("""button => button.addEventListener('click', () => {
      requestAnimationFrame(() => {
        const inspector = button.closest('lf-merge-film').querySelector('.film-inspect');
        window.firstInspection = {
          hidden: inspector.hidden,
          title: inspector.querySelector('strong').textContent,
        };
      });
    }, {once: true})""")
    inspect_next.scroll_into_view_if_needed()
    inspection_top = inspect_next.bounding_box()["y"]
    inspect_next.tap()
    assert inspect_next.bounding_box()["y"] == pytest.approx(inspection_top, abs=1)
    page.wait_for_function("window.firstInspection !== undefined")
    assert page.evaluate("firstInspection") == {"hidden": False, "title": labels[0]}
    inspect_next.press("Escape")
    expect(inspector).to_be_hidden()
    for part, label in zip([first, last], labels, strict=True):
        part.locator("circle").tap()
        expect(inspector).to_be_visible()
        expect(inspector.locator("strong")).to_have_text(label)
        expect(inspector.locator("span")).to_have_text(part.get_attribute("data-info"))
        expect(film.locator(".film-play")).to_have_text("Play")
    graph.tap(position={"x": 3, "y": 3})
    expect(inspector).to_be_hidden()
    inspect_next.tap()
    expect(inspector).to_be_visible()
    expect(inspector.locator("strong")).to_have_text(labels[0])
    assert inspect_next.bounding_box()["height"] >= 44
    # Cycling to worktree details keeps both the reader and the cycle control in view.
    for _ in range(9):
        inspect_next.tap()
    expect(inspector.locator("strong")).to_have_text("worktree ~/repo.feature")
    details = inspector.bounding_box()
    assert details["y"] >= 0
    reading_bottom = widgets_charts.shown_foot(page)
    assert details["y"] + details["height"] <= reading_bottom
    assert inspect_next.bounding_box()["y"] >= 0
    play = film.locator(".film-play")
    play.focus()
    play_top = play.bounding_box()["y"]
    play.press("i")
    assert play.bounding_box()["y"] == pytest.approx(play_top, abs=1)
    expect(inspector).to_be_visible()
    play.press("Escape")
    expect(inspector).to_be_hidden()
    play.press("i")
    expect(inspector).to_be_visible()
    scrub = film.get_by_role("slider", name="Film position")
    scrub.focus()
    scrub.press("End")
    expect(inspector).to_be_hidden()
    expect(play).to_have_text("Replay")
    assert float(scrub.input_value()) == pytest.approx(
        float(scrub.get_attribute("max"))
    )
    scrub.press("Home")
    expect(scrub).to_have_value("0")
    expect(play).to_have_text("Play")
    play.focus()
    play.press("ArrowRight")
    play.press("i")
    expect(inspector).to_be_visible()
    play.press("ArrowRight")
    expect(inspector).to_be_hidden()
    play.press("i")
    expect(inspector).to_be_visible()
    film.locator(".film-settings summary").tap()
    film.get_by_label("--no-squash", exact=True).check()
    expect(inspector).to_be_hidden()


def test_a_chart_picks_the_point_plot_s_own_pointer_picks(browser, serve):
    """At every place over a chart, the chart reads the datum Plot's own pointer picks
    for the same marks, drawn with the room Leaf leaves over a titled plot, and stands
    its ring where Plot's tip points: across facets,
    each judged in its own frame; on a dot anchored to the frame's foot; along y where
    the author named y; along x on bars, where no tip was named; of two marks, the one
    whose pick stands nearer; of one data drawn twice, by either mark's own rule and
    reach; by a tip's own px, on a scale that transforms it too; and on a stacked
    segment, at the middle of its extent. It says each row Plot's tip says there, a
    line for each as Plot's tip draws it: the row's own label, then the value a tip's
    format gives it, or none where the format gives nothing. A mark its offsets moved
    is read where Plot draws it, which Plot's own pointer misses."""
    page = open_page(browser, serve(POINTER_PAGE))
    steps = [(n / 11, m / 7) for n in range(1, 11) for m in range(1, 7)]
    for name, (_, alone) in POINTER_CASES.items():
        chart = page.locator(f"#{name} svg[role=img]")
        expect(chart).to_be_visible()
        page.evaluate(
            """async ([name, marks, scales, width, height]) => {
              const {Plot} = await import('/vendor/plot.esm.js');
              const options = new Function('Plot', `return {${scales}marks: [${marks}]};`)(Plot);
              const figure = Plot.plot({marginTop: 26, ...options, width, height});
              figure.id = `${name}-alone`;
              const chart = document.getElementById(name);
              chart.after(figure);
              chart.scrollIntoView({block: 'start'});
            }""",
            [
                name,
                alone,
                CASE_SCALES.get(name, ""),
                float(chart.get_attribute("width")),
                float(chart.get_attribute("height")),
            ],
        )
        ours, plots = (
            chart.bounding_box(),
            page.locator(f"#{name}-alone").bounding_box(),
        )
        differ = []
        for fx, fy in steps:
            # Plot's tip reads each place afresh, so the chart is probed from where no
            # reading stands.
            page.wait_for_function(
                """(name) =>
                  !document.querySelector(`#${name} .lf-chart-at:not([display=none])`)""",
                arg=name,
            )
            [mine] = _picked(page, f"#{name} svg[role=img]", ours, fx, fy) or [None]
            tips = _picked(page, f"#{name}-alone", plots, fx, fy)
            aim = [plots["width"] * fx, plots["height"] * fy]
            # Of the tips Plot shows, the one standing nearest the pointer.
            expected = min(
                tips,
                key=lambda tip: (
                    (tip["at"][0] - aim[0]) ** 2 + (tip["at"][1] - aim[1]) ** 2
                ),
                default=None,
            )
            # Plot rounds its tip's anchor to a whole pixel and shifts it half of one
            # for crisp edges.
            if (mine is None) != (expected is None) or (
                mine
                and expected
                and (
                    mine["lines"] != expected["lines"]
                    or max(
                        abs(a - b)
                        for a, b in zip(mine["at"], expected["at"], strict=True)
                    )
                    > 1.5
                )
            ):
                differ.append((round(fx, 2), round(fy, 2), mine, expected))
        assert not differ, f"{name}: {differ}"
        page.mouse.move(2, 2)

    moved = page.locator("#moved")
    moved.evaluate("el => el.scrollIntoView({block: 'start'})")
    dots = moved.locator("[data-lf-plot=dot] circle").all()
    for circle, name in zip(dots, ["p", "q", "r"], strict=True):
        dot = circle.bounding_box()
        center = (dot["x"] + dot["width"] / 2, dot["y"] + dot["height"] / 2)
        page.mouse.move(center[0] + 3, center[1] + 3)
        page.mouse.move(*center)
        expect(moved.locator(".lf-chart-at circle")).to_be_visible()
        ring = moved.locator(".lf-chart-at circle").bounding_box()
        assert ring
        assert abs(ring["x"] + ring["width"] / 2 - center[0]) <= 1.5, name
        assert abs(ring["y"] + ring["height"] / 2 - center[1]) <= 1.5, name
        expect(page.locator(f"{PREVIEW} .lf-preview-word")).to_have_text(name)
    # Plot's own tip, drawn beside each chart to compare with, restates its facet's
    # transform as it moves: Plot's write, not the chart's.
    consume_browser_errors(
        page,
        lambda problem: (
            problem.code == "unchanged-write"
            and "-alone" in " ".join(problem.values.get("node", []))
        ),
    )
