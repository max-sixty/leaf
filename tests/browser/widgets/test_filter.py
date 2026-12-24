"""Filtering grouped content, selectable option lists, and custom FilterShare hosts."""

import json
import re
from itertools import pairwise

import pytest
from interact_support import WIDGET_FIXTURES
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    FEATURE_GALLERY,
    consume_browser_errors,
    leaf_page,
    open_page,
    resized,
    stamp_page,
    told,
    wait_for_revision,
)

from leaf_dev.browser import scroll_settled


def test_filter_combines_fields_and_search_without_closing_rows(browser, serve):
    sample = re.search(
        r'<lf-filter id="bg-filter".*?</lf-filter>',
        FEATURE_GALLERY.read_text(),
        re.DOTALL,
    )
    assert sample is not None
    page = open_page(browser, serve(leaf_page("Changes", sample[0])))
    page.get_by_text("Preview a reply").click()
    reply = page.get_by_text("Check the formatting before posting.")
    expect(reply).to_be_visible()

    page.get_by_role("button", name="Filter by Status").click()
    page.get_by_role("checkbox", name=re.compile(r"Merged")).click()
    expect(page.get_by_text("2 of 4")).to_be_visible()
    expect(reply).to_be_hidden()
    branches = page.get_by_role("heading", name="Worktrunk branches")
    expect(branches).to_be_visible()
    search = page.get_by_role("searchbox", name="Search")
    search.fill("reviews")
    expect(page.get_by_text("1 of 4")).to_be_visible()
    expect(page.get_by_text("Keep comments in view")).to_be_visible()
    expect(branches).to_be_hidden()

    page.get_by_role("button", name="Filter by Repository").click()
    page.get_by_role("checkbox", name=re.compile(r"Worktrunk")).click()
    expect(page.get_by_text("No matches")).to_be_visible()
    search.fill("checkout")
    expect(page.get_by_text("1 of 4")).to_be_visible()
    expect(page.get_by_text("List open worktrees")).to_be_visible()

    # The open Repository menu stands over Reset, so the user puts it away first.
    page.get_by_role("button", name="Repository (1 selected)").click()
    page.get_by_role("button", name="Reset").click()
    expect(search).to_have_value("")
    expect(reply).to_be_visible()


def test_following_a_link_reveals_a_row_without_losing_the_search(browser, serve):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Reading list",
                '<a href="#notes">Go to notes</a>'
                '<lf-filter id="reading"><p id="notes">Field notes</p>'
                "<p>Flight log</p></lf-filter>",
            )
        ),
    )
    search = page.get_by_role("searchbox", name="Search")
    search.fill("flight")
    notes = page.get_by_text("Field notes")
    expect(notes).to_be_hidden()
    page.get_by_role("link", name="Go to notes").click()
    expect(notes).to_be_visible()
    expect(search).to_have_value("flight")
    search.fill("log")
    expect(notes).to_be_hidden()


def test_filter_renders_every_field_as_a_multiselect_menu_in_authored_order(
    browser, serve
):
    four_values = "".join(
        f'<p data-status="S{i}" data-kind="K{i}">Item {i}</p>' for i in range(1, 5)
    )
    five_values = "".join(
        f'<p data-reason="R{i}" data-kind="K{1 if i <= 3 else 2}">Row {i}</p>'
        for i in range(1, 6)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Filter controls",
                f'<lf-filter id="four" by="Status, Kind">{four_values}</lf-filter>'
                f'<lf-filter id="five" by="Reason, Kind">{five_values}</lf-filter>',
            )
        ),
    )

    four = page.locator("#four")
    expect(four.get_by_role("radiogroup")).to_have_count(0)
    expect(four.get_by_role("button", name="Filter by Status")).to_be_visible()
    expect(four.get_by_role("button", name="Filter by Kind")).to_be_visible()

    five = page.locator("#five")
    expect(five.get_by_role("radiogroup")).to_have_count(0)
    search = five.get_by_role("searchbox", name="Search")
    reason_btn = five.get_by_role("button", name="Filter by Reason")
    kind_btn = five.get_by_role("button", name="Filter by Kind")
    expect(reason_btn).to_be_visible()
    expect(kind_btn).to_be_visible()
    # At rest, menu triggers show only their field label (no misleading count).
    assert reason_btn.inner_text().strip() == "Reason"
    assert search.bounding_box()["x"] < reason_btn.bounding_box()["x"]
    assert reason_btn.bounding_box()["x"] < kind_btn.bounding_box()["x"]

    kind_x_before = kind_btn.bounding_box()["x"]
    reason_btn.click()
    menu = five.get_by_role("group", name="Filter by Reason")
    expect(menu).to_be_visible()
    assert menu.locator(".lf-filter-menu-val").all_inner_texts() == [
        "R1",
        "R2",
        "R3",
        "R4",
        "R5",
    ]
    menu.get_by_role("checkbox", name=re.compile(r"R1")).click()
    menu.get_by_role("checkbox", name=re.compile(r"R2")).click()
    expect(five.get_by_text("2 of 5")).to_be_visible()
    expect(five.get_by_text("Row 1")).to_be_visible()
    expect(five.get_by_text("Row 2")).to_be_visible()
    expect(five.get_by_text("Row 3")).to_be_hidden()

    # Active trigger shows selection count while `data-lf-room` keeps 0px horizontal shift.
    active_reason = five.get_by_role("button", name="Reason (2 selected)")
    expect(active_reason).to_have_attribute("aria-pressed", "true")
    assert abs(kind_btn.bounding_box()["x"] - kind_x_before) < 0.5

    menu.get_by_role("button", name="Clear").click()
    expect(five.get_by_text("5 of 5")).to_be_visible()


