"""Diffs: comments, filtering and refreshes that keep the reader's inspection, file rows
and their paths, the pinned file header, hunk landing, print, and a file compared
with its committed text."""

import difflib
import json
import re

import pytest
from in_page import anchors, diff_holds, widget_trips
from interact_support import WIDGET_FIXTURES
from playwright.sync_api import expect
from render_cases_interaction import live_url, panel_comment
from render_cases_layout import MARK
from render_cases_navigation import line_key
from render_cases_widgets import (
    DIFF_CLIPPING,
    DIFF_PRESS,
    DIFF_ROW_FILL,
    DIFF_ROW_PLACEMENT,
    LONG_LINE_DIFF_PAGE,
    MANIFEST_DIFF_PAGE,
    MULTI_HUNK_PATCH,
    PANE_DIFF_PAGE,
    diff_landing,
)
from render_harness import (
    consume_browser_errors,
    displayed,
    expect_panel_says,
    hold_routes,
    holding,
    leaf_page,
    open_page,
    page_declarations,
    panel_says,
    press_visible,
    refuse,
    resized,
    root_overflow,
    said,
    scroll_settled,
    select,
    selection_field,
    sending,
    told,
    word_point,
    write,
)

from browser.threads import append_agent_reply, open_panel_thread
from browser.widgets import (
    _bound_diff,
    expect_walk_says,
    hear_walks,
    walks_said,
)
from leaf.log import event_log as events_model
from leaf.pages.render_check.readings import undeclared_attributes
from leaf.records import page_data as page_data_model
from leaf.source.file_bindings import bind_file
from leaf.source.render_probes import one_frame, rendered, wait_until_ready
from leaf_dev.browser import text_field
from leaf_dev.example_data import patch_manifest

pytestmark = pytest.mark.shifts_unsurveyed


def fold_settled(summary):
    """Wait until the file `summary` heads has finished closing (disclosure.css)."""
    summary.evaluate(
        "node => Promise.all(node.getRootNode().getAnimations()"
        ".filter(animation => animation.effect.target === node.parentElement"
        " && animation.effect.pseudoElement === '::details-content')"
        ".map(animation => animation.finished.catch(() => {})))"
    )


LONG_DIFF_PATH = "src/deeply/nested/module/file.rs"


LONG_DIFF_PATCH = (
    f"diff --git a/{LONG_DIFF_PATH} b/{LONG_DIFF_PATH}\n"
    f"--- a/{LONG_DIFF_PATH}\n+++ b/{LONG_DIFF_PATH}\n"
    "@@ -1 +1,81 @@\n fn main() {\n"
    + "".join(f"+    let value_{i} = {i};\n" for i in range(80))
)


def long_diff(id):
    return f'<lf-diff id="{id}"><pre>{LONG_DIFF_PATCH}</pre></lf-diff>'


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
    page.wait_for_function("() => document.querySelector('lf-diff[data-lf-rendered]')")
    sides = page.evaluate("""() => [
      ...document.querySelector('#rewrite').querySelectorAll('[data-lf-datum]'),
    ].map(row => row.dataset.lfDatumLabel.split(" · ")[1])
      .filter(line => line !== "file")""")
    assert sides == [f"old line {n}" for n in range(1, 5)] + [
        f"new line {n}" for n in range(1, 20)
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
    # A hunk below the first line draws a separator, and four-digit line numbers widen
    # the gutter.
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
    + '<lf-diff id="prose" overflow="wrap"><pre>'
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
    + '</pre></lf-diff><lf-diff id="relative-font" overflow="wrap" style="--lf-code-size:1em"><pre>'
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
    with hold_routes(page, "**/widgets/lf-diff.js") as boot:
        with page.expect_request("**/widgets/lf-diff.js"):
            page.goto(serve(FIRST_PAINT_PAGE), wait_until="commit")
        displayed(page)
        assert boot, "the diff widget module was not held"
        # First paint can precede later patches; measure their complete authored input.
        page.wait_for_function("document.readyState !== 'loading'")
        sources = page.locator("lf-diff pre")
        expect(sources).to_have_count(6)
        for source in sources.all():
            expect(source).to_be_visible()
            expect(source).to_contain_text("diff --git")
        expect(page.locator("#single lf-diff-note")).to_be_visible()
        note_width = page.locator("#single lf-diff-note").evaluate(
            "note => note.getBoundingClientRect().width"
        )
    wait_until_ready(page)
    page.wait_for_function(
        "() => [...document.querySelectorAll('lf-diff')].every(d => d.matches('[data-lf-rendered]'))"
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
    # A file in file view arrives open, and still collapses when the reader toggles it.
    file_view = page.locator("#file-view details.lf-diff-fold").first
    expect(file_view).to_have_attribute("open", "")
    file_view.locator(":scope > summary").click()
    rendered(page)
    expect(file_view).not_to_have_attribute("open", "")


def test_diff_scrolls_long_lines_unless_told_to_wrap(browser, serve):
    """On screen, a code file's long lines stay intact and scroll sideways by default at
    every width, and print wraps them with hanging indent. `overflow="wrap"` wraps long
    lines inside the diff at every width, with continuation rows hanging two characters
    past the line's own indent, and end at the last of them. At 34rem and narrower, diffs drop the hover-opener
    reserve and omit the hover `+` badge so it stays clear of the line numbers."""
    # Longer than Pierre's tokenize limit of 1000 characters, where it cuts a line.
    line = "    " + "A changed line should stay within the reader's width. " * 20

    def patch(path):
        return (
            f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
            f"@@ -1 +1 @@\n-old\n+{line}\n"
        )

    page = open_page(
        browser,
        serve(
            leaf_page(
                "Diff wrapping",
                "".join(
                    f'<lf-diff id="{name}"{attribute}><pre>{patch(path)}</pre></lf-diff>'
                    for name, path, attribute in (
                        ("code", "src/app.py", ""),
                        ("wrap", "src/app.py", ' overflow="wrap"'),
                    )
                ),
            )
        ),
    )
    resized(page, 800, 900)
    page.wait_for_function(
        "() => document.querySelectorAll('lf-diff[data-lf-rendered]').length === 2"
    )
    added = page.evaluate("""() => [...document.querySelectorAll('lf-diff')].map(
      diff => diff.querySelector('[data-line][data-line-type="change-addition"]')
        .textContent)""")
    assert added == [line] * 2, [len(text) for text in added]
    modes = page.evaluate("""() => Object.fromEntries(
      [...document.querySelectorAll('lf-diff')].map(diff => {
        const code = diff.querySelector('code[data-code]');
        return [diff.id, code.scrollWidth > code.clientWidth + 1];
      })
    )""")
    assert modes == {"code": True, "wrap": False}, modes
    # Only rows that scroll keep room under the last one for a scrollbar.
    room = page.evaluate("""() => Object.fromEntries(
      [...document.querySelectorAll('lf-diff')].map(diff => {
        const code = diff.querySelector('code[data-code]');
        const rows = code.querySelector('.lf-diff-rows');
        return [diff.id, Math.round(
          code.getBoundingClientRect().bottom - rows.getBoundingClientRect().bottom)];
      })
    )""")
    assert room["code"] >= 8 and room["wrap"] == 0, room
    hanging_rows = """(line) => {
      const range = document.createRange();
      range.selectNodeContents(line);
      const starts = new Map();
      for (const r of range.getClientRects()) {
        if (!r.width || !r.height) continue;
        const top = Math.round(r.top);
        starts.set(top, Math.min(starts.get(top) ?? Infinity, r.left));
      }
      const glyph = document.createRange();
      const text = document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode();
      glyph.setStart(text, 0);
      glyph.setEnd(text, 1);
      const ch = glyph.getBoundingClientRect().width;
      const lefts = [...starts].sort(([a], [b]) => a - b).map(([, left]) => left);
      return lefts.map((left) => Math.round((left - lefts[0]) / ch));
    }"""
    # The line's four leading spaces are text, so its first row starts at the code's
    # edge, and the rows after it six characters in.
    rows = page.locator('#wrap [data-line][data-line-type="change-addition"]').evaluate(
        hanging_rows
    )
    assert rows[0] == 0 and len(rows) > 1, rows
    assert set(rows[1:]) == {6}, rows
    for medium, diff_id in (("screen", "wrap"), ("print", "code"), ("print", "wrap")):
        page.emulate_media(media=medium)
        if medium == "print" and diff_id == "code":
            print_rows = page.locator(
                '#code [data-line][data-line-type="change-addition"]'
            ).evaluate(hanging_rows)
            assert print_rows[0] == 0 and len(print_rows) > 1, print_rows
            assert set(print_rows[1:]) == {6}, print_rows
        alignment = page.locator(f"#{diff_id} .lf-diff-line-comment").evaluate_all(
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
        assert max(row["height"] for row in alignment) > 38, (
            medium,
            diff_id,
            alignment,
        )
        assert all(
            row["top"] < 1 and row["gap"] >= 2 and row["hit"] == row["height"]
            for row in alignment
        ), (medium, diff_id, alignment)
    page.emulate_media(media="screen")
    code_line = page.locator(
        "lf-diff#code [data-lf-datum-label='src/app.py · new line 1']"
    )
    code_line.hover()
    page.locator("lf-diff#code .lf-diff-line-comment").last.click()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    opener = page.locator("lf-diff#code .lf-diff-line-comment").first
    wide_gutter = opener.bounding_box()["width"]
    assert opener.evaluate("el => getComputedStyle(el, '::before').content") != "none"
    resized(page, 390, 844)
    narrow = page.evaluate(
        """() => Object.fromEntries(
          [...document.querySelectorAll('lf-diff')].map(diff => {
            const code = diff.querySelector('code[data-code]');
            return [diff.id, code.scrollWidth > code.clientWidth + 1];
          })
        )"""
    )
    assert narrow == {"code": True, "wrap": False}, narrow
    assert opener.bounding_box()["width"] < wide_gutter
    assert opener.evaluate("el => getComputedStyle(el, '::before').content") == "none"
    page.emulate_media(media="print")
    assert page.locator("lf-diff#code code[data-code]").evaluate(
        "el => el.scrollWidth <= el.clientWidth + 1"
    )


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
    page rule, an inline style or `overflow: hidden` each start `--lf-top` again, where
    each pinned the header the root's slot below the box's top. The root keeps its slot
    though a page rule makes it scroll, and a page's sticky box keeps the slot it met
    though another rule makes it scroll, so both still stop at the slot's foot. No
    chrome stands at the window's head, so the root's slot is the top safe-area inset,
    which the page stands in for here as a notched phone would give it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Scrolling boxes",
                f'<h1>Scrolling boxes</h1><div id="box" class="lf-scroll">{long_diff("in-box")}</div>'
                '<div id="inline" data-bound="start" style="max-height: 320px; overflow: auto">'
                f"{long_diff('in-inline')}</div>"
                '<div id="hidden" class="lf-scroll" style="max-height: 320px; overflow: hidden">'
                f"{long_diff('in-hidden')}</div>"
                '<div id="panel" class="tall"><p>Panel.</p></div>'
                + ("<p>Filler.</p>" * 60),
                head="<style>:root:root { --lf-safe-top: 40px; }"
                "html { overflow-y: scroll; }"
                "#box, .tall { max-height: 320px; overflow: auto; }"
                "#panel { position: sticky; top: var(--lf-top); }</style>",
            )
        ),
    )
    resized(page, 1600, 1000)
    page.wait_for_function(
        "() => document.querySelectorAll('lf-diff[data-lf-rendered]').length === 3"
    )
    read = page.evaluate(
        f"""async () => {{
        const pinned = {PINNED_IN_BOX};
        return {{
            box: await pinned('box'),
            inline: await pinned('inline'),
            hidden: await pinned('hidden'),
            panel: getComputedStyle(document.querySelector('#panel')).top,
            root: getComputedStyle(document.documentElement).getPropertyValue('--lf-top'),
        }};
    }}"""
    )
    for box in ("box", "inline", "hidden"):
        assert read[box]["scrolled"] == 400, read
    for box in ("box", "hidden"):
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
        "() => document.querySelectorAll('lf-diff[data-lf-rendered]').length === 2"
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
    anchored_comment_box = page.locator(
        'lf-diff .lf-anchored-comment-box[data-lf-presentation="inline"] .lf-anchored-comment-box-draft'
    )
    expect(anchored_comment_box).to_have_count(1)
    field = anchored_comment_box.locator("leaf-text")
    expect(field).to_be_focused()
    expect(field).to_be_in_viewport()


