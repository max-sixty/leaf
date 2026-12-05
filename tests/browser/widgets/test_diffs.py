"""Diffs: comments, filtering and refreshes that keep the reader's inspection, file rows
and their paths, the pinned file header, hunk landing, print, and a file compared
with its committed text."""

import json
import re

import pytest
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import live_url, panel_comment
from render_cases_layout import MARK
from render_cases_widgets import (
    DIFF_CLIPPING,
    DIFF_LANDING,
    DIFF_PRESS,
    DIFF_ROW_FILL,
    DIFF_ROW_PLACEMENT,
    HOLD_DIFF_RENDER,
    LONG_LINE_DIFF_PAGE,
    MANIFEST_DIFF_PAGE,
    MULTI_HUNK_PATCH,
    PANE_DIFF_PAGE,
)
from render_harness import (
    PREVIEW,
    RELEASE_FOCUS,
    consume_browser_errors,
    displayed,
    expect_preview_words,
    leaf_page,
    long_press,
    open_page,
    page_declarations,
    resized,
    said,
    scroll_settled,
    select,
    selection_field,
    sending,
    tab_onto,
    told,
    write,
)

from browser.threads import append_agent_reply
from browser.widgets import (
    _bound_diff,
    expect_walk_says,
    hear_walks,
    walks_said,
)
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source import render_checks as render_checks_model
from leaf.source.file_bindings import bind_file
from leaf.source.render_checks import rendered, wait_until_ready
from leaf_dev.browser import text_field
from leaf_dev.example_data import patch_manifest

pytestmark = pytest.mark.shifts_unsurveyed


LONG_DIFF_PATH = "src/deeply/nested/module/file.rs"


LONG_DIFF_PATCH = (
    f"diff --git a/{LONG_DIFF_PATH} b/{LONG_DIFF_PATH}\n"
    f"--- a/{LONG_DIFF_PATH}\n+++ b/{LONG_DIFF_PATH}\n"
    "@@ -1 +1,81 @@\n fn main() {\n"
    + "".join(f"+    let value_{i} = {i};\n" for i in range(80))
)


def long_diff(id):
    return f'<lf-diff id="{id}"><pre>{LONG_DIFF_PATCH}</pre></lf-diff>'


def test_an_unbound_diff_draws_and_clears_a_host_value(browser, serve):
    page = open_page(browser, serve(leaf_page("Host value", long_diff("patch"))))
    diff = page.locator("#patch")
    expect(diff.locator(".lf-diff-file")).to_contain_text(LONG_DIFF_PATH)
    replacement = LONG_DIFF_PATCH.replace(LONG_DIFF_PATH, "host.txt")
    page.evaluate(
        """async value => {
          const diff = document.querySelector('#patch');
          window.drawings = [];
          diff.addEventListener('drawn', event => drawings.push({
            value: event.detail.value,
            marks: [...diff.querySelectorAll('[data-lf-datum]')]
              .map(node => node.dataset.lfDatum),
          }));
          const drawn = new Promise((resolve) =>
            diff.addEventListener('drawn', (event) =>
              event.detail.value === value && resolve()));
          diff.value = value;
          await drawn;
        }""",
        replacement,
    )
    assert "host.txt" in diff.locator(".lf-diff-file").inner_text()
    drawn = page.evaluate("drawings.at(-1)")
    assert drawn["value"] == replacement
    assert drawn["marks"] and all("host.txt" in key for key in drawn["marks"])
    page.evaluate("document.querySelector('#patch').value = null")
    expect(diff.locator("[data-lf-datum]")).to_have_count(0)


def test_a_rewrite_reads_its_deletions_above_its_additions(browser, serve):
    """A change of 4 lines into 19 reads as git wrote it, its old lines above its new.
    Pierre re-splits such a change to pair similar lines, which in Leaf's unified
    view set the old function between the new one's 11th and 12th lines."""
    old = [
        "def upload(client, job, payload):",
        '    response = client.post("/objects", json=payload, timeout=10)',
        "    response.raise_for_status()",
        '    return response.json()["object_id"]',
    ]
    new = [
        '"""Upload one artifact."""',
        "",
        "import time",
        "",
        "",
        "def upload(client, job, payload, max_attempts=2):",
        '    key = f"upload:{job.tenant_id}:{job.id}"',
        "    for attempt in range(max_attempts):",
        "        try:",
        "            response = client.post(",
        '                "/objects", json=payload,',
        '                headers={"Idempotency-Key": key}, timeout=10,',
        "            )",
        "            response.raise_for_status()",
        '            return response.json()["object_id"]',
        "        except TimeoutError:",
        "            if attempt + 1 == max_attempts:",
        "                raise",
        "            time.sleep(0.5 * 2**attempt)",
    ]
    path = "src/uploader.py"
    patch = (
        (
            f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
            f"@@ -1,{len(old)} +1,{len(new)} @@\n"
            + "".join(f"-{line}\n" for line in old)
            + "".join(f"+{line}\n" for line in new)
        )
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )
    page = open_page(
        browser,
        serve(
            leaf_page("Rewrite", f'<lf-diff id="rewrite"><pre>{patch}</pre></lf-diff>')
        ),
    )
    page.wait_for_function("() => document.querySelector('lf-diff.lf-rendered')")
    sides = page.evaluate("""() => [
      ...document.querySelector('#rewrite').querySelectorAll('[data-lf-datum]'),
    ].map(row => JSON.parse(row.dataset.lfDatum)).filter(d => d.length === 3)
      .map(([, side, line]) => `${side}${line}`)""")
    assert sides == [f"old{n}" for n in range(1, 5)] + [
        f"new{n}" for n in range(1, 20)
    ], sides


def _patch_file(path, start, lines):
    """One file's section of a patch whose single hunk, at `start`, adds `lines`."""
    return (
        f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
        f"@@ -{start},1 +{start},{len(lines) + 1} @@\n context\n"
        + "".join(f"+{line}\n" for line in lines)
    )


FIRST_PAINT_PAGE = leaf_page(
    "Diff first paint",
    "<h1>Diffs</h1>"
    # Code scrolls: a hunk below the first line draws a separator, and four-digit line
    # numbers widen the gutter.
    + '<lf-diff id="code"><pre>'
    + _patch_file("src/app.py", 1200, ["x = 1", "y = 2"])
    + _patch_file("src/util.py", 1, ["z = 3"])
    + "</pre></lf-diff>"
    # One file draws no filter row.
    + '<lf-diff id="single"><pre>'
    + _patch_file("src/only.py", 1, ["w = 0"])
    + '</pre><lf-diff-note file="src/only.py" side="new" at="2">'
    + "This authored explanation wraps within the reader. " * 4
    + "</lf-diff-note></lf-diff>"
    # Prose wraps at the drawing's column: words, runs of spaces, and words longer
    # than the column by every count up to a few columns, so a column more or less
    # than the drawing's changes some row's lines at either width.
    + '<lf-diff id="prose"><pre>'
    + _patch_file(
        "docs/guide.md",
        1,
        [
            (
                "A paragraph kept on one source line, long enough to wrap at every "
                "width the page is read at, with words of several lengths to break at."
            ),
            "Spaces    run    between    these    words    before    the    line    "
            * 3,
            "https://example.com/" + "a" * 160,
            *("a" * length for length in range(30, 150)),
        ],
    )
    + _patch_file("notes.txt", 1, ["Plain text wraps too, " * 8])
    + "</pre></lf-diff>"
    + '<lf-diff id="folded" collapsed><pre>'
    + _patch_file("src/app.py", 1, ["x = 1"])
    + _patch_file("src/util.py", 1, ["z = 3"])
    + "</pre></lf-diff>"
    # A selected-file reader opens only its first file, even when authored collapsed.
    # A later metadata-only file contributes no height to that first reading.
    + '<lf-diff id="file-view" view="file" collapsed><pre>'
    + _patch_file("docs/first.md", 1, ["The first file remains readable. " * 12])
    + "diff --git a/later.txt b/later.txt\nold mode 100644\nnew mode 100755\n"
    + '</pre></lf-diff><lf-diff id="relative-font" style="--lf-code-size:1em" overflow="wrap"><pre>'
    + _patch_file(
        "docs/font.md", 1, ["A wrapped row uses its inherited code font. " * 12]
    )
    + "</pre></lf-diff><p id='after'>After the diffs.</p>",
)


@pytest.mark.parametrize(
    "viewport, touch", [((1280, 900), False), ((390, 844), True)], ids=["wide", "touch"]
)
def test_an_inline_patch_stays_readable_until_its_drawing_arrives(
    browser, serve, viewport, touch
):
    """Authored source is readable with modules held; the live drawing then keeps
    file selection, collapsed files, and wrapped prose at desktop and touch widths."""
    context = browser.new_context(
        viewport={"width": viewport[0], "height": viewport[1]},
        has_touch=touch,
        is_mobile=touch,
    )
    page = context.new_page()
    boot = []
    page.route("**/leaf.js", lambda route: boot.append(route))
    try:
        with page.expect_request("**/leaf.js"):
            page.goto(serve(FIRST_PAINT_PAGE), wait_until="commit")
        displayed(page)
        assert boot, "the runtime was not held"
        # First paint can precede later patches; measure their complete authored input.
        page.wait_for_function("document.readyState !== 'loading'")
        sources = page.locator("lf-diff > pre")
        expect(sources).to_have_count(6)
        for source in sources.all():
            expect(source).to_be_visible()
            expect(source).to_contain_text("diff --git")
        expect(page.locator("#single > lf-diff-note")).to_be_visible()
        note_width = page.locator("#single > lf-diff-note").evaluate(
            "note => note.getBoundingClientRect().width"
        )
        boot.pop().continue_()
        wait_until_ready(page)
        page.wait_for_function(
            "() => [...document.querySelectorAll('lf-diff')].every(d => d.matches('.lf-rendered'))"
        )
        expect(page.locator("#code [data-line]").last).to_contain_text("z = 3")
        expect(page.locator("#single lf-diff-note")).to_be_visible()
        assert page.locator("#single lf-diff-note").evaluate(
            "note => note.getBoundingClientRect().width"
        ) == pytest.approx(note_width)
        expect(page.locator("#folded details[open]")).to_have_count(0)
        expect(page.locator("#file-view [data-line]").last).to_contain_text(
            "The first file remains readable."
        )
        expect(page.locator("#file-view .lf-diff-fold:visible")).to_have_count(1)
        expect(page.locator("#relative-font [data-line]").last).to_contain_text(
            "A wrapped row uses its inherited code font."
        )
        # A code size the page sets on one diff sizes that diff's source, here the
        # 1em of the text it stands in, while a diff that sets none keeps the theme's.
        sizes = page.evaluate("""() => {
          const size = (el) => getComputedStyle(el).fontSize;
          const code = (id) => document.getElementById(id)
            .querySelector('code[data-code]');
          const relative = document.getElementById('relative-font');
          return {
            text: size(relative.parentElement),
            relative: size(code('relative-font')),
            theme: size(code('code')),
          };
        }""")
        assert sizes["relative"] == sizes["text"] != sizes["theme"], sizes
    finally:
        for route in boot:
            route.continue_()
        page.unroute_all(behavior="wait")


def test_diff_draws_long_lines_whole_and_wraps_prose_unless_told(browser, serve):
    # Longer than Pierre's tokenize limit of 1000 characters, where it cuts a line.
    paragraph = "A changed paragraph should stay within the reader's width. " * 20

    def patch(path):
        return (
            f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
            f"@@ -1 +1 @@\n-old\n+{paragraph}\n"
        )

    page = open_page(
        browser,
        serve(
            leaf_page(
                "Diff wrapping",
                "".join(
                    f'<lf-diff id="{name}"{attribute}><pre>{patch(path)}</pre></lf-diff>'
                    for name, path, attribute in (
                        ("prose", "README.md", ""),
                        ("plain-text", "notes.txt", ""),
                        ("code", "src/app.py", ""),
                        ("forced-wrap", "src/long.py", ' overflow="wrap"'),
                        ("forced-scroll", "notes.md", ' overflow="scroll"'),
                    )
                ),
            )
        ),
    )
    resized(page, 800, 900)
    page.wait_for_function(
        "() => document.querySelectorAll('lf-diff.lf-rendered').length === 5"
    )
    added = page.evaluate("""() => [...document.querySelectorAll('lf-diff')].map(
      diff => diff.querySelector('[data-line][data-line-type="change-addition"]')
        .textContent)""")
    assert added == [paragraph] * 5, [len(line) for line in added]
    modes = page.evaluate("""() => Object.fromEntries(
      [...document.querySelectorAll('lf-diff')].map(diff => {
        const code = diff.querySelector('code[data-code]');
        return [diff.id, code.scrollWidth > code.clientWidth + 1];
      })
    )""")
    assert modes == {
        "prose": False,
        "plain-text": False,
        "code": True,
        "forced-wrap": False,
        "forced-scroll": True,
    }, modes
    for medium in ("screen", "print"):
        page.emulate_media(media=medium)
        alignment = page.locator("#prose .lf-diff-line-comment").evaluate_all(
            """buttons => buttons.map(button => {
              const source = button.nextElementSibling;
              // The number's ink: its cells' text, not their line-high boxes.
              const range = document.createRange();
              const ink = [...button.children].filter(cell => cell.textContent)
                .map(cell => (range.selectNodeContents(cell), range.getBoundingClientRect()));
              const number = {top: Math.min(...ink.map(box => box.top)),
                right: Math.max(...ink.map(box => box.right))};
              range.selectNodeContents(source);
              const text = range.getBoundingClientRect();
              const row = button.parentElement.getBoundingClientRect();
              const marker = getComputedStyle(source, '::before');
              return {top: Math.abs(number.top - text.top),
                gap: row.left + parseFloat(marker.left) - number.right,
                hit: button.getBoundingClientRect().height, height: row.height};
            })"""
        )
        assert max(row["height"] for row in alignment) > 38, alignment
        assert all(
            row["top"] < 1 and row["gap"] >= 2 and row["hit"] == row["height"]
            for row in alignment
        ), (medium, alignment)
    page.emulate_media(media="screen")
    prose_line = page.locator('lf-diff#prose [data-lf-datum=\'["README.md","new",1]\']')
    prose_line.hover()
    page.locator("lf-diff#prose .lf-diff-line-comment").last.click()
    expect(page.locator(".lf-composer")).to_be_visible()