def test_filter_wraps_lf_options_with_selection_toggles_held_rows_keyboard_and_done(
    browser, serve
):
    options_html = """
    <a href="#opt-4">Jump to Delta</a>
    <lf-group id="pick-group" label="Choose packages">
      <lf-filter id="pick-filter" by="Reason, Kind">
        <header class="cols"><span>Name</span><span>Reason</span></header>
        <lf-options id="pick-list" multiple closed>
          <lf-option id="opt-1" selected data-reason="unused" data-kind="app">Alpha</lf-option>
          <lf-option id="opt-2" data-reason="installed" data-kind="app">Beta</lf-option>
          <lf-option id="opt-3" selected data-reason="unused" data-kind="cli">Gamma</lf-option>
          <lf-option id="opt-4" data-reason="borderline" data-kind="cli">Delta</lf-option>
        </lf-options>
      </lf-filter>
    </lf-group>
    """
    page = open_page(browser, serve(leaf_page("Selectable filter", options_html)))
    flt = page.locator("#pick-filter")

    # Direct <lf-options> is filtered via FilterShare (sibling header stays visible and uncounted).
    expect(flt.get_by_text("4 of 4 · 2 selected")).to_be_visible()
    expect(flt.locator("header.cols")).to_be_visible()
    expect(flt.get_by_role("button", name="Filter by Reason")).to_be_visible()
    unselected = flt.get_by_role("button", name="Unselected")
    expect(unselected).to_be_visible()

    # Filtering to Unselected shows the two unticked rows; hidden options leave 0px height.
    unselected.click()
    expect(unselected).to_have_attribute("aria-pressed", "true")
    expect(flt.get_by_text("2 of 4 · 2 selected")).to_be_visible()
    expect(page.locator("#opt-1")).to_be_hidden()
    expect(page.locator("#opt-2")).to_be_visible()
    expect(page.locator("#opt-3")).to_be_hidden()
    expect(page.locator("#opt-4")).to_be_visible()
    assert (
        page.locator("#opt-1").evaluate("el => el.getBoundingClientRect().height") == 0
    )

    # Digit key 1 must not toggle filtered-out #opt-1.
    page.locator("#opt-2 .lf-pick").focus()
    page.keyboard.press("1")
    expect(flt.get_by_text("2 of 4 · 2 selected")).to_be_visible()
    expect(page.locator("#opt-1")).to_have_attribute("selected", "")

    # Ticking Beta while in Unselected updates selected count without ejecting the row.
    page.locator("#opt-2 .lf-pick").click()
    expect(flt.get_by_text("2 of 4 · 3 selected")).to_be_visible()
    expect(page.locator("#opt-2")).to_be_visible()

    # ArrowDown skips hidden #opt-3 and moves straight from #opt-2 to #opt-4.
    page.locator("#opt-2 .lf-pick").focus()
    page.keyboard.press("ArrowDown")
    expect(page.locator("#opt-4 .lf-pick")).to_be_focused()

    # Toggle Unselected back off, filter to unused, and reveal #opt-4 via anchor link.
    unselected.click()
    flt.get_by_role("button", name="Filter by Reason").click()
    flt.get_by_role("checkbox", name=re.compile(r"unused")).click()
    expect(flt.get_by_text("2 of 4 · 3 selected")).to_be_visible()
    expect(page.locator("#opt-4")).to_be_hidden()
    page.get_by_role("link", name="Jump to Delta").click()
    expect(page.locator("#opt-4")).to_be_visible()

    # Reloading with kept filter criteria keeps sibling header visible from first render.
    page.reload()
    expect(flt.locator("header.cols")).to_be_visible()
    expect(flt.get_by_text("2 of 4 · 3 selected")).to_be_visible()
    expect(page.locator("#opt-4")).to_be_hidden()

    # Done still records the group's selection normally.
    done = page.get_by_role("button", name="Done")
    done.click()
    expect(done).to_have_attribute("aria-pressed", "true")