def test_a_diff_gutter_numbers_each_file_in_its_own_column(browser, serve):
    """Two-sided files keep separate old and new columns so drifting hunks stay in order
    (15, 16, 15, 17). One-sided files collapse the blank column while keeping the sign,
    code start, docked note, and `+` control clear; hydrated `-U0` inserts keep two
    columns across expansion, and live `before`/`after` edits switch `1 ↔ 2`."""
    added_body = "".join(f"+x_{n} = {n}\n" for n in range(1, 13))
    deleted_body = "".join(f"-old_{n} = {n}\n" for n in range(1, 13))
    patch = (
        "diff --git a/notes.txt b/notes.txt\n--- a/notes.txt\n+++ b/notes.txt\n"
        "@@ -1,4 +1,6 @@\n line 1\n line 2\n+added a\n+added b\n line 3\n line 4\n"
        "@@ -13,5 +15,5 @@ line 12\n line 13\n line 14\n-line 15\n+line 15 changed\n"
        " line 16\n line 17\n"
        "diff --git a/added.py b/added.py\nnew file mode 100644\n"
        "--- /dev/null\n+++ b/added.py\n@@ -0,0 +1,12 @@\n"
        + added_body
        + "diff --git a/deleted.py b/deleted.py\ndeleted file mode 100644\n"
        "--- a/deleted.py\n+++ /dev/null\n@@ -1,12 +0,0 @@\n" + deleted_body
    )
    hydrated_patch = (
        "diff --git a/insert.py b/insert.py\n--- a/insert.py\n+++ b/insert.py\n"
        "@@ -2,0 +3,2 @@\n+ins_1 = 1\n+ins_2 = 2\n"
    )
    url = serve(
        leaf_page(
            "Gutter",
            f'<h1>Gutter</h1><lf-diff id="patch"><pre>{patch}</pre>'
            '<lf-diff-note id="added-note" file="added.py" side="new" at="1">'
            "Explains the added line.</lf-diff-note></lf-diff>"
            '<lf-diff id="hydrated" source="hydrated-manifest"></lf-diff>'
            '<lf-diff id="cmp" before="cmp-before" after="cmp-after"></lf-diff>',
        )
    )
    manifest = {
        "files": [
            {
                "path": "insert.py",
                "patch": hydrated_patch,
                "before": "l1\nl2\nl3\nl4\nl5\n",
            }
        ]
    }
    page_data_model.cmd_data_set(serve.page_dir, "hydrated-manifest", manifest)
    page_data_model.cmd_data_set(serve.page_dir, "cmp-before", "")
    page_data_model.cmd_data_set(serve.page_dir, "cmp-after", "a\nb\n")

    page = open_page(browser, url)
    page.wait_for_function(
        "() => document.querySelectorAll('lf-diff[data-lf-rendered]').length === 3"
    )

    reading = page.evaluate("""() => {
      const inspect = (sel) => {
        const file = document.querySelector(sel);
        const rows = file.querySelector('.lf-diff-rows');
        const buttons = [...file.querySelectorAll('.lf-diff-line-comment')];
        const range = document.createRange();
        const addBtn = buttons.find(b => b.nextElementSibling?.dataset.lineType === 'change-addition') ?? buttons[0];
        const addRow = addBtn.parentElement.getBoundingClientRect();
        const addSource = addBtn.nextElementSibling;
        const inkRight = Math.max(...[...addBtn.children]
          .filter(c => c.textContent)
          .map(c => (range.selectNodeContents(c), range.getBoundingClientRect().right)));
        const glyph = document.createTreeWalker(addSource, NodeFilter.SHOW_TEXT).nextNode();
        range.setStart(glyph, 0);
        range.setEnd(glyph, 1);
        const glyphRect = range.getBoundingClientRect();
        const last = buttons.at(-1);
        const plus = getComputedStyle(last, '::before');
        const lastBox = last.getBoundingClientRect();
        range.selectNodeContents([...last.children].find(c => c.textContent));
        const plusGap = range.getBoundingClientRect().left
          - (lastBox.left + parseFloat(plus.left) + parseFloat(plus.width));
        return {
          ch: glyphRect.width,
          glyphLeft: glyphRect.left,
          cells: buttons.map(b => [...b.children].map(c => c.textContent)),
          texts: buttons.map(b => b.textContent),
          edges: buttons.map(b => [...b.children].map(c => c.getBoundingClientRect().right)),
          gutterWidth: buttons[0].getBoundingClientRect().width,
          codeAt: parseFloat(getComputedStyle(rows).getPropertyValue('--lf-diff-code-at')),
          signGap: addRow.left + parseFloat(getComputedStyle(addSource, '::before').left) - inkRight,
          rowLeft: addRow.left,
          plusGap,
        };
      };
      return {
        notes: inspect('#patch .lf-diff-file[data-lf-path="notes.txt"]'),
        added: inspect('#patch .lf-diff-file[data-lf-path="added.py"]'),
        deleted: inspect('#patch .lf-diff-file[data-lf-path="deleted.py"]'),
        hydrated: inspect('#hydrated .lf-diff-file'),
        noteCardLeft: parseFloat(getComputedStyle(document.querySelector('#added-note'), '::after').left),
      };
    }""")

    notes, added, deleted = reading["notes"], reading["added"], reading["deleted"]
    assert notes["cells"] == [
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
    ], notes["cells"]
    # The two columns line up from row to row: each cell's right edge is the same.
    assert all(edge == notes["edges"][0] for edge in notes["edges"]), notes["edges"]

    expected_single = [[str(n)] for n in range(1, 13)]
    assert added["cells"] == expected_single, added["cells"]
    assert added["texts"] == [str(n) for n in range(1, 13)], added["texts"]
    assert deleted["cells"] == expected_single, deleted["cells"]
    assert all(
        edge[0] == pytest.approx(added["edges"][0][0], abs=0.5)
        for edge in added["edges"]
    ), added["edges"]
    saved = 3 * added["ch"]
    assert notes["gutterWidth"] - added["gutterWidth"] == pytest.approx(
        saved, abs=1.0
    ), (added, notes)
    assert notes["codeAt"] - added["codeAt"] == pytest.approx(saved, abs=1.0), (
        added,
        notes,
    )
    assert deleted["gutterWidth"] == pytest.approx(added["gutterWidth"], abs=0.5), (
        deleted,
        added,
    )
    assert added["signGap"] == pytest.approx(notes["signGap"], abs=0.5), (added, notes)
    assert added["glyphLeft"] == pytest.approx(
        added["rowLeft"] + added["codeAt"], abs=0.5
    ), added
    assert reading["noteCardLeft"] == pytest.approx(added["codeAt"], abs=0.5), (
        reading["noteCardLeft"],
        added["codeAt"],
    )
    assert added["plusGap"] > 2, added["plusGap"]

    # Hydrated `-U0` insert-only patch keeps two columns so expanding never widens the gutter.
    assert reading["hydrated"]["cells"] == [["", "3"], ["", "4"]], reading["hydrated"]
    page.locator('#hydrated [data-lf-expand="both"]').first.click()
    expect(page.locator("#hydrated .lf-diff-line-comment")).to_have_count(4)
    hydrated_after = page.evaluate("""() => {
      const btn = document.querySelector('#hydrated .lf-diff-line-comment');
      return { width: btn.getBoundingClientRect().width, cols: btn.children.length };
    }""")
    assert hydrated_after["cols"] == 2 and hydrated_after["width"] == pytest.approx(
        reading["hydrated"]["gutterWidth"], abs=0.5
    ), (reading["hydrated"], hydrated_after)

    # Live `before`/`after` edits switch the reused rows between 1 and 2 columns.
    cmp_buttons = page.locator("#cmp .lf-diff-line-comment")
    cmp_cells = "buttons => buttons.map(b => [...b.children].map(c => c.textContent))"
    assert cmp_buttons.evaluate_all(cmp_cells) == [["1"], ["2"]]
    page_data_model.cmd_data_set(serve.page_dir, "cmp-before", "zero\n")
    told(page)
    rendered(page)
    expect(cmp_buttons).to_have_count(3)
    assert cmp_buttons.evaluate_all(cmp_cells) == [["1", ""], ["", "1"], ["", "2"]]
    page_data_model.cmd_data_set(serve.page_dir, "cmp-before", "")
    told(page)
    rendered(page)
    expect(cmp_buttons).to_have_count(2)
    assert cmp_buttons.evaluate_all(cmp_cells) == [["1"], ["2"]]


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
    line = page.locator("lf-diff [data-lf-datum-label='app.py · new line 1']")
    expect(file.locator(".lf-diff-file-comment")).to_have_count(1)
    expect(line).to_have_count(1)
    expect(page.locator("lf-diff .lf-diff-line-comment")).to_have_count(2)
    file.locator(".lf-diff-file-comment").click()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    write(page.locator(".lf-anchored-comment-box-draft leaf-text"), "File note")
    with sending(page, "inline file comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    line.hover()
    press = page.locator("lf-diff .lf-diff-line-comment").last
    press.click()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    # The line's draft wears its 1.5px pending brackets inside the line's edges, and the
    # press's + stands clear of that band.
    expect(line).to_have_attribute("data-lf-mark", re.compile(r"\bpending\b"))
    band = line.evaluate(MARK)
    assert (
        band
        and band["width"] in (1, 1.5)
        and band["brackets"]
        and band["offset"] + band["width"] <= 0
    ), band
    plus = press.evaluate(
        """press => {
          const s = getComputedStyle(press, '::before');
          return [s.left, s.top, s.bottom].map(parseFloat);
        }"""
    )
    assert min(plus) >= -band["offset"], (plus, band)
    write(page.locator(".lf-anchored-comment-box-draft leaf-text"), "Line note")
    with sending(page, "inline line comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    comments = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert [event["anchor"] for event in comments] == [
        {"element": "patch", "datum": '["app.py","file"]'},
        {"element": "patch", "datum": line_key("app.py", "new", "new")},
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


def test_clearing_a_filter_that_hid_a_step_s_file_says_no_place_again(browser, serve):
    """A filter that hides the file a step reached takes the step's walk stop with it,
    so clearing the filter draws the file again without the panel saying the step's
    place again: the user has gone on to the filter and made no step there."""
    url = serve(MANIFEST_DIFF_PAGE)
    patch = "".join(
        f"diff --git a/src/file-{index}.py b/src/file-{index}.py\n"
        f"--- a/src/file-{index}.py\n+++ b/src/file-{index}.py\n"
        "@@ -1 +1 @@\n-old\n+new\n"
        for index in range(30)
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch_manifest(patch))
    page = open_page(browser, url)
    diff = page.locator("#patch")
    shown = diff.locator(".lf-diff-file:not([hidden])")
    expect(shown).to_have_count(30)
    diff.evaluate("node => { node.tabIndex = -1; node.focus(); }")
    page.keyboard.press("}")
    page.keyboard.press("}")
    expect_panel_says(page, "File 2 of 30")
    diff.locator(".lf-diff-search input").focus()
    page.keyboard.type("file-2.py")
    expect(shown).to_have_count(1)
    expect_panel_says(page, "File 2 of 30", says=False)
    page.keyboard.press("Escape")
    expect(shown).to_have_count(30)
    rendered(page)
    assert "File 2 of 30" not in panel_says(page), (
        "clearing the filter said the place of a step the user had left"
    )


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
    row = page.locator("lf-diff [data-lf-datum-label='app/handlers.py · new line 81']")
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
              top: diff.querySelector(`[data-lf-datum-label='app/handlers.py · new line 81']`)
                .getBoundingClientRect().top};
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
                f"lf-diff [data-lf-datum-label='app/handlers.py · old line {line} · new line {line}']"
            )
        ).to_be_focused()
    reading = """() => {
      const diff = document.querySelector('lf-diff');
      const row = diff.querySelector(`[data-lf-datum-label='app/handlers.py · new line 81']`);
      return {scroll: scrollY, sideways: row.closest('code').scrollLeft,
              focus: document.activeElement?.dataset.lfDatum};
    }"""
    page.locator(
        "lf-diff [data-lf-datum-label='app/handlers.py · new line 81']"
    ).evaluate("row => { row.closest('code').scrollLeft = 200; }")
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
    row = page.locator(f"{diff} [data-lf-datum-label='app/handlers.py · new line 41']")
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
    # number in its side's cell is the one the line is labelled by (the new number for a
    # context line).
    gutters = page.locator(f"{diff} .lf-diff-line").evaluate_all(
        """rows => rows.map(row => {
      const comments = row.querySelectorAll('.lf-diff-line-comment');
      const line = comments[0]?.nextElementSibling;
      const said = line?.dataset.lfDatumLabel ?? '';
      const [old, now] = [...(comments[0]?.children ?? [])].map(cell => cell.textContent);
      return {
        datum: line?.dataset.lfDatum,
        commentCount: comments.length,
        label: said.includes('new line') ? now : old,
        expected: said.split(' ').at(-1),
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
            '<h1>Changes</h1><lf-file-editor id="notes-file" source="notes">'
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
      .map(row => row.dataset.lfDatumLabel.replace("notes.md · ", ""))
      .filter(line => line !== "file")""")
    assert sides == [
        "old line 3 · new line 3",
        "old line 4 · new line 4",
        "old line 5 · new line 5",
        "old line 6",
        "new line 6",
        "old line 7 · new line 7",
        "old line 8 · new line 8",
        "old line 9 · new line 9",
    ]
    expect(diff.locator(".lf-diff-separator-count")).to_have_text(
        ["2 unmodified lines", "3 unmodified lines"]
    )
    diff.locator(".lf-diff-expand").first.click()
    expect(diff.locator(".lf-diff-line")).to_have_count(10)
    expect(
        diff.locator("[data-lf-datum-label='notes.md · old line 1 · new line 1']")
    ).to_contain_text("Line 1")
    assert file.read_text() == edited