# Scrolls the box with the given id 400px down and reads how far below the top of its
# content and scrollport the diff's file header inside it stands. Ordinary scrollers
# pin below their padding. Reading's bounded blocks and tab panels pin at the edge.
PINNED_IN_BOX = """async (id) => {
    const box = document.getElementById(id);
    box.scrollTop = 400;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const head = box.querySelector('lf-diff')
        .querySelector('.lf-diff-file > details > summary');
    const edge = box.getBoundingClientRect().top + box.clientTop;
    return {
        scrolled: box.scrollTop,
        gap: head.getBoundingClientRect().top - (edge
            + parseFloat(getComputedStyle(box).paddingTop)),
        scrollportGap: head.getBoundingClientRect().top - edge,
    };
}"""


def test_any_box_that_scrolls_starts_the_sticky_header_slot_again(browser, serve):
    """A diff's file header pins at the top of its declared scroll box, whether a
    page rule, an inline style, `overflow: hidden`, or a column's sticky
    sidebar each start `--lf-top` again, where each pinned the header the root's slot
    below the box's top. The root keeps its slot though a page rule makes it scroll,
    and a page's sticky box keeps the slot it met though another rule makes it scroll,
    so both still stop at the slot's foot. No chrome stands at the window's head, so
    the root's slot is the top safe-area inset, which the page stands in for here as a
    notched phone would give it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Scrolling boxes",
                f'<aside><div class="layout-track" id="side">{long_diff("in-side")}</div></aside>'
                f'<div class="layout-column"><h1>Scrolling boxes</h1><div id="box" class="lf-scroll">{long_diff("in-box")}</div>'
                '<div id="inline" data-bound="start" style="max-height: 320px; overflow: auto">'
                f"{long_diff('in-inline')}</div>"
                '<div id="hidden" class="lf-scroll" style="max-height: 320px; overflow: hidden">'
                f"{long_diff('in-hidden')}</div>"
                '<div id="panel" class="tall"><p>Panel.</p></div>'
                + "<p>Filler.</p>" * 60
                + "</div>",
                layout="sidebar",
                head="<style>:root:root { --lf-safe-top: 40px; }"
                "html { overflow-y: scroll; }"
                "#box, .tall { max-height: 320px; overflow: auto; }"
                "#panel { position: sticky; top: var(--lf-top); }</style>",
            )
        ),
    )
    resized(page, 1600, 1000)
    expect(page.locator("#side")).to_have_css("position", "sticky")
    page.wait_for_function(
        "() => document.querySelectorAll('lf-diff.lf-rendered').length === 4"
    )
    read = page.evaluate(
        f"""async () => {{
        const pinned = {PINNED_IN_BOX};
        return {{
            box: await pinned('box'),
            inline: await pinned('inline'),
            hidden: await pinned('hidden'),
            side: await pinned('side'),
            panel: getComputedStyle(document.querySelector('#panel')).top,
            root: getComputedStyle(document.documentElement).getPropertyValue('--lf-top'),
        }};
    }}"""
    )
    for box in ("box", "inline", "hidden", "side"):
        assert read[box]["scrolled"] == 400, read
    for box in ("box", "hidden", "side"):
        assert read[box]["gap"] == pytest.approx(0, abs=1.5), read
    # Scrolling code must not show above its pinned name in a padded Reading block.
    assert read["inline"]["scrollportGap"] == pytest.approx(0, abs=1.5), read
    assert read["root"] == "40px" and read["panel"] == read["root"], read


def test_a_pinned_file_name_stands_under_a_page_box_stuck_at_the_same_edge(
    browser, serve
):
    """The z-indexes that stand a diff's pinned file name over its own rows order only
    the diff's boxes. A page control that sticks at the same edge, as the detail dial
    does at the column's end, stays on top of the stuck name, so a press on it reaches
    the control and leaves the file open rather than folding it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Control over a diff",
                '<h1>Control over a diff</h1><button id="control" type="button" '
                "onclick=\"this.dataset.pressed = 'yes'\">Control</button>"
                + long_diff("patch")
                + "<p>Filler.</p>" * 40,
                head="<style>#control { position: sticky; top: var(--lf-top);"
                " z-index: 1; display: block; margin-inline-start: auto; }</style>",
            )
        ),
    )
    page.wait_for_function(
        "() => document.querySelector('#patch')?.querySelector('.lf-diff-line')"
    )
    page.evaluate(
        """() => scrollBy({ behavior: 'instant',
            top: document.querySelector('#patch').getBoundingClientRect().top + 400 })"""
    )
    box = page.locator("#control").bounding_box()
    head = page.evaluate(
        """() => document.querySelector('#patch')
            .querySelector('.lf-diff-file > details > summary').getBoundingClientRect().top"""
    )
    assert abs(head - box["y"]) < box["height"], (
        f"the file's name is not stuck beside the control: {head}, {box}"
    )
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    # The click's handlers have run by the time the press returns.
    assert page.locator("#control").get_attribute("data-pressed") == "yes", (
        "the press missed the control"
    )
    assert page.evaluate(
        """() => document.querySelector('#patch')
            .querySelector('.lf-diff-file > details').open"""
    ), "the press folded the file under the control"


def test_a_diff_pins_to_its_page_tab_panel_or_past_an_option_card(browser, serve):
    """A page tab panel the page makes scroll pins its diff's header to the scrollport
    edge, leaving no padding band where scrolled rows can show above the header.
    An undecided option card clips its rounded corners and scrolls
    nothing, so a diff in an option pins at the root's slot as the page scrolls past it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Panel and option",
                '<lf-tabs id="tabs" flow="page"><lf-tab id="tab" label="Diff">'
                f"{long_diff('in-tab')}</lf-tab></lf-tabs>"
                '<lf-group id="ask" label="Which?"><h2 id="ask-h">Which?</h2><lf-options id="opts">'
                f'<lf-option id="opt-a" label="A"><strong>A</strong> {long_diff("in-option")}'
                '</lf-option><lf-option id="opt-b" label="B"><strong>B</strong></lf-option>'
                "</lf-options></lf-group>" + "<p>Filler.</p>" * 60,
                head="<style>#tab { max-height: 320px; overflow: auto; }</style>",
            )
        ),
    )
    resized(page, 1280, 900)
    # The page's own face: a set in its flow draws no frame.
    expect(page.locator("lf-tabs")).to_have_css("border-left-width", "0px")
    page.wait_for_function(
        "() => document.querySelectorAll('lf-diff.lf-rendered').length === 2"
    )
    read = page.evaluate(
        f"""async () => {{
        const tab = await ({PINNED_IN_BOX})('tab');
        const diff = document.getElementById('in-option');
        const head = diff.querySelector('.lf-diff-file > details > summary');
        const rows = [...diff.querySelectorAll('[data-line]')];
        rows[40].scrollIntoView({{block: 'start', behavior: 'instant'}});
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return {{
            tab,
            option: head.getBoundingClientRect().top,
            top: parseFloat(getComputedStyle(document.documentElement)
                .getPropertyValue('--lf-top')),
        }};
    }}"""
    )
    assert read["tab"]["scrolled"] == 400, read
    assert read["tab"]["scrollportGap"] == pytest.approx(0, abs=1.5), read
    assert read["option"] == pytest.approx(read["top"], abs=1), read


def test_a_file_s_comment_opens_inline_where_the_file_ends_below_the_window(
    browser, serve
):
    """A file's Comment opens its box in the file's thread, at the file's end, even when
    a long hunk leaves that end below the window: the box's focus brings it in. Only a
    seat the chrome covers sends the box to its floating home."""
    body = "".join(f"+line {n}\n" for n in range(80))
    patch = (
        "diff --git a/app.py b/app.py\n--- /dev/null\n+++ b/app.py\n"
        f"@@ -0,0 +1,80 @@\n{body}"
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Long file",
                '<h1>Review</h1><lf-diff id="patch"><pre>' + patch + "</pre></lf-diff>",
            )
        ),
    )
    resized(page, 1200, 700)
    page.locator("lf-diff .lf-diff-file-comment").click()
    composer = page.locator(
        'lf-diff .lf-fab-bar[data-lf-presentation="inline"] .lf-composer[data-lf-open]'
    )
    expect(composer).to_have_count(1)
    field = composer.locator("leaf-text")
    expect(field).to_be_focused()
    expect(field).to_be_in_viewport()


def test_a_diff_gutter_numbers_each_file_in_its_own_column(browser, serve):
    """Once a hunk adds lines the old and new numberings drift apart, so one column
    holding whichever number a row has ran out of order (15, 16, 15, 17) in the next
    hunk. Each row shows the old file's number and the new file's in a column each."""
    patch = (
        "diff --git a/notes.txt b/notes.txt\n--- a/notes.txt\n+++ b/notes.txt\n"
        "@@ -1,4 +1,6 @@\n line 1\n line 2\n+added a\n+added b\n line 3\n line 4\n"
        "@@ -13,5 +15,5 @@ line 12\n line 13\n line 14\n-line 15\n+line 15 changed\n"
        " line 16\n line 17\n"
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Gutter",
                '<h1>Gutter</h1><lf-diff id="patch"><pre>' + patch + "</pre></lf-diff>",
            )
        ),
    )
    numbers = page.locator("lf-diff .lf-diff-line-comment")
    expect(numbers).to_have_count(12)
    cells = numbers.evaluate_all(
        "buttons => buttons.map(b => [...b.children].map(c => c.textContent))"
    )
    assert cells == [
        ["1", "1"],
        ["2", "2"],
        ["", "3"],
        ["", "4"],
        ["3", "5"],
        ["4", "6"],
        ["13", "15"],
        ["14", "16"],
        ["15", ""],
        ["", "17"],
        ["16", "18"],
        ["17", "19"],
    ], cells
    # The two columns line up from row to row: each cell's right edge is the same.
    edges = numbers.evaluate_all(
        """buttons => buttons.map(b => [...b.children]
          .map(c => c.getBoundingClientRect().right))"""
    )
    assert all(edge == edges[0] for edge in edges), edges


def test_inline_diff_lines_and_files_can_start_comments(browser, serve):
    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -1 +1 @@\n-old\n+new\n"
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Inline review",
                '<h1>Review</h1><lf-diff id="patch"><pre>' + patch + "</pre></lf-diff>",
            )
        ),
    )
    file = page.locator("lf-diff .lf-diff-file").filter(
        has=page.locator('[data-lf-datum=\'["app.py","file"]\']')
    )
    line = page.locator('lf-diff [data-lf-datum=\'["app.py","new",1]\']')
    expect(file.locator(".lf-diff-file-comment")).to_have_count(1)
    expect(line).to_have_count(1)
    expect(page.locator("lf-diff .lf-diff-line-comment")).to_have_count(2)
    file.locator(".lf-diff-file-comment").click()
    expect(page.locator(".lf-composer")).to_be_visible()
    write(page.locator(".lf-composer leaf-text"), "File note")
    with sending(page, "inline file comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    line.hover()
    press = page.locator("lf-diff .lf-diff-line-comment").last
    press.click()
    expect(page.locator(".lf-composer")).to_be_visible()
    # The line's draft wears its brackets one band inside the line's edges, and the
    # press's + stands clear of that band, so the left bracket shows beside it.
    expect(line).to_have_attribute("data-lf-mark", re.compile(r"\bpending\b"))
    band = line.evaluate(MARK)
    assert band and band["brackets"] and band["offset"] + band["width"] <= 0, band
    plus = press.evaluate(
        """press => {
          const s = getComputedStyle(press, '::before');
          return [s.left, s.top, s.bottom].map(parseFloat);
        }"""
    )
    assert min(plus) >= -band["offset"], (plus, band)
    write(page.locator(".lf-composer leaf-text"), "Line note")
    with sending(page, "inline line comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    comments = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert [event["anchor"] for event in comments] == [
        {"section": "patch", "datum": '["app.py","file"]'},
        {"section": "patch", "datum": '["app.py","new",1]'},
    ]


def test_filtering_a_diff_keeps_its_field_and_toolbar_controls_fixed(browser, serve):
    """The matching count leaves the filter field in place at every result count, on a
    phone and on a desktop window. A patch of one file has nothing to filter, so it
    draws no filter."""
    url = serve(MANIFEST_DIFF_PAGE)

    def patch(count):
        return "".join(
            f"diff --git a/src/file-{index}.py b/src/file-{index}.py\n"
            f"--- a/src/file-{index}.py\n+++ b/src/file-{index}.py\n"
            "@@ -1 +1 @@\n-old\n+new\n"
            for index in range(count)
        )

    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", patch_manifest(patch(12))
    )
    page = open_page(browser, url)
    diff = page.locator("#patch")
    search = diff.locator(".lf-diff-search input")
    progress = diff.locator(".lf-diff-progress")
    rows = diff.locator(".lf-diff-file:not([hidden])")
    geometry = """host => Object.fromEntries(
      ['.lf-diff-search', '.lf-diff-progress']
        .map(selector => {
          const node = host.querySelector(selector);
          if (!node) return [selector, null];
          const {x, y, width, height} = node.getBoundingClientRect();
          return [selector, {x, y, width, height}];
        }))"""

    for width in (390, 1280):
        resized(page, width, 844)
        for total in (12, 2):
            page_data_model.cmd_data_set(
                serve.page_dir, "review-patch", patch_manifest(patch(total))
            )
            told(page)
            expect(rows).to_have_count(total)
            base_label = f"{total} file{'s' if total != 1 else ''}"
            expect(progress).to_have_text(base_label)
            search.scroll_into_view_if_needed()
            rendered(page)
            before = diff.evaluate(geometry)
            for query, matches in (("file-0.py", 1), ("no-such-file", 0), ("", total)):
                search.fill(query)
                expect(rows).to_have_count(matches)
                expected_label = base_label
                if matches != total:
                    expected_label = f"{matches} of {total}"
                expect(progress).to_have_text(expected_label)
                rendered(page)
                after = diff.evaluate(geometry)
                assert after == before, (width, query, before, after)
                expect(search).to_be_focused()

    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", patch_manifest(patch(1))
    )
    told(page)
    expect(rows).to_have_count(1)
    expect(diff.locator(".lf-diff-search")).to_have_count(0)


def test_a_diff_refresh_keeps_the_readers_inspection(browser, serve):
    """A new patch changes evidence, while file disclosure and reading position
    belong to the reader inspecting the same files. The evidence is a manifest, whose
    files the widget loads one at a time."""
    url = serve(LONG_LINE_DIFF_PAGE)
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", patch_manifest(MULTI_HUNK_PATCH)
    )
    page = open_page(browser, url)
    page.locator("lf-diff summary").last.click()
    search = page.locator("lf-diff .lf-diff-search input")
    search.fill("handlers")
    row = page.locator('lf-diff [data-lf-datum=\'["app/handlers.py","new",81]\']')
    row.scroll_into_view_if_needed()
    scroll_settled(page)
    reading = """() => {
      const diff = document.querySelector('lf-diff');
      return {scroll: scrollY,
              files: [...diff.querySelectorAll('.lf-diff-file:not([hidden])')]
                .map(file => file.dataset.lfPath),
              open: [...diff.querySelectorAll('details.lf-diff-fold')]
                .map(details => details.open),
              focus: document.activeElement?.className,
              top: diff.lfDataDatum('[\"app/handlers.py\",\"new\",81]').getBoundingClientRect().top};
    }"""
    before = page.evaluate(reading)
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        patch_manifest(MULTI_HUNK_PATCH.replace("new route", "new routing")),
    )
    told(page)
    rendered(page)
    after = page.evaluate(reading)
    expect(search).to_have_value("handlers")
    assert after == before, (before, after)


def test_a_changed_diff_file_keeps_its_sideways_reader(browser, serve):
    """Replacing a file's evidence retains its code scrollport and focused line."""
    url = serve(LONG_LINE_DIFF_PAGE)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", MULTI_HUNK_PATCH)
    page = open_page(browser, url)
    page.locator("lf-diff summary").first.focus()
    # Each step walks from the row the last one landed on, so each waits for its landing.
    for line in (1, 40, 80):
        page.keyboard.press("]")
        expect(
            page.locator(
                f'lf-diff [data-lf-datum=\'["app/handlers.py","both",{line},{line}]\']'
            )
        ).to_be_focused()
    reading = """() => {
      const diff = document.querySelector('lf-diff');
      const row = diff.lfDataDatum('[\"app/handlers.py\",\"new\",81]');
      return {scroll: scrollY, sideways: row.closest('code').scrollLeft,
              focus: document.activeElement?.dataset.lfDatum};
    }"""
    page.locator('lf-diff [data-lf-datum=\'["app/handlers.py","new",81]\']').evaluate(
        "row => { row.closest('code').scrollLeft = 200; }"
    )
    scroll_settled(page)
    before = page.evaluate(reading)
    assert before["sideways"] == 200
    assert before["focus"] is not None
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        MULTI_HUNK_PATCH.replace("new first", "new beginning"),
    )
    told(page)
    rendered(page)
    after = page.evaluate(reading)
    assert after == before, (before, after)