def test_filter_over_rows_ignores_nested_lf_options_inside_rows(browser, serve):
    nested_html = """
    <lf-filter id="f-details" by="Status">
      <details data-status="Open"><summary>First row</summary>
        <lf-group id="g1" label="Ship it?"><lf-options id="q1">
          <lf-option id="a1">Yes</lf-option><lf-option id="b1">No</lf-option>
        </lf-options></lf-group>
      </details>
      <details data-status="Done"><summary>Second row</summary><p>plain</p></details>
    </lf-filter>
    <lf-filter id="f-groups" by="Status">
      <lf-group id="g2" data-status="Open">
        <h3>First decision</h3>
        <lf-options id="q2"><lf-option id="a2">Ship</lf-option><lf-option id="b2">Hold</lf-option></lf-options>
      </lf-group>
      <lf-group id="g3" data-status="Done">
        <h3>Second decision</h3>
        <lf-options id="q3"><lf-option id="a3">Keep</lf-option></lf-options>
      </lf-group>
    </lf-filter>
    """
    page = open_page(browser, serve(leaf_page("Nested questions", nested_html)))

    fd = page.locator("#f-details")
    expect(fd.get_by_role("status")).to_have_text("2 of 2")
    expect(fd.get_by_role("button", name="Filter by Status")).to_be_visible()
    expect(fd.get_by_role("button", name="Selected")).to_have_count(0)
    fd.get_by_role("searchbox", name="Search").fill("second")
    expect(fd.get_by_role("status")).to_have_text("1 of 2")
    expect(fd.locator("details").nth(0)).to_be_hidden()
    expect(fd.locator("details").nth(1)).to_be_visible()

    fg = page.locator("#f-groups")
    expect(fg.get_by_role("status")).to_have_text("2 of 2")
    expect(fg.get_by_role("button", name="Filter by Status")).to_be_visible()
    expect(fg.get_by_role("button", name="Selected")).to_have_count(0)
    fg.get_by_role("button", name="Filter by Status").click()
    fg.get_by_role("checkbox", name=re.compile(r"Done")).click()
    expect(fg.get_by_role("status")).to_have_text("1 of 2")
    expect(page.locator("#g2")).to_be_hidden()
    expect(page.locator("#g3")).to_be_visible()