def test_a_diff_whose_text_cannot_be_read_shows_no_rows_as_current_and_draws_as_itself_once_it_returns(
    browser, serve
):
    """A diff whose current text its producer can't hand over draws none of the rows it
    drew as current, and the page says why once, in its field rather than in the diff.
    Once the text returns the diff draws it again, rendered, its file header a row
    rather than the loading face."""
    url = serve(
        leaf_page(
            "Changes",
            '<h1>Changes</h1><lf-note-source id="notes"></lf-note-source>'
            '<lf-diff id="changes" before="committed" for="notes"></lf-diff>',
        ),
        layer_registry={
            "lf-note-source": {
                "description": "A text the test can make unreadable and mend.",
                "attributes": {"properties": {}, "required": ["id"]},
                "content": "empty",
                "outputs": {"text": {"contract": "text-document"}},
            }
        },
        layer_widgets={
            "lf-note-source.js": (WIDGET_FIXTURES / "breakable-note.js").read_text()
        },
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "committed", {"name": "notes.md", "text": "one\n"}
    )
    page = open_page(browser, live_url(url))
    diff = page.locator("#changes")
    expect(diff).to_have_attribute("data-lf-rendered", "")
    expect(diff.locator(".lf-diff-line", has_text="two")).to_be_visible()
    face = diff.locator(".lf-diff-head").evaluate(
        "head => getComputedStyle(head).display"
    )

    said = page.locator(".lf-fp-field leaf-text[data-lf-says='error']")
    page.locator("#notes .break").click()
    expect(diff).to_have_attribute("data-lf-failed", "")
    expect(diff.locator(".lf-diff-line", has_text="two")).to_have_count(0)
    expect(diff.locator(".lf-error")).to_have_count(0)
    expect(said).to_contain_text("cannot be copied")
    consume_browser_errors(page, "cannot be copied")

    page.locator("#notes .mend").click()
    expect(diff).to_have_attribute("data-lf-rendered", "")
    expect(said).to_have_count(0)
    expect(diff.locator(".lf-diff-line", has_text="two")).to_be_visible()
    assert (
        diff.locator(".lf-diff-head").evaluate("head => getComputedStyle(head).display")
        == face
    )