def two_diff_page(serve):
    """LONG_LINE_DIFF_PAGE with a second diff, `#manifest-patch`, reading its evidence
    from `review-manifest`, so the raw patch and the manifest each refresh in turn on one
    page."""
    return serve(
        LONG_LINE_DIFF_PAGE.replace(
            '<lf-diff id="patch" source="review-patch"></lf-diff>',
            '<lf-diff id="patch" source="review-patch"></lf-diff>'
            '<lf-diff id="manifest-patch" source="review-manifest"></lf-diff>',
        )
    )


DIFF_FORMS = (
    ("#patch", "review-patch", lambda patch: patch),
    ("#manifest-patch", "review-manifest", patch_manifest),
)


def test_a_diff_refresh_keeps_a_selection_in_unchanged_lines(browser, serve):
    """A change in another hunk does not take the passage the reader selected, in a
    raw patch and in a manifest: a change in place, one that inserts a line, and a hunk
    added before the kept lines, which moves them down the listing while each keeps its
    own numbered control."""
    url = two_diff_page(serve)
    for _, source, value in DIFF_FORMS:
        page_data_model.cmd_data_set(serve.page_dir, source, value(MULTI_HUNK_PATCH))
    page = open_page(browser, url)
    patch, manifest = DIFF_FORMS
    for (diff, source, value), edit in (
        (patch, "inserted-line"),
        (manifest, "in-place"),
        (patch, "earlier-hunk"),
        (manifest, "earlier-hunk"),
    ):
        diff_refresh_keeps_selection(page, serve, diff, source, value, edit)


def diff_refresh_keeps_selection(page, serve, diff, source, value, edit):
    """Select a word in an unchanged line of `diff`, change another hunk of `source`,
    and find the selection and every row's gutter pairing intact."""
    row = page.locator(f'{diff} [data-lf-datum=\'["app/handlers.py","new",41]\']')
    row.scroll_into_view_if_needed()
    ends = row.evaluate("""row => {
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const start = node.textContent.indexOf('second');
        if (start < 0) continue;
        const range = document.createRange();
        range.setStart(node, start); range.setEnd(node, start + 'second'.length);
        const box = range.getBoundingClientRect();
        return [[box.left, box.top + box.height / 2], [box.right, box.top + box.height / 2]];
      }
    }""")
    select(page, *ends)
    before = page.evaluate("() => getSelection().toString()")
    assert before == "second"
    patch = MULTI_HUNK_PATCH.replace("new first", "new beginning")
    if edit == "earlier-hunk":
        patch = patch.replace(
            "@@ -40,5",
            '@@ -20,2 +20,2 @@\n def line_20():\n-    return "old"\n+    return "new"\n'
            "@@ -40,5",
        )
    if edit == "inserted-line":
        patch = patch.replace("@@ -1,5 +1,5 @@", "@@ -1,5 +1,6 @@").replace(
            '+    return "new beginning"\n',
            '+    return "new beginning"\n+    inserted = True\n',
        )
    page_data_model.cmd_data_set(serve.page_dir, source, value(patch))
    told(page)
    rendered(page)
    assert page.evaluate("() => getSelection().toString()") == before, diff
    # Each drawn row pairs its own numbered control with its source line: the
    # number in its side's cell is the line's own in its datum (the new number for a
    # context line).
    gutters = page.locator(f"{diff} .lf-diff-line").evaluate_all(
        """rows => rows.map(row => {
      const comments = row.querySelectorAll('.lf-diff-line-comment');
      const line = comments[0]?.nextElementSibling;
      const datum = JSON.parse(line?.dataset.lfDatum ?? 'null');
      const [old, now] = [...(comments[0]?.children ?? [])].map(cell => cell.textContent);
      return {
        datum: line?.dataset.lfDatum,
        commentCount: comments.length,
        label: datum?.[1] === 'old' ? old : now,
        expected: datum && String(datum.at(-1)),
        lineTypeMatches: row.dataset.lineType === line?.dataset.lineType,
      };
    })"""
    )
    assert gutters, diff
    assert all(
        gutter["commentCount"] == 1
        and gutter["datum"]
        and gutter["label"] == gutter["expected"]
        and gutter["lineTypeMatches"]
        for gutter in gutters
    ), gutters


def test_a_diff_of_a_file_and_its_committed_text_follows_the_typing(
    browser, serve, tmp_path
):
    """A diff given a file's committed text and the file's editor compares the two once
    the typing rests, with Git's three lines of context and expandable separators for
    the unchanged runs around the hunk. Two equal texts say there are no changes, and
    two plain strings, which name no file, compare as the unnamed file. A patch written
    beside the two texts is reported, since the diff never reads it."""
    text = "".join(f"Line {number}\n" for number in range(1, 13))
    file = tmp_path / "notes.md"
    file.write_text(text)
    url = serve(
        leaf_page(
            "Changes",
            '<h1>Changes</h1><lf-file-editor id="notes-file" binding="notes">'
            '</lf-file-editor><lf-diff id="changes" before="committed" for="notes-file">'
            '</lf-diff><lf-diff id="plain" before="plain-before" after="plain-after">'
            '</lf-diff><lf-diff id="written" before="plain-before" after="plain-after">'
            "<pre>unread</pre></lf-diff>",
        )
    )
    bind_file(serve.page_dir, "notes", file)
    page_data_model.cmd_data_set(
        serve.page_dir, "committed", {"name": "notes.md", "text": text}
    )
    for source in ("plain-before", "plain-after"):
        page_data_model.cmd_data_set(serve.page_dir, source, "one\n")
    page = open_page(browser, live_url(url))
    diff = page.locator("#changes")
    expect(diff.locator(".lf-rows-empty")).to_have_text("No changes.")
    plain = page.locator("#plain")
    expect(plain.locator(".lf-rows-empty")).to_have_text("No changes.")
    page_data_model.cmd_data_set(serve.page_dir, "plain-after", "two\n")
    expect(plain.locator(".lf-diff-head")).to_contain_text("(unnamed file)")
    expect(plain.locator(".lf-diff-line")).to_have_count(2)
    consume_browser_errors(page, "a diff comparing two texts holds no patch <pre>")

    page.locator("lf-file-editor .cm-line", has_text="Line 6").click()
    page.keyboard.press("End")
    edited = text.replace("Line 6", "Line 6 edited")
    with page.expect_response(
        lambda response: (
            response.request.method == "POST"
            and response.url.endswith("/api/files/notes")
            and response.request.post_data_json["text"] == edited
        )
    ):
        page.keyboard.type(" edited")
    expect(diff.locator(".lf-diff-head")).to_contain_text("notes.md")
    expect(diff.locator(".lf-diff-line")).to_have_count(8)
    sides = diff.evaluate("""d => [...d.querySelectorAll('[data-lf-datum]')]
      .map(row => JSON.parse(row.dataset.lfDatum)).filter(d => d.length > 2)
      .map(([, side, line]) => `${side}${line}`)""")
    assert sides == [
        "both3",
        "both4",
        "both5",
        "old6",
        "new6",
        "both7",
        "both8",
        "both9",
    ]
    expect(diff.locator(".lf-diff-separator-count")).to_have_text(
        ["2 unmodified lines", "3 unmodified lines"]
    )
    diff.locator(".lf-diff-expand").first.click()
    expect(diff.locator(".lf-diff-line")).to_have_count(10)
    expect(diff.locator('[data-lf-datum=\'["notes.md","both",1,1]\']')).to_contain_text(
        "Line 1"
    )
    assert file.read_text() == edited


def test_a_closed_diff_file_reads_current_evidence_across_source_forms(browser, serve):
    """File disclosure keeps its owner and loads the current patch in either form: the
    evidence goes from a raw patch to a manifest while the file is closed, then back.
    The closed file keeps none of its earlier rows, so they draw afresh as it opens."""
    url = serve(LONG_LINE_DIFF_PAGE)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", MULTI_HUNK_PATCH)
    page = open_page(browser, url)
    summary = page.locator("lf-diff summary").first
    row = page.locator('lf-diff [data-lf-datum=\'["app/handlers.py","new",2]\']')
    for words, form in (("new beginning", patch_manifest), ("new start", None)):
        summary.click()
        patch = MULTI_HUNK_PATCH.replace("new first", words)
        page_data_model.cmd_data_set(
            serve.page_dir, "review-patch", form(patch) if form else patch
        )
        told(page)
        rendered(page)
        summary.click()
        expect(row).to_contain_text(words)