def test_filter_with_two_direct_lf_options_keeps_selection_filter_across_reload(
    browser, serve
):
    two_groups_html = """
    <lf-group id="two-groups" label="Pick items">
      <lf-filter id="two-filter" by="Kind">
        <lf-options id="a" multiple closed>
          <lf-option id="a1" selected data-kind="app">A1</lf-option>
          <lf-option id="a2" data-kind="app">A2</lf-option>
        </lf-options>
        <lf-options id="b" multiple closed>
          <lf-option id="b1" selected data-kind="cli">B1</lf-option>
          <lf-option id="b2" data-kind="cli">B2</lf-option>
        </lf-options>
      </lf-filter>
    </lf-group>
    """
    page = open_page(browser, serve(leaf_page("Two groups", two_groups_html)))
    flt = page.locator("#two-filter")
    expect(flt.get_by_text("4 of 4 · 2 selected")).to_be_visible()

    unselected = flt.get_by_role("button", name="Unselected")
    unselected.click()
    expect(flt.get_by_text("2 of 4 · 2 selected")).to_be_visible()
    expect(page.locator("#a1")).to_be_hidden()
    expect(page.locator("#b1")).to_be_hidden()
    expect(page.locator("#a2")).to_be_visible()
    expect(page.locator("#b2")).to_be_visible()

    # Reloading with Unselected kept must hide selected items in every direct group.
    page.reload()
    expect(flt.get_by_role("button", name="Unselected")).to_have_attribute(
        "aria-pressed", "true"
    )
    expect(flt.get_by_text("2 of 4 · 2 selected")).to_be_visible()
    expect(page.locator("#a1")).to_be_hidden()
    expect(page.locator("#b1")).to_be_hidden()
    expect(page.locator("#a2")).to_be_visible()
    expect(page.locator("#b2")).to_be_visible()

    # Ticking b2 after reload still holds it in place (snapshot froze once both groups reported).
    page.locator("#b2 .lf-pick").click()
    expect(flt.get_by_text("2 of 4 · 3 selected")).to_be_visible()
    expect(page.locator("#b2")).to_be_visible()


def test_custom_runtime_filter_widget_composes_with_lf_options_via_filter_share(
    browser, serve
):
    custom_decl = {
        "description": "Filter child options by minimum size in KB.",
        "flow": True,
        "example": '<lf-min-size id="s"><lf-options id="o" multiple closed><lf-option id="a" data-size="100">A</lf-option></lf-options></lf-min-size>',
    }
    custom_js = (WIDGET_FIXTURES / "min-size-filter.js").read_text()
    body = """
    <lf-group id="size-group" label="Choose large items">
      <lf-min-size id="size-filter">
        <lf-options id="size-opts" multiple closed>
          <lf-option id="small" selected data-size="12">Small (12 KB)</lf-option>
          <lf-option id="medium" data-size="150">Medium (150 KB)</lf-option>
          <lf-option id="large" selected data-size="800">Large (800 KB)</lf-option>
        </lf-options>
      </lf-min-size>
    </lf-group>
    """
    page = open_page(
        browser,
        serve(
            leaf_page("Custom FilterShare", body),
            page_files={
                "registry.json": json.dumps({"lf-min-size": custom_decl}),
                "widgets/lf-min-size.js": custom_js,
            },
        ),
    )
    expect(page.get_by_text("3 shown · 2 picked")).to_be_visible()
    page.get_by_role("button", name="Only >= 100 KB").click()
    expect(page.get_by_text("2 shown · 2 picked")).to_be_visible()
    expect(page.locator("#small")).to_be_hidden()
    expect(page.locator("#medium")).to_be_visible()
    expect(page.locator("#large")).to_be_visible()

    page.locator("#medium .lf-pick").click()
    expect(page.get_by_text("2 shown · 3 picked")).to_be_visible()


def test_a_row_revealed_in_a_nested_filter_leaves_the_outer_filter_alone(
    browser, serve
):
    """A link or Find reaching a row a nested filter hides reveals it in that filter,
    as the browser's `beforematch` on the row says; the filter around it, which hears
    the reveal pass through its own element, keeps its rows and count as they were."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Nested filters",
                """<h1>Nested filters</h1>
<p><a href="#inner-a">Go to inner a</a></p>
<lf-filter id="outer" by="Status">
  <section data-status="Open"><h3>Outer one</h3>
    <lf-filter id="inner" by="Kind">
      <p id="inner-a" data-kind="a">Inner a</p>
      <p data-kind="b">Inner b</p>
    </lf-filter>
  </section>
  <section data-status="Done"><h3>Outer two</h3><p>Plain</p></section>