def test_a_closed_diff_file_reads_current_evidence_across_source_forms(browser, serve):
    """File disclosure keeps its owner and loads the current patch in either form: the
    evidence goes from a raw patch to a manifest while the file is closed, then back.
    The closed file keeps none of its earlier rows, so they draw afresh as it opens."""
    url = serve(LONG_LINE_DIFF_PAGE)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", MULTI_HUNK_PATCH)
    page = open_page(browser, url)
    summary = page.locator("lf-diff summary").first
    row = page.locator("lf-diff [data-lf-datum-label='app/handlers.py · new line 2']")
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


# Each frame, where the diff's files and lines stand and whether any file's rows are in plain
# ink, kept where either differs from the frame before.
FRAMES = """() => {
  window.frames = [];
  const read = () => JSON.stringify([
    [...document.querySelectorAll('.lf-diff-file, .lf-diff-line, [data-line]')].map((node) => {
      const { top, height } = node.getBoundingClientRect();
      return [top, height];
    }),
    [...document.querySelectorAll('.lf-diff-rows')].some(
      (rows) => !rows.querySelector('[data-lf-syn]')),
  ]);
  const frame = () => {
    const now = read();
    if (window.frames.at(-1) !== now) window.frames.push(now);
    requestAnimationFrame(frame);
  };
  frame();
}"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_patch_shows_its_lines_before_their_colours(request, serve, engine):
    """A patch's lines stand in plain ink while its highlighting is still to come, and
    the colours move none of them. A file the user has words selected in, or is pressing on,
    is coloured once they let go, since colouring replaces the words' nodes. A revision's lines
    come coloured, so what the user reads never goes back to plain ink."""

    def patch(value):
        return (
            "diff --git a/notes.md b/notes.md\n--- a/notes.md\n+++ b/notes.md\n"
            "@@ -1 +1 @@\n-# Old **shade**\n+# New **shade**\n"
            "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
            '@@ -1,2 +1,2 @@\n def shade():\n-    return "amber"\n'
            f'+    return "{value}"\n'
        )

    url = serve(
        leaf_page(
            "Colours",
            '<h1 id="t">Colours</h1><lf-diff id="patch" source="review-patch" '
            'overflow="wrap"></lf-diff>',
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch("violet"))
    context = request.getfixturevalue(engine).new_context()
    held = []
    grammars = re.compile(r"/vendor/syntax/(python|markdown)\.js")
    context.route(grammars, lambda route: held.append(route))
    page = open_page(context.browser, url, context=context, upgraded=False)
    files = page.locator("lf-diff .lf-diff-rows")
    expect(files).to_have_count(2)
    holding(page, held, 2, "the grammars")
    tokens = files.locator("[data-lf-syn]")
    expect(tokens).to_have_count(0)
    line = page.locator("lf-diff [data-lf-datum-label='app.py · new line 2']")
    word = word_point(line, "violet")
    page.mouse.dblclick(word["x"], word["y"])
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    assert page.evaluate("getSelection().toString()") == "violet"
    page.evaluate(FRAMES)
    for route in held:
        route.continue_()
    expect(files.nth(0).locator("[data-lf-syn]").first).to_be_visible()
    wait_until_ready(page)
    assert files.nth(1).locator("[data-lf-syn]").count() == 0
    assert page.evaluate("getSelection().toString()") == "violet"
    boxes = {json.dumps(json.loads(one)[0]) for one in page.evaluate("frames")}
    assert len(boxes) == 1, boxes
    # A press collapses the selection and may begin another drag, so the colours wait
    # for its release and then come, though the click leaves a caret in the file.
    shade = word_point(
        page.locator("lf-diff [data-line]").filter(has_text="shade()"), "shade"
    )
    page.mouse.move(shade["x"], shade["y"])
    page.mouse.down()
    rendered(page)
    assert files.nth(1).locator("[data-lf-syn]").count() == 0
    page.mouse.up()
    expect(files.nth(1).locator("[data-lf-syn]").first).to_be_visible()
    assert page.evaluate(
        """() => getSelection().isCollapsed &&
        document.querySelectorAll('lf-diff .lf-diff-rows')[1]
          .contains(getSelection().anchorNode)"""
    )
    rendered(page)

    page.evaluate("frames.length = 0")
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch("green"))
    told(page)
    expect(line).to_contain_text("green")
    rendered(page)
    assert not any(json.loads(one)[1] for one in page.evaluate("frames"))


def test_the_author_s_patch_stands_until_its_lines_are_drawn(browser, serve):
    """A patch written in the page stays readable while the widget gets ready to draw it."""
    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -1 +1 @@\n-old\n+new\n"
    )
    context = browser.new_context()
    held = []
    context.route("**/vendor/pierre-diffs.esm.js", lambda route: held.append(route))
    url = serve(leaf_page("Patch", f'<lf-diff id="patch"><pre>{patch}</pre></lf-diff>'))
    page = open_page(browser, url, context=context, upgraded=False)
    holding(page, held, 1, "the renderer")
    written = page.locator("lf-diff > pre")
    expect(written).to_be_visible()
    expect(written).to_contain_text("+new")
    held[0].continue_()
    expect(page.locator("lf-diff .lf-diff-rows")).to_contain_text("new")
    expect(written).to_have_count(0)


def test_hidden_lines_open_without_dropping_the_words_selected_in_a_plain_file(
    browser, serve
):
    """A selection holds a file's colours back, so lines opened then come in plain ink."""
    before = "".join(f"value_{n} = {n}\n" for n in range(30))
    after = before.replace("value_20 = 20", "value_20 = 21")
    app = "\n".join(
        difflib.unified_diff(
            before.splitlines(), after.splitlines(), "a/app.py", "b/app.py", lineterm=""
        )
    )
    url = serve(
        leaf_page("Hidden", '<lf-diff id="patch" source="review-patch"></lf-diff>')
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        {
            "files": [
                {
                    "path": "app.py",
                    "patch": f"diff --git a/app.py b/app.py\n{app}\n",
                    "before": before,
                }
            ]
        },
    )
    context = browser.new_context()
    held = []
    context.route("**/vendor/syntax/python.js", lambda route: held.append(route))
    page = open_page(browser, url, context=context, upgraded=False)
    holding(page, held, 1, "the grammar")
    rows = page.locator("lf-diff .lf-diff-rows")
    word = word_point(
        rows.locator("[data-line]").filter(has_text="value_20 = 21"), "value_20"
    )
    page.mouse.dblclick(word["x"], word["y"])
    held[0].continue_()
    wait_until_ready(page)
    rows.get_by_role("button", name="Show all").first.press("Enter")
    expect(rows).to_contain_text("value_3 = 3")
    assert page.evaluate("getSelection().toString()") == "value_20"
    assert rows.locator("[data-lf-syn]").count() == 0
    page.evaluate("getSelection().removeAllRanges()")
    expect(rows.locator("[data-lf-syn]").first).to_be_visible()