def test_a_step_into_a_file_a_revision_removes_ends_there(browser, serve):
    """A hunk step into a closed file opens it and waits for its lines to draw. A
    revision that takes the file away first ends the step, so the file coming back in a
    later revision lands nothing: the page stays where the reader left it."""

    def patch(*names):
        return "".join(
            f"diff --git a/{name} b/{name}\n--- a/{name}\n+++ b/{name}\n"
            "@@ -1 +1 @@\n-old\n+new\n"
            for name in names
        )

    url = serve(
        leaf_page(
            "Steps",
            "<h1 id='t'>Steps</h1>"
            + "<p>Before the patch.</p>" * 30
            + '<lf-diff id="patch" source="review-patch" collapsed></lf-diff>'
            + "<p>After the patch.</p>" * 30,
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch("a.py", "b.py"))
    page = open_page(browser, url)
    heads = page.locator("lf-diff summary")
    expect(heads).to_have_count(2)
    page.evaluate(HOLD_DIFF_RENDER, ["a.py"])
    heads.first.focus()
    page.keyboard.press("]")
    page.wait_for_function("window.__leafDiffHeld.length > 0")
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch("b.py"))
    told(page)
    expect(heads).to_have_count(1)
    page.evaluate("window.__leafReleaseDiffs()")
    rendered(page)
    page.evaluate("""() => {
        const title = document.getElementById('t');
        title.tabIndex = -1;
        title.focus();
        window.scrollTo(0, 0);
    }""")
    scroll_settled(page)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch("a.py", "b.py"))
    told(page)
    # The file returns open, as the step left its fold, and draws its lines.
    expect(page.locator('lf-diff [data-lf-datum=\'["a.py","new",1]\']')).to_have_count(
        1
    )
    rendered(page)
    scroll_settled(page)
    assert page.evaluate("() => [scrollY, document.activeElement?.id]") == [0, "t"]


def test_a_diff_recovers_from_each_failure_on_the_next_good_source(browser, serve):
    """A diff shows each failure, a failed file's or the whole patch's, where the reader
    is looking, inside its shadow stage, and the next good source replaces it. A failed
    render cannot authorize reuse of the evidence its error removed."""
    url = serve(LONG_LINE_DIFF_PAGE)
    good = patch_manifest(MULTI_HUNK_PATCH)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", good)
    page = open_page(browser, url)
    failed_file = patch_manifest(MULTI_HUNK_PATCH)
    failed_file["files"][0]["patch"] = "invalid diff"
    repeated_path = MULTI_HUNK_PATCH + MULTI_HUNK_PATCH
    error = page.locator("lf-diff .lf-error")
    for bad in (failed_file, repeated_path, repeated_path):
        page_data_model.cmd_data_set(serve.page_dir, "review-patch", bad)
        told(page)
        rendered(page)
        expect(error).to_have_count(1)
        expect(error).to_be_visible()
        # Dressed as the failure box in the document is, not as plain text.
        expect(error).to_have_css("border-top-style", "solid")
        page_data_model.cmd_data_set(serve.page_dir, "review-patch", good)
        told(page)
        rendered(page)
        expect(error).to_have_count(0)
        expect(
            page.locator('lf-diff [data-lf-datum=\'["app/handlers.py","new",2]\']')
        ).to_contain_text("new first")
    errors = consume_browser_errors(
        page, "failed: empty diff", "failed: unified diff repeats file path"
    )
    assert sum("failed: empty diff" in (said(error) or "") for error in errors) == 1
    assert (
        sum(
            "failed: unified diff repeats file path" in (said(error) or "")
            for error in errors
        )
        == 2
    )


def test_a_diff_file_keeps_focus_when_its_evidence_changes_kind(browser, serve):
    """A path keeps its controls; comment close and replaced evidence leave focus on its
    file: a raw patch that starts as a rename, and a manifest that starts as a change."""
    rename = (
        "diff --git a/old.py b/app/handlers.py\n"
        "similarity index 100%\nrename from old.py\nrename to app/handlers.py\n"
    )
    url = two_diff_page(serve)
    for (_, source, value), initial in zip(
        DIFF_FORMS, (rename, MULTI_HUNK_PATCH), strict=True
    ):
        page_data_model.cmd_data_set(serve.page_dir, source, value(initial))
    page = open_page(browser, url)
    for form, starts_as_rename in zip(DIFF_FORMS, (True, False), strict=True):
        diff_file_keeps_focus(page, serve, *form, rename, starts_as_rename)


def diff_file_keeps_focus(page, serve, diff, source, value, rename, starts_as_rename):
    """Stand on `diff`'s first file, swap its evidence between a rename and a change
    and back, then change it while the file is closed. The change's second file brings
    the search in above the first, which moves the file by no more than the room the
    search takes."""
    regular = MULTI_HUNK_PATCH
    initial, other = (rename, regular) if starts_as_rename else (regular, rename)
    owner = page.locator(f"{diff} .lf-diff-file").first.element_handle()
    comment = page.locator(f"{diff} .lf-diff-file-comment").first.element_handle()
    if starts_as_rename:
        page.locator(f"{diff} .lf-diff-file-comment").first.click()
        page.keyboard.press("Escape")
        assert owner.evaluate("node => node.contains(node.getRootNode().activeElement)")
    else:
        page.locator(f"{diff} summary").first.click()
        page.keyboard.press("ArrowRight")
    scroll_settled(page)
    top = "node => node.getBoundingClientRect().top"
    # What the diff draws above its first file: the search, where it has two files.
    above = (
        "node => node.getBoundingClientRect().top"
        " - node.closest('lf-diff').getBoundingClientRect().top"
    )
    before = owner.evaluate(top)
    room = owner.evaluate(above)
    for patch in (other, initial):
        page_data_model.cmd_data_set(serve.page_dir, source, value(patch))
        told(page)
        rendered(page)
        assert owner.evaluate("node => node.isConnected")
        assert comment.evaluate("node => node.isConnected")
        assert owner.evaluate("node => node.contains(node.getRootNode().activeElement)")
        room = max(room, owner.evaluate(above))
        assert abs(owner.evaluate(top) - before) <= room + 1, diff
        if patch == regular:
            expect(
                page.locator(f'{diff} [data-lf-datum=\'["app/handlers.py","new",2]\']')
            ).to_contain_text("new first")
    if starts_as_rename:
        page_data_model.cmd_data_set(serve.page_dir, source, value(regular))
        told(page)
        rendered(page)
    summary = page.locator(f"{diff} summary").first
    summary.click()
    page_data_model.cmd_data_set(
        serve.page_dir, source, value(regular.replace("new first", "new beginning"))
    )
    told(page)
    rendered(page)
    summary.click()
    # The next form shares this page; finish this file's pointer fold first.
    summary.evaluate(
        "node => Promise.all(node.getRootNode().getAnimations()"
        ".filter(animation => animation.effect.target === node.parentElement"
        " && animation.effect.pseudoElement === '::details-content')"
        ".map(animation => animation.finished.catch(() => {})))"
    )
    expect(
        page.locator(f'{diff} [data-lf-datum=\'["app/handlers.py","new",2]\']')
    ).to_contain_text("new beginning")


def test_a_file_row_a_revision_brings_reads_its_cut_path(browser, serve):
    """A file that a revision turns from a rename into a changed file gets a new row,
    and that row, too, previews its whole path while it cuts the path short."""
    path = "plugins/worktrunk/skills/worktrunk/reference/config/deeply/handlers.py"
    rename = (
        f"diff --git a/old.py b/{path}\n"
        f"similarity index 100%\nrename from old.py\nrename to {path}\n"
    )
    regular = MULTI_HUNK_PATCH.replace("app/handlers.py", path)
    url = serve(LONG_LINE_DIFF_PAGE)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch_manifest(rename))
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = open_page(browser, url, context=context)
    expect(page.locator("lf-diff .lf-diff-metadata")).to_have_count(1)
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", patch_manifest(regular)
    )
    told(page)
    rendered(page)
    head = page.locator("lf-diff .lf-diff-head").first
    expect_preview_words(head, path)

    # A changed source path can retain exactly the old clipped width. Its preview
    # must follow the new identity even when no size changes and the disclosure stays.
    head.evaluate("node => window.retainedDiffHead = node")
    for source in ("legacy/original.py", "legacy/previous.py"):
        changed_rename = (
            f"diff --git a/{source} b/{path}\nsimilarity index 50%\n"
            f"rename from {source}\nrename to {path}\n"
            f"--- a/{source}\n+++ b/{path}\n"
            "@@ -1 +1 @@\n-old()\n+new()\n"
        )
        page_data_model.cmd_data_set(
            serve.page_dir, "review-patch", patch_manifest(changed_rename)
        )
        told(page)
        rendered(page)
        expect_preview_words(head, f"{source} → {path}")
        assert head.evaluate("node => node === window.retainedDiffHead")


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_diff_revision_leaves_a_line_thread_where_it_stands(request, serve, engine):
    """A revision that redraws a thread's own line, and puts another file before its
    file, leaves the thread's outlet where it stands, so a frame in a reply keeps the
    document it loaded. Clearing the host's light DOM with `replaceChildren()` on each
    revision would unload it in WebKit, which lacks `moveBefore` too."""

    def patch(path, body):
        return f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n{body}"

    first = patch("a.py", "@@ -1,3 +1,3 @@\n one\n-old\n+new\n three\n")
    url = serve(LONG_LINE_DIFF_PAGE)
    root = panel_comment(
        serve.page_dir, "Why?", {"section": "patch", "datum": '["a.py","new",2]'}
    )
    append_agent_reply(
        serve.page_dir,
        root,
        "Here is the plan.",
        '<iframe title="Plan" srcdoc="<p>The plan</p>"></iframe>',
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch_manifest(first))
    page = open_page(request.getfixturevalue(engine), url)
    frame = page.locator("lf-diff .lf-diff-thread-outlet iframe")
    expect(frame).to_be_attached()
    frame.evaluate("""frame => new Promise(loaded => {
      const settle = () => {
        frame.contentWindow.lfKept = true;
        window.lfFrameLoads = 0;
        window.lfOutlet = frame.closest('.lf-diff-thread-outlet');
        frame.addEventListener("load", () => window.lfFrameLoads++);
        loaded();
      };
      if (frame.contentDocument?.readyState === "complete") settle();
      else frame.addEventListener("load", settle, {once: true});
    })""")
    redrawn = patch("0.py", "@@ -1 +1 @@\n-x\n+y\n") + first.replace("+new", "+newer")
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", patch_manifest(redrawn)
    )
    told(page)
    rendered(page)
    expect(
        page.locator('lf-diff [data-lf-datum=\'["a.py","new",2]\']')
    ).to_contain_text("newer")
    assert frame.evaluate(
        """frame => [frame.closest('.lf-diff-thread-outlet') === window.lfOutlet,
          frame.contentWindow?.lfKept, window.lfFrameLoads]"""
    ) == [True, True, 0]


def test_a_widget_in_a_diff_line_thread_wears_its_package_s_look(browser, serve):
    """Message markup in a thread a diff seats in its shadow tree wears the rules its
    packages' defaults.css gives it in the document, so a choice there draws as option
    cards rather than run-together text, and the part the runtime gives it to anchor
    from the document is no attribute the render check refuses."""
    url = serve(LONG_LINE_DIFF_PAGE)
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        patch_manifest(
            "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n"
            "@@ -1,3 +1,3 @@\n one\n-old\n+new\n three\n"
        ),
    )
    root = panel_comment(
        serve.page_dir, "Why?", {"section": "patch", "datum": '["a.py","new",2]'}
    )
    append_agent_reply(
        serve.page_dir,
        root,
        "Which should it be?",
        '<lf-options id="mount"><lf-option id="mount-steel" label="Keep steel" '
        "recommended><strong>Keep steel</strong></lf-option>"
        '<lf-option id="mount-plastic" label="Go back to plastic">'
        "<strong>Go back to plastic</strong> Lighter.</lf-option></lf-options>",
    )
    page = open_page(browser, url)
    rendered(page)
    group = page.locator("lf-diff .lf-diff-thread-outlet lf-options")
    expect(group).to_have_css("display", "grid")
    expect(group.locator("lf-option").first).to_have_css("display", "flow-root")
    assert (
        render_checks_model.evaluate_probe(
            page, "undeclaredAttrs", page_declarations(page)
        )
        == []
    )