</lf-filter>""",
            )
        ),
    )
    outer = page.locator("#outer")
    inner = page.locator("#inner")
    outer.get_by_role("button", name="Filter by Status").click()
    outer.get_by_role("checkbox", name=re.compile(r"Open")).click()
    expect(outer.get_by_role("status").first).to_have_text("1 of 2")
    inner.get_by_role("button", name="Filter by Kind").click()
    inner.get_by_role("checkbox", name=re.compile(r"\bb\b")).click()
    hidden = inner.locator("[data-lf-filter-hidden]")
    expect(hidden).to_have_count(1)
    page.get_by_role("link", name="Go to inner a").click()
    expect(inner.locator("[data-lf-filter-hidden]")).to_have_count(0)
    expect(outer.get_by_role("status").first).to_have_text("1 of 2")
    expect(page.get_by_text("Outer two")).to_be_hidden()


def test_options_in_a_filter_wider_than_the_column_are_as_wide_as_the_filter(
    browser, serve
):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Wide filter",
                '<lf-group id="ask" label="Which one?">'
                '<lf-filter id="wide"><lf-options id="picks">'
                '<lf-option id="one">One</lf-option><lf-option id="two">Two</lf-option>'
                "</lf-options></lf-filter></lf-group>",
                head="<style>#wide { width: 1000px; max-width: none }</style>",
            )
        ),
    )
    page.set_viewport_size({"width": 1600, "height": 900})
    width = "el => el.getBoundingClientRect().width"
    whole = page.locator("#wide").evaluate(width)
    assert whole > 900
    assert page.locator("#picks").evaluate(width) == pytest.approx(whole, abs=1)


def test_a_filtered_list_of_names_takes_its_ends_from_the_names_that_show(
    browser, serve
):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Filtered names",
                '<lf-group id="ask" label="Which one?">'
                '<lf-filter id="names"><lf-options id="picks" closed>'
                '<lf-option id="one">Alder</lf-option><lf-option id="two">Birch oak</lf-option>'
                '<lf-option id="three">Cedar oak</lf-option><lf-option id="four">Elm</lf-option>'
                "</lf-options></lf-filter></lf-group>",
            )
        ),
    )
    ends = """option => { const s = getComputedStyle(option);
      return [s.marginTop, s.borderTopLeftRadius, s.borderBottomLeftRadius]; }"""
    first, last = (page.locator(at).evaluate(ends) for at in ("#one", "#four"))
    page.locator("#names").get_by_role("searchbox").fill("oak")
    expect(page.locator("#names [data-lf-filter-hidden]")).to_have_count(2)
    assert page.locator("#two").evaluate(ends) == first
    assert page.locator("#three").evaluate(ends) == last


def test_a_filter_s_clear_stays_whole_beside_a_long_field_name(browser, serve):
    field = "team that owns the service and answers for it when it breaks at night"
    data = f"data-{field.replace(' ', '-')}"
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Services",
                f'<lf-filter id="services" by="{field}">'
                f'<p {data}="Payments">Checkout</p>'
                f'<p {data}="Search">Index</p></lf-filter>',
            )
        ),
    )
    resized(page, 390, 844)
    page.get_by_role("button", name=re.compile("^Filter by")).click()
    clear = page.get_by_role("button", name="Clear", exact=True)
    expect(clear).to_be_visible()
    assert (
        clear.evaluate("""clear => {
          const words = document.createRange();
          words.selectNodeContents(clear);
          return words.getClientRects().length;
        }""")
        == 1
    )


def runs_page(*more):
    """Ten runs of 2 to 11 minutes, each a dollar and a half dearer than the last, and
    one that hasn't started. `more` adds runs of other lengths at the dearest's price."""
    rows = "".join(
        f'<tr id="run-{n}"><td>Run {n}</td><td>{"api" if n % 2 else "web"}</td>'
        f"<td>{n} min</td><td>${min(n - 1, 10) * 1.5:.2f}</td></tr>"
        for n in (*range(2, 12), *more)
    )
    return leaf_page(
        "Runs",
        '<p><a href="#run-11">The longest run</a></p>'
        '<lf-filter id="runs" by="Repo" numbers="Duration:min, Cost:$"><table>'
        "<thead><tr><th>Run</th><th>Repo</th><th>Duration</th><th>Cost</th></tr></thead>"
        f"<tbody>{rows}<tr><td>Queued</td><td>api</td><td></td><td></td></tr></tbody>"
        "</table></lf-filter>",
    )


class Bars:
    """A field of numbers in the filter `#runs`, whose bars stand a minute apart."""

    def __init__(self, page, name="Duration, min"):
        self.page = page
        self.field = page.locator("#runs").get_by_role("group", name=name, exact=True)
        self.plot = self.field.locator(".lf-filter-plot")

    def at(self, bar):
        box = self.plot.locator("> i").nth(bar).bounding_box()
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    def drag(self, start, *through):
        self.page.mouse.move(*self.at(start))
        self.page.mouse.down()
        for bar in through:
            self.page.mouse.move(*self.at(bar), steps=4)

    def reads(self, start, end, rows):
        expect(self.field.get_by_role("textbox", name="from")).to_have_value(start)
        expect(self.field.get_by_role("textbox", name="to")).to_have_value(end)
        expect(self.page.locator("#runs").get_by_role("status")).to_have_text(rows)


def test_a_range_of_numbers_is_dragged_moved_pressed_typed_and_cleared(browser, serve):
    page = open_page(browser, serve(runs_page()))
    duration, cost = Bars(page), Bars(page, "Cost, $")
    left = "of 11 · 1 has no Duration"

    page.mouse.move(*cost.at(0))
    expect(cost.field).to_contain_text(re.compile(r"\$1\.00 – \$1\.99\s*1"))

    duration.drag(1, 3)
    page.mouse.up()
    duration.reads("3", "5", f"3 {left}")
    expect(page.locator("#run-3")).to_be_visible()
    expect(page.locator("#run-2")).to_be_hidden()
    page.mouse.move(*cost.at(0))
    expect(cost.field).to_contain_text(re.compile(r"\$1\.00 – \$1\.99\s*0"))

    duration.drag(2, 5)
    page.mouse.up()
    duration.reads("6", "8", f"3 {left}")

    page.mouse.click(*duration.at(9))
    duration.reads("11", "11", f"1 {left}")
    page.mouse.click(*duration.at(9))
    duration.reads("2", "11", "11 of 11")

    duration.field.get_by_role("textbox", name="to").click()
    page.keyboard.type("4")
    page.keyboard.press("Enter")
    duration.reads("2", "4", f"3 {left}")
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.type("5h")
    page.keyboard.press("Enter")
    duration.reads("2", "4", f"3 {left}")
    # Words that are no number of minutes give way to the range as it stands.
    consume_browser_errors(page, {"code": "words-left-screen"})

    # An end typed past the other opens it, to be typed next.
    duration.field.get_by_role("textbox", name="from").click()
    page.keyboard.type("8")
    page.keyboard.press("Tab")
    duration.reads("8", "11", f"4 {left}")
    page.keyboard.type("9")
    page.keyboard.press("Enter")
    duration.reads("8", "9", f"2 {left}")
    duration.field.get_by_role("button", name="Clear Duration").click()
    duration.reads("2", "11", "11 of 11")


def test_a_range_keeps_the_bars_it_covers_and_no_other_rows(browser, serve):
    """The run that cost $3.00 is the first of the next bar, not the last of this one.
    On bars narrower than a knob, the left knob is still the left one."""
    page = open_page(browser, serve(runs_page()))
    cost = Bars(page, "Cost, $")
    cost.drag(0, 1)
    page.mouse.up()
    cost.reads("1.50", "2.99", "1 of 11 · 1 has no Cost")
    page.get_by_role("button", name="Reset").click()

    page.add_style_tag(content=".lf-filter-number { inline-size: 90px }")
    duration = Bars(page)
    page.mouse.click(*duration.at(6))
    duration.reads("8", "8", "1 of 11 · 1 has no Duration")
    (x, y), (next_x, _) = duration.at(6), duration.at(7)
    half = (next_x - x) / 2
    page.mouse.move(x - half, y)
    page.mouse.down()
    page.mouse.move(duration.at(3)[0] - half, y, steps=4)
    page.mouse.up()
    duration.reads("5", "8", "4 of 11 · 1 has no Duration")


def test_a_finger_scrolls_past_the_bars_and_filters_sideways(browser, serve):
    """The bars grow by powers of ten, and more numbers than fit in half a phone's width
    could stand under them. Those that do stand clear of each other."""
    context = browser.new_context(
        viewport={"width": 390, "height": 500}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, serve(runs_page(40, 90, 600, 7000)), context=context)
    duration = Bars(page)
    names = duration.field.locator(".lf-filter-axis > span")
    expect(names.nth(1)).to_be_visible()
    boxes = [name.bounding_box() for name in names.all()]
    assert all(a["x"] + a["width"] < b["x"] for a, b in pairwise(boxes)), boxes
    duration.plot.scroll_into_view_if_needed()
    cdp = context.new_cdp_session(page)

    def swipe(x, y, dx, dy):
        cdp.send(
            "Input.dispatchTouchEvent",
            {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]},
        )
        for step in range(1, 9):
            point = {"x": x + dx * step / 8, "y": y + dy * step / 8}
            cdp.send(
                "Input.dispatchTouchEvent",
                {"type": "touchMove", "touchPoints": [point]},
            )
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

    scrolled = page.evaluate("scrollY")
    swipe(*duration.at(2), 0, -120)
    page.wait_for_function("from => scrollY > from", arg=scrolled)
    scroll_settled(page)
    duration.reads("2", "7,000", "15 of 15")

    duration.plot.scroll_into_view_if_needed()
    scroll_settled(page)
    start, end = duration.at(1), duration.at(3)
    swipe(*start, end[0] - start[0], 0)
    duration.reads("3", "9", "7 of 15 · 1 has no Duration")

    # The same from a knob, where the hand is seldom level.
    def right_knob():
        duration.plot.scroll_into_view_if_needed()
        scroll_settled(page)
        (x, y), (next_x, _) = duration.at(3), duration.at(4)
        return (x + next_x) / 2, y

    knob = right_knob()
    scrolled = page.evaluate("scrollY")
    swipe(*knob, 0, -120)
    page.wait_for_function("from => scrollY > from", arg=scrolled)
    scroll_settled(page)
    duration.reads("3", "9", "7 of 15 · 1 has no Duration")
    swipe(*right_knob(), duration.at(5)[0] - duration.at(3)[0], 8)
    duration.reads("3", "19", "9 of 15 · 1 has no Duration")

    start = duration.field.get_by_role("textbox", name="from")
    box = start.bounding_box()
    page.touchscreen.tap(box["x"] - 10, box["y"] + box["height"] / 2)
    expect(start).to_be_focused()


def test_a_range_of_numbers_outlasts_a_revision_that_redraws_its_bars(browser, serve):
    """The revision adds two longer runs, so the bars grow by powers of ten instead of a
    minute each. It waits for the drag under way, and the range set by it stands."""
    page = open_page(browser, live_url(serve(runs_page())))
    duration = Bars(page)
    duration.drag(1, 3)
    duration.reads("3", "5", "3 of 11 · 1 has no Duration")
    stamp_page(serve.page_dir, runs_page(40, 90), "add the long runs")
    told(page)
    assert (
        page.locator("meta[name=lf-revision][data-lf-runtime]").get_attribute("content")
        == "1"
    ), "the revision replaced the bars under the reader's hand"
    page.mouse.up()
    wait_for_revision(page, 2)
    duration.reads("3", "5", "3 of 13 · 1 has no Duration")


def test_a_filter_reads_a_table_and_a_list_as_the_author_wrote_them(browser, serve):
    """The table's rows are the filter's through a scroll box, and a card that holds a
    table is still one row."""
    page = open_page(
        browser,
        serve(
            runs_page()
            .replace("<table>", '<div style="overflow-x: auto"><table>')
            .replace(
                "</table></lf-filter>",
                '</table></div></lf-filter><lf-filter id="fruit"><ul><li>Apple</li>'
                "<li>Pear</li></ul><div>Quince<table><tbody><tr><td>Sour</td></tr>"
                "<tr><td>Yellow</td></tr></tbody></table></div></lf-filter>",
            )
        ),
    )
    runs = page.locator("#runs")
    widths = """table => [...table.querySelectorAll("th")]
      .map(th => th.getBoundingClientRect().width)"""
    before = runs.locator("table").evaluate(widths)
    runs.get_by_role("button", name="Filter by Repo").click()
    runs.get_by_role("checkbox", name=re.compile("web")).click()
    expect(runs.get_by_role("status")).to_have_text("5 of 11")
    expect(page.locator("#run-11")).to_be_hidden()
    assert runs.locator("table").evaluate(widths) == before
    page.keyboard.press("Escape")
    page.get_by_role("link", name="The longest run").click()
    expect(page.locator("#run-11")).to_be_visible()

    fruit = page.locator("#fruit")
    fruit.get_by_role("searchbox").fill("pear")
    expect(fruit.get_by_role("status")).to_have_text("1 of 3")
    expect(fruit.get_by_text("Apple")).to_be_hidden()
    fruit.get_by_role("searchbox").fill("sour")
    expect(fruit.get_by_role("status")).to_have_text("1 of 3")
    expect(fruit.get_by_text("Yellow")).to_be_visible()