def test_a_file_whose_colours_never_come_stays_readable(browser, serve):
    """A file in no language Leaf colours, and one whose grammar fails to load, keep
    their lines in plain ink, and the hidden lines of the second still open."""
    before = "".join(f"value_{n} = {n}\n" for n in range(30))
    after = before.replace("value_20 = 20", "value_20 = 21")
    app = "\n".join(
        difflib.unified_diff(
            before.splitlines(), after.splitlines(), "a/app.py", "b/app.py", lineterm=""
        )
    )
    manifest = {
        "files": [
            {
                "path": "LICENSE",
                "patch": "diff --git a/LICENSE b/LICENSE\n--- a/LICENSE\n+++ b/LICENSE\n@@ -1 +1 @@\n-old\n+new\n",
            },
            {
                "path": "app.py",
                "patch": f"diff --git a/app.py b/app.py\n{app}\n",
                "before": before,
            },
        ]
    }
    url = serve(
        leaf_page("Plain", '<lf-diff id="patch" source="review-patch"></lf-diff>')
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", manifest)
    context = browser.new_context()
    context.route("**/vendor/syntax/python.js", refuse)
    page = open_page(browser, url, context=context)
    files = page.locator("lf-diff .lf-diff-rows")
    expect(files.nth(0)).to_contain_text("new")
    expect(files.nth(1)).to_contain_text("value_20 = 21")
    files.nth(1).get_by_role("button", name="Show all").first.click()
    expect(files.nth(1)).to_contain_text("value_3 = 3")
    expect(page.locator("lf-diff .lf-error")).to_have_count(0)
    consume_browser_errors(page, "python.js")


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
    diff_holds.hold_diffs(page)
    heads.first.focus()
    page.keyboard.press("]")
    diff_holds.holds.wait(page, 1)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch("b.py"))
    told(page)
    expect(heads).to_have_count(1)
    diff_holds.release_diffs(page)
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
    expect(
        page.locator("lf-diff [data-lf-datum-label='a.py · new line 1']")
    ).to_have_count(1)
    rendered(page)
    scroll_settled(page)
    assert page.evaluate("() => [scrollY, document.activeElement?.id]") == [0, "t"]


# The file the deep focus stands in, read across the diff's shadow tree.
FOCUSED_FILE = """() => {
    let at = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    return at?.closest('.lf-diff-file')?.dataset.lfPath ?? null;
}"""


def test_a_patch_that_drops_the_file_a_reviewer_walks_hands_them_to_the_next(
    browser, serve
):
    """A reviewer walking hunks with ] stands in a file the agent's next patch drops,
    while other files remain: they land on the next file's head, and ] goes on from
    there."""

    def patch(*names):
        return "".join(
            f"diff --git a/{name} b/{name}\n--- a/{name}\n+++ b/{name}\n"
            "@@ -1 +1 @@\n-old\n+new\n"
            for name in names
        )

    url = serve(
        leaf_page("Walk", '<lf-diff id="patch" source="review-patch"></lf-diff>')
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", patch("a.py", "b.py", "c.py")
    )
    page = open_page(browser, url)
    heads = page.locator("lf-diff summary")
    expect(heads).to_have_count(3)
    heads.first.focus()
    page.keyboard.press("]")
    expect_walk_says(page, "Hunk 1 of 1: a.py")
    assert page.evaluate(FOCUSED_FILE) == "a.py"
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch("b.py", "c.py"))
    told(page)
    expect(heads).to_have_count(2)
    expect(heads.first).to_be_focused()
    page.keyboard.press("]")
    expect_walk_says(page, "Hunk 1 of 1: b.py")
    assert page.evaluate(FOCUSED_FILE) == "b.py"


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
            page.locator("lf-diff [data-lf-datum-label='app/handlers.py · new line 2']")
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
    """A path keeps its controls through replaced evidence, and closing its comment leaves
    focus on its file: a raw patch that starts as a rename, and a manifest that starts as
    a change. A rename's row and a change's summary are different elements, so as the
    evidence changes kind the user on one lands on the other, where the diff's keys go
    on."""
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
                page.locator(
                    f"{diff} [data-lf-datum-label='app/handlers.py · new line 2']"
                )
            ).to_contain_text("new first")
    if not starts_as_rename:
        # The diff's keys go on from the head the user landed on: ] steps into a hunk.
        page.keyboard.press("]")
        page.wait_for_function(
            "file => file.contains(document.activeElement)"
            " && 'line' in document.activeElement.dataset",
            arg=owner,
        )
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
    fold_settled(summary)
    expect(
        page.locator(f"{diff} [data-lf-datum-label='app/handlers.py · new line 2']")
    ).to_contain_text("new beginning")


def test_a_file_row_a_revision_brings_reads_its_cut_path(browser, serve):
    """A file that a revision turns from a rename into a changed file gets a new row,
    and that row, too, says its whole path, as its title, while it cuts the path
    short."""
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
    page.mouse.move(2, 2)
    head.hover()
    expect(head).to_have_attribute("title", path)

    # A changed source path can retain exactly the old clipped width. Its title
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
        page.mouse.move(2, 2)
        head.hover()
        expect(head).to_have_attribute("title", f"{source} → {path}")
        assert head.evaluate("node => node === window.retainedDiffHead")


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_diff_revision_leaves_a_line_thread_where_it_stands(request, serve, engine):
    """A revision that moves a thread's line down its file, and puts another file before
    its file, leaves the thread's outlet where it stands, so a sample in a reply keeps the
    document it loaded. Clearing the host's light DOM with `replaceChildren()` on each
    revision would unload it in WebKit, which lacks `moveBefore` too."""

    def patch(path, body):
        return f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n{body}"

    first = patch("a.py", "@@ -1,3 +1,3 @@\n one\n-old\n+new\n three\n")
    url = serve(LONG_LINE_DIFF_PAGE)
    root = panel_comment(
        serve.page_dir,
        "Why?",
        {"element": "patch", "datum": line_key("a.py", "new", "new")},
    )
    append_agent_reply(
        serve.page_dir,
        root,
        "Here is the plan.",
        '<lf-sample id="plan" label="Plan"><template id="plan-page" data-sample>'
        "<p>The plan</p></template></lf-sample>",
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch_manifest(first))
    page = open_page(request.getfixturevalue(engine), url)
    outlet = page.locator("lf-diff .lf-diff-thread-outlet")
    expect(outlet.locator("[data-lf-load-state=ready]")).to_be_visible()
    sample = outlet.locator("iframe").content_frame.locator("html")
    sample.evaluate("() => { window.lfKept = true; }")
    outlet.evaluate("node => { window.lfOutlet = node; }")
    redrawn = patch("0.py", "@@ -1 +1 @@\n-x\n+y\n") + first.replace(
        "+1,3 @@\n one\n-old\n", "+1,4 @@\n one\n-old\n+added\n"
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", patch_manifest(redrawn)
    )
    told(page)
    rendered(page)
    expect(
        page.locator("lf-diff [data-lf-datum-label='a.py · new line 3']")
    ).to_have_text("new")
    assert outlet.evaluate("node => node === window.lfOutlet")
    assert sample.evaluate("() => window.lfKept")