@pytest.mark.parametrize("manifest, changes_kind", [(False, True), (True, False)])
def test_a_diff_refresh_leaves_an_inline_reply_to_its_thread_owner(
    browser, serve, manifest, changes_kind
):
    """A replacement carries its source focus; core carries the reply and its caret."""
    patch = (
        "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-old\n+new\n"
    )
    next_patch = (
        "diff --git a/old.py b/a.py\nsimilarity index 100%\n"
        "rename from old.py\nrename to a.py\n"
        if changes_kind
        else patch.replace("+new\n", "+newer\n")
    )
    value = patch_manifest if manifest else lambda patch: patch
    url = serve(LONG_LINE_DIFF_PAGE)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", value(patch))
    page = open_page(browser, url)
    page.get_by_role("button", name="Comment on a.py · new line 1", exact=True).click()
    write(page.locator(".lf-composer leaf-text"), "Please clarify this.")
    with sending(page, "a line comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    reply = page.locator("lf-diff .lf-diff-thread-outlet .lf-thread-reply leaf-text")
    draft = "An unsent reader draft"
    write(reply, draft)
    page.keyboard.press("Home")
    for _ in range(3):
        page.keyboard.press("ArrowRight")
    for _ in range(4):
        page.keyboard.press("Shift+ArrowRight")
    reading = "e => ({scroll: scrollY, value: e.value, start: e.selectionStart, end: e.selectionEnd})"
    before = reply.evaluate(reading)
    assert before["end"] - before["start"] == 4
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", value(next_patch))
    told(page)
    rendered(page)
    # The editor the user is located in. Chromium leaves an editor carried through a hidden
    # node unmatched by its own native `:focus-within` (notes/browser-support.md).
    current = page.locator(".lf-thread-reply leaf-text:focus")
    expect(current).to_have_js_property("value", draft)
    assert current.evaluate(reading) == before


def test_a_file_opened_while_a_newer_source_draws_shows_the_newer_lines(browser, serve):
    """A closed file opened while a newer revision is drawing shows that revision."""

    def patch(path, word):
        return (
            f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
            f"@@ -1 +1 @@\n-old\n+{word}\n"
        )

    def value(word):
        return patch_manifest(patch("a.py", word) + patch("b.py", word))

    url = serve(MANIFEST_DIFF_PAGE)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", value("first"))
    page = open_page(browser, url)
    a, b = (page.locator("lf-diff summary").nth(index) for index in (0, 1))
    a.click()
    expect(page.locator('lf-diff [data-lf-datum=\'["a.py","new",1]\']')).to_have_text(
        "first"
    )
    # Hold the newer revision's drawing of the open file, and open the closed one
    # while it is held.
    page.evaluate(HOLD_DIFF_RENDER, None)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", value("latest"))
    page.wait_for_function("window.__leafDiffHeld.some(({ name }) => name === 'a.py')")
    b.click()
    page.wait_for_function("window.__leafDiffHeld.some(({ name }) => name === 'b.py')")
    page.evaluate("window.__leafReleaseDiffs()")
    expect(page.locator('lf-diff [data-lf-datum=\'["b.py","new",1]\']')).to_have_text(
        "latest"
    )
    expect(page.locator('lf-diff [data-lf-datum=\'["a.py","new",1]\']')).to_have_text(
        "latest"
    )


# The line is one row split across syntax spans inside a shadow root, so the range is built
# over its text nodes rather than dragged: a pointer drag cannot reach words that are off
# the box in the state this starts in.
_SELECT_IN_ROW = """(row, phrase) => {
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    const nodes = [], starts = [];
    let flat = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      starts.push(flat.length); nodes.push(node); flat += node.data;
    }
    const start = flat.indexOf(phrase);
    if (start < 0) return null;
    const at = (offset) => {
      const index = starts.findLastIndex((value) => value <= offset);
      return [nodes[index], offset - starts[index]];
    };
    const range = document.createRange();
    range.setStart(...at(start));
    range.setEnd(...at(start + phrase.length));
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    // The row is a block, so it has one client rectangle however many line boxes are in
    // it, and its height is what says how many. Whether the words selected were on screen
    // is the range's own right edge against the file's scrolling box — not the row's,
    // which is sized to the longest line in the file so its fill reaches the end of it.
    const box = row.closest('code[data-code]').getBoundingClientRect();
    return { text: selection.toString(),
             height: Math.round(row.getBoundingClientRect().height),
             cut: range.getBoundingClientRect().right > box.right };
}"""


def test_a_diff_row_fills_to_the_end_of_its_line_and_to_the_end_of_a_narrow_box(
    browser, serve
):
    """A changed row says it changed by the colour behind it, and that colour is the row's
    own background, so it stops where the row's box stops. The renderer sizes the code
    column to the box that scrolls, which is the width the user could already see: on
    this patch the fill would run out far short of the line's end, so scrolling right
    would leave every addition and deletion sitting on the file's plain paper with
    nothing to say which it was.

    Every direction in one reading, because they are one track. The floor that carries the
    fill past the scrollport would, left alone, shrink a short file's rows to its own
    longest line and leave the rest of the box blank; and it measures whatever stands in
    that column, so a user's own remark would size the file too."""
    page = _bound_diff(browser, serve)

    filled = page.evaluate(DIFF_ROW_FILL)
    assert filled["rows"] > 20 and filled["scrolls"] > 0, (
        f"no file runs past its box, so a filled result would prove nothing: {filled}"
    )
    assert filled["short"] == 0, (
        f"a row's fill stops before its own text ends, worst by {filled['gap']}px: "
        f"{filled}"
    )
    assert filled["narrow"] == 0, f"a row's fill stops before its box does: {filled}"

    # A thread stands in the code column with the lines, and its prose unwrapped is far
    # wider than any of them, so the floor would take it for a line and size the file by
    # the longest remark. `app/routes.py` is what makes that reading sharp: its rows fit
    # their box, so a comment that reached the measure starts a file the user could see
    # whole scrolling sideways.
    page.locator('lf-diff [data-lf-datum=\'["app/routes.py","new",201]\']').evaluate(
        _SELECT_IN_ROW, "new route"
    )
    selection_field(page).click()
    write(
        page.locator(".lf-composer leaf-text"),
        "A remark of the ordinary length a reviewer writes, long enough that the line it "
        "would make unwrapped runs well past the longest line in this file, which is the "
        "whole of what the column is supposed to be measuring.",
    )
    with sending(page, "the comment on the short file's line"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator("lf-diff .lf-diff-thread-outlet")).to_be_visible()

    remarked = page.evaluate(DIFF_ROW_FILL)
    assert remarked["scrolls"] == filled["scrolls"], (
        f"a remark sized the code, so a file that fit its box now scrolls: {remarked}"
    )
    assert (remarked["short"], remarked["narrow"]) == (
        0,
        0,
    ), f"the rows do not fill their box with a thread among them: {remarked}"


def test_print_wraps_diff_lines_and_keeps_file_headers_in_place(browser, serve):
    """Paper shows the complete long lines a reader reaches on screen by scrolling."""
    page = _bound_diff(
        browser,
        serve,
        MULTI_HUNK_PATCH + "\ndiff --git a/old.py b/new.py\nsimilarity index 100%\n"
        "rename from old.py\nrename to new.py\n",
    )
    expect(page.locator("lf-diff .lf-diff-metadata")).to_be_visible()

    cut = page.evaluate(DIFF_CLIPPING)
    assert cut["rows"] > 20, f"nothing to read: {cut}"
    assert cut["cut"] > 0 and cut["worst"] > 300, (
        f"no line runs past its box, so a wrapped result would prove nothing: {cut}"
    )
    # Which line, not just how many. The rows are all one width — each is sized to the
    # longest line in its file so its fill reaches the end of it — so a reading taken off
    # the row's box rather than its text reports the file's overhang for every row alike
    # and still satisfies the count above. Naming the line is what tells the two apart.
    assert cut["widest"].strip().startswith('return "The comparison base'), (
        f"the reading does not name the line that overflows, so it is measuring the rows' "
        f"boxes rather than their text: {cut}"
    )

    placed = page.evaluate(DIFF_ROW_PLACEMENT)
    assert placed["files"] == 3 and (placed["lift"], placed["drop"]) == (
        0,
        0,
    ), f"a file's row does not start where its wrapper does: {placed}"
    page.emulate_media(media="print")
    printed = page.evaluate(DIFF_CLIPPING)
    on_paper = page.evaluate(DIFF_ROW_PLACEMENT)
    numbers = page.locator("lf-diff .lf-diff-line-comment").evaluate_all(
        """buttons => buttons.map(button => ({
          number: button.textContent,
          visible: button.checkVisibility(),
          plus: getComputedStyle(button, '::before').display,
        }))"""
    )
    assert len(numbers) == printed["rows"]
    assert all(
        number["visible"]
        and number["number"].split()
        and all(part.isdigit() for part in number["number"].split())
        and number["plus"] == "none"
        for number in numbers
    ), numbers
    page.emulate_media(media="screen")
    assert printed["rows"] == cut["rows"], (printed, cut)
    assert printed["cut"] == 0, f"paper clipped a diff line: {printed}"
    assert on_paper["files"] == 3 and (on_paper["lift"], on_paper["drop"]) == (
        0,
        0,
    ), f"on paper a file's row is drawn above its own wrapper: {on_paper}"


def test_a_diff_keeps_the_file_named_while_its_hunks_go_past_and_lands_below_that_name(
    browser, serve
):
    """Two halves of one question — which file am I reading, and where did that press put
    me. In the shipped review, a long one, a file's header that stood in flow and
    scrolled away with its own first rows would leave nothing on screen saying whose
    lines these were, as soon as the user read down a file.

    Pinned, the header stands exactly at the root's sticky slot (`--lf-top`), the
    window's head where no chrome stands over it. A press then has to land past it:
    `scrollIntoView` reads the document's scroll-padding, which reserves that slot, and
    the header's own height is added to that as the rows' scroll-margin — measured,
    because a long path wraps and no stylesheet can work that number out.

    Reduced motion so the landing read is the product's and not the frame a smooth scroll
    happened to be on. The walk starts from the tools row, which belongs to no file, so
    the first `]` is the first hunk and the second is the step this test is about."""
    page = _bound_diff(browser, serve)
    page.emulate_media(reduced_motion="reduce")

    slot = page.evaluate(
        "() => parseFloat(getComputedStyle(document.documentElement)"
        ".getPropertyValue('--lf-top'))"
    )
    in_flow = page.evaluate(DIFF_LANDING)
    assert in_flow["headTop"] > slot, (
        f"the header already meets the slot before anything scrolled: {in_flow}"
    )
    page.evaluate(
        """() => {
            const file = document.querySelector('lf-diff')
                .querySelector('details');
            file.scrollIntoView({ block: 'start' });
            window.scrollBy(0, 200);
        }"""
    )
    pinned = page.evaluate(DIFF_LANDING)
    assert pinned["headTop"] == slot, f"the file's name is not at the slot: {pinned}"
    # The press drawn onto that line came with it. It stands outside the disclosure, so
    # nothing about the summary pinning moves it; placed against the file's top it stayed
    # there and scrolled off past the slot, leaving the pinned header's column empty
    # and the file comment out of reach for the whole of the file it names. Reached by a
    # pointer as well as measured, because a box can stand on the line and still be
    # painted under the header.
    press = page.evaluate(DIFF_PRESS)
    assert abs(press["top"] - (press["headTop"] + 5)) <= 2, (
        f"the comment press is not on the pinned header's line: {press}"
    )
    assert press["hit"] == "comment", (
        f"a pointer on the press reaches something else: {press}"
    )
    # And it leaves with the file. A sticky box is held inside its containing block by
    # its margin box, so a negative margin on the press would lend it that much travel
    # past the file's end: with the header unpinned and gone, the press would stand on
    # over the next file's header and that file's own press. Scrolled to where
    # the file's foot is 15px under the slot, the press's foot is no lower than
    # the file's.
    page.evaluate(
        """(slot) => {
            const file = document.querySelector('lf-diff')
                .querySelector('.lf-diff-file').getBoundingClientRect();
            window.scrollBy(0, file.bottom - slot + 15);
        }""",
        slot,
    )
    leaving = page.evaluate(DIFF_PRESS)
    assert leaving["fileBottom"] < slot, (
        f"the file has not left the slot, so nothing is being measured: {leaving}"
    )
    assert leaving["bottom"] <= leaving["fileBottom"], (
        f"the comment press outlives its file: {leaving}"
    )
    page.evaluate("() => window.scrollTo(0, 0)")

    hear_walks(page)
    page.locator("lf-diff").evaluate("node => { node.tabIndex = -1; node.focus(); }")
    page.keyboard.press("]")
    first = page.evaluate(DIFF_LANDING)
    assert first["line"] == "1", f"the first hunk of the first file: {first}"
    expect_walk_says(page, "Hunk 1 of 3")

    page.keyboard.press("]")
    landed = page.evaluate(DIFF_LANDING)
    expect_walk_says(page, "Hunk 2 of 3")
    assert landed["line"] == "40", (
        f"the next hunk starts at new line 40, which its @@ header says: {landed}"
    )
    assert landed["path"] == "app/handlers.py", landed
    assert landed["top"] >= landed["headBottom"], (
        f"the row it landed on is behind the file's own pinned header: {landed}"
    )
    assert landed["headTop"] == slot, (
        f"the header is not pinned where the landing was measured against: {landed}"
    )
    page.keyboard.press("}")
    expect_walk_says(page, "File 2 of 2")
    page.keyboard.press("{")
    expect_walk_says(page, "File 1 of 2")
    # Each step said its place to the page too, from inside the diff's shadow tree.
    assert walks_said(page) == [
        "Hunk 1 of 3",
        "Hunk 2 of 3",
        "File 2 of 2",
        "File 1 of 2",
    ]


def test_tab_onto_a_seat_under_the_pinned_file_name_brings_it_out(browser, serve):
    """A thread seated in a diff stands in the code's sideways scroller, which starts
    the sticky-header slot again for whatever sticks inside it but lands nothing down,
    so the browser's own focus scroll still reads the file name pinned over the seat.
    Tab from the seat's reply field onto the control beside it, both under the pinned
    name, brings the control out from under it, where it would otherwise stay hidden."""
    datum = json.dumps([LONG_DIFF_PATH, "new", 3], separators=(",", ":"))
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Seated", f"<h1>Seated</h1>{long_diff('patch')}" + "<p>.</p>" * 40
            ),
            events=[
                {
                    "kind": "comment",
                    "author": "user",
                    "revision": 1,
                    "text": "Why this value?",
                    "anchor": {"section": "patch", "datum": datum},
                }
            ],
        ),
    )
    resized(page, 1280, 720)
    reply = page.locator("lf-diff .lf-diff-thread-outlet .lf-thread-reply leaf-text")
    expect(reply).to_be_visible()
    head = page.locator("#patch .lf-diff-file > details > summary")
    # Focus opens the field, which grows, so it is placed once open and the name is
    # pinned: its foot just below the name, which stands over the rest of it and over
    # the control beside it. The user still sees the field, so Tab moves on from it
    # rather than letting go of it.
    reply.evaluate(
        "el => scrollBy({top: el.getBoundingClientRect().top, behavior: 'instant'})"
    )
    scroll_settled(page)
    reply.evaluate("el => el.focus({preventScroll: true})")
    scroll_settled(page)
    reply.evaluate(
        """(el, head) => scrollBy({
            top: el.getBoundingClientRect().bottom - head.getBoundingClientRect().bottom
                - 6,
            behavior: 'instant'})""",
        head.element_handle(),
    )
    scroll_settled(page)
    beside = page.locator("lf-diff .lf-diff-thread-outlet .lf-compose-dictate")
    under = beside.evaluate(
        "(el, head) => el.getBoundingClientRect().top"
        " < head.getBoundingClientRect().bottom",
        head.element_handle(),
    )
    assert under, "the control beside the field starts under the pinned name"
    page.keyboard.press("Tab")
    rendered(page)
    read = page.evaluate(
        """() => {
        const root = document.getElementById('patch');
        const head = root.querySelector('.lf-diff-file > details > summary');
        const focused = document.activeElement;
        return {beside: focused?.matches('.lf-diff-thread-outlet .lf-compose-dictate'),
                top: focused?.getBoundingClientRect().top,
                head: head.getBoundingClientRect().bottom};
    }"""
    )
    assert read["beside"], read
    assert read["top"] >= read["head"], read