def phone_patch(browser, serve):
    def lines(path):
        return (
            f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
            "@@ -1,12 +1,12 @@\n" + "".join(f" kept {n}\n" for n in range(1, 13))
        )

    page = open_page(
        browser,
        serve(
            leaf_page(
                "Patch",
                '<h1>Patch</h1><lf-diff id="patch"><pre>'
                f"{lines('a.py')}{lines('b.py')}</pre></lf-diff><p>After it.</p>",
            )
        ),
        context=browser.new_context(
            viewport={"width": 390, "height": 844}, has_touch=True
        ),
    )
    return page, page.locator("#lf-anchored-comment-box-quote")


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_tap_on_a_line_s_number_opens_the_comment_on_that_line(
    request, serve, engine
):
    page, quote = phone_patch(request.getfixturevalue(engine), serve)
    numbers = page.locator(".lf-diff-line-comment")
    for line in (5, 6, 5, 2, 12, 5):
        press_visible(page, numbers.nth(line - 1), touch=True)
        expect(quote).to_have_text(f"§ a.py · old line {line} · new line {line}")

    field = page.locator(".lf-anchored-comment-box leaf-text")
    write(field, "Why keep this?")
    press_visible(page, numbers.nth(5), touch=True)
    expect(quote).to_have_text("§ a.py · old line 6 · new line 6")
    expect(field).to_have_js_property("value", "")
    press_visible(page, numbers.nth(4), touch=True)
    expect(quote).to_have_text("§ a.py · old line 5 · new line 5")
    expect(field).to_have_js_property("value", "Why keep this?")


def test_a_tap_on_a_file_s_comment_below_an_open_box_opens_the_comment_there(
    webkit_browser, serve
):
    page, quote = phone_patch(webkit_browser, serve)
    press_visible(page, page.locator(".lf-diff-line-comment").nth(4), touch=True)
    expect(quote).to_have_text("§ a.py · old line 5 · new line 5")
    press_visible(page, page.locator(".lf-diff-file-comment").nth(1), touch=True)
    expect(quote).to_have_text("§ b.py · file")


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
        serve.page_dir,
        "Why?",
        {"element": "patch", "datum": line_key("a.py", "new", "new")},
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
    assert undeclared_attributes(page, page_declarations(page)) == []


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
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"), "Please clarify this."
    )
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
    # The editor the user is located in, by `:focus`: Chromium 153 left an editor carried
    # through a hidden node unmatched by its own native `:focus-within`
    # (browser/browser-support.md, "State-preserving content reordering").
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
    expect(
        page.locator("lf-diff [data-lf-datum-label='a.py · new line 1']")
    ).to_have_text("first")
    # Hold the newer revision's drawing of the open file, and open the closed one
    # while it is held.
    diff_holds.hold_diffs(page)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", value("latest"))
    diff_holds.holds.wait(page, 1)
    b.click()
    diff_holds.holds.wait(page, 2)
    diff_holds.release_diffs(page)
    expect(
        page.locator("lf-diff [data-lf-datum-label='b.py · new line 1']")
    ).to_have_text("latest")
    expect(
        page.locator("lf-diff [data-lf-datum-label='a.py · new line 1']")
    ).to_have_text("latest")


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
    page.locator(
        "lf-diff [data-lf-datum-label='app/routes.py · new line 201']"
    ).evaluate(_SELECT_IN_ROW, "new route")
    selection_field(page).click()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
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
    in_flow = diff_landing(page)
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
    pinned = diff_landing(page)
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
    first = diff_landing(page)
    assert first["line"] == "1", f"the first hunk of the first file: {first}"
    expect_walk_says(page, "Hunk 1 of 3")

    page.keyboard.press("]")
    landed = diff_landing(page)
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
    datum = line_key(LONG_DIFF_PATH, "new", "    let value_1 = 1;")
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
                    "anchor": {"element": "patch", "datum": datum},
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
    datum = line_key(LONG_DIFF_PATH, "new", "    let value_1 = 1;")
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
                    "anchor": {"element": "patch", "datum": datum},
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


@pytest.mark.parametrize("source", ["page", "pane"])
def test_a_file_closed_from_its_middle_leaves_its_row_where_it_was_pressed(
    browser, serve, source
):
    """A long file's row is pinned over its lines, so a user who has read enough closes
    it from anywhere in it. The row stays where they pressed it and the next file starts
    right below, by pointer, by key or by a click a script makes, in the window and in a
    pane, where the user was otherwise left as many lines further down the patch."""
    names = ["long.py", "next.py", "last.py"]
    patch = "".join(
        f"diff --git a/{name} b/{name}\n--- a/{name}\n+++ b/{name}\n@@ -1,90 +1,90 @@\n"
        + "".join(f"-old {n}\n" for n in range(1, 91))
        + "".join(f"+new {n}\n" for n in range(1, 91))
        for name in names
    )
    page_source = {"page": LONG_LINE_DIFF_PAGE, "pane": PANE_DIFF_PAGE}[source]
    url = serve(page_source)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch)
    page = open_page(browser, url)
    page.set_viewport_size({"width": 1024, "height": 560})
    rendered(page)
    rows = page.locator("lf-diff summary.lf-diff-head")
    expect(rows).to_have_count(len(names))

    def tops():
        return rows.evaluate_all(
            "all => all.map(row => row.getBoundingClientRect().top)"
        )

    def read_to_the_middle():
        page.locator("lf-diff [data-line]", has_text="new 45").first.evaluate(
            "line => line.scrollIntoView({ block: 'center' })"
        )
        scroll_settled(page, "lf-diff" if source == "pane" else None)
        rendered(page)

    for by in ("pointer", "key", "script"):
        read_to_the_middle()
        pinned = tops()
        assert pinned[1] - pinned[0] > 1000, (by, pinned)
        if by == "pointer":
            rows.first.click(position={"x": 60, "y": 10})
        elif by == "key":
            rows.first.focus()
            page.keyboard.press("Enter")
        else:
            # The browser closes the file before a microtask can run.
            rows.first.evaluate("row => row.click()")
        expect(page.locator("lf-diff details").first).not_to_have_attribute("open", "")
        rendered(page)
        fold_settled(rows.first)
        closed = tops()
        assert closed[0] == pytest.approx(pinned[0], abs=1), (by, pinned, closed)
        assert 0 < closed[1] - closed[0] < 60, (by, closed)
        expect(rows.first).to_be_focused()
        # Opened again, it opens downward from the row.
        page.keyboard.press("Enter")
        expect(page.locator("lf-diff details").first).to_have_attribute("open", "")
        rendered(page)
        assert tops()[0] == pytest.approx(closed[0], abs=1), by