def test_a_diff_conversation_s_reply_rests_as_the_margin_card_s_field(browser, serve):
    """A conversation in a diff ends in the reply field a margin card ends in: a rule
    over its words rather than a frame, as tall as a card's reply box and offering the microphone, on the code's own ground. `c`
    from the conversation puts the caret in it, and a draft left there stays."""
    datum = json.dumps([LONG_DIFF_PATH, "new", 3], separators=(",", ":"))
    page = open_page(
        browser,
        serve(
            leaf_page("Seated", f"<h1>Seated</h1>{long_diff('patch')}"),
            events=[
                {
                    "kind": "comment",
                    "author": "user",
                    "revision": 1,
                    "text": "Why this value?",
                    "anchor": {"section": "patch", "datum": datum},
                }
            ],
        ),
    )
    resized(page, 1280, 720)
    thread = page.locator("lf-diff .lf-diff-thread-outlet .lf-page-thread")
    reply = text_field(thread, name="Reply", exact=True)
    face = """field => {
      const box = field.parentElement, style = getComputedStyle(box);
      return {
        height: box.getBoundingClientRect().height,
        line: parseFloat(style.getPropertyValue('--lf-line'))
          + 2 * parseFloat(style.getPropertyValue('--lf-thread-pad')),
        framed: style.borderTopColor !== 'rgba(0, 0, 0, 0)',
        rule: style.backgroundImage,
        mic: getComputedStyle(box.querySelector('.lf-compose-dictate')).display,
        card: getComputedStyle(field.closest('.lf-page-thread')).backgroundColor,
        code: getComputedStyle(field.closest('pre')).backgroundColor,
      };
    }"""
    expect(reply).to_be_visible()
    resting = reply.evaluate(face)
    assert resting["height"] == resting["line"], resting
    assert not resting["framed"] and "gradient" in resting["rule"], resting
    assert resting["mic"] != "none" and resting["card"] == resting["code"], resting
    thread.locator(".lf-msg-body").first.click()
    page.keyboard.press("c")
    expect(reply).to_be_focused()
    page.keyboard.insert_text("Keep this draft open")
    page.keyboard.press("Escape")
    expect(reply).not_to_be_focused()
    expect(reply).to_have_js_property("value", "Keep this draft open")


def test_a_diff_in_a_pane_pins_the_file_name_at_the_pane_top_and_lands_below_it(
    browser, serve
):
    """The same two halves inside a full-height workspace pane, whose body is the box that
    scrolls the rows. A header pinned at the window's offset would stop the window's
    slot below the pane's top: rows would scroll past in the room above the name that
    headed them, and a `]` landing, which aligns to the pane's own top, would put the
    row above its header. Where a sticking box stops is `--lf-top`, and a
    scrolling pane body declares it as its own top edge.

    Short enough a window that the patch overflows the pane, and still tall enough that
    the workspace holds it."""
    url = serve(PANE_DIFF_PAGE)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", MULTI_HUNK_PATCH)
    page = open_page(browser, url)
    page.set_viewport_size({"width": 1024, "height": 560})
    page.wait_for_function(
        "() => document.querySelector('lf-diff.lf-rendered') !== null"
    )
    page.emulate_media(reduced_motion="reduce")
    scrollport = """() => {
        const body = document.querySelector('lf-diff');
        return { top: Math.round(body.getBoundingClientRect().top),
                 scrolls: body.scrollHeight > body.clientHeight,
                 window: document.scrollingElement.scrollTop };
    }"""
    pane = page.evaluate(scrollport)
    assert pane["scrolls"], f"the patch fits its pane, so nothing can pin: {pane}"

    page.evaluate("() => { document.querySelector('lf-diff').scrollTop = 200; }")
    pinned = page.evaluate(DIFF_LANDING)
    assert pinned["headTop"] == pane["top"], (
        f"the file's name is not at the top of the pane that scrolls it: {pinned}, {pane}"
    )
    page.evaluate("() => { document.querySelector('lf-diff').scrollTop = 0; }")

    page.locator("lf-diff").evaluate("node => { node.tabIndex = -1; node.focus(); }")
    page.keyboard.press("]")
    page.keyboard.press("]")
    expect_walk_says(page, "Hunk 2 of 3")
    landed = page.evaluate(DIFF_LANDING)
    assert landed["line"] == "40", landed
    assert landed["headTop"] == pane["top"], (
        f"the header is not pinned where the landing was measured against: {landed}"
    )
    assert landed["top"] >= landed["headBottom"], (
        f"the row it landed on is above or behind its file's pinned header: {landed}"
    )
    assert page.evaluate(scrollport)["window"] == 0, "the window scrolled, not the pane"
    # The landed row wears the band where it can be seen: inside the code box that clips
    # it and below the header pinned over the row above. Drawn outset, its sides would
    # fall outside that box and its upper run under the header, and the row would show
    # no ring.
    row_ring = page.evaluate(f"""() => {{
        const at = document.activeElement;
        return ({_RING_WITHIN})(at, at.closest('code'));
    }}""")
    # Its right run is the row's end, as far off as the file's longest line, which the
    # code box scrolls sideways to reach; the other three are on screen.
    inside = row_ring["inside"]
    assert row_ring["drawn"] and inside["top"] and inside["bottom"], row_ring
    # And the code box has not moved sideways. The row runs past the box, so a landing
    # that let the browser bring it "nearest" would scroll the box to the row's start, the
    # width of the line numbers over it, hiding every line's marker and first characters.
    assert row_ring["sideways"] == 0 and inside["left"], (
        f"the landing scrolled the file's lines sideways under their numbers: {row_ring}"
    )
    assert row_ring["top"] >= landed["headBottom"], (
        f"the landed row's ring runs under its file's pinned header: {row_ring}"
    )
    # The pane's body is a Tab stop because it scrolls, and it fills its pane, so its
    # band stays inside the pane: the pane draws it inset over the body's cell
    # (base.css), where outset on the body the workspace body clipped its right and
    # lower runs.
    # The selected row retargets document focus to this host. Leave it first so
    # focusing the host itself publishes a new location and its pane band.
    host = page.locator("lf-diff")
    host.evaluate("node => { node.blur(); node.focus(); }")
    expect(host).to_have_attribute("data-lf-focus", "")
    host_ring = page.evaluate(
        """() => {
          const host = document.querySelector('lf-diff');
          const pane = host.closest('[data-lf-reading-role="pane"]');
          const band = getComputedStyle(pane, '::after');
          return { focus: host.matches(':focus-visible'),
                   own: getComputedStyle(host).outlineStyle,
                   band: [band.outlineStyle, band.outlineWidth,
                          parseFloat(band.outlineOffset) + parseFloat(band.outlineWidth)] };
        }"""
    )
    assert host_ring["focus"] and host_ring["own"] == "none", host_ring
    assert host_ring["band"][:2] == ["solid", "2px"] and host_ring["band"][2] <= 0, (
        host_ring
    )


# Where an element's focus band falls, from its computed outline, and whether that box
# stays inside `frame`'s border box, which is what clips it or covers its edge.
_RING_WITHIN = """(el, frame) => {
    const s = getComputedStyle(el);
    const out = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth);
    const box = el.getBoundingClientRect(), edge = frame.getBoundingClientRect();
    const ring = { top: box.top - out, left: box.left - out,
                   right: box.right + out, bottom: box.bottom + out };
    return { drawn: s.outlineStyle === 'solid' && s.outlineWidth === '2px',
             focus: el.matches(':focus-visible'), top: Math.round(ring.top),
             sideways: frame.scrollLeft,
             inside: { top: ring.top >= edge.top, left: ring.left >= edge.left,
                       right: ring.right <= edge.right,
                       bottom: ring.bottom <= edge.bottom } };
}"""


@pytest.mark.parametrize(
    "engine, hosts",
    [("browser", ("wide",)), ("webkit_browser", ("narrow", "wide"))],
    ids=["chromium", "webkit"],
)
def test_horizontal_wheel_reaches_the_diff_reader(
    request, serve, subtests, engine, hosts
):
    """A fitting code box lets horizontal input reach its enclosing reader in WebKit too.
    A narrow host scrolls its own code; a wide one fits it, so its reader scrolls."""
    patch = (
        "diff --git a/reading.py b/reading.py\n"
        "--- a/reading.py\n+++ b/reading.py\n@@ -1 +1 @@\n"
        '-return "The previous release remains available for inspection."\n'
        '+return "The current release remains available for inspection."\n'
    )
    # Force the outer-scroll case past the layer's default 100% widget width cap.
    source = leaf_page(
        "Nested patch reader",
        "<h1>Review</h1>"
        + "".join(
            f'<div id="reader-{host}" class="reader">'
            f'<lf-diff id="patch-{host}"><pre>{patch}</pre></lf-diff></div>'
            for host in hosts
        ),
        head="<style>.reader { width: 500px; overflow: auto; }"
        "#patch-wide { width: 1000px; max-inline-size: none; }"
        "#patch-narrow { width: 300px; }</style>",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    resized(page, 1000, 900)
    for host in hosts:
        with subtests.test(host=host):
            wide_host = host == "wide"
            code = page.locator(f"#patch-{host} code[data-code]")
            reader = page.locator(f"#reader-{host}") if wide_host else code
            reader.scroll_into_view_if_needed()
            assert reader.evaluate("el => el.scrollWidth > el.clientWidth")
            if wide_host:
                assert code.evaluate("el => el.scrollWidth === el.clientWidth")
            box = code.bounding_box()
            assert box is not None
            page.mouse.move(box["x"] + 120, box["y"] + 25)
            page.mouse.wheel(200, 0)
            page.wait_for_function(
                """host => { const patch = document.querySelector(`#patch-${host}`);
                const box = host === 'wide' ? document.querySelector('#reader-wide') :
                patch.querySelector('code[data-code]'); return box.scrollLeft > 0; }""",
                arg=host,
            )
            assert reader.evaluate("el => el.scrollLeft") > 0


def test_a_diff_hunk_landing_preserves_sideways_reading_outside_its_shadow_tree(
    browser, serve
):
    """A hunk step moves vertically without travelling sideways through its host,
    from the host's start and from partway across it."""
    source = leaf_page(
        "Sideways patch",
        '<h1>Review</h1><div id="sideways">'
        '<lf-diff id="patch" source="review-patch"></lf-diff>'
        "</div>",
        head="<style>#sideways { width: 500px; overflow: auto; }"
        "#patch { width: 1000px; max-inline-size: none; }</style>",
    )
    url = serve(source)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", MULTI_HUNK_PATCH)
    page = open_page(browser, url)
    page.keyboard.press("Tab")
    for left in (0, 150):
        page.locator("#patch summary").first.focus()
        page.locator("#sideways").evaluate(
            "(el, left) => { el.scrollLeft = left; }", left
        )
        before = page.locator("#sideways").evaluate("el => el.scrollLeft")
        assert before == left
        page.keyboard.press("]")
        expect_walk_says(page, "Hunk 1 of 3")
        scroll_settled(page)
        assert page.locator("#sideways").evaluate("el => el.scrollLeft") == before


def test_a_backward_hunk_step_from_the_diff_itself_opens_one_file_and_lands_in_it(
    browser, serve
):
    """The mirror of the first `]` above, from the same current location: nothing focused inside
    the diff. That is where an in-page link to the diff's own id leaves a user, since
    `focusDestination` focuses the host, and the diff's keys answer there because the
    scope climb starts at the focused node itself.

    Going forward, nothing-focused means every hunk lies ahead and the walk stops at the
    first. Read the same way going back, every hunk would lie ahead too, so none behind:
    the walk would run through the whole list, open each file and land nowhere. A
    collapsed manifest
    already holds each parsed file's evidence, so this step must open only the last
    file."""
    url = serve(MANIFEST_DIFF_PAGE)
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        patch_manifest(MULTI_HUNK_PATCH),
    )
    page = open_page(browser, url)
    page.wait_for_function(
        "() => document.querySelector('lf-diff.lf-rendered') !== null"
    )
    # Focused as `focusDestination` leaves a host that an in-page link named.
    page.evaluate(
        """() => {
            const diff = document.querySelector('lf-diff');
            diff.tabIndex = -1;
            diff.focus();
        }"""
    )
    assert page.evaluate("() => document.activeElement.localName") == "lf-diff", (
        "the current location in this test has no focus inside the diff"
    )

    page.keyboard.press("[")
    page.wait_for_function(
        """() => {
            const at = document.activeElement;
            return at && at.dataset.line !== undefined;
        }"""
    )
    landed = page.evaluate(DIFF_LANDING)
    assert landed["line"] == "200", f"the last file's last hunk starts at 200: {landed}"
    assert landed["path"] == "app/routes.py", landed
    opened = page.evaluate(
        "() => document.querySelector('lf-diff').querySelectorAll('details[open]').length"
    )
    assert opened == 1, f"the step opened files it never reached: {opened} open"


@pytest.mark.parametrize("renamed", [False, True])
def test_a_phone_keeps_the_diff_file_name_and_the_sticky_header_height(
    iphone, serve, renamed
):
    """The space reserved above a landed row clears its sticky file header. The
    basename remains readable on a phone; the title retains the complete path, and
    WebKit draws the whole path a row says while the keyboard stands on it."""
    path = "plugins/worktrunk/skills/worktrunk/reference/config.md"
    previous = (
        "legacy/worktrunk/skills/worktrunk/reference/original.md" if renamed else path
    )
    rename = (
        f"similarity index 50%\nrename from {previous}\nrename to {path}\n"
        if renamed
        else ""
    )
    patch = (
        f"diff --git a/{previous} b/{path}\n{rename}--- a/{previous}\n+++ b/{path}\n"
        "@@ -1 +1 @@\n-old\n+new\n"
    )
    page = open_page(
        None,
        serve(
            leaf_page(
                "Phone header",
                '<h1>Review</h1><lf-diff id="patch"><pre>' + patch + "</pre></lf-diff>",
            )
        ),
        context=iphone,
    )
    page.wait_for_function("() => document.querySelector('lf-diff.lf-rendered')")
    head = page.evaluate(
        """() => {
        const head = document.querySelector('lf-diff')
            .querySelector('summary');
        const path = head.querySelector('.lf-diff-path');
        const bases = [...path.querySelectorAll('.lf-diff-base')];
        const reading = {
            height: head.getBoundingClientRect().height,
            reserved: parseFloat(getComputedStyle(
                head.parentElement.querySelector('[data-line]')
            ).scrollMarginTop),
            bases: bases.map(base => ({text: base.textContent,
                cut: base.scrollWidth > base.clientWidth,
                width: base.getBoundingClientRect().width})),
            arrow: path.querySelector('.lf-diff-arrow')?.getBoundingClientRect().toJSON(),
            path: path.getBoundingClientRect().toJSON(),
        };
        return reading;
    }"""
    )
    tab_onto(page.locator("lf-diff .lf-diff-head"))
    expect(page.locator(PREVIEW)).to_be_visible()
    said = page.locator(PREVIEW).inner_text()
    assert head["height"] == pytest.approx(head["reserved"], abs=0.5), head
    assert [base["text"] for base in head["bases"]] == (
        ["original.md", "config.md"] if renamed else ["config.md"]
    ), head
    if renamed:
        # Each basename has room before the stable arrow, even where two names
        # cannot fit in full beside the statistics.
        assert all(base["width"] > 40 for base in head["bases"]), head
        assert head["arrow"]["width"] > 0, head
        assert head["path"]["x"] < head["arrow"]["x"], head
        assert head["arrow"]["right"] < head["path"]["right"], head
    else:
        assert not head["bases"][0]["cut"], head
    assert said == (f"{previous} → {path}" if renamed else path), said


def test_a_file_row_says_its_whole_path_to_the_keyboard_and_a_held_finger(
    browser, serve
):
    """A file's row gives way from its folders, and says its whole path as its preview:
    to the keyboard's location on the row, under it, and to a finger held on it, above
    it, a folded file's too. Releasing the hold leaves the file as it was and the path
    standing until the next touch, and a tap folds it and reads nothing. A row that shows its whole path at the width it has now
    previews nothing."""
    path = "plugins/worktrunk/skills/worktrunk/reference/config/deeply/nested/file.md"
    patch = "".join(
        f"diff --git a/{name} b/{name}\n--- a/{name}\n+++ b/{name}\n"
        "@@ -1 +1 @@\n-old\n+new\n"
        for name in (path, "src/next.rs")
    )
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Phone header",
                '<h1>Review</h1><lf-diff id="patch"><pre>' + patch + "</pre></lf-diff>",
            )
        ),
        context=context,
    )
    page.wait_for_function("() => document.querySelector('lf-diff.lf-rendered')")
    head = page.locator("lf-diff .lf-diff-head").first
    preview = page.locator(PREVIEW)
    read = """head => {
        const tip = document.getElementById('lf-preview');
        const shown = tip.matches(':popover-open');
        const at = head.getBoundingClientRect();
        const box = tip.getBoundingClientRect();
        return {
            open: head.parentElement.open,
            word: shown ? tip.innerText : null,
            below: shown && box.top >= at.bottom,
            above: shown && box.bottom <= at.top,
            inside: shown && box.left >= 0 && box.right <= innerWidth,
        };
    }"""
    assert head.evaluate(read)["word"] is None

    # The keyboard steps onto it, the user's own move, so the focus is visible and
    # reads.
    tab_onto(head)
    expect(preview).to_be_visible()
    focused = head.evaluate(read)
    assert focused == {
        "open": True,
        "word": path,
        "below": True,
        "above": False,
        "inside": True,
    }, focused
    page.keyboard.press("Enter")
    rendered(page)
    assert head.evaluate(read) == {**focused, "open": False}
    page.keyboard.press("Enter")
    head.evaluate("head => head.blur()")
    expect(preview).to_be_hidden()

    cdp = context.new_cdp_session(page)
    box = head.bounding_box()
    point = {"x": round(box["x"] + box["width"] / 2), "y": round(box["y"] + 10)}

    def touch(kind):
        cdp.send(
            "Input.dispatchTouchEvent",
            {"type": kind, "touchPoints": [point] if kind != "touchEnd" else []},
        )

    touch("touchStart")
    long_press(page, point)
    expect(preview).to_be_visible()
    expect(head).to_have_attribute("data-lf-touch-held", "")
    held = head.evaluate(read)
    assert (held["word"], held["open"], held["above"]) == (path, True, True), held
    touch("touchEnd")
    rendered(page)
    assert head.evaluate(read) == held, "the release presses nothing"
    page.evaluate(RELEASE_FOCUS)

    page.touchscreen.tap(point["x"], point["y"])
    rendered(page)
    assert head.evaluate(read)["open"] is False, "a tap folds it"
    assert head.evaluate(read)["word"] is None, "a tap reads the path"
    page.evaluate(RELEASE_FOCUS)

    # A row that shows its whole path previews nothing, and what a row previews
    # follows the width it is given.
    page.keyboard.press("Shift")
    short = page.locator("lf-diff .lf-diff-head").nth(1)
    short.focus()
    rendered(page)
    assert short.evaluate(read)["word"] is None, "a short path is said twice"
    page.set_viewport_size({"width": 1400, "height": 844})
    rendered(page)
    head.focus()
    rendered(page)
    assert head.evaluate(read)["word"] is None, "a path the row shows whole is said"
    short.focus()
    page.set_viewport_size({"width": 390, "height": 844})
    rendered(page)
    head.focus()
    expect(preview).to_have_text(path)


def test_author_notes_follow_source_lines_and_survive_a_source_refresh(browser, serve):
    """Author prose is independent of patch data, including when its line disappears."""
    from leaf.source import anchor_capture, passages, structure
    from leaf.source.vocabulary import read_page_registry

    source = leaf_page(
        "Annotated patch",
        '<lf-diff id="patch" source="review-patch" collapsed>'
        '<lf-diff-note id="old-note" file="app.py" side="old" at="2">'
        "Explain the old line.</lf-diff-note>"
        '<lf-diff-note id="new-note" file="app.py" side="new" at="2">'
        "Explain the new line.</lf-diff-note>"
        '<lf-diff-note id="context-note" file="app.py" side="new" at="1">'
        "Explain the context.</lf-diff-note></lf-diff>",
    )
    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -1,2 +1,2 @@\n context\n-old line\n+new line\n"
    )
    url = serve(source)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch_manifest(patch))
    registry = read_page_registry(serve.page_dir).registry
    file_reading = passages.page_passages(structure.SourceDocument(source), registry)
    assert "Explain the new line." in file_reading.text
    anchor, noted = anchor_capture.capture_anchor(
        structure.SourceDocument(source), registry, "Explain the new line.", "new-note"
    )
    assert (anchor, noted) == (
        {
            "section": "new-note",
            "quote": "Explain the new line.",
            "prefix": "",
            "suffix": "",
        },
        None,
    )
    page = open_page(browser, url)
    note = page.locator("#new-note")
    expect(note).to_be_hidden()
    # The native disclosure gives the same result to keyboard and touch readers.
    page.locator("lf-diff summary").focus()
    page.keyboard.press("Enter")
    expect(note).to_be_visible()
    expect(page.locator("lf-diff [data-line]")).to_have_count(3)
    # Each note stands in an outlet of its own under its line.
    placement = page.locator("lf-diff-note").evaluate_all("""notes => notes.map(note => ({
      id: note.id,
      datum: note.closest('.lf-diff-note-outlet')?.previousElementSibling
        ?.querySelector('[data-lf-datum]')?.dataset.lfDatum,
      width: note.getBoundingClientRect().width,
      reader: note.closest('code').getBoundingClientRect().width,
    }))""")
    assert {row["id"]: json.loads(row["datum"]) for row in placement} == {
        "old-note": ["app.py", "old", 2],
        "new-note": ["app.py", "new", 2],
        "context-note": ["app.py", "both", 1, 1],
    }
    for row in placement:
        assert abs(row["width"] - row["reader"]) < 2, row
    captured = note.evaluate("""async note => {
      const range = document.createRange();
      range.selectNodeContents(note);
      return (await window.__lfCheckApi()).anchorForRange(range);
    }""")
    assert (captured["section"], captured["quote"]) == (
        "new-note",
        "Explain the new line.",
    )
    # A selection of the note and an agent's quote of it both land on its prose.
    for landed in (captured, anchor):
        assert page.evaluate(
            """async anchor => {
          const resolved = (await window.__lfCheckApi()).resolveAnchor(anchor);
          return resolved?.exact === true;
        }""",
            landed,
        )
    # A replacement that takes the note's line away moves the note to its file's foot,
    # where it says which line it was written against. It draws again there.
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        patch_manifest(
            patch.replace(
                "@@ -1,2 +1,2 @@\n context\n-old line\n+new line",
                "@@ -1 +1 @@\n-context\n+changed context",
            )
        ),
    )
    told(page)
    rendered(page)
    expect(page.locator(".lf-diff-note-outlet:has(> #new-note)")).to_have_attribute(
        "data-lf-unmatched", "app.py · new 2 — line unavailable"
    )
    expect(note).to_be_visible()


def test_two_reveals_in_one_task_draw_both_hidden_lines(browser, serve):
    """Revealing lines in two gaps of one hydrated file in the same task, as Leaf does
    for threads there, draws both lines and settles both reveals."""
    before = "".join(f"line_{n} = {n}\n" for n in range(1, 66))

    def hunk(at):
        return (
            f"@@ -{at},7 +{at},7 @@\n"
            + "".join(f" line_{at + i} = {at + i}\n" for i in range(3))
            + f"-line_{at + 3} = {at + 3}\n+line_{at + 3} = changed\n"
            + "".join(f" line_{at + i} = {at + i}\n" for i in range(4, 7))
        )

    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        + hunk(6)
        + hunk(54)
    )
    url = serve(
        leaf_page(
            "Hidden lines",
            '<h1>Review</h1><lf-diff id="patch" source="review-patch"></lf-diff>',
        )
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        {"files": [{"path": "app.py", "patch": patch, "before": before}]},
    )
    page = open_page(browser, url)
    expect(page.locator("#patch [data-separator]").first).to_be_attached()
    # Each reveal waits on its line, and the line stands as its promise settles.
    page.evaluate(
        """() => {
          const diff = document.querySelector('#patch');
          const keys = ['["app.py","both",2,2]', '["app.py","both",40,40]'];
          window.revealed = [];
          for (const key of keys) {
            const waits = diff.lfRevealDatum(key);
            if (typeof waits?.then !== 'function') window.revealed.push([key, 'no wait']);
            else
              waits.then(() =>
                window.revealed.push([
                  key,
                  Boolean(diff.querySelector(`[data-lf-datum='${key}']`)),
                ]),
              );
          }
        }"""
    )
    page.wait_for_function("() => window.revealed.length === 2")
    assert sorted(page.evaluate("window.revealed")) == [
        ['["app.py","both",2,2]', True],
        ['["app.py","both",40,40]', True],
    ]