LONG_ADDED_FILE = (
    "diff --git a/long.py b/long.py\nnew file mode 100644\n--- /dev/null\n"
    "+++ b/long.py\n@@ -0,0 +1,300 @@\n"
    + "".join(f"+value_{n} = {n}\n" for n in range(1, 301))
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
@pytest.mark.parametrize("size", [(1728, 999), (390, 844)], ids=["desk", "phone"])
def test_commenting_from_a_pinned_file_row_leaves_the_reader_at_their_lines(
    request, serve, engine, size
):
    """A long file's conversation hangs under its last line, far below the lines a
    reader presses its pinned row from. The box shows with the row and those lines, and
    writing in it, sending and leaving it keep them where they were."""
    width, height = size
    url = serve(LONG_LINE_DIFF_PAGE)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", LONG_ADDED_FILE)
    page = open_page(request.getfixturevalue(engine), url)
    page.set_viewport_size({"width": width, "height": height})
    rendered(page)
    row = page.locator("lf-diff summary.lf-diff-head")
    line = page.locator("lf-diff [data-line]", has_text="value_150 ")
    line.evaluate("line => line.scrollIntoView({ block: 'center' })")
    scroll_settled(page)
    rendered(page)

    def tops():
        return [
            at.evaluate("at => at.getBoundingClientRect().top") for at in (row, line)
        ]

    def comment():
        # A click by locator would scroll the pinned press before it lands.
        press = page.locator("lf-diff .lf-diff-file-comment").bounding_box()
        page.mouse.click(
            press["x"] + press["width"] / 2, press["y"] + press["height"] / 2
        )
        expect(field).to_be_focused()
        expect(field).to_be_in_viewport(ratio=1)

    field = page.locator("lf-diff .lf-diff-file-thread-outlet leaf-text")
    before = tops()
    comment()
    assert tops() == pytest.approx(before, abs=1)
    page.keyboard.press("Escape")
    expect(field).to_have_count(0)
    assert tops() == pytest.approx(before, abs=1)
    comment()
    page.keyboard.insert_text("Why so long?")
    with sending(page, "the file comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    sent = page.locator("lf-diff .lf-diff-file-thread-outlet").get_by_text(
        "Why so long?"
    )
    expect(sent).to_be_in_viewport(ratio=1)
    rendered(page)
    assert tops() == pytest.approx(before, abs=1)


def test_a_press_in_a_file_conversation_lands_where_it_aims(browser, serve):
    """A conversation read under its file stays there when pressed, though its foot is
    below the window, also after a comment written from the file's pinned row."""
    datum = json.dumps(["long.py", "file"], separators=(",", ":"))
    url = serve(
        LONG_LINE_DIFF_PAGE,
        events=[
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": f"Earlier point {n}",
                "anchor": {"element": "patch", "datum": datum},
            }
            for n in range(6)
        ],
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", LONG_ADDED_FILE)
    page = open_page(browser, url)
    page.set_viewport_size({"width": 1024, "height": 560})
    rendered(page)
    outlet = page.locator("lf-diff .lf-diff-file-thread-outlet")
    threads = outlet.locator(".lf-page-thread")
    line = page.locator("lf-diff [data-line]", has_text="value_150 ")

    def press_resolve():
        thread = threads.first
        thread.evaluate("at => at.scrollIntoView({ block: 'center' })")
        scroll_settled(page)
        rendered(page)
        assert outlet.evaluate("at => at.getBoundingClientRect().bottom") > 560
        button = thread.get_by_role("button", name="Resolve thread", exact=True)
        box = button.bounding_box()
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.mouse.down()
        one_frame(page)
        assert button.bounding_box() == pytest.approx(box, abs=1)
        with sending(page, "the resolution"):
            page.mouse.up()

    expect(threads).to_have_count(6)
    press_resolve()
    line.evaluate("line => line.scrollIntoView({ block: 'center' })")
    scroll_settled(page)
    rendered(page)
    press = page.locator("lf-diff .lf-diff-file-comment").bounding_box()
    page.mouse.click(press["x"] + press["width"] / 2, press["y"] + press["height"] / 2)
    page.keyboard.insert_text("One more")
    with sending(page, "the file comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(outlet.get_by_text("One more")).to_be_in_viewport(ratio=1)
    page.evaluate("document.activeElement.blur()")
    press_resolve()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_line_a_link_named_stays_marked_until_the_reader_acts(request, serve, engine):
    """A link to a line leaves that line alone in the mark's colour once its arrival has
    faded, through scrolling, until the reader presses elsewhere."""
    url = serve(
        LONG_LINE_DIFF_PAGE.replace(
            "<h1 id='t'>Review</h1>",
            "<h1 id='t'>Review</h1><p id='p'><a id='go' "
            """href='#patch:["long.py","source","new",42]'>line 42</a></p>""",
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", LONG_ADDED_FILE)
    page = open_page(request.getfixturevalue(engine), url)
    line = page.locator("lf-diff [data-line]", has_text="value_42 ")
    ground = "line => getComputedStyle(line).backgroundColor"
    plain = line.evaluate(ground)
    page.locator("#go").click()
    expect(line).to_be_focused()
    expect(line).to_be_in_viewport(ratio=1)
    page.wait_for_function(
        "line => line.getAnimations().length === 0", arg=line.element_handle()
    )
    assert line.evaluate(ground) != plain
    page.mouse.wheel(0, 60)
    scroll_settled(page)
    assert line.evaluate(ground) != plain
    other = page.locator("lf-diff [data-line]", has_text="value_50 ")
    assert other.evaluate(ground) == plain
    other.click()
    expect(line).to_have_css("background-color", plain)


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
        "() => document.querySelector('lf-diff[data-lf-rendered]') !== null"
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
    pinned = diff_landing(page)
    assert pinned["headTop"] == pane["top"], (
        f"the file's name is not at the top of the pane that scrolls it: {pinned}, {pane}"
    )
    page.evaluate("() => { document.querySelector('lf-diff').scrollTop = 0; }")

    page.locator("lf-diff").evaluate("node => { node.tabIndex = -1; node.focus(); }")
    page.keyboard.press("]")
    page.keyboard.press("]")
    expect_walk_says(page, "Hunk 2 of 3")
    landed = diff_landing(page)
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
    expect(host).to_be_focused()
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
        "() => document.querySelector('lf-diff[data-lf-rendered]') !== null"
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
    landed = diff_landing(page)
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
    basename remains readable on a phone; the title retains the complete path."""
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
    page.wait_for_function("() => document.querySelector('lf-diff[data-lf-rendered]')")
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
    head_row = page.locator("lf-diff .lf-diff-head")
    head_row.dispatch_event("pointerenter")
    expect(head_row).to_have_attribute(
        "title", f"{previous} → {path}" if renamed else path
    )


def test_a_file_row_says_its_whole_path_only_while_it_cuts_it(browser, serve):
    """A file's row gives way from its folders, and says its whole path as its title. A
    row that shows its whole path at the width it has now says nothing more."""
    path = "plugins/worktrunk/skills/worktrunk/reference/config/deeply/nested/file.md"
    patch = "".join(
        f"diff --git a/{name} b/{name}\n--- a/{name}\n+++ b/{name}\n"
        "@@ -1 +1 @@\n-old\n+new\n"
        for name in (path, "src/next.rs")
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Cut paths",
                '<h1>Review</h1><lf-diff id="patch"><pre>' + patch + "</pre></lf-diff>",
            )
        ),
    )
    resized(page, 390, 844)
    long, short = (page.locator("lf-diff .lf-diff-head").nth(n) for n in (0, 1))
    long.hover()
    expect(long).to_have_attribute("title", path)
    short.hover()
    assert short.get_attribute("title") is None
    resized(page, 1400, 844)
    page.mouse.move(2, 2)
    long.hover()
    expect(long).not_to_have_attribute("title", path)


def test_a_table_in_a_note_keeps_its_words_whole_on_a_phone(browser, serve):
    """A table too wide for its note scrolls inside it, rather than breaking every word
    to a column of letters."""
    note = (
        "<table><thead><tr><th>Region</th><th>Processor</th><th>Settled</th>"
        "<th>Outstanding</th></tr></thead><tbody><tr><td>europe_west</td>"
        "<td>Adyen</td><td>1,234,567.89</td><td>-98,765,432.10</td></tr></tbody></table>"
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Table in a note",
                '<lf-diff id="patch"><pre>'
                "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
                "@@ -1 +1 @@\n-old\n+new\n</pre>"
                f'<lf-diff-note id="note" file="app.py" side="new" at="1">{note}'
                "</lf-diff-note></lf-diff>",
            )
        ),
        context=browser.new_context(viewport={"width": 390, "height": 844}),
    )
    rows = page.locator("#note :is(th, td)").evaluate_all(
        """cells => cells.map(cell => {
          const words = new Range();
          words.selectNodeContents(cell);
          return words.getClientRects().length;
        })"""
    )
    assert rows == [1] * 8
    assert root_overflow(page) == 0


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
            "element": "new-note",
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
        ?.querySelector('[data-lf-datum]')?.dataset.lfDatumLabel,
      width: note.getBoundingClientRect().width,
      reader: note.closest('code').getBoundingClientRect().width,
    }))""")
    assert {row["id"]: row["datum"] for row in placement} == {
        "old-note": "app.py · old line 2",
        "new-note": "app.py · new line 2",
        "context-note": "app.py · old line 1 · new line 1",
    }
    for row in placement:
        assert abs(row["width"] - row["reader"]) < 2, row
    captured = anchors.contents_reading(note)
    assert (captured["element"], captured["quote"]) == (
        "new-note",
        "Explain the new line.",
    )
    # A selection of the note and an agent's quote of it both land on its prose.
    assert captured["exact"]
    assert anchors.resolved(page, anchor)["exact"]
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


def test_trips_to_lines_in_two_gaps_draw_each_line(browser, serve):
    """A trip to a line in each of two gaps of one hydrated file draws the line and
    answers with it, the second keeping what the first expanded."""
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
    # Each trip to a line hidden in a gap waits on the line, which stands as the diff
    # answers with it, and the second keeps what the first drew.
    keys = [line_key("app.py", "new", f"line_{n} = {n}") for n in (2, 40)]
    for index, key in enumerate(keys):
        asked = keys[: index + 1]
        assert widget_trips.ask_drawing(page, "patch", key, asked) == {
            "answered": key,
            "drawn": asked,
        }


def test_keyboard_fold_turns_its_chevron_without_a_transition(browser, serve):
    """Toggling a diff file fold from the keyboard skips the chevron's `::before`
    rotation transition (packages/diff/styles/disclosure.css), while a pointer click
    still transitions it."""
    page = open_page(browser, serve(FIRST_PAINT_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    page.wait_for_function(
        "() => document.querySelector('lf-diff[data-lf-rendered]') !== null"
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
    # Enter keyboard focus modality so the summary matches `:focus-visible`.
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
        "() => document.querySelector('#patch[data-lf-rendered]') !== null"
    )
    alpha_file = page.locator('#patch .lf-diff-file[data-lf-path="alpha.py"]')
    beta_file = page.locator('#patch .lf-diff-file[data-lf-path="beta.py"]')
    # Narrow lines do not overflow horizontally, so the scrollport is not a Tab stop.
    assert (
        alpha_file.locator("code.lf-text-scroller").evaluate(
            "el => el.scrollWidth <= el.clientWidth && !el.hasAttribute('tabindex')"
        )
        is True
    )
    alpha_file.locator("[data-line]").first.click()
    expect(alpha_file).to_be_focused()
    assert not alpha_file.evaluate("node => node.matches(':focus-visible')")
    page.keyboard.press("}")
    expect(beta_file.locator("summary")).to_be_focused()
    beta_file.locator("[data-line]").first.click()
    expect(beta_file).to_be_focused()
    page.keyboard.press("]")
    expect(beta_file.locator("[data-lf-hunk-head]").first).to_be_focused()
    beta_file.locator("[data-line]").first.click()
    page.keyboard.press("[")
    expect(alpha_file.locator("[data-lf-hunk-head]").first).to_be_focused()
    beta_file.locator("[data-line]").first.click()
    page.keyboard.press("{")
    expect(alpha_file.locator("summary")).to_be_focused()
    alpha_file.locator("[data-line]").first.click()
    page.keyboard.press("/")
    expect(page.locator("#patch .lf-search-input")).to_be_focused()
    # Dragging across a diff line still selects its text.
    ends = page.evaluate("""() => {
      const root = document.querySelector('#patch');
      const line = root.querySelector('[data-lf-path="alpha.py"] [data-line]');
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


def test_a_diff_in_a_thread_message_is_not_commentable_and_reclaims_gutter_width(
    browser, serve
):
    """In a thread message, `<lf-diff>` draws no file or line comment controls and its
    line numbers take back the unused comment-icon room compared to the same patch on
    the page."""
    patch = (
        "diff --git a/app.py b/app.py\n"
        "--- a/app.py\n"
        "+++ b/app.py\n"
        "@@ -1 +1 @@\n"
        "-old = 1\n"
        "+new = 2\n"
    )
    url = serve(
        leaf_page(
            "Thread diff",
            f'<h1 id="title">Thread diff</h1>'
            f'<lf-diff id="page-patch"><pre>\n{patch}</pre></lf-diff>',
        ),
        packages=("ui", "diff"),
    )
    root = panel_comment(serve.page_dir, "Show the patch here.")
    append_agent_reply(
        serve.page_dir,
        root,
        f'Patch:\n\n<lf-diff id="msg-patch">\n\n<pre>\n{patch}</pre>\n\n</lf-diff>',
    )
    page = open_page(browser, url)
    expect(page.locator("#page-patch[data-lf-rendered]")).to_have_count(1)
    view = open_panel_thread(page, root)
    expect(view.locator("#msg-patch[data-lf-rendered]")).to_have_count(1)

    metrics = page.evaluate("""() => {
      const read = (sel) => {
        const diff = document.querySelector(sel);
        const gutter = diff.querySelector('.lf-diff-line-number');
        return {
          fileComments: diff.querySelectorAll('.lf-diff-file-comment').length,
          lineComments: diff.querySelectorAll('.lf-diff-line-comment').length,
          gutterWidth: gutter.getBoundingClientRect().width,
        };
      };
      return { page: read('#page-patch'), message: read('#msg-patch') };
    }""")
    assert metrics["page"]["fileComments"] == 1, metrics
    assert metrics["page"]["lineComments"] > 0, metrics
    assert metrics["message"]["fileComments"] == 0, metrics
    assert metrics["message"]["lineComments"] == 0, metrics
    assert metrics["message"]["gutterWidth"] < metrics["page"]["gutterWidth"] - 15, (
        metrics
    )


def test_fragment_link_to_note_in_unrendered_diff_file_lands_on_first_click(
    browser, serve
):
    """Clicking a fragment link to an `<lf-diff-note>` inside an unrendered file of
    `<lf-diff view="file">` or a collapsed `<lf-diff collapsed>` waits for Pierre to
    draw the file before placing scroll and focus, so the first click scrolls the diff's
    container straight to the note and keeps focus on it."""
    two_files = _patch_file("src/alpha.py", 1, ["alpha = 1"]) + _patch_file(
        "src/beta.py", 1, [f"beta_{i} = {i}" for i in range(1, 70)]
    )
    collapsed_file = _patch_file(
        "src/gamma.py", 1, [f"gamma_{i} = {i}" for i in range(1, 70)]
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Cross-file diff note links",
                '<p><a id="to-file-note" href="#file-note">Beta line 48 note</a> · '
                '<a id="to-collapsed-note" href="#collapsed-note">Gamma line 48 note</a></p>'
                '<div id="patch-body" style="max-height: 360px; overflow: auto">'
                f'<lf-diff id="file-patch" view="file"><pre>{two_files}</pre>'
                '<lf-diff-note id="file-note" file="src/beta.py" side="new" at="48">'
                "Explains line 48 in beta.py.</lf-diff-note>"
                "</lf-diff></div>"
                '<div id="collapsed-body" style="max-height: 360px; overflow: auto">'
                f'<lf-diff id="collapsed-patch" collapsed><pre>{collapsed_file}</pre>'
                '<lf-diff-note id="collapsed-note" file="src/gamma.py" side="new" at="48">'
                "Explains line 48 in gamma.py.</lf-diff-note>"
                "</lf-diff></div>",
            ),
            packages=("diff",),
        ),
    )
    page.wait_for_function(
        "() => document.querySelectorAll('lf-diff[data-lf-rendered]').length === 2"
    )

    for link_id, body_id, diff_id, path, note_id in (
        ("to-file-note", "patch-body", "file-patch", "src/beta.py", "file-note"),
        (
            "to-collapsed-note",
            "collapsed-body",
            "collapsed-patch",
            "src/gamma.py",
            "collapsed-note",
        ),
    ):
        diff_holds.hold_diffs(page)
        page.locator(f"#{link_id}").click()
        diff_holds.holds.wait(page, 1)
        # While Pierre is held, the note has not prematurely landed at line 1.
        assert page.evaluate(
            "(noteId) => document.activeElement?.id !== noteId", note_id
        ), (link_id, "travel landed prematurely before Pierre rendered")
        diff_holds.release_diffs(page)
        line_48 = page.locator(
            f"#{diff_id} [data-lf-datum-label='{path} · new line 48']"
        )
        expect(line_48).to_be_visible()
        rendered(page)
        note = page.locator(f"#{note_id}")
        metrics = page.evaluate(
            """([bodyId, noteId]) => {
              const body = document.getElementById(bodyId);
              const note = document.getElementById(noteId);
              const bodyBox = body.getBoundingClientRect();
              const noteBox = note.getBoundingClientRect();
              return {
                scrollTop: body.scrollTop,
                inBox: noteBox.top >= bodyBox.top - 1 && noteBox.bottom <= bodyBox.bottom + 1,
                focused: document.activeElement === note,
                activeTag: document.activeElement?.tagName ?? null,
                datum: note.closest('.lf-diff-note-outlet')?.previousElementSibling
                  ?.querySelector('[data-lf-datum]')?.dataset.lfDatumLabel ?? null,
              };
            }""",
            [body_id, note_id],
        )
        assert metrics["scrollTop"] > 0, (link_id, metrics)
        assert metrics["inBox"], (link_id, metrics)
        assert metrics["datum"] == f"{path} · new line 48", (link_id, metrics)
        assert metrics["focused"], (link_id, metrics)
        expect(note).to_be_in_viewport()


def test_a_reader_on_a_file_keeps_their_line_as_a_file_above_leaves(browser, serve):
    """A user who stepped to a file with `}` stands on its header, which sticks to the
    window's top. When a refresh of the patch leaves out the file above, the lines they
    read stay where they were."""

    def patch(*names):
        return "".join(
            f"diff --git a/{name}.py b/{name}.py\nnew file mode 100644\n"
            f"--- /dev/null\n+++ b/{name}.py\n@@ -0,0 +1,60 @@\n"
            + "".join(f"+{name}_{line} = {line}\n" for line in range(60))
            for name in names
        )

    url = serve(
        leaf_page(
            "Three files",
            '<h1>Three files</h1><lf-diff id="patch" source="patch"></lf-diff>',
        ),
        packages=("diff",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "patch", patch("alpha", "beta", "gamma")
    )
    page = open_page(browser, url)
    files = page.locator("#patch .lf-diff-file")
    expect(files).to_have_count(3)
    files.first.locator("div[data-lf-line]").first.click()
    page.keyboard.press("}")
    expect(files.nth(1).locator("summary")).to_be_focused()
    rendered(page)
    line = page.locator("#patch div[data-lf-line]").filter(has_text="beta_9 = 9")
    before = line.bounding_box()["y"]
    page_data_model.cmd_data_set(serve.page_dir, "patch", patch("beta", "gamma"))
    expect(files).to_have_count(2)
    rendered(page)
    assert line.bounding_box()["y"] == pytest.approx(before, abs=1)