def test_hidden_lines_expand_persist_and_reveal_in_a_hydrated_diff(browser, serve):
    """A manifest file carrying its preimage (`before`) expands hidden lines in chunks
    or all at once, preserves keyboard focus across chunk-to-Show-all and separator
    removal, lets expanded lines hold comments across reload and in fresh tabs, keeps
    `]`/`[` on the original hunks, auto-expands for authored notes, threads, and
    `lfRevealDatum`, and falls back to partial rendering when a preimage cannot apply."""
    before = "".join(f"line_{n} = {n}\n" for n in range(1, 66))
    patch_app = (
        "diff --git a/app.py b/app.py\n"
        "--- a/app.py\n"
        "+++ b/app.py\n"
        "@@ -6,7 +6,7 @@\n"
        " line_6 = 6\n"
        " line_7 = 7\n"
        " line_8 = 8\n"
        "-line_9 = 9\n"
        "+line_9 = 900\n"
        " line_10 = 10\n"
        " line_11 = 11\n"
        " line_12 = 12\n"
        "@@ -54,7 +54,7 @@\n"
        " line_54 = 54\n"
        " line_55 = 55\n"
        " line_56 = 56\n"
        "-line_57 = 57\n"
        "+line_57 = 5700\n"
        " line_58 = 58\n"
        " line_59 = 59\n"
        " line_60 = 60\n"
    )
    # Simulates a patch whose preimage cannot apply cleanly (e.g. `git diff -w` or
    # textconv): the valid patch must still render its hunks without refusing the file.
    patch_whitespace = (
        "diff --git a/ws.py b/ws.py\n"
        "--- a/ws.py\n"
        "+++ b/ws.py\n"
        "@@ -1,2 +1,2 @@\n"
        " keep\n"
        "-old\n"
        "+new\n"
    )
    manifest = {
        "files": [
            {"path": "app.py", "patch": patch_app, "before": before},
            {
                "path": "ws.py",
                "patch": patch_whitespace,
                "before": "keep   \nold\n",
            },
        ]
    }
    url = serve(
        leaf_page(
            "Hidden lines",
            '<h1>Review</h1><lf-diff id="patch" source="review-patch">'
            '<lf-diff-note id="tail-note" file="app.py" side="new" at="64">'
            "Explains line 64 outside the initial hunks.</lf-diff-note>"
            "</lf-diff>",
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", manifest)
    page = open_page(browser, url)
    diff = page.locator("#patch")
    app_file = diff.locator('.lf-diff-file[data-lf-path="app.py"]')
    ws_file = diff.locator('.lf-diff-file[data-lf-path="ws.py"]')
    expect(ws_file.locator(".lf-error")).to_have_count(0)
    expect(ws_file.locator("[data-line]")).to_have_count(3)
    expect(ws_file.locator(".lf-diff-expand")).to_have_count(0)

    # Authored note on line 64 auto-expanded the trailing gap and reads under line 64.
    line_64 = app_file.locator('[data-lf-datum=\'["app.py","both",64,64]\']')
    expect(line_64).to_be_visible()
    placed_datum = page.locator("#tail-note").evaluate(
        "note => note.parentElement?.previousElementSibling?.querySelector('[data-lf-datum]')?.dataset.lfDatum"
    )
    assert placed_datum == '["app.py","both",64,64]'

    # Leading 5-line gap offers Show all alone; middle 41-line gap offers chunked actions.
    seps = app_file.locator("[data-separator]")
    expect(seps).to_have_count(2)
    expect(seps.nth(0).locator(".lf-diff-separator-count")).to_have_text(
        "5 unmodified lines"
    )
    expect(seps.nth(0).locator(".lf-diff-expand")).to_have_text(["Show all"])
    expect(seps.nth(1).locator(".lf-diff-separator-count")).to_have_text(
        "41 unmodified lines"
    )
    expect(seps.nth(1).locator(".lf-diff-expand")).to_have_text(
        ["Show 20 ↓", "Show 20 ↑", "Show all"]
    )

    # Keyboard-drive expansion via Tab: "Show 20 ↓" (Pierre's `up` = grow downward from
    # the upper hunk) leaves 21 lines, Tab onto "Show 20 ↑" (Pierre's `down` = grow
    # upward from the lower hunk) drops to 1 line and switches to "Show all" alone
    # (handing focus to "Show all" rather than dropping to body), and Enter on "Show all"
    # closes the separator and focuses line 33.
    expand_down = seps.nth(1).locator('[data-lf-expand="up"]')
    tab_onto(expand_down)
    page.keyboard.press("Enter")
    expect(
        app_file.locator('[data-lf-datum=\'["app.py","both",25,25]\']')
    ).to_be_visible()
    expect(seps.nth(1).locator(".lf-diff-separator-count")).to_have_text(
        "21 unmodified lines"
    )
    expand_up = seps.nth(1).locator('[data-lf-expand="down"]')
    tab_onto(expand_up)
    page.keyboard.press("Enter")
    expect(seps.nth(1).locator(".lf-diff-separator-count")).to_have_text(
        "1 unmodified line"
    )
    expect(seps.nth(1).locator(".lf-diff-expand")).to_have_text(["Show all"])
    expect(seps.nth(1).locator('[data-lf-expand="both"]')).to_be_focused()
    page.keyboard.press("Enter")
    expect(seps).to_have_count(1)
    expect(
        app_file.locator('[data-lf-datum=\'["app.py","both",33,33]\']')
    ).to_be_visible()
    expect(
        app_file.locator('[data-lf-datum=\'["app.py","both",33,33]\']')
    ).to_be_focused()

    # `]` steps only across original hunk heads (6 and 54), not expanded lines.
    tab_onto(app_file.locator("summary"))
    page.keyboard.press("]")
    expect(
        app_file.locator('[data-lf-datum=\'["app.py","both",6,6]\']')
    ).to_be_focused()
    page.keyboard.press("]")
    expect(
        app_file.locator('[data-lf-datum=\'["app.py","both",54,54]\']')
    ).to_be_focused()

    # Comment on an expanded line and verify reload restores expansion + inline thread.
    line_25 = app_file.locator('[data-lf-datum=\'["app.py","both",25,25]\']')
    line_25.hover()
    app_file.locator(
        '.lf-diff-line-comment[data-lf-line=\'["app.py","both",25,25]\']'
    ).click()
    expect(page.locator(".lf-composer")).to_be_visible()
    write(page.locator(".lf-composer leaf-text"), "Note on expanded line 25")
    with sending(page, "expanded line comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(
        app_file.locator('[data-lf-thread-datum=\'["app.py","both",25,25]\']')
    ).to_contain_text("Note on expanded line 25")

    page.reload()
    wait_until_ready(page)
    expect(
        page.locator('#patch [data-lf-datum=\'["app.py","both",25,25]\']')
    ).to_be_visible()
    expect(
        page.locator('#patch [data-lf-thread-datum=\'["app.py","both",25,25]\']')
    ).to_contain_text("Note on expanded line 25")

    # Fresh tab (no saved expansion): the thread on line 25 auto-expands its gap and
    # seats inline, while the unthreaded leading gap stays collapsed until lfRevealDatum.
    fresh = open_page(browser, url)
    expect(
        fresh.locator('#patch [data-lf-datum=\'["app.py","both",25,25]\']')
    ).to_be_visible()
    seat = fresh.locator('#patch [data-lf-thread-datum=\'["app.py","both",25,25]\']')
    expect(seat).to_contain_text("Note on expanded line 25")
    expect(
        fresh.locator('#patch [data-lf-datum=\'["app.py","both",2,2]\']')
    ).to_have_count(0)
    # Resolving that thread remotely while the user is typing in its reply box keeps the
    # auto-expanded line, its inline seat, and the focused reply editor intact.
    reply = seat.locator("leaf-text").first
    reply.click()
    write(reply, "Still typing on line 25")
    thread_id = seat.locator(".lf-page-thread").first.get_attribute("data-lf-thread")
    assert thread_id
    append_carried_log_record(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "parent": thread_id},
    )
    told(fresh)
    expect(
        fresh.locator('#patch [data-lf-datum=\'["app.py","both",25,25]\']')
    ).to_be_visible()
    expect(seat).to_be_visible()
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", "Still typing on line 25")
    revealed = fresh.evaluate("""async () => {
      const d = document.querySelector('#patch');
      await d.lfRevealDatum('["app.py","both",2,2]');
      return Boolean(d.lfDataDatum('["app.py","both",2,2]')?.matches?.('[data-line]'));
    }""")
    assert revealed is True
    expect(
        fresh.locator('#patch [data-lf-datum=\'["app.py","both",2,2]\']')
    ).to_be_visible()


def test_keyboard_fold_turns_its_chevron_without_a_transition(browser, serve):
    """Toggling a diff file fold from the keyboard skips the chevron's `::before`
    rotation transition (packages/diff/styles/disclosure.css), while a pointer click
    still transitions it."""
    page = open_page(browser, serve(FIRST_PAINT_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    page.wait_for_function(
        "() => document.querySelector('lf-diff.lf-rendered') !== null"
    )
    page.evaluate("""() => {
      window.__lfFoldTransitions = [];
      const root = document.querySelector('lf-diff');
      root.addEventListener('transitionrun', (event) => {
        if (event.pseudoElement === '::before')
          window.__lfFoldTransitions.push(event.propertyName);
      }, { capture: true });
    }""")
    summary = page.locator("lf-diff .lf-diff-fold > summary").first
    summary.focus()
    # Enter keyboard focus modality so [data-lf-control-focus-visible] marks the fold.
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")
    expect(summary).to_be_focused()
    page.keyboard.press("Enter")
    page.evaluate(
        "() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))"
    )
    assert page.evaluate("() => window.__lfFoldTransitions") == []
    # Pointer click after leaving keyboard focus transitions the chevron.
    page.locator("h1").click()
    summary.click()
    page.wait_for_function("() => window.__lfFoldTransitions.includes('rotate')")


def test_clicking_a_diff_line_keeps_diff_keys_and_tab_order(browser, serve):
    """Clicking a code line in a diff whose lines do not overflow focuses its file
    entry without painting a focus ring, so `]`, `[`, `}`, `{`, and `/` keep working
    from that file while sequential Tab order into the shadow tree stays intact."""
    two_files = (
        "diff --git a/alpha.py b/alpha.py\n"
        "--- a/alpha.py\n"
        "+++ b/alpha.py\n"
        "@@ -1,2 +1,2 @@\n"
        " a = 1\n"
        "-b = 2\n"
        "+b = 3\n"
        "diff --git a/beta.py b/beta.py\n"
        "--- a/beta.py\n"
        "+++ b/beta.py\n"
        "@@ -1,2 +1,2 @@\n"
        " x = 1\n"
        "-y = 2\n"
        "+y = 3\n"
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Two files",
                f'<h1>Two files</h1><button id="before">Before</button>'
                f'<lf-diff id="patch"><pre>{two_files}</pre></lf-diff>',
            ),
            packages=("diff",),
        ),
    )
    page.wait_for_function(
        "() => document.querySelector('#patch.lf-rendered') !== null"
    )
    alpha_file = page.locator('#patch .lf-diff-file[data-lf-path="alpha.py"]')
    beta_file = page.locator('#patch .lf-diff-file[data-lf-path="beta.py"]')
    # Narrow lines do not overflow horizontally, so the scrollport lends no Tab stop.
    assert (
        alpha_file.locator("code.lf-text-scroller").evaluate(
            "el => el.scrollWidth <= el.clientWidth && !el.hasAttribute('tabindex')"
        )
        is True
    )
    alpha_file.locator("div[data-lf-line]").first.click()
    expect(alpha_file).to_be_focused()
    expect(alpha_file).not_to_have_attribute("data-lf-focus-visible", "")
    page.keyboard.press("}")
    expect(beta_file.locator("summary")).to_be_focused()
    beta_file.locator("div[data-lf-line]").first.click()
    expect(beta_file).to_be_focused()
    page.keyboard.press("]")
    expect(beta_file.locator("[data-lf-hunk-head]").first).to_be_focused()
    beta_file.locator("div[data-lf-line]").first.click()
    page.keyboard.press("[")
    expect(alpha_file.locator("[data-lf-hunk-head]").first).to_be_focused()
    beta_file.locator("div[data-lf-line]").first.click()
    page.keyboard.press("{")
    expect(alpha_file.locator("summary")).to_be_focused()
    alpha_file.locator("div[data-lf-line]").first.click()
    page.keyboard.press("/")
    expect(page.locator("#patch .lf-search-input")).to_be_focused()
    # Dragging across a diff line still selects its text.
    ends = page.evaluate("""() => {
      const root = document.querySelector('#patch');
      const line = root.querySelector('[data-lf-path="alpha.py"] div[data-lf-line]');
      const range = document.createRange();
      range.selectNodeContents(line);
      const box = range.getBoundingClientRect();
      return [[box.left, box.top + box.height / 2], [box.right, box.top + box.height / 2]];
    }""")
    select(page, *ends)
    assert "a = 1" in page.evaluate("() => getSelection().toString()")
    # Sequential Tab from before the diff still enters its shadow controls.
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    expect(page.locator("#patch .lf-search-input")).to_be_focused()
