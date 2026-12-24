"""Editing an lf-draft in place: opening it, caret and selection, exact Markdown source,
saving and its controls, Enter, and comparing versions."""

import html
import re
import shutil
from datetime import UTC, datetime, timedelta

import pytest
from in_page import copy_outcomes, draft_drawing, gestures
from interact_support import append_command, wait_for
from playwright.sync_api import expect
from render_cases_interaction import HOLD_MOTION, live_url
from render_cases_navigation import DRAFT_TEXT, JOURNEY_V1, _publish
from render_harness import (
    CHROME_ROOT,
    DRAFT_BOXES,
    allow_clipboard,
    available_commands,
    caret_truthful_probe,
    clocked,
    compare_with,
    consume_browser_errors,
    copied_text,
    draft_box_parity_diffs,
    draft_control,
    example_media,
    expect_error_waits_in_menu,
    expect_panel_says,
    field_press,
    hold_routes,
    hold_selection,
    holding,
    http_error_console,
    leaf_page,
    let_window_focus_go,
    moved_glyphs,
    open_latest,
    open_page,
    page_comment,
    press_draft_control,
    resized,
    round_trip,
    scroll_settled,
    sending,
    stamp_page,
    stored_draft_text,
    undo,
    wait_for_revision,
    word_point,
    write,
)

from browser.margin import MARGIN_EDITOR_ROOTS
from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered, wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed


def _mod_click(page, x: float, y: float) -> None:
    """Modifier-click at `(x, y)` (⌘-click on macOS, Ctrl-click elsewhere)."""
    page.keyboard.down("ControlOrMeta")
    try:
        page.mouse.click(x, y)
    finally:
        page.keyboard.up("ControlOrMeta")


def test_double_clicking_selects_prose_and_edit_carries_selection_in_place(
    browser, serve
):
    """Double-clicking a draft word selects it in reading mode so commenting works
    unobstructed, and pressing Edit carries that exact selection into the in-place
    editor without shifting words or painting outside the frame."""
    page = open_page(browser, serve(JOURNEY_V1))
    metrics = """(sel) => {
      const el = document.querySelector('#draft-ops ' + sel), s = getComputedStyle(el);
      const b = el.getBoundingClientRect();
      return [b.x + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth),
              b.y + parseFloat(s.paddingTop) + parseFloat(s.borderTopWidth), b.width, b.height];
    }"""
    read = page.evaluate(metrics, ".lf-draft-body")
    host = page.locator("#draft-ops").bounding_box()
    # A 4px band above the box, and the box's own top-left corner. The band is where
    # the answer to "did the frame move" lives and no measurement of geometry can
    # reach it: an outset ring is paint, so every rect stayed exactly as asserted
    # below while the frame the user sees grew 2px on every side, corners
    # rounding wider to match. Bytes, not pixels — the same encoder over the same
    # content gives the same file, so identical files are identical paint. The band
    # stops at the box's middle, short of the toolbar that hovers over its top right.
    band = {
        "x": host["x"] - 4,
        "y": host["y"] - 4,
        "width": host["width"] / 2,
        "height": 4,
    }
    inside = {"x": host["x"], "y": host["y"], "width": 40, "height": 40}
    outside_before = page.screenshot(clip=band)
    inside_before = page.screenshot(clip=inside)

    # Aimed at where the browser actually drew the word, not at an offset from the
    # box's edge. A pixel count is a fact about one font: a change of face moves the
    # word a fixed offset lands in, so the test would read as "the editor opens on the
    # wrong word" when nothing about the gesture had changed.
    spot = page.evaluate(
        """(word) => {
            const body = document.querySelector('#draft-ops .lf-draft-body');
            const node = document.createTreeWalker(body, NodeFilter.SHOW_TEXT).nextNode();
            const at = node.data.indexOf(word);
            const r = document.createRange();
            r.setStart(node, at); r.setEnd(node, at + word.length);
            const b = r.getBoundingClientRect();
            return [b.x + b.width / 2, b.y + b.height / 2];
        }""",
        "migration",
    )
    page.mouse.dblclick(*spot)
    editor = page.locator("#draft-ops leaf-text")
    expect(editor).to_have_count(0)
    assert page.evaluate("() => getSelection().toString().trim()") == "migration"
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()

    pencil = draft_control(page, "edit", "draft-ops")
    pencil.click()
    expect(editor).to_be_focused()
    assert page.screenshot(clip=band) == outside_before, (
        "opening the editor painted outside the box the draft already occupied"
    )
    assert page.screenshot(clip=inside) != inside_before, (
        "the open editor is indistinguishable from the read view at the box's edge"
    )
    edited = page.evaluate(metrics, "leaf-text")
    assert edited == read, (
        "the editor moved, narrowed or changed the height of the draft's words"
    )
    assert page.locator("#draft-ops").bounding_box() == host, (
        "the draft changed shape under the pointer when the editor opened"
    )
    assert (
        page.evaluate(
            "() => getSelection().rangeCount > 0 && "
            "getSelection().containsNode(document.querySelector('#draft-ops .lf-draft-body'), true)"
        )
        is False
    ), "the gesture left the page's own words selected under the open editor"
    selected = page.evaluate(
        "() => { const t = document.querySelector('#draft-ops leaf-text');"
        "        return t.value.slice(t.selectionStart, t.selectionEnd); }"
    )
    assert selected == "migration", (
        f"the box opened on {selected!r} rather than the word selected"
    )

    # Closing states both properties in reverse, returning focus to the draft itself so
    # keyboard users stay in place (Enter copies, Tab reaches Edit) without pinning the
    # toolbar over line 1.
    page.keyboard.press("Escape")
    expect(page.locator("#draft-ops")).to_be_focused()
    expect(pencil).to_have_attribute("aria-expanded", "false")
    assert page.locator("#draft-ops").bounding_box() == host, (
        "the draft came back from an edit a different shape than it went in"
    )

    # Reopened through the other door, because print is where the box has to be
    # gone and its words still there — and print emulation blurs the leaf-text it
    # hides, so an editor opened before this point is no longer one Escape closes.
    draft_control(page, "edit", "draft-ops").click()
    expect(page.locator("#draft-ops leaf-text")).to_be_visible()
    page.emulate_media(media="print")
    assert page.locator("#draft-ops").inner_text() == DRAFT_TEXT, (
        "the printed page lost the draft's words to a box paper hasn't got"
    )
    page.emulate_media(media="screen")


@pytest.mark.parametrize(
    "in_pane, formatted",
    [(False, True), (True, False)],
    ids=["document-markdown", "pane-plain"],
)
def test_opening_a_visible_line_in_a_long_draft_preserves_the_reading_position(
    browser, serve, in_pane, formatted
):
    """Opening a draft scrolled several screens past its top keeps every word where
    the prose showed it. An editor that drew only the lines near the window stood
    estimated heights in for the rest and moved the words on screen by the estimate's
    error."""
    if formatted:
        sections = [
            (
                f"## Section {i}: Calibration and cost\n\n"
                f"Paragraph {i} runs across several wrapped lines so its real height "
                f"differs from a single-line estimate, holding **bold phrases** and "
                f"`inline_token_{i}` whose wrapping must stay stable when opening.\n\n"
                f"- First bullet {i} wrapping onto a second line at reading width "
                "with a clear explanation.\n"
                f"- Second bullet {i} ending cleanly.\n\n"
                "> A quoted note explaining how the threshold behaves across long "
                "sessions where context accumulates over many turns.\n\n"
                f"```python\nvalue_{i} = score(tokens, threshold=0.{i})\n```"
            )
            for i in range(1, 8)
        ]
        sections.append(
            "## Closing section\n\n"
            "Line 30: The **release note** remains `editable` across the transition.\n\n"
            "Final trailing paragraph after the closing section."
        )
        text = "\n\n".join(sections)
    else:
        text = "\n".join(
            f"Line {i}: The release note remains editable." for i in range(60)
        )
    draft = f'<lf-draft id="long-draft"><pre>{html.escape(text)}</pre></lf-draft>'
    body = (
        "<header><h1>Release notes</h1></header>"
        f'<lf-pane id="reading" label="Notes">{draft}</lf-pane>'
        if in_pane
        else f"<h1>Release notes</h1>{draft}<p>Following words.</p>"
    )
    page = open_page(
        browser,
        serve(
            leaf_page("Long draft", body, layout="workspace" if in_pane else "column")
        ),
        init_script=MARGIN_EDITOR_ROOTS,
    )
    resized(page, 800, 900)
    # A letter of line 30, scrolled to the window's middle so the draft's top is well
    # above the scrollport and the sticky Edit toolbar stands at the scrollport's top.
    letter = """el => {
      const word = 'Line 30:', walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode()) && !node.data.includes(word)) {}
      const at = node.data.indexOf(word), range = document.createRange();
      range.setStart(node, at + 3); range.setEnd(node, at + 4);
      const b = range.getBoundingClientRect();
      return [b.x + b.width / 2, b.y + b.height / 2];
    }"""
    long_draft = page.locator("#long-draft")
    body_text = long_draft.locator(".lf-draft-body")
    long_draft.evaluate(
        "(el, y) => { const box = el.closest('lf-pane') ? el : document.scrollingElement;"
        " box.scrollTop += y - innerHeight / 2; }",
        body_text.evaluate(letter)[1],
    )
    scroll_settled(page)
    point = body_text.evaluate(letter)
    assert 60 < point[1] < 850, point
    reading = """() => ({
      page: document.scrollingElement.scrollTop,
      draft: document.querySelector('#long-draft').scrollTop,
      top: document.querySelector('#long-draft').getBoundingClientRect().top
    })"""
    before = page.evaluate(reading)
    # The sticky Edit button stays in view partway down the tall draft and preserves
    # reading position when opened.
    tools_box = long_draft.locator(".lf-draft-tools").bounding_box()
    assert 0 <= tools_box["y"] < 120, tools_box
    if not in_pane:
        assert before["top"] < 0 and tools_box["y"] > before["top"], (before, tools_box)
    draft_control(page, "edit", "long-draft").click()
    editor = long_draft.locator("leaf-text")
    expect(editor).to_be_focused()
    assert page.evaluate(reading) == before
    page.keyboard.press("Escape")
    expect(editor).to_have_count(0)
    assert page.evaluate(reading) == before

    # Modifier-clicking a visible line opens at that line's caret without moving scroll
    # or shifting words.
    words = ["Line 30:", "Final"] if formatted else ["Line 30:"]
    shown = long_draft.evaluate(DRAFT_AS_DRAWN, words)
    _mod_click(page, *point)
    expect(editor).to_be_focused()
    rendered(page)
    assert page.evaluate(reading) == before
    editing = long_draft.evaluate(DRAFT_AS_DRAWN, words)
    for key, at in shown.items():
        assert editing[key] == pytest.approx(at, abs=0.01), (key, shown, editing)
    offset = editor.evaluate("el => el.selectionStart")
    assert text.index("Line 30:") <= offset <= text.index("Line 30:") + 8
    expect(editor).to_have_js_property("value", text)


DRAFT_BLOCKS = """# Workshop

The morning starts at nine. Read the [setup guide](https://example.com/setup) first.

Two paragraphs stand a ` gap ` apart.

- one  **bold** item
- a second with `inline`

```
leaf page init ./workshop
```

    pnpm install --frozen-lockfile

> ### Quoted
>
> Practice beats theory.
>
## Heading two

![Room layout](/media/051bee487bfb5d13.png)

| Room   | Chairs |
| ------ | -----: |
| `hall` |     40 |
| Annex  |     12 |

Tables seat four."""

# Lines where several of the prose's boxes start or end: a quoted picture over a quoted
# list opening the draft, a list right after it, a quote holding an indented line right
# after that list, and a heading over an indented line.
STACKED = """> ![Room layout](/media/051bee487bfb5d13.png)
> - quoted item
> - another item
- outer item
>     ledger total

# Heading over ink
    indented ink

Closing words."""

# Blocks inside list items and quotes: a nested list, a loose list holding a second
# paragraph, and a nested quote of two lines.
NESTED = """Opening words.

- outer item
  - nested item
  - deeper item
- next item

1. Step one

       indented words

2. Finish two

> > Deep quote
> > runs on

Closing words."""

# Lines the prose draws nothing for, each a row in the field: a link's definition and an
# item's bare marker; and blocks the page's own rules would space by context, a quote's
# second paragraph and a heading's first.
UNDRAWN = """Over the definition.

[guide]: https://example.com/guide
After the [definition][guide].

-\x20
  Beneath a bare marker.

> One quoted paragraph.
>
> Another quoted paragraph.

## Spaced by the page
Close under its heading."""

# A picture named by a reference, and one whose source spans two lines.
NAMED_PICTURES = """![Room layout][room]

![Room
layout](/media/051bee487bfb5d13.png)

[room]: /media/051bee487bfb5d13.png"""

# Where a draft's words and picture stand, from its top: the first rendered glyph of
# each word and the picture, in its prose or its editor's closed root, skipping source
# syntax where the editor leaves it unseen.
DRAFT_AS_DRAWN = """(draft, words) => {
  const box = draft.getBoundingClientRect();
  const editor = draft.querySelector('leaf-text');
  const root = editor ? window.marginEditorRoots.get(editor) : draft.querySelector('.lf-draft-body');
  const at = (node) => {
    const r = node.getBoundingClientRect();
    return [r.left - box.left, r.top - box.top, r.width, r.height];
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found = {};
  for (let node; (node = walker.nextNode()); ) {
    if (node.parentElement.closest('.lf-md-unseen, .lf-md-mark, code[data-lf-formula]')) continue;
    for (const word of words) {
      const i = node.data.indexOf(word);
      if (i < 0 || word in found) continue;
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      found[word] = at(range);
    }
  }
  const picture = root.querySelector('img:not(.cm-widgetBuffer)');
  if (picture) found.picture = at(picture);
  found.height = box.height;
  return found;
}"""


def test_a_draft_edits_where_it_reads(browser, serve, subtests):
    """A draft's editor that drew its Markdown in a sent message's face — a heading at
    the words' size, a picture as its source, a fence's lines at a code line each and
    no mark after a link that leaves the page — would move the words below its first
    block on opening. The words and picture stay where the prose showed them, the
    editor drawing each block in the prose's face, an indented block's code as a
    fence's.

    A table drawn as its source's lines stood shorter or taller than the prose's table,
    moving every word below it. It is drawn as the prose's grid, its `|`s and delimiter
    row unseen until the caret reaches it, and shown then where they stand.

    A letter's address and sign-off, typed one line to a row, are rows in the prose and
    in the field, each with the spaces it starts with. A wrapped heading the reading
    face balances would break its lines elsewhere than the field, so the draft's prose
    breaks them where the field does.

    The field drew the prose's gaps by imitating its margins, collapsed and added,
    and missed a line where several boxes start, a list item's or a quote's inner
    blocks, and any rule of the page's own that spaced them by context. The prose now
    stands its blocks as the field draws its rows, a line apart for each source line
    it draws nothing for, against the page's own spacing rules, which this page sets.
    A link's definition and a bare item marker above its words are rows in the field,
    which the prose stands as lines of space.

    The prose draws a run of spaces between words as one space, where the field drew
    each, moving the words after it right on opening. While the caret is away from
    the run, the field hides all but one of its spaces.

    The field's quote was inset only before its words, where the prose's blockquote is
    inset at both ends, so a quoted picture fit a wider line and stood taller, moving
    every word below it on opening."""
    url = serve(
        leaf_page(
            "Draft faces",
            f'<h1>Draft faces</h1><lf-draft id="faces"><pre>{DRAFT_BLOCKS}</pre></lf-draft>'
            f'<lf-draft id="named"><pre>{NAMED_PICTURES}</pre></lf-draft>'
            f'<lf-draft id="lines"><pre>{LINES}</pre></lf-draft>'
            f'<lf-draft id="stacked"><pre>{STACKED}</pre></lf-draft>'
            f'<lf-draft id="nested"><pre>{NESTED}</pre></lf-draft>'
            f'<lf-draft id="undrawn"><pre>{UNDRAWN}</pre></lf-draft>',
            head="<style>blockquote p + p { margin-top: 2em } "
            "li > p { margin-block: 0.2em } h2 + p { margin-top: 0 }</style>",
        )
    )
    (serve.page_dir / "media").mkdir(exist_ok=True)
    shutil.copy(
        example_media() / "051bee487bfb5d13.png",
        serve.page_dir / "media" / "051bee487bfb5d13.png",
    )
    page = open_page(browser, url, init_script=MARGIN_EDITOR_ROOTS)

    with subtests.test("a draft of every block"):
        draft = page.locator("#faces")
        words = [
            "Workshop",
            "morning",
            "guide",
            "first",  # The word after the link also catches room taken by its mark.
            "Two",
            "apart",  # After a code span its padding spaces stand in, one each side.
            "bold",  # After a run of spaces, which the prose draws as one.
            "inline",
            "leaf",
            "pnpm",
            "Quoted",
            "Practice",
            "Heading",
            "Chairs",
            "hall",
            "Annex",
            "Tables",
        ]
        draft.locator(".lf-draft-body img").evaluate("image => image.decode()")
        shown = draft.evaluate(DRAFT_AS_DRAWN, words)
        draft_control(page, "edit", "faces").click()
        expect(draft.locator("leaf-text")).to_be_focused()
        page.wait_for_function(
            "draft => window.marginEditorRoots.get(draft.querySelector('leaf-text'))"
            "?.querySelector('img.lf-md-picture')?.complete",
            arg=draft.element_handle(),
        )
        rendered(page)
        editing = draft.evaluate(DRAFT_AS_DRAWN, words)
        # Within a hundredth of a pixel: a word moved by a fraction of a pixel still
        # moves a device pixel on a screen of two to the CSS pixel, and Firefox lays the
        # field out a few millionths of a pixel off the prose.
        for key, at in shown.items():
            assert editing[key] == pytest.approx(at, abs=0.01), (key, shown, editing)
        # The caret in a fence's code leaves the fence's lines standing for its padding.
        box = draft.bounding_box()
        page.mouse.click(
            box["x"] + editing["leaf"][0] + 2, box["y"] + editing["leaf"][1] + 5
        )
        rendered(page)
        assert draft.evaluate(DRAFT_AS_DRAWN, words)["Tables"] == pytest.approx(
            editing["Tables"], abs=0.01
        )
        # A press on the picture opens its source and leaves the picture drawn after it.
        page.mouse.click(
            box["x"] + editing["picture"][0] + 20, box["y"] + editing["picture"][1] + 20
        )
        rendered(page)
        opened = draft.evaluate(DRAFT_AS_DRAWN, words)
        assert opened["picture"][2:] == editing["picture"][2:], (opened, editing)
        assert opened["picture"][1] > editing["picture"][1]
        # The caret in a table's cell shows its `|`s and delimiter row where they stand,
        # moving no word of the table or after it, once the picture's source it leaves
        # goes.
        draft.evaluate(
            "(draft, y) => scrollBy(0, draft.getBoundingClientRect().top + y - 200)",
            opened["Annex"][1],
        )
        box = draft.bounding_box()
        page.mouse.click(
            box["x"] + opened["Annex"][0] + 2, box["y"] + opened["Annex"][1] + 5
        )
        expect(draft.locator("leaf-text")).to_be_focused()
        rendered(page)
        assert draft.evaluate(
            "draft => window.marginEditorRoots.get(draft.querySelector('leaf-text'))"
            ".querySelectorAll('.lf-md-pipe.lf-md-mark').length"
        ), "the caret in a cell shows the table's pipes"
        in_table = draft.evaluate(DRAFT_AS_DRAWN, words)
        for word in ("Chairs", "hall", "Annex", "Tables"):
            assert in_table[word] == pytest.approx(editing[word], abs=0.01), (
                word,
                in_table,
                editing,
            )
        # A paragraph typed after the last one starts on the line it will stand on, the
        # blank line before it already standing as the gap.
        last_line = """draft => [...window.marginEditorRoots.get(draft.querySelector('leaf-text'))
          .querySelectorAll('.cm-line')].at(-1).getBoundingClientRect().top"""
        page.keyboard.press("ControlOrMeta+End")
        page.keyboard.press("Enter")
        page.keyboard.press("Enter")
        rendered(page)
        before = draft.evaluate(last_line)
        page.keyboard.type("N")
        rendered(page)
        assert draft.evaluate(last_line) == pytest.approx(before, abs=0.5)
        page.keyboard.press("Escape")

    with subtests.test("a picture a reference names"):
        # It is drawn from the reference, with its words; one whose source spans lines
        # stays source.
        draft_control(page, "edit", "named").click()
        named = page.locator("#named leaf-text")
        expect(named).to_be_focused()
        rendered(page)
        pictures = named.evaluate("""field => [...window.marginEditorRoots.get(field)
          .querySelectorAll('img.lf-md-picture')].map(img => [img.getAttribute('src'), img.alt])""")
        assert (
            len(pictures) == 1 and pictures[0][0] and pictures[0][1] == "Room layout"
        ), pictures
        page.keyboard.press("Escape")

    for draft_id, words in (
        ("stacked", ["quoted", "another", "outer", "ledger", "Heading", "indented"]),
        ("nested", ["outer", "deeper", "next", "Step", "indented", "Deep", "Closing"]),
        ("undrawn", ["Over", "After", "Beneath", "One", "Another", "Close"]),
    ):
        with subtests.test("a draft whose boxes nest", draft=draft_id):
            draft = page.locator(f"#{draft_id}")
            draft.locator(".lf-draft-body img").evaluate_all(
                "images => Promise.all(images.map(image => image.decode()))"
            )
            shown = draft.evaluate(DRAFT_AS_DRAWN, words)
            draft_control(page, "edit", draft_id).click()
            expect(draft.locator("leaf-text")).to_be_focused()
            page.wait_for_function(
                "draft => [...window.marginEditorRoots.get(draft.querySelector("
                "'leaf-text')).querySelectorAll('img.lf-md-picture')].every(i => i.complete)",
                arg=draft.element_handle(),
            )
            rendered(page)
            editing = draft.evaluate(DRAFT_AS_DRAWN, words)
            # Within a hundredth of a pixel: Firefox lays the field out a few
            # millionths of a pixel off the prose.
            for key, at in shown.items():
                assert editing[key] == pytest.approx(at, abs=0.01), (
                    key,
                    shown,
                    editing,
                )
            page.keyboard.press("Escape")

    with subtests.test("a draft typed as lines"):
        draft = page.locator("#lines")
        # Each line of the letter stands on a row of its own.
        words = ["Fennel", "Leeds", "Dear", "invitation", "marker", "quoted", "thanks"]
        words += ["Haddad", "enough", "wrap", "breaks", "opening"]
        shown = draft.evaluate(DRAFT_AS_DRAWN, words)
        rows = [shown[word][1] for word in ("Fennel", "Leeds", "Dear")]
        assert rows[0] < rows[1] < rows[2], shown
        assert shown["Haddad"][1] > shown["thanks"][1], shown
        assert shown["Leeds"][0] > shown["Dear"][0] + 5, "an indented line stands in"
        draft_control(page, "edit", "lines").click()
        expect(draft.locator("leaf-text")).to_be_focused()
        rendered(page)
        editing = draft.evaluate(DRAFT_AS_DRAWN, words)
        for key, at in shown.items():
            assert editing[key] == pytest.approx(at, abs=0.01), (key, shown, editing)


def test_a_link_whose_mark_ends_past_the_line_wraps_as_the_prose_does(browser, serve):
    """The field drew the mark after a link that leaves the page as a widget of its
    own, and the buffer CodeMirror puts after a widget let Chromium hang the mark past
    the line's end, where the prose carries the link's words to the next line with
    their mark. With the draft as wide as the link's words but not their mark, opening
    it leaves the link and the word after it where the prose drew them. Chromium
    carries the whole address to the next line and Firefox only its last part, since
    Firefox may break an address after a slash."""
    url = serve(
        leaf_page(
            "Draft link mark",
            '<h1>Draft link mark</h1><lf-draft id="ending">'
            "<pre>Read on at https://foo.net/a/bravo tail</pre></lf-draft>"
            '<lf-draft id="entity"><pre>See [&amp;amp;](https://e.com) end'
            "</pre></lf-draft>",
        )
    )
    page = open_page(browser, url, init_script=MARGIN_EDITOR_ROOTS)
    draft = page.locator("#ending")
    # Narrow the draft until its line ends halfway across the link's mark.
    draft.evaluate("""draft => {
      const body = draft.querySelector('.lf-draft-body');
      const link = body.querySelector('a');
      const words = document.createRange();
      words.selectNodeContents(link);
      const end = [...words.getClientRects()].at(-1).right;
      const mark = link.getBoundingClientRect().right - end;
      const over = body.getBoundingClientRect().right - (end + mark / 2);
      draft.style.width = `${draft.getBoundingClientRect().width - over}px`;
    }""")
    words = ["Read", "https", "bravo", "tail"]
    shown = draft.evaluate(DRAFT_AS_DRAWN, words)
    assert shown["bravo"][1] > shown["Read"][1], shown
    draft_control(page, "edit", "ending").click()
    expect(draft.locator("leaf-text")).to_be_focused()
    rendered(page)
    editing = draft.evaluate(DRAFT_AS_DRAWN, words)
    for key, at in shown.items():
        assert editing[key] == pytest.approx(at, abs=0.01), (key, shown, editing)
    page.keyboard.press("Escape")
    # A link whose words end in a character an entity names wears the mark after it
    # in the field as in the prose, so the word after it stays where it stood: to
    # within a fiftieth of a pixel, since the field draws the character as a widget a
    # hundredth or so off the prose's text.
    entity = page.locator("#entity")
    shown = entity.evaluate(DRAFT_AS_DRAWN, ["See", "end"])
    draft_control(page, "edit", "entity").click()
    expect(entity.locator("leaf-text")).to_be_focused()
    rendered(page)
    entity.locator("leaf-text").evaluate("field => field.setSelectionRange(0, 0)")
    rendered(page)
    editing = entity.evaluate(DRAFT_AS_DRAWN, ["See", "end"])
    assert editing["end"] == pytest.approx(shown["end"], abs=0.02), (shown, editing)


# One line per inline shaping or external-mark mechanism: external links and bare
# autolinks before punctuation (two external links on one paragraph also cover typing
# inside the second without splitting its mark), kerning across hidden link/strike/escape
# delimiters, HTML entities, media-only or empty external links, spaces opening a link's
# words at a row's start and after another space, code spans holding spaces, and an empty
# ATX heading.
GLYPH_PARITY_DRAFT = """Opening anchor line.

##

External links: [P](https://example.com)., [sparkjoy](https://github.com/max-sixty/sparkjoy), which continues, and https://example.com/T. end.

Kerning: T[o](#sec) [replay](#sec), ~~stray~~, V\\., and y\\, end.

Entities: doesn&rsquo;t, sparkjoy&rsquo;s, T&rsquo;s, V&rsquo;s, &ldquo;A&rdquo;, end.

Edge links: [![alt](/p.png)](https://example.com), tail and empty:[](https://example.com)tail.

[ Spaces](#sec) that open a link, [ here](#sec) and [ ](#sec), end.

Code spaces: a ` ` here, ` b` next, `c  d` then `e ` end, and `one
two` over two lines, `
three
` over three.

Trailing anchor line."""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_opening_a_draft_keeps_every_glyph_and_punctuation_in_place(
    engine, request, serve
):
    """Every visible grapheme — letters and punctuation alike — keeps its position and
    advance width across view and edit mode on both Chromium and Firefox, covering
    external links before punctuation, hidden delimiter and entity kerning, media-only
    and empty external links, spaces inside code spans, empty ATX headings, trailing
    backslashes before bare lines, bold broken across a quoted item's lines, and
    truthful carets at the end of revealed external links."""
    url = serve(
        leaf_page(
            "Draft glyph parity",
            "<h1>Draft glyph parity</h1>"
            f'<lf-draft id="parity"><pre>{html.escape(GLYPH_PARITY_DRAFT)}</pre></lf-draft>'
            '<lf-draft id="bare-slash"><pre> \n- line\\\n  </pre></lf-draft>'
            # Bold broken across a quoted item's lines covers the markers opening
            # the second, which keep their width and add no row.
            '<lf-draft id="broken-bold"><pre>&gt; - item **bol\\\n'
            "&gt;   d words** end</pre></lf-draft>",
        )
    )
    context = request.getfixturevalue(engine).new_context()
    picture = (example_media() / "051bee487bfb5d13.png").read_bytes()
    context.route(
        "**/p.png",
        lambda route: route.fulfill(body=picture, content_type="image/png"),
    )
    page = open_page(None, url, context=context, init_script=MARGIN_EDITOR_ROOTS)

    for draft_id in ("bare-slash", "broken-bold", "parity"):
        draft = page.locator(f"#{draft_id}")
        draft.locator(".lf-draft-body img").evaluate_all(
            "images => Promise.all(images.map(image => image.decode()))"
        )
        rendered(page)
        drawn = draft_drawing.drawn_glyphs(draft)
        saved_boxes = draft.evaluate(DRAFT_BOXES)

        draft.hover()
        draft_control(page, "edit", draft_id).click()
        editor = draft.locator("leaf-text")
        expect(editor).to_be_focused()
        page.wait_for_function(
            "draft => [...window.marginEditorRoots.get(draft.querySelector("
            "'leaf-text')).querySelectorAll('img.lf-md-picture')].every(i => i.complete)",
            arg=draft.element_handle(),
        )
        rendered(page)
        reopened_end = draft_drawing.drawn_glyphs(draft)
        opened_boxes = draft.evaluate(DRAFT_BOXES)
        editor.evaluate("field => field.setSelectionRange(0, 0)")
        rendered(page)
        reopened_start = draft_drawing.drawn_glyphs(draft)

        assert drawn["glyphs"]
        assert moved_glyphs(drawn, reopened_end, reopened_start) == []
        # `bare-slash` ends with a whitespace-only line (`"  "`), which collapses in
        # saved HTML while the editor keeps a row for the caret.
        assert (
            draft_box_parity_diffs(
                saved_boxes,
                opened_boxes,
                check_height=draft_id != "bare-slash",
            )
            == []
        )
        if draft_id != "parity":
            page.keyboard.press("Escape")
            rendered(page)

    draft = page.locator("#parity")
    editor = draft.locator("leaf-text")
    # Every non-empty external link draws one mark while the caret is away or inside
    # its words; only at the exact end of its words (where Firefox would draw the caret
    # after `::after`) does its mark hide so the caret stays truthful on both engines.
    mark_count = (
        "d => window.marginEditorRoots.get(d.querySelector('leaf-text'))"
        ".querySelectorAll('[part=\"lf-external-mark\"]').length"
    )
    marks_away = draft.evaluate(mark_count)
    inside = editor.evaluate("field => field.value.indexOf('sparkjoy') + 7")
    editor.evaluate("(field, at) => field.setSelectionRange(at, at)", inside)
    rendered(page)
    assert draft.evaluate(mark_count) == marks_away
    assert caret_truthful_probe(page, draft) is None
    for offset in (
        "field => field.value.indexOf('sparkjoy') + 'sparkjoy'.length",
        "field => field.value.indexOf('https://example.com/T') + 'https://example.com/T'.length",
    ):
        pos = editor.evaluate(offset)
        editor.evaluate("(field, at) => field.setSelectionRange(at, at)", pos)
        rendered(page)
        assert draft.evaluate(mark_count) == marks_away - 1
        assert caret_truthful_probe(page, draft) is None
    editor.evaluate("field => field.setSelectionRange(0, 0)")
    rendered(page)
    assert draft.evaluate(mark_count) == marks_away
    page.keyboard.press("Escape")


def test_a_wide_draft_on_a_ui_page_edits_where_it_reads(browser, serve):
    """On a `ui` page, a widened draft's body drops the reading measure so its lines wrap
    to the box as its editor does, and `ui-flow.css` stops at `.lf-markdown-body` so
    headings in the draft keep `prose-face.css` weights and `h4` line height while
    headings outside the draft keep the compact `ui` scale."""
    source = (
        f"{LINES}\n\n## Section two\n\n### Section three\n\n"
        "#### Subheading four\n\nClosing line under subheading."
    )
    url = serve(
        leaf_page(
            "UI draft",
            '<h1 id="page-h1">UI draft</h1>'
            '<h4 id="page-h4">Page subheading</h4>'
            f'<lf-draft id="wide-ui" data-width="wide"><pre>{source}</pre></lf-draft>',
        ),
        packages=("ui",),
        reading=False,
    )
    page = open_page(browser, url, init_script=MARGIN_EDITOR_ROOTS)
    draft = page.locator("#wide-ui")
    measure = page.evaluate(
        "() => parseFloat(getComputedStyle(document.querySelector('#page-h1')).maxInlineSize)"
    )
    assert draft.bounding_box()["width"] > measure
    weights = page.evaluate("""() => ({
      pageH1: getComputedStyle(document.querySelector('#page-h1')).fontWeight,
      pageH4Line: parseFloat(getComputedStyle(document.querySelector('#page-h4')).lineHeight),
      draftH1: getComputedStyle(document.querySelector('#wide-ui .lf-draft-body h1')).fontWeight,
      draftH4: getComputedStyle(document.querySelector('#wide-ui .lf-draft-body h4')).fontWeight,
      draftH4Line: parseFloat(getComputedStyle(document.querySelector('#wide-ui .lf-draft-body h4')).lineHeight),
      draftPLine: parseFloat(getComputedStyle(document.querySelector('#wide-ui .lf-draft-body p')).lineHeight),
    })""")
    assert weights["pageH1"] == "600", weights
    assert weights["pageH4Line"] < weights["draftPLine"], weights
    assert weights["draftH1"] == "700", weights
    assert weights["draftH4"] == "700", weights
    assert weights["draftH4Line"] == pytest.approx(weights["draftPLine"], abs=0.01), (
        weights
    )
    words = [
        "enough",
        "alpha",
        "bravo",
        "charlie",
        "Section",
        "Subheading",
        "Closing",
    ]
    shown = draft.evaluate(DRAFT_AS_DRAWN, words)
    draft_control(page, "edit", "wide-ui").click()
    expect(draft.locator("leaf-text")).to_be_focused()
    rendered(page)
    editing = draft.evaluate(DRAFT_AS_DRAWN, words)
    for key, at in shown.items():
        tol = 0.01 if key == "height" else 1
        assert editing[key] == pytest.approx(at, abs=tol), (key, shown, editing)


# A letter's lines, one of them indented, and lines in a list item and a quote. Its heading
# wraps at the box's width, where the reading face would balance its lines.
LINES = """# A heading long enough to wrap in this box breaks its lines where the field opening over it does

18 Fennel Street
  Leeds LS2 7EW

Dear Mr Dunmore,
Here is the invitation in `inline code`.

- An item of two lines
  keeps its marker

> Two lines
> quoted here

Many thanks,
K. Haddad"""


# Drafts whose source holds lines the body draws nothing for at its edges, each with
# the words that must stay put.
EDGES = {
    "trailing blank lines": ("Alpha\n\n\n", ["Alpha"]),
    "a heading over a last line": ("# Go\n", ["Go"]),
    "a definition the field wraps": (
        "Para one.\n\n[ref]: https://example.com/a/long/path/that/wraps/at/a/narrow"
        "/width/again/and/again\nAfter the [definition][ref].",
        ["Para", "After"],
    ),
    "an item holding a definition": ("- [link]: /x\n\n- second item", ["second"]),
    "a table": ("| Step | Owner |\n| --- | --- |\n| Freeze | Ana |", ["Owner", "Ana"]),
    "no words": ("", []),
}


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_opening_a_draft_moves_nothing_after_it(engine, request, serve):
    """Lines a draft's body drew nothing for stood no room at rest, where the field
    draws each as a row: blank lines after the last block, a link's definition the
    field wrapped at a phone's width, an item holding only a definition. Opening the
    draft grew its box and moved the page's words below it. A heading's `#` showed with
    the caret on the line below, and a table's cells, set closer on a phone, stood
    wider in the field, moving words aside. A draft with no words stood shorter than the
    one line its field opens with. Each line now stands the room the field gives it, at
    rest and open, in the draft and below it."""
    url = serve(
        leaf_page(
            "Draft edges",
            "<h1>Draft edges</h1>"
            + "".join(
                f'<lf-draft id="e{n}"><pre>{html.escape(source)}</pre></lf-draft>'
                f'<p id="after-e{n}">Below the draft.</p>'
                for n, (source, _) in enumerate(EDGES.values())
            ),
        )
    )
    page = open_page(
        request.getfixturevalue(engine), url, init_script=MARGIN_EDITOR_ROOTS
    )
    page.set_viewport_size({"width": 340, "height": 900})
    below = """(draft, id) => document.getElementById(id).getBoundingClientRect().top
      - draft.getBoundingClientRect().top"""
    for n, (name, (_, words)) in enumerate(EDGES.items()):
        draft = page.locator(f"#e{n}")
        draft.scroll_into_view_if_needed()
        rendered(page)
        shown = draft.evaluate(DRAFT_AS_DRAWN, words)
        after = draft.evaluate(below, f"after-e{n}")
        draft_control(page, "edit", f"e{n}").click()
        expect(draft.locator("leaf-text")).to_be_focused()
        rendered(page)
        editing = draft.evaluate(DRAFT_AS_DRAWN, words)
        for word in words:
            assert editing[word][:2] == pytest.approx(shown[word][:2], abs=1), (
                name,
                word,
                shown,
                editing,
            )
        assert draft.evaluate(below, f"after-e{n}") == pytest.approx(after, abs=1), name
        page.keyboard.press("Escape")
        expect(draft.locator("leaf-text")).to_have_count(0)


def compose(page, words):
    """Put `words` in as an input method does."""
    if page.context.browser.browser_type.name == "chromium":
        session = page.context.new_cdp_session(page)
        end = {"selectionStart": len(words), "selectionEnd": len(words)}
        session.send("Input.imeSetComposition", {"text": words, **end})
        session.send("Input.insertText", {"text": words})
    else:
        # Firefox's driver inserts text as a composition.
        page.keyboard.insert_text(words)


CELLS = r"""| Step | Owner | Day |
| --- | --- | --- |
| Thaw | Bo | noon \| |
| Melt | Cy |  |
| Freeze | Ana | Monday |"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_keys_go_to_a_table_row_s_own_words(engine, request, serve, subtests):
    """End goes to the end of the last cell's words, past an escaped `|` and into a cell
    with none, Home to the start of the first's, and the right arrow takes the caret from
    one to the other. Words typed or composed there stay in the cell. On the empty line
    under a table, in a quote or out of one, End stays on that line."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Cells",
                '<h1>Cells</h1><lf-draft id="cells"><pre>Words.</pre></lf-draft>',
            )
        ),
    )

    def draft():
        draft_control(page, "edit", "cells").click()
        return page.locator("#cells leaf-text")

    for name, opened in (("draft", draft), ("comment", lambda: page_comment(page))):
        with subtests.test(name):
            field = opened()
            expect(field).to_be_focused()
            write(field, CELLS)
            held = CELLS

            def stands(cell, typed, field=field):
                nonlocal held
                held = held.replace(cell, typed)
                assert field.evaluate("field => field.value") == held

            page.keyboard.press("End")
            page.keyboard.type(" at noon")
            stands("| Monday |", "| Monday at noon |")
            page.keyboard.press("Space")
            compose(page, "正午")
            stands("| Monday at noon |", "| Monday at noon 正午 |")
            at = "field => field.selectionStart"
            page.keyboard.press("End")
            last = field.evaluate(at)
            page.keyboard.press("Home")
            stops = [field.evaluate(at)]
            while stops[-1] < last:
                page.keyboard.press("ArrowRight")
                stops.append(field.evaluate(at))
                assert stops[-1] > stops[-2], (stops, held)
            page.keyboard.press("ArrowUp")
            page.keyboard.press("End")
            page.keyboard.type("by then")
            stands("| Cy |  |", "| Cy | by then |")
            page.keyboard.press("ArrowUp")
            page.keyboard.press("End")
            page.keyboard.type(" or so")
            stands(r"noon \| |", r"noon \| or so |")
            for lead in ("", "> ", "- "):
                rest = lead.replace("-", " ")
                held = lead + CELLS.replace("\n", "\n" + rest)
                write(field, held)
                page.keyboard.press("End")
                page.keyboard.type(" at noon")
                stands("| Monday |", "| Monday at noon |")
                page.keyboard.press("Home")
                page.keyboard.type("Deep ")
                stands("| Freeze |", "| Deep Freeze |")
                held += "\n" + rest
                write(field, held)
                page.keyboard.press("End")
                assert field.evaluate(at) == len(held)
                assert field.evaluate("field => field.value") == held


def test_a_new_bullet_moves_the_rows_below_once(browser, serve):
    """Return at the end of a nested item opens a new bullet, which stands as the row
    the prose will draw for it, with its item's room: the words below move once, on
    Return, and the bullet's first letter moves them no further. A field that drew an
    empty item as a bare line moved them twice, the item's room coming only with the
    letter."""
    url = serve(
        leaf_page(
            "New bullet",
            '<h1>New bullet</h1><lf-draft id="list"><pre>- outer item\n'
            "  - nested item\n- next item\n\nClosing words.</pre></lf-draft>",
        )
    )
    page = open_page(browser, url, init_script=MARGIN_EDITOR_ROOTS)
    draft = page.locator("#list")
    draft_control(page, "edit", "list").click()
    expect(draft.locator("leaf-text")).to_be_focused()
    page.keyboard.press("ControlOrMeta+Home")
    page.keyboard.press("ArrowDown")
    page.keyboard.press("End")
    rendered(page)

    def below():
        drawn = draft.evaluate(DRAFT_AS_DRAWN, ["next", "Closing"])
        return [drawn["next"][1], drawn["Closing"][1]]

    before = below()
    page.keyboard.press("Enter")
    rendered(page)
    expect(draft.locator("leaf-text")).to_have_js_property(
        "value", "- outer item\n  - nested item\n  - \n- next item\n\nClosing words."
    )
    opened = below()
    assert all(o - b > 20 for o, b in zip(opened, before, strict=True)), (
        before,
        opened,
    )
    page.keyboard.type("n")
    rendered(page)
    assert below() == pytest.approx(opened, abs=0.01), (opened, below())


def test_a_draft_shows_each_blank_line_as_its_body_does(browser, serve):
    """Return between two paragraphs drew nothing until a word was typed, so the user
    pressed it again and wrote blank lines the prose dropped, and the draft then opened
    with its words moved. Each Return shows a line, a word typed after two Returns or four
    stands where it will stand, and the saved draft keeps its blank lines as typed,
    its body standing a run of them as the lines the field drew, so the draft reopens
    where it read; a code block keeps its blank lines. A draft written with a run,
    opened and saved untouched, records no edit."""
    url = serve(
        leaf_page(
            "Blank lines",
            '<h1>Blank lines</h1><lf-draft id="typed"><pre>Alpha.\n\nBravo.</pre></lf-draft>'
            '<lf-draft id="written"><pre>Alpha.\n\n\n\nBravo.</pre></lf-draft>',
        )
    )
    page = open_page(browser, url, init_script=MARGIN_EDITOR_ROOTS)
    draft = page.locator("#typed")
    editor = draft.locator("leaf-text")
    words = ["Alpha", "Bravo", "Charlie", "two"]
    draft_control(page, "edit", "typed").click()
    expect(editor).to_be_focused()
    rendered(page)
    opened = draft.evaluate(DRAFT_AS_DRAWN, words)
    editor.evaluate("field => field.setSelectionRange(6, 6)")
    editor.press("Enter")
    editor.press("Enter")
    rendered(page)
    returned = draft.evaluate(DRAFT_AS_DRAWN, words)
    assert returned["Bravo"][1] > opened["Bravo"][1] + opened["Alpha"][3] / 2, (
        opened,
        returned,
    )
    page.keyboard.insert_text("Charlie.")
    rendered(page)
    typed = draft.evaluate(DRAFT_AS_DRAWN, words)
    assert typed["Bravo"][1] == pytest.approx(returned["Bravo"][1], abs=1), (
        returned,
        typed,
    )
    expect(editor).to_have_js_property("value", "Alpha.\n\nCharlie.\n\nBravo.")
    editor.press("Enter")
    editor.press("Enter")
    rendered(page)
    returned = draft.evaluate(DRAFT_AS_DRAWN, words)
    page.keyboard.insert_text("D")
    rendered(page)
    typed = draft.evaluate(DRAFT_AS_DRAWN, words)
    assert typed["Bravo"][1] == pytest.approx(returned["Bravo"][1], abs=1), (
        returned,
        typed,
    )
    source = "Alpha.\n\n\n\nBravo.\n\n```\none\n\n\ntwo\n```"
    write(editor, source)
    press_draft_control(page, "save", "typed")
    round_trip(page)
    expect(editor).to_have_count(0)
    shown = draft.evaluate(DRAFT_AS_DRAWN, words)
    draft_control(page, "edit", "typed").click()
    expect(editor).to_be_focused()
    rendered(page)
    expect(editor).to_have_js_property("value", source)
    reopened = draft.evaluate(DRAFT_AS_DRAWN, words)
    for word in ["Alpha", "Bravo", "two"]:
        assert reopened[word] == pytest.approx(shown[word], abs=1), (shown, reopened)
    page.keyboard.press("Escape")
    draft_control(page, "edit", "written").click()
    expect(page.locator("#written leaf-text")).to_be_focused()
    press_draft_control(page, "save", "written")
    expect(page.locator("#written leaf-text")).to_have_count(0)
    edits = [
        event["detail"]["value"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("verb") == "edit"
    ]
    assert edits == [source]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_ime_selection_and_blank_line_caret_truthfulness(engine, request, serve):
    """Engine-dependent draft editing in Chromium and Firefox on one page:

    - Replacing a selection crossing hidden `**` markup via `insert_text` (a real Gecko
      IME composition via `nsITextInputProcessor` in Firefox hitting the
      `insertCompositionText` branch, and `insertText` in Chromium) and via
      `keyboard.type` (Firefox's `insertText` shadow-DOM path) both replace cleanly and
      undo in one step.
    - Unindented blank lines between list items stand outside `.lf-md-item` at the plain
      margin with a truthful caret, while an indented Shift+Enter continuation line stays
      aligned under its item and exits cleanly on double Return."""
    url = serve(
        leaf_page(
            "Draft IME and list blank lines",
            "<h1>Draft IME and list blank lines</h1>"
            '<lf-draft id="inline"><pre>Some **bold** words</pre></lf-draft>'
            '<lf-draft id="loose"><pre>\n\n- \n- Bring a mug\n\n\n- Meet in the hall</pre></lf-draft>'
            '<lf-draft id="tight"><pre>- Alpha\n- Bravo</pre></lf-draft>',
        )
    )
    page = open_page(
        request.getfixturevalue(engine), url, init_script=MARGIN_EDITOR_ROOTS
    )

    # 1. IME composition (`insert_text`) and `keyboard.type` over a cross-markup selection.
    draft_control(page, "edit", "inline").click()
    inline = page.locator("#inline leaf-text")
    expect(inline).to_be_focused()
    rendered(page)
    inline.evaluate("f => f.setSelectionRange(2, 16)")
    page.keyboard.insert_text("Z")
    rendered(page)
    assert inline.evaluate("f => f.value") == "SoZrds"
    page.keyboard.press("ControlOrMeta+z")
    rendered(page)
    assert inline.evaluate("f => f.value") == "Some **bold** words"

    inline.evaluate("f => f.setSelectionRange(2, 16)")
    page.keyboard.type("Z")
    rendered(page)
    assert inline.evaluate("f => f.value") == "SoZrds"
    page.keyboard.press("ControlOrMeta+z")
    rendered(page)
    assert inline.evaluate("f => f.value") == "Some **bold** words"
    page.keyboard.press("Escape")

    # 2. Blank lines between list items stand at the plain margin with a truthful caret.
    measure = """el => [...window.marginEditorRoots.get(el).querySelectorAll('.cm-line')].map(line => ({
      text: line.textContent,
      left: Math.round(line.getBoundingClientRect().left),
      inItem: Boolean(line.closest('.lf-md-item')),
    }))"""
    draft_control(page, "edit", "loose").click()
    loose = page.locator("#loose leaf-text")
    expect(loose).to_be_focused()
    rendered(page)
    rows = loose.evaluate(measure)
    assert len(rows) == 6, rows
    plain_left = rows[0]["left"]
    item_left = rows[2]["left"]
    assert item_left > plain_left + 10, rows
    for idx in (3, 4):
        assert not rows[idx]["inItem"], (idx, rows)
        assert abs(rows[idx]["left"] - plain_left) <= 1, (idx, rows)
    loose.evaluate("f => f.setSelectionRange(18, 18)")
    rendered(page)
    assert caret_truthful_probe(page, page.locator("#loose")) is None
    page.keyboard.press("Escape")

    # 3. Shift+Enter inside a tight item opens an indented continuation line; Enter twice exits.
    draft_control(page, "edit", "tight").click()
    tight = page.locator("#tight leaf-text")
    expect(tight).to_be_focused()
    rendered(page)
    tight.evaluate("f => f.setSelectionRange(7, 7)")
    page.keyboard.press("Shift+Enter")
    rendered(page)
    cont = tight.evaluate(measure)
    assert cont[1]["inItem"], cont
    assert abs(cont[1]["left"] - cont[0]["left"]) <= 1, cont
    assert caret_truthful_probe(page, page.locator("#tight")) is None
    page.keyboard.press("Enter")
    page.keyboard.press("Enter")
    rendered(page)
    exited = tight.evaluate(measure)
    assert not exited[2]["inItem"], exited
    assert abs(exited[2]["left"] - plain_left) <= 1, (plain_left, exited)
    assert caret_truthful_probe(page, page.locator("#tight")) is None


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_caret_before_a_code_chip_stands_where_the_next_letter_lands(
    engine, request, serve
):
    """A collapsed caret just before an inline code span is drawn outside the chip's
    padding, where the next typed letter lands, mid-line and at a line's start."""
    source = "Rate `alpha` next.\n\n`beta` opens this line."
    url = serve(
        leaf_page(
            "Draft chip edge",
            f'<h1>Draft chip edge</h1><lf-draft id="chips"><pre>{source}</pre></lf-draft>',
        )
    )
    page = open_page(
        request.getfixturevalue(engine), url, init_script=MARGIN_EDITOR_ROOTS
    )
    draft_control(page, "edit", "chips").click()
    field = page.locator("#chips leaf-text")
    expect(field).to_be_focused()
    rendered(page)
    for at in (source.index("`alpha`"), source.index("`beta`")):
        field.evaluate("(f, at) => f.setSelectionRange(at, at)", at)
        rendered(page)
        assert caret_truthful_probe(page, page.locator("#chips")) is None, at
    page.keyboard.press("Escape")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_arrow_keys_visit_every_blank_line_of_a_draft(engine, request, serve):
    """Up from a draft's last line visits every line on the way to its first, each
    blank line among them."""
    source = "Alpha\n\nBravo\n\n\nCharlie\n\n\n\nDelta"
    url = serve(
        leaf_page(
            "Draft gaps",
            f'<h1>Draft gaps</h1><lf-draft id="gaps"><pre>{source}</pre></lf-draft>',
        )
    )
    page = open_page(request.getfixturevalue(engine), url)
    draft_control(page, "edit", "gaps").click()
    field = page.locator("#gaps leaf-text")
    expect(field).to_be_focused()
    rendered(page)
    page.keyboard.press("ControlOrMeta+End")
    last = source.count("\n")
    visited = []
    for _ in range(last):
        page.keyboard.press("ArrowUp")
        visited.append(
            field.evaluate(
                "f => f.value.slice(0, f.selectionStart).split('\\n').length - 1"
            )
        )
    assert visited == list(range(last - 1, -1, -1))


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_keys_at_the_edge_of_a_draft_s_words_act_on_what_it_shows(
    engine, request, serve
):
    """Home on a heading went before its hidden `# `, so typed words made the heading a
    paragraph; a double press on a bold first word selected the `**` the first press
    revealed beside it; two pasted paragraphs left the quote they were pasted into;
    and words typed on the blank line between two paragraphs stay on it. Each of these
    keys and gestures acts on what the draft shows instead."""
    url = serve(
        leaf_page(
            "Keys at the edge",
            "<h1>Keys at the edge</h1>"
            '<lf-draft id="heading"><pre># Title here\n\nBody.</pre></lf-draft>'
            '<lf-draft id="bold"><pre>Some **bold words** here.</pre></lf-draft>'
            '<lf-draft id="quote"><pre>Before.\n\n&gt; Quoted here.\n\nAfter.</pre></lf-draft>'
            '<lf-draft id="gap"><pre>Alpha one two.\n\nBravo three four.</pre></lf-draft>',
        )
    )
    page = open_page(request.getfixturevalue(engine), url)
    page.set_viewport_size({"width": 900, "height": 1000})

    draft_control(page, "edit", "heading").click()
    editor = page.locator("#heading leaf-text")
    expect(editor).to_be_focused()
    editor.evaluate("field => field.setSelectionRange(6, 6)")
    page.keyboard.press("Home")
    page.keyboard.insert_text("My ")
    expect(editor).to_have_js_property("value", "# My Title here\n\nBody.")
    page.keyboard.press("Escape")

    spot = word_point(page.locator("#bold .lf-draft-body"), "bold")
    draft_control(page, "edit", "bold").click()
    editor = page.locator("#bold leaf-text")
    expect(editor).to_be_focused()
    rendered(page)
    page.mouse.dblclick(spot["x"], spot["y"])
    page.keyboard.insert_text("Big")
    expect(editor).to_have_js_property("value", "Some **Big words** here.")
    page.keyboard.press("Escape")

    page.evaluate(
        """text => { const scratch = document.createElement('textarea');
        scratch.id = 'scratch'; scratch.value = text; document.body.append(scratch);
        scratch.focus(); scratch.select(); }""",
        "First.\n\nSecond.",
    )
    page.keyboard.press("ControlOrMeta+c")
    page.evaluate("() => document.getElementById('scratch').remove()")
    draft_control(page, "edit", "quote").click()
    editor = page.locator("#quote leaf-text")
    expect(editor).to_be_focused()
    editor.evaluate("field => field.setSelectionRange(23, 23)")
    page.keyboard.press("ControlOrMeta+v")
    expect(editor).to_have_js_property(
        "value", "Before.\n\n> Quoted here.First.\n> \n> Second.\n\nAfter."
    )
    page.keyboard.press("Escape")

    paragraphs = page.locator("#gap .lf-draft-body p")
    above, below = paragraphs.nth(0).bounding_box(), paragraphs.nth(1).bounding_box()
    draft_control(page, "edit", "gap").click()
    editor = page.locator("#gap leaf-text")
    expect(editor).to_be_focused()
    rendered(page)
    page.mouse.click(above["x"] + 60, (above["y"] + above["height"] + below["y"]) / 2)
    page.keyboard.type("Zed")
    expect(editor).to_have_js_property(
        "value", "Alpha one two.\nZed\nBravo three four."
    )
    page.keyboard.press("Escape")


# The source offsets of the code spans whose first letter opens a wrapped row, read from
# where the editor draws the last letter of the word before each span and the span's
# first letter.
ROW_OPENING_SPANS = """async field => {
  const { EditorView } = await import('/vendor/codemirror.esm.js');
  const root = window.marginEditorRoots.get(field);
  const view = EditorView.findFromDOM(root.querySelector('.cm-editor'));
  const text = view.state.doc.toString();
  const out = [];
  for (const { index } of text.matchAll(/ `/g)) {
    const before = view.coordsAtPos(index - 1, 1), first = view.coordsAtPos(index + 2, 1);
    if (before && first && first.top >= before.bottom - 2) out.push(index + 1);
  }
  return out;
}"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_end_on_a_row_stops_before_a_code_span_the_next_row_opens(
    engine, request, serve
):
    """The preview hides a code span's opening backtick, so where a span opens the next
    row, the row's end and the span's first letter stand at the same spot. End took
    either, by the engine's measure of the row, and a letter typed after the backtick
    went into the code. End stops before the backtick, so the letter goes before the
    code."""
    # Equal-width pairs can put a word at the start of nearly every row.
    # Vary the span lengths so several wraps land just before a backtick.
    words = " ".join(f"word{i} `{'x' * i}`" for i in range(1, 25))
    url = serve(
        leaf_page(
            "End", f'<h1>End</h1><lf-draft id="spans"><pre>{words}</pre></lf-draft>'
        )
    )
    page = open_page(
        request.getfixturevalue(engine), url, init_script=MARGIN_EDITOR_ROOTS
    )
    page.set_viewport_size({"width": 900, "height": 1000})
    draft_control(page, "edit", "spans").click()
    editor = page.locator("#spans leaf-text")
    expect(editor).to_be_focused()
    rendered(page)
    opens = editor.evaluate(ROW_OPENING_SPANS)
    assert len(opens) >= 3, opens
    for tick in opens:
        # In the word before the span, where the caret reveals no syntax to rewrap the row.
        editor.evaluate("(field, at) => field.setSelectionRange(at, at)", tick - 3)
        page.keyboard.press("End")
        rendered(page)
        assert editor.evaluate("field => field.selectionStart") == tick
        page.keyboard.type("Z")
        assert editor.evaluate("field => field.value").startswith(f"{words[:tick]}Z`")
        page.keyboard.press("ControlOrMeta+z")
        expect(editor).to_have_js_property("value", words)


def test_a_draft_uses_shared_editing_and_saves_exact_markdown_source(browser, serve):
    """Formatted reading retains exact Markdown through caret placement and editing, at
    a phone's width, where the formatted words wrap most."""
    text = (
        "A **bold invitation**, `literal code`, and [a link](https://example.com). " * 3
    ).strip()
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Draft source",
                f'<h1>Draft source</h1><lf-draft id="source"><pre>{text}</pre></lf-draft>'
                '<lf-sample id="quoted"><lf-draft id="exhibit"><pre>Read-only source.</pre></lf-draft></lf-sample>',
            )
        ),
    )
    resized(page, 390, 844)
    draft = page.locator("#source")
    point = draft.locator(".lf-draft-body").evaluate("""body => {
      const node=body.querySelector('code').firstChild;
      const r=new Range();r.setStart(node,3);r.setEnd(node,4);
      const b=r.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2];
    }""")
    expect(draft.locator(".lf-draft-body strong")).to_have_count(3)
    expect(draft.locator(".lf-draft-body code")).to_have_count(3)
    expect(draft.locator(".lf-draft-body a[href='https://example.com']")).to_have_count(
        3
    )
    _mod_click(page, point[0], point[1])
    editor = draft.locator("leaf-text")
    expect(editor).to_be_focused()
    # Named as the rest of the chrome names it, never by its id: nothing holding this
    # draft has a name, so by its word.
    expect(editor).to_have_attribute("aria-label", "Edit the draft")
    caret = editor.evaluate("el=>el.selectionStart")
    at = text.index("literal code")
    assert at <= caret <= at + len("literal code")
    page.keyboard.insert_text("changed ")
    expect(editor).to_have_js_property(
        "value", text[:caret] + "changed " + text[caret:]
    )
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_have_js_property("value", text)
    write(editor, "Discard **this**.")
    press_draft_control(page, "cancel", "source")
    expect(draft.locator(".lf-draft-body strong")).to_have_count(3)
    draft_control(page, "edit", "source").click()
    expect(editor).to_have_js_property("value", text)
    saved = "Keep **this** and `that` exactly.\nA second line."
    write(editor, saved)
    press_draft_control(page, "save", "source")
    round_trip(page)
    expect(editor).to_have_count(0)
    expect(draft.locator(".lf-draft-body strong")).to_have_text("this")
    expect(draft.locator(".lf-draft-body code")).to_have_text("that")
    # A line typed in the draft stays a line once saved.
    assert draft.locator(".lf-draft-body").inner_text().splitlines() == [
        "Keep this and that exactly.",
        "A second line.",
    ]
    edits = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("verb") == "edit"
    ]
    assert [event["detail"]["value"] for event in edits] == [saved]
    page.locator("#exhibit .lf-draft-body").click(modifiers=["ControlOrMeta"])
    expect(page.locator("#exhibit leaf-text")).to_have_count(0)
    expect(page.locator("#exhibit .lf-draft-body")).to_have_text("Read-only source.")


def test_a_press_away_from_an_open_draft_saves_it(browser, serve):
    """On a phone the user types into a draft and taps elsewhere, expecting it kept, as
    a form keeps what was typed. A press away from the open draft saves it as Save does,
    and the edit names the draft as the chrome does, by its holder's heading here, not
    by its id. A press on the draft's own Discard stays a discard."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Draft notes",
                '<h1>Draft notes</h1><section id="landing"><h2>Landing the branches</h2>'
                '<lf-draft id="q9-note"><pre>\n</pre></lf-draft></section>'
                '<p id="elsewhere">Something else on the page.</p>',
            )
        ),
    )
    resized(page, 390, 844)
    draft = page.locator("#q9-note")
    draft_control(page, "edit", "q9-note").click()
    editor = draft.locator("leaf-text")
    expect(editor).to_be_focused()
    write(editor, "Only the pointer one.")
    press_draft_control(page, "cancel", "q9-note")
    expect(editor).to_have_count(0)
    draft_control(page, "edit", "q9-note").click()
    write(editor, "Land the pointer branch first.")
    page.locator("#elsewhere").click()
    round_trip(page)
    expect(editor).to_have_count(0)
    expect(draft.locator(".lf-draft-body")).to_have_text(
        "Land the pointer branch first.", use_inner_text=True
    )
    edits = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("verb") == "edit"
    ]
    assert [event["detail"]["value"] for event in edits] == [
        "Land the pointer branch first."
    ]
    expect(page.locator(".lf-live")).to_have_text("Edited “Landing the branches”")


def test_a_tap_on_a_link_away_from_a_draft_saves_it_as_the_click_arrives(iphone, serve):
    """Safari sends a tap no click if a control comes into view between the finger's lift
    and the click, as the draft's Edit does once its editor closes. So the editor stays
    until the click, and the tap both saves the draft and follows the link."""
    source = leaf_page(
        "walk",
        '<h1 id="t">Walk</h1><lf-draft id="note"><pre>We meet at nine.</pre></lf-draft>'
        '<p>Read the <a id="link" href="#kit">kit list</a>.</p>'
        '<div style="height: 900px"></div><h2 id="kit">Kit list</h2>',
    )
    page = open_page(None, live_url(serve(source)), context=iphone)
    draft = page.locator("#note")
    draft.get_by_role("button", name="Edit").tap()
    editor = draft.locator("leaf-text")
    expect(editor).to_be_focused()
    page.keyboard.insert_text("Bring lunch. ")
    # The mouse events a tap sends begin after its release and before its click.
    page.evaluate(
        """() => addEventListener("mousemove", () => {
          window.__open = !!document.querySelector("#note leaf-text");
        }, { capture: true, once: true })"""
    )
    with sending(page, "the edit"):
        page.locator("#link").tap()
    assert page.evaluate("window.__open") is True
    expect(editor).to_have_count(0)
    page.wait_for_url("**#kit")


def test_a_rendered_continuation_click_edits_the_exact_source_position(browser, serve):
    """Parser-expanded indentation keeps the native pointer's source coordinate."""
    sources = ["- first\n\tcontinued **target**", "1. first\n\tcontinued **target**"]
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Continuation carets",
                "<h1>Continuation carets</h1>"
                + "".join(
                    f'<lf-draft id="continuation-{i}"><pre>{source}</pre></lf-draft>'
                    for i, source in enumerate(sources)
                ),
            )
        ),
    )
    for i, source in enumerate(sources):
        draft = page.locator(f"#continuation-{i}")
        point = draft.locator(".lf-draft-body strong").evaluate("""strong => {
          const node=strong.firstChild, range=new Range();
          range.setStart(node,2);range.setEnd(node,3);
          const box=range.getBoundingClientRect(),x=box.x+0.01,y=box.y+box.height/2;
          return {x,y,offset:document.caretPositionFromPoint(x,y).offset};
        }""")
        _mod_click(page, point["x"], point["y"])
        editor = draft.locator("leaf-text")
        expect(editor).to_be_focused()
        at = source.index("target") + point["offset"]
        expect(editor).to_have_js_property("selectionStart", at)
        page.keyboard.insert_text("here")
        expect(editor).to_have_js_property("value", source[:at] + "here" + source[at:])
        press_draft_control(page, "cancel", f"continuation-{i}")


def test_a_draft_in_a_question_takes_no_digits_and_answers_from_its_controls(
    browser, serve
):
    """A draft lends its question no digits, so a digit typed while focused on the question
    or in the editor is not a command; its toolbar stays hidden at rest even on a required
    draft until hovered or focused via Tab, hides again when opened by keyboard, and
    Mod+Enter saves cleanly."""
    original = "Keep **this** source editable."
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Draft in an Ask",
                '<h1>Release note</h1><lf-group id="note-decision" label="How should the note read?">'
                '<h2 id="note-decision-h">How should the note read?</h2>'
                f'<lf-draft id="note" required><pre>{original}</pre></lf-draft></lf-group>',
            )
        ),
    )
    question = page.locator("#note-decision")
    editor = page.locator("#note leaf-text")
    tools = page.locator("#note .lf-draft-tools")
    edit = draft_control(page, "edit", "note")
    expect(tools).to_have_css("opacity", "0")

    page.keyboard.press("q")
    expect(question).to_be_focused()
    expect(edit).not_to_have_attribute("aria-keyshortcuts", re.compile(r"\d"))
    page.keyboard.press("1")
    rendered(page)
    expect(editor).to_have_count(0)
    page.keyboard.press("Tab")
    expect(edit).to_be_focused()
    expect(tools).to_have_css("opacity", "1")
    page.keyboard.press("Enter")
    expect(editor).to_be_focused()
    expect(tools).to_have_css("opacity", "0")
    write(editor, "Keep **these** digits: ")
    page.keyboard.type("12")
    saved = "Keep **these** digits: 12"
    expect(editor).to_have_js_property("value", saved)
    page.keyboard.press("ControlOrMeta+Enter")
    round_trip(page)
    expect(editor).to_have_count(0)
    expect(page.locator("#note .lf-draft-body")).to_have_text("Keep these digits: 12")
    edits = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("verb") == "edit"
    ]
    assert [event["detail"]["value"] for event in edits] == [saved]


def test_the_edit_modifier_arms_a_draft_while_another_field_holds_the_keys(
    browser, serve
):
    """The modifier held over a draft's prose arms its Edit while the user is typing in
    another field, which keeps its keys to itself, and letting it go disarms it. The
    pointer comes to the prose before the Edit click's release is over, as input
    overtaking the click's next task does on a loaded machine, and the move is a hover,
    not the end of a drag from Edit."""
    page = open_page(
        clocked(browser, native_frames=True),
        serve(
            leaf_page(
                "Two drafts",
                "<h1>Two drafts</h1>"
                '<lf-draft id="first"><pre>First notes for the release.</pre></lf-draft>'
                '<lf-draft id="second"><pre>Second notes.</pre></lf-draft>',
            )
        ),
    )
    first = page.locator("#first")
    spot = word_point(first.locator(".lf-draft-body"), "release")
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    draft_control(page, "edit", "second").click()
    expect(page.locator("#second leaf-text")).to_be_focused()
    page.mouse.move(spot["x"], spot["y"])
    page.clock.resume()
    rendered(page)
    page.keyboard.down("ControlOrMeta")
    expect(first).to_have_attribute("data-lf-armed", "")
    page.keyboard.up("ControlOrMeta")
    expect(first).not_to_have_attribute("data-lf-armed", "")
    expect(page.locator("#second leaf-text")).to_be_focused()


def test_switching_tabs_while_typing_leaves_the_toolbar_away(
    window_focus_browser, serve
):
    """The window losing focus, as a switch to another tab does, isn't the user leaving
    the editor: the toolbar typing put away stays away when they come back, so a press
    where it stands still lands in the words."""
    url = serve(
        leaf_page(
            "Draft toolbar",
            '<h1>Release note</h1><lf-draft id="note"><pre>Keep this source editable.</pre></lf-draft>',
        )
    )
    context = window_focus_browser.new_context()
    page = context.new_page()
    page.goto(url)
    wait_until_ready(page)
    let_window_focus_go(page)
    tools = page.locator("#note .lf-draft-tools")
    editor = page.locator("#note leaf-text")
    draft_control(page, "edit", "note").click()
    expect(editor).to_be_focused()
    page.keyboard.type(" Now")
    expect(tools).to_have_css("opacity", "0")
    other = context.new_page()
    other.bring_to_front()
    page.wait_for_function("() => !document.hasFocus()", polling=50)
    page.bring_to_front()
    page.wait_for_function("() => document.hasFocus()")
    expect(editor).to_be_focused()
    rendered(page)
    assert tools.evaluate("el => getComputedStyle(el).opacity") == "0"
    assert tools.evaluate("el => getComputedStyle(el).pointerEvents") == "none"


def test_typing_puts_the_toolbar_away_until_the_pointer_comes_to_it(browser, serve):
    """The toolbar stands over the first line's last words, so typing puts it away at
    once, the pointer resting where it opened the editor or not, and the pointer coming
    to it brings it back. Put away, it takes no press: a press that hasn't moved
    places the caret in the words rather than pressing a Discard the user can't see, and
    the toolbar takes presses again once the pointer rests on it or Tab reaches it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Draft toolbar",
                '<h1>Release note</h1><lf-group id="note-decision" label="How should the note read?">'
                '<h2 id="note-decision-h">How should the note read?</h2>'
                '<lf-draft id="note" required><pre>Keep this source editable.</pre></lf-draft></lf-group>',
            )
        ),
    )
    tools = page.locator("#note .lf-draft-tools")
    editor = page.locator("#note leaf-text")
    draft_control(page, "edit", "note").click()
    expect(editor).to_be_focused()
    expect(tools).to_have_css("opacity", "1")
    box = draft_control(page, "save", "note").bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.keyboard.type(" Now")
    expect(tools).to_have_css("opacity", "0")
    page.mouse.down()
    page.mouse.up()
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", "Keep this source editable. Now")
    # A move over the words leaves it away; entering the corner keeps it hidden during
    # the 150 ms dwell so it never appears before it takes presses, then reveals and arms
    # it once the pointer has rested there.
    words = page.locator("#note").bounding_box()
    page.mouse.move(words["x"] + 30, words["y"] + words["height"] / 2)
    assert tools.evaluate("el => getComputedStyle(el).opacity") == "0"
    rendered(page)
    page.clock.install()
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.mouse.move(box["x"] + box["width"] / 2 + 2, box["y"] + box["height"] / 2)
    page.clock.run_for(50)
    assert tools.evaluate("el => getComputedStyle(el).opacity") == "0"
    assert tools.evaluate("el => getComputedStyle(el).pointerEvents") == "none"
    page.clock.run_for(120)
    page.clock.resume()
    expect(tools).to_have_css("opacity", "1")
    expect(tools).to_have_css("pointer-events", "auto")

    page.keyboard.type(" Then")
    expect(tools).to_have_css("opacity", "0")
    page.keyboard.press("Tab")
    expect(draft_control(page, "save", "note")).to_be_focused()
    expect(tools).to_have_css("opacity", "1")
    expect(tools).to_have_css("pointer-events", "auto")


def test_the_draft_box_keeps_reading_native_and_opens_on_edit_or_mod_click(
    browser, serve
):
    """Plain mouse clicks, double-clicks, and drag selections keep a draft in reading
    mode so selecting prose for comments works unobstructed. Holding the edit modifier
    (⌘ on macOS, Ctrl elsewhere) over hovered prose arms the frame and Edit mark,
    modifier-pressing prose opens on mousedown with the caret on that word (even when an
    older selection stands in the draft, or when leaving an edited draft whose press-away
    save completes on release), modifier-clicking a link leaves the link alone, and
    hovering Edit previews the modifier-click route."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Draft entry",
                '<h1>Draft entry</h1><lf-draft id="draft-ops"><pre>'
                "Run the migration and read [the guide](https://example.com) first."
                "</pre></lf-draft>"
                '<lf-draft id="draft-next"><pre>Follow-up notes.</pre></lf-draft>',
            )
        ),
    )
    draft = page.locator("#draft-ops")
    body = draft.locator(".lf-draft-body")
    editor = draft.locator("leaf-text")

    # Plain click and drag selection stay in reading mode.
    spot = word_point(body, "migration")
    page.mouse.click(spot["x"], spot["y"])
    expect(editor).to_have_count(0)

    box = body.bounding_box()
    line = box["y"] + 8
    hold_selection(
        page, (box["x"] + 2, line), (box["x"] + min(150, box["width"] / 2), line)
    )
    held = page.evaluate("() => getSelection().toString()")
    assert held.strip() != "", (
        f"the drag selected nothing, so this says nothing about reading mode: {held!r}"
    )
    page.mouse.up()
    expect(editor).to_have_count(0)
    page.evaluate("() => getSelection().removeAllRanges()")

    # Hovering Edit previews Edit + the platform modifier-click hint.
    pencil = draft_control(page, "edit", "draft-ops")
    pencil.hover()
    preview = page.locator(".lf-preview")
    expect(preview).to_be_visible()
    expect(preview).to_contain_text("Edit")
    expect(preview).to_contain_text(re.compile(r"Or (⌘|Ctrl)-click text"))

    # Holding the edit modifier over prose arms the frame and clears on keyup, link
    # hover, active selection (e.g. ⌘C to copy), and window blur.
    page.mouse.move(spot["x"], spot["y"])
    page.keyboard.down("ControlOrMeta")
    expect(draft).to_have_attribute("data-lf-armed", "")
    link = body.locator("a")
    link.hover()
    expect(draft).not_to_have_attribute("data-lf-armed", "")
    page.mouse.move(spot["x"], spot["y"])
    expect(draft).to_have_attribute("data-lf-armed", "")
    page.evaluate("() => window.dispatchEvent(new Event('blur'))")
    expect(draft).not_to_have_attribute("data-lf-armed", "")
    page.keyboard.up("ControlOrMeta")

    page.mouse.dblclick(spot["x"], spot["y"])
    page.keyboard.down("ControlOrMeta")
    expect(draft).not_to_have_attribute("data-lf-armed", "")
    page.keyboard.up("ControlOrMeta")
    page.evaluate("() => getSelection().removeAllRanges()")

    # Modifier-clicking a link inside the draft does not open the editor.
    page.evaluate(
        "() => document.querySelector('#draft-ops a').addEventListener('click', e => e.preventDefault())"
    )
    link.click(modifiers=["ControlOrMeta"])
    expect(editor).to_have_count(0)

    # Modifier-pressing prose opens on mousedown (before release) with the focus ring
    # painted and the caret on the pressed word, even if another word in the draft was
    # still selected from an earlier gesture.
    at = page.evaluate(
        """(word) => {
            const node = document.createTreeWalker(
              document.querySelector('#draft-ops .lf-draft-body'),
              NodeFilter.SHOW_TEXT).nextNode();
            const start = node.data.indexOf(word);
            const range = document.createRange();
            range.setStart(node, start); range.setEnd(node, start + word.length);
            const r = range.getBoundingClientRect();
            return [r.x + r.width / 2, r.y + r.height / 2, start, word.length];
        }""",
        "migration",
    )
    read_word = word_point(body, "read")
    page.mouse.dblclick(read_word["x"], read_word["y"])
    assert page.evaluate("() => getSelection().toString().trim()") == "read"
    page.keyboard.down("ControlOrMeta")
    try:
        page.mouse.move(at[0], at[1])
        page.mouse.down()
        expect(editor).to_be_focused()
        expect(draft).to_have_css("outline-style", "solid")
        expect(draft).not_to_have_attribute("data-lf-armed", "")
        page.mouse.up()
    finally:
        page.keyboard.up("ControlOrMeta")
    expect(editor).to_be_focused()
    assert (
        page.evaluate(
            "() => getSelection().rangeCount > 0 && "
            "getSelection().containsNode(document.querySelector('#draft-ops .lf-draft-body'), true)"
        )
        is False
    ), "modifier-mousedown left the older reading selection active under the editor"
    caret = page.evaluate(
        "() => { const t = document.querySelector('#draft-ops leaf-text');"
        "        return [t.selectionStart, t.selectionEnd]; }"
    )
    assert caret[0] == caret[1], (
        f"one modifier-click selected a range rather than placing a caret: {caret}"
    )
    assert at[2] <= caret[0] <= at[2] + at[3], (
        f"the box opened with the caret at {caret[0]}, not in the word pressed "
        f"({at[2]}..{at[2] + at[3]})"
    )

    # The chrome inside the box does not dress as a press.
    inside = page.evaluate(
        """() => [...document.querySelectorAll('#draft-ops [data-lf-offer=""]')]
             .filter(el => !el.closest("button"))
        .map((el) => [el.localName, getComputedStyle(el).cursor])"""
    )
    assert inside, "the draft built no generated chrome, so this proves nothing"
    assert all(cursor != "pointer" for _tag, cursor in inside), (
        f"generated chrome inside the draft dresses as a press: {inside}"
    )

    # Escape returns focus to the draft itself, and Edit still reopens cleanly.
    page.keyboard.press("Escape")
    expect(draft).to_be_focused()
    pencil.click()
    expect(editor).to_be_visible()

    # Modifier-pressing a second draft while the first holds unsaved edits opens and
    # focuses the second on mousedown, while releasing completes the first draft's
    # press-away save without pulling focus back.
    write(editor, "Updated migration notes.")
    next_draft = page.locator("#draft-next")
    next_editor = next_draft.locator("leaf-text")
    next_spot = word_point(next_draft.locator(".lf-draft-body"), "Follow-up")
    page.keyboard.down("ControlOrMeta")
    try:
        page.mouse.move(next_spot["x"], next_spot["y"])
        page.mouse.down()
        expect(next_editor).to_be_focused()
        page.mouse.up()
    finally:
        page.keyboard.up("ControlOrMeta")
    round_trip(page)
    expect(editor).to_have_count(0)
    expect(body).to_have_text("Updated migration notes.")
    expect(next_editor).to_be_focused()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_refused_save_from_a_press_away_leaves_the_focus_where_it_went(
    engine, request, serve
):
    """The user leaves one draft by pressing Edit on the next, which saves the first.
    When that save is refused, the first reopens with Retry, and the user keeps typing
    in the second rather than having the focus pulled back. The words stand in the box
    that reopened, so the refusal says nothing of keeping them out of view."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Two drafts",
                "<h1>Two drafts</h1>"
                '<lf-draft id="rn-cli"><pre>CLI notes.</pre></lf-draft>'
                '<lf-draft id="rn-api"><pre>API notes.</pre></lf-draft>',
            )
        ),
    )
    first, second = page.locator("#rn-cli"), page.locator("#rn-api")
    draft_control(page, "edit", "rn-cli").click()
    write(first.locator("leaf-text"), "Changed CLI notes.")
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    draft_control(page, "edit", "rn-api").click()
    holding(page, held, 1, "the first draft's save on a press away")
    expect(second.locator("leaf-text")).to_be_focused()
    held[0].fulfill(status=400, json={"ok": False, "final": True, "error": "refused"})
    expect(draft_control(page, "retry", "rn-cli")).to_have_accessible_name(
        re.compile(r"\bRetry\b")
    )
    expect(second.locator("leaf-text")).to_be_focused()
    expect_panel_says(page, "Draft kept", says=False)
    consume_browser_errors(page, http_error_console(400))


COPIED_DRAFT = leaf_page(
    "Copied draft",
    '<h1>Copied draft</h1><lf-draft id="note"><pre>Saved words.</pre></lf-draft>',
)


@pytest.mark.parametrize("route", ["pointer", "Tab, Enter", "Tab, Space", "finger"])
def test_a_draft_s_copy_takes_the_words_just_typed(browser, serve, route):
    """Copy pressed at once after typing takes every word typed, each Enter a line, by
    whichever route the user reaches it: the pointer, Tab and then Enter or Space, or a
    finger."""
    finger = route == "finger"
    context = allow_clipboard(
        browser.new_context(
            **(
                {"viewport": {"width": 390, "height": 844}, "has_touch": True}
                | {"is_mobile": True}
                if finger
                else {}
            ),
        )
    )
    page = open_page(browser, serve(COPIED_DRAFT), context=context)
    draft_control(page, "edit", "note").click()
    editor = page.locator("#note leaf-text")
    expect(editor).to_be_focused()
    copy = page.locator("#note").get_by_role("button", name="Copy draft")
    typed = "Saved words. Typed now\nThu 7: Dan\nSat 9: Tom"

    def type_and_copy():
        page.keyboard.type(" Typed now\nThu 7: Dan\nSat 9: Tom")
        expect(editor).to_have_js_property("value", typed)
        if route == "pointer":
            # Typing put the toolbar away; the pointer comes to Copy and rests there, which
            # brings it back with its presses (draft.css), and presses at once.
            box = copy.bounding_box()
            page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
            expect(page.locator("#note .lf-draft-tools")).to_have_css(
                "pointer-events", "auto"
            )
            copy.click()
        elif finger:
            copy.tap()
        else:
            while not copy.evaluate("c => c === document.activeElement"):
                page.keyboard.press("Tab")
            page.keyboard.press("Enter" if route == "Tab, Enter" else " ")

    assert copied_text(copy, type_and_copy) == typed


def test_enter_on_a_resting_draft_copies_its_markdown(browser, serve):
    """Where Leaf returns the user to a draft after its save, Enter copies its Markdown,
    as Copy does, and Enter in its open editor still starts a new line."""
    page = open_page(browser, serve(COPIED_DRAFT))
    allow_clipboard(page.context)
    draft = page.locator("#note")
    draft_control(page, "edit", "note").click()
    editor = draft.locator("leaf-text")
    expect(editor).to_be_focused()
    page.evaluate("navigator.clipboard.writeText('cleared')")
    page.keyboard.press("End")
    page.keyboard.press("Enter")
    page.keyboard.type("Second line.")
    wait_for(
        lambda: editor.evaluate("e => e.value"),
        lambda value: value.startswith("Saved words.\n") and "\nSecond line." in value,
        failure="Enter in the editor never started a new line",
    )
    assert page.evaluate("navigator.clipboard.readText()") == "cleared"
    with sending(page, "the escape save"):
        page.keyboard.press("Escape")
    expect(draft).to_be_focused()
    saved = draft.locator(".lf-draft-body")
    expect(saved).to_contain_text("Second line.")
    copy = draft.get_by_role("button", name="Copy draft")
    copied = copied_text(copy, lambda: page.keyboard.press("Enter"))
    assert copied == saved.get_attribute("data-lf-source-words")


def test_enter_on_a_code_block_in_a_draft_copies_that_code(browser, serve):
    """A code block in a draft's words is a block of its own: Enter on it copies its
    code, not the draft's whole Markdown, which Enter copies only on the draft itself."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Draft with code",
                '<h1>Draft with code</h1><lf-draft id="note"><pre>Run this:\n\n'
                "```\nprint(1)\n```\n</pre></lf-draft>",
            )
        ),
    )
    allow_clipboard(page.context)
    block = page.locator("#note .lf-draft-body pre")
    expect(block).to_have_attribute("tabindex", "0")
    block.focus()
    copy = page.get_by_role("button", name="Copy code", exact=True)
    assert copied_text(copy, lambda: page.keyboard.press("Enter")).strip() == "print(1)"


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_first_draft_save_and_refusal_keep_the_local_editor_controls(
    engine, request, serve
):
    """A failed first save retains exact source and usable controls without empty history."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "First draft refusal",
                "<h1>First draft refusal</h1>"
                '<lf-draft id="first-draft"><pre>Original words.</pre></lf-draft>'
                '<p id="following">The following passage stays where the reader found it.</p>',
            )
        ),
    )
    draft = page.locator("#first-draft")
    draft_control(page, "edit", "first-draft").click()
    write(draft.locator("leaf-text"), "Changed words.")
    # The open editor defers the draft's own drawing, which is no hold of the user's
    # on the page.
    assert gestures.drag_is_released(page)
    before = page.locator("#following").bounding_box()
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    press_draft_control(page, "save", "first-draft")
    holding(page, held, 1, "the refused first draft Save")
    expect(draft.locator(".lf-draft-body")).to_have_text("Changed words.")
    # Closing the editor returns focus to the draft itself.
    expect(draft).to_be_focused()
    held[0].fulfill(
        status=400, json={"ok": False, "final": True, "error": "refused first edit"}
    )
    expect(draft.locator("leaf-text")).to_have_js_property("value", "Changed words.")
    expect(draft.locator("leaf-text")).to_be_focused()
    expect(draft.locator(".lf-draft-body")).to_have_text("Original words.")
    expect(draft_control(page, "retry", "first-draft")).to_have_accessible_name(
        re.compile(r"\bRetry\b")
    )
    expect(draft_control(page, "cancel", "first-draft")).to_be_visible()
    assert page.locator("#following").bounding_box() == before
    # The refusal is about the editor the words came back to, which no panel field
    # stands for, so its reason waits in the Leaf menu.
    expect_error_waits_in_menu(page, "Update not saved — refused first edit")
    consume_browser_errors(page, http_error_console(400))


def test_draft_controls_survive_hiding_annotations_and_escape_saves(browser, serve):
    """Editing operations stay in their box while the annotation layer is hidden.

    The toolbar offers Save and Discard: Escape saves changed edits and closes an
    unchanged editor without saving, while Discard throws unsent edits away. The box's
    Copy control copies the Markdown source the box shows, the open editor's while it
    stands."""
    context = allow_clipboard(browser.new_context())
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Local draft controls",
                "<h1>Local draft controls</h1>"
                '<lf-draft id="local"><pre>Saved **source**.</pre></lf-draft>',
            )
        ),
        context=context,
    )
    draft = page.locator("#local")
    # Hidden before the box opens: Go-to doesn't arm over a box that claims Escape.
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    expect(page.locator(CHROME_ROOT)).to_have_attribute(
        "data-lf-annotations-hidden", ""
    )
    edit = draft_control(page, "edit", "local")
    edit.click()
    editor = draft.locator("leaf-text")
    write(editor, "Unsent `source`.")
    page.keyboard.press("Tab")
    expect(draft_control(page, "save", "local")).to_be_focused()
    expect(draft_control(page, "save", "local")).to_be_visible()
    expect(draft_control(page, "cancel", "local")).to_have_accessible_name("Discard")
    expect(draft.locator("[data-lf-draft-action]:visible")).to_have_count(2)
    copy = draft.get_by_role("button", name="Copy draft")
    assert copied_text(copy) == "Unsent `source`."
    draft_control(page, "save", "local").focus()
    with sending(page, "the escape save"):
        page.keyboard.press("Escape")
    expect(editor).to_have_count(0)
    expect(draft).to_be_focused()
    expect(draft.locator(".lf-draft-body")).to_have_text("Unsent source.")
    edit.click()
    expect(editor).to_have_js_property("value", "Unsent `source`.")
    write(editor, "Changed again.")
    press_draft_control(page, "cancel", "local")
    expect(draft).to_be_focused()
    edit.click()
    expect(editor).to_have_js_property("value", "Unsent `source`.")
    page.keyboard.press("Escape")
    expect(draft).to_be_focused()
    assert copied_text(copy) == "Unsent `source`."
    expect(editor).to_have_count(0)
    edits = [
        e["detail"]["value"]
        for e in events_model.read_events(serve.page_dir)
        if e.get("verb") == "edit"
    ]
    assert edits == ["Unsent `source`."]


def test_a_discarded_draft_edit_comes_back(browser, serve):
    """A press on Discard can be a stray one, aimed at the words under the toolbar, so
    it loses nothing for good: ⌘Z takes it back as it takes back any gesture of the
    user's, opening the draft again on the discarded words and sending nothing. The
    discard's notice offers that Undo at the panel field's end, and leaves once the
    words are back. Clicking straight back into the freshly discarded editor and
    pressing ⌘Z restores the discarded words too, while typing first hands ⌘Z back to
    the editor. Multiple discards come back in LIFO order, and after a newer gesture
    ⌘Z takes that one back first, then the discard. Discarding words the draft already
    says leaves nothing to take back."""
    url = serve(
        leaf_page(
            "Discarded draft",
            "<h1>Discarded draft</h1>"
            '<lf-draft id="note"><pre>Saved words.</pre></lf-draft>'
            '<lf-draft id="other"><pre>Other words.</pre></lf-draft>',
        )
    )
    page = open_page(browser, url)
    editor = page.locator("#note leaf-text")
    edit = draft_control(page, "edit", "note")
    typed = "Words typed, then thrown away."

    def edits():
        return [
            e["detail"]["value"]
            for e in events_model.read_events(serve.page_dir)
            if e.get("verb") == "edit"
        ]

    # By pointer: Discard, then the notice's Undo.
    draft_control(page, "edit", "note").click()
    write(editor, typed)
    press_draft_control(page, "cancel", "note")
    expect(editor).to_have_count(0)
    expect(page.locator("#note .lf-draft-body")).to_have_text("Saved words.")
    expect_panel_says(page, "Edit discarded")
    press = field_press(page)
    expect(press.locator(".lf-compose-press-word")).to_have_text("Undo")
    expect(press.locator("kbd")).to_have_text(re.compile(r"^(⌘z|Ctrl\+z)$"))
    press.click()
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", typed)
    # Named as the rest of the chrome names the draft: nothing holding it has a name.
    expect_panel_says(page, "Undone: discarded an edit of the draft")
    expect_panel_says(page, "Edit discarded", says=False)

    # Discard, then ⌘Z from the draft it lands on.
    press_draft_control(page, "cancel", "note")
    expect(editor).to_have_count(0)
    expect(page.locator("#note")).to_be_focused()
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", typed)
    assert edits() == []

    # Reopening the freshly discarded editor and pressing ⌘Z restores the discarded edit;
    # typing first keeps ⌘Z inside the editor for local undo.
    press_draft_control(page, "cancel", "note")
    draft_control(page, "edit", "note").click()
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", "Saved words.")
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", typed)

    press_draft_control(page, "cancel", "note")
    draft_control(page, "edit", "note").click()
    page.keyboard.type(" Fresh")
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_have_js_property("value", "Saved words.")
    press_draft_control(page, "cancel", "note")
    expect(editor).to_have_count(0)

    # A newer gesture takes ⌘Z, so ⌘Z takes that one back first, then the discard.
    other = page.locator("#other leaf-text")
    draft_control(page, "edit", "other").click()
    write(other, "Other words, saved.")
    with sending(page, "the save"):
        press_draft_control(page, "save", "other")
    expect(page.locator("#other .lf-draft-body")).to_have_text("Other words, saved.")
    edit.focus()
    undo(page)
    expect(page.locator("#other .lf-draft-body")).to_have_text("Other words.")
    expect(editor).to_have_count(0)
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", typed)

    # Stacked discards come back in LIFO order.
    press_draft_control(page, "cancel", "note")
    draft_control(page, "edit", "other").click()
    write(other, "Second discarded edit.")
    press_draft_control(page, "cancel", "other")
    page.keyboard.press("ControlOrMeta+z")
    expect(other).to_be_focused()
    expect(other).to_have_js_property("value", "Second discarded edit.")
    write(other, "Other words.")
    page.keyboard.press("Escape")
    expect(other).to_have_count(0)
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", typed)

    write(editor, "Saved words.")
    press_draft_control(page, "cancel", "note")
    expect(editor).to_have_count(0)
    assert "history.undo" not in available_commands(page)


def test_a_reopened_draft_undoes_the_typing_its_saved_words_came_from(browser, serve):
    """The user saves an edit, the agent revises the page around the draft, and the
    user goes back into the draft: ⌘Z there walks back the typing that made the saved
    words, as one editor's history would. Words the agent restates the draft with
    start the history afresh, so neither ⌘Z nor ⇧⌘Z walks into words the agent
    replaced."""
    body = (
        "<h1>{}</h1>"
        '<lf-draft id="note"{}><pre>{}</pre></lf-draft>'
        "<p>Something else on the page.</p>"
    )
    first = leaf_page("Undo across openings", body.format("Notes", "", "First words."))
    page = open_page(browser, live_url(serve(first)))
    editor = page.locator("#note leaf-text")
    shown = page.locator("#note .lf-draft-body")
    draft_control(page, "edit", "note").click()
    write(editor, "Second words.")
    press_draft_control(page, "save", "note")
    round_trip(page)
    expect(editor).to_have_count(0)
    stamp_page(
        serve.page_dir,
        leaf_page(
            "Undo across openings", body.format("Revised notes", "", "First words.")
        ),
        "Revise the heading",
    )
    open_latest(page)
    wait_for_revision(page, 2)
    expect(shown).to_have_text("Second words.")

    # ⌘-click at the words' start: the caret goes where the press put it, not where
    # the typing left it, and the history comes along.
    box = shown.bounding_box()
    _mod_click(page, box["x"] + 1, box["y"] + box["height"] / 2)
    expect(editor).to_be_focused()
    assert editor.evaluate("el => el.selectionStart") == 0
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_have_js_property("value", "First words.")
    press_draft_control(page, "save", "note")
    round_trip(page)
    expect(shown).to_have_text("First words.")
    assert [
        event["detail"]["value"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("verb") == "edit"
    ] == ["Second words.", "First words."]

    stamp_page(
        serve.page_dir,
        leaf_page(
            "Undo across openings",
            body.format("Revised notes", " restated", "Words the agent wrote."),
        ),
        "Restate the note",
    )
    open_latest(page)
    wait_for_revision(page, 3)
    expect(shown).to_have_text("Words the agent wrote.")
    draft_control(page, "edit", "note").click()
    expect(editor).to_be_focused()
    for chord in ("ControlOrMeta+z", "ControlOrMeta+Shift+z"):
        page.keyboard.press(chord)
        expect(editor).to_have_js_property("value", "Words the agent wrote.")


def test_saved_words_survive_a_later_revision_that_still_marks_the_draft(
    browser, serve
):
    """The agent rewrites the user's draft and marks it `restated`, the user edits and
    saves the rewrite, and the agent then changes another part of the page with the mark
    still on the draft: the user's words stay on the page."""
    body = '<h1>{}</h1><lf-draft id="note"{}><pre>{}</pre></lf-draft>'
    revise = lambda *parts: stamp_page(
        serve.page_dir, leaf_page("Notice", body.format(*parts)), "Revise the notice"
    )
    page = open_page(
        browser,
        live_url(serve(leaf_page("Notice", body.format("Notice", "", "Rent rises.")))),
    )
    shown = page.locator("#note .lf-draft-body")

    def save(words):
        draft_control(page, "edit", "note").click()
        write(page.locator("#note leaf-text"), words)
        press_draft_control(page, "save", "note")
        round_trip(page)
        expect(shown).to_have_text(words)

    save("Rent rises by five.")
    revise("Notice", " restated", "Rent rises by ten.")
    wait_for_revision(page, 2)
    expect(shown).to_have_text("Rent rises by ten.")
    save("Rent stays as it is.")
    revise("Notice to tenants", " restated", "Rent rises by ten.")
    wait_for_revision(page, 3)
    expect(page.locator("h1")).to_have_text("Notice to tenants")
    expect(shown).to_have_text("Rent stays as it is.")


PRICE_EMAIL = """Hi all,

Prices go up on 1 February.

Wages are up 22%. We open late on Sundays.

We have put in a training board.

Jo"""
BOARD = "We have put in a training board.\n\n"


def email_page(words):
    return leaf_page(
        "Email", f'<h1>Email</h1><lf-draft id="email"><pre>{words}</pre></lf-draft>'
    )


def edit_email(page, before):
    """Open the email's editor with the caret after `before`."""
    draft_control(page, "edit", "email").click()
    editor = page.locator("#email leaf-text")
    expect(editor).to_be_focused()
    at = PRICE_EMAIL.index(before) + len(before)
    editor.evaluate("(el, at) => el.setSelectionRange(at, at)", at)
    return editor


def saved_edits(page_dir):
    return [
        event["detail"]["value"]
        for event in events_model.read_events(page_dir)
        if event["kind"] == "action"
    ]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_save_holds_the_user_s_words_and_a_version_s_changes(engine, request, serve):
    """The agent takes out one paragraph and adds another while the user types in a third.
    The user types on in the word they were in, the page reloads, and the save holds
    both writers' changes."""
    page = open_page(
        request.getfixturevalue(engine), live_url(serve(email_page(PRICE_EMAIL)))
    )
    editor = edit_email(page, "We open la")
    page.keyboard.type("XX")
    own = PRICE_EMAIL.replace("late", "laXXte")
    expect(editor).to_have_js_property("value", own)
    revised = f"{PRICE_EMAIL.replace(BOARD, '')}\n\nAsk us anything."
    stamp_page(serve.page_dir, email_page(revised), "Board out")
    wait_for_revision(page, 2)
    expect(editor).to_have_js_property("value", own)
    page.keyboard.type("YY")
    expect(editor).to_have_js_property("value", own.replace("XX", "XXYY"))
    round_trip(page)
    page.reload()
    wait_until_ready(page)
    press_draft_control(page, "save", "email")
    round_trip(page)
    assert saved_edits(serve.page_dir) == [revised.replace("late", "laXXYYte")]


def test_a_change_to_one_paragraph_keeps_the_others(browser, serve):
    """The agent adds emphasis to a draft's second paragraph. Each paragraph below it
    stays the element the user was reading, so its pictures and focus stay too."""
    page = open_page(browser, live_url(serve(email_page(PRICE_EMAIL))))
    words = page.locator("#email .lf-draft-body p")
    below = [words.nth(at).element_handle() for at in range(2, 5)]
    said = [paragraph.inner_text() for paragraph in below]
    revised = PRICE_EMAIL.replace("1 February", "**1 February**")
    stamp_page(serve.page_dir, email_page(revised), "Date in bold")
    wait_for_revision(page, 2)
    expect(words.locator("strong")).to_have_text("1 February")
    assert [
        paragraph.evaluate("p => p.isConnected && p.innerText") for paragraph in below
    ] == said


def test_a_save_tints_the_paragraphs_a_version_changed(browser, serve):
    """While the user adds to a draft's last line, a version changes a date above it. Once
    they save, the paragraph with the date takes the tint a version's changes take, and
    theirs doesn't. Their next save, which takes in nothing, tints nothing."""
    page = open_page(browser, live_url(serve(email_page(PRICE_EMAIL))))
    editor = edit_email(page, "Jo")
    page.keyboard.type(" and Mel")
    stamp_page(
        serve.page_dir,
        email_page(PRICE_EMAIL.replace("1 February", "1 March")),
        "March",
    )
    wait_for_revision(page, 2)
    page.evaluate("() => {" + HOLD_MOTION + "}")
    tinted = """() => window.__lfHeld.splice(0).map(({ effect }) => effect)
        .filter((effect) => effect.getKeyframes().some((frame) => 'backgroundColor' in frame))
        .map((effect) => effect.target.textContent)"""
    page.keyboard.press("Escape")
    round_trip(page)
    expect(page.locator("#email .lf-draft-body")).to_contain_text("1 March")
    assert page.evaluate(tinted) == ["Prices go up on 1 March."]

    draft_control(page, "edit", "email").click()
    expect(editor).to_be_focused()
    page.keyboard.type(" and Ann")
    page.keyboard.press("Escape")
    round_trip(page)
    expect(page.locator("#email .lf-draft-body")).to_contain_text("Jo and Mel and Ann")
    assert page.evaluate(tinted) == []


def test_a_save_puts_back_nothing_the_user_undid(browser, serve):
    """The agent takes out a paragraph the user has begun to change. They undo that and
    save, and the paragraph stays out."""
    page = open_page(browser, live_url(serve(email_page(PRICE_EMAIL))))
    editor = edit_email(page, "a training")
    page.keyboard.type("x")
    revised = PRICE_EMAIL.replace(BOARD, "")
    stamp_page(serve.page_dir, email_page(revised), "Board out")
    wait_for_revision(page, 2)
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_have_js_property("value", PRICE_EMAIL)
    page.keyboard.press("Escape")
    expect(editor).to_have_count(0)
    round_trip(page)
    expect(page.locator("#email .lf-draft-body")).not_to_contain_text("training board")
    assert saved_edits(serve.page_dir) == []


def test_an_undone_save_waits_for_resume_writing_across_a_reload(
    browser, serve, one_user
):
    """The user saves an edit and undoes it, and the draft reads as it did before. A
    reload and a second tab show it closed on those words too. Edit opens on them, and
    leaving with nothing typed saves nothing. Resume writing still opens on the undone
    words, and a reload then keeps the editor open on them, for the user to save."""
    url = serve(email_page("Open Monday."))
    page = open_page(browser, url, context=one_user)
    editor = page.locator("#email leaf-text")
    shown = page.locator("#email .lf-draft-body")
    draft_control(page, "edit", "email").click()
    write(editor, "Open Tuesday.")
    with sending(page, "the save"):
        page.locator("h1").click()
    expect(shown).to_have_text("Open Tuesday.")
    undo(page)
    expect(shown).to_have_text("Open Monday.")

    page.reload()
    wait_until_ready(page)
    second = open_page(browser, url, context=one_user)
    for tab in (page, second):
        expect(tab.locator("#email .lf-draft-body")).to_have_text("Open Monday.")
        expect(tab.locator("#email leaf-text")).to_have_count(0)
        tab.locator("h1").click()
        round_trip(tab)

    for leave in (
        page.locator("h1").click,
        lambda: page.keyboard.press("Escape"),
        lambda: press_draft_control(page, "save", "email"),
        lambda: press_draft_control(page, "cancel", "email"),
    ):
        draft_control(page, "edit", "email").click()
        expect(editor).to_have_js_property("value", "Open Monday.")
        leave()
        expect(editor).to_have_count(0)
        expect(shown).to_have_text("Open Monday.")
        round_trip(page)
    assert saved_edits(serve.page_dir) == ["Open Tuesday."]

    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(editor).to_have_js_property("value", "Open Tuesday.")
    page.reload()
    wait_until_ready(page)
    expect(editor).to_have_js_property("value", "Open Tuesday.")
    with sending(page, "the save"):
        press_draft_control(page, "save", "email")
    assert saved_edits(serve.page_dir) == ["Open Tuesday.", "Open Tuesday."]


def test_undone_words_stay_out_of_the_next_edit(browser, serve):
    """The user adds a sentence to a draft, saves and undoes it, and later adds another
    paragraph. What they save holds that alone, and the agent never hears the sentence
    they took back as theirs."""
    page = open_page(browser, serve(email_page("Open Monday.")))
    editor = page.locator("#email leaf-text")
    shown = page.locator("#email .lf-draft-body")
    draft_control(page, "edit", "email").click()
    write(editor, "Open Monday. Bring a coat.")
    with sending(page, "the save"):
        page.locator("h1").click()
    undo(page)
    expect(shown).to_have_text("Open Monday.")
    draft_control(page, "edit", "email").click()
    expect(editor).to_have_js_property("value", "Open Monday.")
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.type(" Ask for Mel.")
    with sending(page, "the save"):
        page.locator("h1").click()
    assert saved_edits(serve.page_dir)[1:] == ["Open Monday. Ask for Mel."]


def test_undone_words_typed_again_are_saved(browser, serve):
    """The user adds one letter, saves and undoes it, then opens the draft and types that
    letter again. The draft then holds the very words they undid, and the save sends them."""
    page = open_page(browser, serve(email_page("Open Monday")))
    shown = page.locator("#email .lf-draft-body")
    for _ in range(2):
        expect(shown).to_have_text("Open Monday")
        draft_control(page, "edit", "email").click()
        page.keyboard.press("ControlOrMeta+End")
        page.keyboard.type(".")
        with sending(page, "the save"):
            press_draft_control(page, "save", "email")
        expect(shown).to_have_text("Open Monday.")
        if not saved_edits(serve.page_dir)[1:]:
            undo(page)
    assert saved_edits(serve.page_dir) == ["Open Monday.", "Open Monday."]


def test_an_undone_edit_saved_again_keeps_what_a_version_added(browser, serve):
    """The user changes one paragraph, takes another out, saves and undoes it, and the
    agent adds a paragraph. The page reloads with the draft closed, and Resume writing
    opens on the undone words. What the user saves from there holds their words and the agent's
    paragraph, and the one they took out stays out."""
    page = open_page(browser, live_url(serve(email_page(PRICE_EMAIL))))
    editor = page.locator("#email leaf-text")
    own = PRICE_EMAIL.replace("late", "till six").replace(BOARD, "")
    draft_control(page, "edit", "email").click()
    write(editor, own)
    with sending(page, "the save"):
        page.locator("h1").click()
    undo(page)
    stamp_page(
        serve.page_dir, email_page(f"{PRICE_EMAIL}\n\nAsk us anything."), "Ask us"
    )
    wait_for_revision(page, 2)
    page.reload()
    wait_until_ready(page)
    expect(editor).to_have_count(0)
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(editor).to_have_js_property("value", own)
    page.keyboard.type(" and Mel")
    with sending(page, "the save"):
        page.locator("h1").click()
    assert saved_edits(serve.page_dir)[1:] == [f"{own} and Mel\n\nAsk us anything."]


@pytest.mark.parametrize("typed", ["", " Bring a coat."], ids=["saved", "typed on"])
def test_two_undone_saves_leave_the_newest_words_once(browser, serve, one_user, typed):
    """The user saves a draft twice, and in one case types on without saving. They undo
    both saves in another tab, close both and open the page later. The draft reads as it
    did before either save. It stands closed after the saves alone, and open on words
    typed since. It holds the newest words once, and a save from there sends those."""
    url = live_url(serve(email_page("Open Monday.")))
    page = open_page(browser, url, context=one_user)
    for words in ("Open Tuesday.", "Open Wednesday."):
        draft_control(page, "edit", "email").click()
        write(page.locator("#email leaf-text"), words)
        with sending(page, "the save"):
            page.locator("h1").click()
    if typed:
        draft_control(page, "edit", "email").click()
        page.keyboard.type(typed)
        round_trip(page)
    other = open_page(browser, url, context=one_user)
    undo(other)
    undo(other)
    page.close()
    other.close()

    page = open_page(browser, url, context=one_user)
    editor = page.locator("#email leaf-text")
    expect(page.locator("#email .lf-draft-body")).to_have_text("Open Monday.")
    expect(editor).to_have_count(1 if typed else 0)
    if not typed:
        page.locator("h1").click()
        round_trip(page)
        assert len(saved_edits(serve.page_dir)) == 2
        page.keyboard.press("g")
        page.keyboard.press("i")
    newest = f"Open Wednesday.{typed}"
    expect(editor).to_have_js_property("value", newest)
    with sending(page, "the save"):
        press_draft_control(page, "save", "email")
    assert saved_edits(serve.page_dir)[2:] == [newest]


def test_words_kept_from_an_earlier_visit_wait_until_the_user_types_or_saves(
    browser, serve, one_user
):
    """The user closes the page halfway through a sentence, and the agent rewrites that
    paragraph. They open the page later and press elsewhere on it, or walk past the draft
    with Tab first, and that sends nothing: the editor stands open on their words. Escape
    closes it on the agent's paragraph, and Edit opens their words again. Once they type
    on, a press elsewhere saves."""
    url = live_url(serve(email_page("Open Monday.")))
    page = open_page(browser, url, context=one_user)
    draft_control(page, "edit", "email").click()
    write(page.locator("#email leaf-text"), "Open Tuesday, and")
    round_trip(page)
    page.close()
    stamp_page(serve.page_dir, email_page("Open Monday at nine."), "Tighten")

    page = open_page(browser, url, context=one_user)
    editor = page.locator("#email leaf-text")
    expect(editor).to_have_js_property("value", "Open Tuesday, and")
    page.locator("h1").click()
    editor.focus()
    page.keyboard.press("Tab")
    expect(editor).not_to_be_focused()
    page.locator("h1").click()
    round_trip(page)
    expect(editor).to_have_js_property("value", "Open Tuesday, and")

    editor.focus()
    page.keyboard.press("Escape")
    expect(editor).to_have_count(0)
    expect(page.locator("#email .lf-draft-body")).to_have_text("Open Monday at nine.")
    round_trip(page)
    assert saved_edits(serve.page_dir) == []

    draft_control(page, "edit", "email").click()
    expect(editor).to_have_js_property("value", "Open Tuesday, and")
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.type(" Friday.")
    with sending(page, "the save"):
        page.locator("h1").click()
    assert saved_edits(serve.page_dir) == ["Open Tuesday, and Friday."]


def test_a_discard_taken_back_is_saved_by_leaving(browser, serve):
    """The user types in a draft, discards it and takes the discard back. The words are
    this visit's, so leaving the editor saves them, as it would have before."""
    page = open_page(browser, serve(email_page("Open Monday.")))
    editor = page.locator("#email leaf-text")
    draft_control(page, "edit", "email").click()
    write(editor, "Open Tuesday.")
    press_draft_control(page, "cancel", "email")
    expect(editor).to_have_count(0)
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_have_js_property("value", "Open Tuesday.")
    with sending(page, "the save"):
        page.locator("h1").click()
    assert saved_edits(serve.page_dir) == ["Open Tuesday."]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_an_untouched_draft_takes_a_version_s_words_and_an_unsent_edit_saves(
    engine, request, serve
):
    page = open_page(
        request.getfixturevalue(engine), live_url(serve(email_page("Open Monday.")))
    )
    editor = page.locator("#email leaf-text")
    shown = page.locator("#email .lf-draft-body")
    draft_control(page, "edit", "email").click()
    expect(editor).to_be_focused()
    stamp_page(serve.page_dir, email_page("Open Tuesday."), "Tuesday")
    wait_for_revision(page, 2)
    page.locator("h1").click()
    expect(editor).to_have_count(0)
    expect(shown).to_have_text("Open Tuesday.")
    round_trip(page)
    assert saved_edits(serve.page_dir) == []

    draft_control(page, "edit", "email").click()
    expect(editor).to_be_focused()
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.type(" Bring a coat.")
    round_trip(page)
    page.reload()
    wait_until_ready(page)
    expect(editor).to_have_js_property("value", "Open Tuesday. Bring a coat.")
    stamp_page(serve.page_dir, email_page("Open Wednesday."), "Wednesday")
    wait_for_revision(page, 3)
    press_draft_control(page, "save", "email")
    expect(shown).to_have_text("Open Tuesday. Bring a coat.")
    round_trip(page)
    assert saved_edits(serve.page_dir) == ["Open Tuesday. Bring a coat."]


def test_a_save_the_agents_rewrite_overtakes_keeps_the_users_words(browser, serve):
    """The user saves a draft as a rewrite of it, marked `restated`, goes live: their
    words come back in the open editor, and Retry saves them over the rewrite."""
    source = lambda mark, words: leaf_page(
        "Notice",
        f'<h1>Notice</h1><lf-draft id="note"{mark}><pre>{words}</pre></lf-draft>',
    )
    page = open_page(browser, live_url(serve(source("", "Rent rises."))))
    draft_control(page, "edit", "note").click()
    editor = page.locator("#note leaf-text")
    write(editor, "Rent stays as it is.")
    with (
        page.expect_response(
            lambda response: "/api/event" in response.url and response.status == 400
        ) as refused,
        hold_routes(page, "**/api/event") as held,
    ):
        press_draft_control(page, "save", "note")
        holding(page, held, 1, "the save")
        stamp_page(serve.page_dir, source(" restated", "Rent rises by ten."), "Rewrite")
    assert refused.value.json()["error"] == (
        "The agent has rewritten this; try again on the latest version"
    )
    wait_for_revision(page, 2)
    expect(editor).to_have_js_property("value", "Rent stays as it is.")
    consume_browser_errors(page, http_error_console(400))

    draft_control(page, "retry", "note").click()
    round_trip(page)
    expect(editor).to_have_count(0)
    expect(page.locator("#note .lf-draft-body")).to_have_text("Rent stays as it is.")


def test_a_letter_composed_over_a_selection_is_one_undo_step_in_firefox(
    firefox_browser, serve
):
    """A letter an input method commits over a selection is one step ⌘Z takes back
    with the words it replaced. Firefox sends the deletion and the letter as two inputs
    one after the other, and here, after an edit the user took back, the draft hears
    both after they happen: words it loaded back into the editor from the first would
    wipe the editor's history, leaving ⌘Z nothing to take back (the seeded draft fuzz
    test's seed 1)."""
    page = open_page(
        firefox_browser,
        serve(
            leaf_page("Composed", '<lf-draft id="note"><pre>Words.</pre></lf-draft>')
        ),
    )
    editor = page.locator("#note leaf-text")
    draft_control(page, "edit", "note").click()
    expect(editor).to_be_focused()
    page.keyboard.press("End")
    page.keyboard.type("!")
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_have_js_property("value", "Words.")
    page.keyboard.press("Shift+ArrowLeft")
    page.keyboard.insert_text("Z")
    expect(editor).to_have_js_property("value", "WordsZ")
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_have_js_property("value", "Words.")


def test_an_open_edit_back_to_the_authored_text_survives_reload(browser, serve):
    """An open editor's words come back on reload whenever they differ from the
    current text, words that walk a saved edit back to the authored text included."""
    url = serve(
        leaf_page(
            "Walk back",
            '<h1>Walk back</h1><lf-draft id="walk"><pre>Authored words.</pre></lf-draft>',
        )
    )
    page = open_page(browser, url)
    draft = page.locator("#walk")
    draft_control(page, "edit", "walk").click()
    write(draft.locator("leaf-text"), "Saved words.")
    press_draft_control(page, "save", "walk")
    round_trip(page)
    draft_control(page, "edit", "walk").click()
    write(draft.locator("leaf-text"), "Authored words.")
    page.reload()
    wait_until_ready(page)
    expect(draft.locator("leaf-text")).to_have_js_property("value", "Authored words.")
    expect(draft.locator(".lf-draft-body")).to_have_text("Saved words.")


def test_unsent_draft_restores_saved_caret_in_a_new_tab_and_save_clears_it(
    browser, serve, one_user
):
    """Opening a page with an unsent lf-draft in a new tab restores the saved caret on
    mount without tab-local checkpoint focus, and saving clears it so Edit starts at
    the end again."""
    url = serve(
        leaf_page(
            "Draft caret",
            '<h1>Draft caret</h1><lf-draft id="note"><pre>Alpha beta.</pre></lf-draft>',
        )
    )
    caret = "field => [field.selectionStart, field.selectionEnd]"
    page = open_page(browser, url, context=one_user)
    draft = page.locator("#note")
    draft_control(page, "edit", "note").click()
    editor = draft.locator("leaf-text")
    write(editor, "Alpha beta gamma.")
    for _ in range(len(" beta gamma.")):
        page.keyboard.press("ArrowLeft")
    assert editor.evaluate(caret) == [5, 5]
    wait_for(
        lambda: stored_draft_text(page, "widget:edit:note"),
        lambda text: text == "Alpha beta gamma.",
        failure="the lf-draft edit never reached the server",
    )
    page.close()

    reopened = open_page(browser, url, context=one_user)
    reopened_editor = reopened.locator("#note leaf-text")
    expect(reopened_editor).to_have_js_property("value", "Alpha beta gamma.")
    expect(reopened_editor).not_to_be_focused()
    assert reopened_editor.evaluate(caret) == [5, 5]
    for _ in range(10):
        reopened.keyboard.press("Tab")
        if reopened.evaluate(
            "() => document.activeElement?.matches('#note leaf-text')"
        ):
            break
    expect(reopened_editor).to_be_focused()
    reopened.keyboard.type("Z")
    expect(reopened_editor).to_have_js_property("value", "AlphaZ beta gamma.")

    press_draft_control(reopened, "save", "note")
    round_trip(reopened)
    reopened.reload()
    wait_until_ready(reopened)
    draft_control(reopened, "edit", "note").click()
    expect(reopened_editor).to_be_focused()
    end = len("AlphaZ beta gamma.")
    assert reopened_editor.evaluate(caret) == [end, end]


# Chrome for Android: its user agent puts CodeMirror on EditContext, which only
# Chromium has, so Firefox would take Android's paths without it.
@pytest.mark.parametrize(
    ("engine", "android"), [("browser", False), ("chromium_browser", True)]
)
def test_document_edit_enter_adds_a_line_and_modified_enter_saves_exact_source(
    engine, request, serve, android
):
    browser = request.getfixturevalue(engine)
    context = browser.new_context(
        user_agent=(
            "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/155.0.8059.12 Mobile Safari/537.36"
        )
        if android
        else None,
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Markdown source editing",
                "<h1>Markdown source editing</h1>"
                '<lf-draft id="source"><pre>Original **source**.</pre></lf-draft>',
            )
        ),
        context=context,
    )
    draft = page.locator("#source")
    draft_control(page, "edit", "source").click()
    editor = draft.locator("leaf-text")
    write(editor, "First **paragraph**.")
    editor.press("End")
    # Return begins a line, twice a paragraph, and in a list the next item. On Android,
    # CodeMirror holds each Return for a frame, so every step waits for the one before.
    exact = "First **paragraph**."
    for typed, put in (
        (None, "\n"),
        ("Second line.", "Second line."),
        (None, "\n"),
        (None, "\n"),
        ("- `One`", "- `One`"),
        (None, "\n- "),
        ("Two", "Two"),
    ):
        if typed is None:
            editor.press("Enter")
        else:
            page.keyboard.insert_text(typed)
        exact += put
        expect(editor).to_have_js_property("value", exact)
    assert exact == "First **paragraph**.\nSecond line.\n\n- `One`\n- Two"
    assert not [
        e for e in events_model.read_events(serve.page_dir) if e.get("verb") == "edit"
    ]
    with sending(page, "the exact source edit"):
        editor.press("ControlOrMeta+Enter")
    expect(editor).to_have_count(0)
    assert draft.locator(".lf-draft-body > p").inner_text().splitlines() == [
        "First paragraph.",
        "Second line.",
    ]
    expect(draft.locator(".lf-draft-body strong")).to_have_text("paragraph")
    expect(draft.locator(".lf-draft-body li")).to_have_text(["One", "Two"])
    edits = [
        e for e in events_model.read_events(serve.page_dir) if e.get("verb") == "edit"
    ]
    assert [e["detail"]["value"] for e in edits] == [exact]


def test_words_composed_after_a_fence_go_below_it(browser, serve):
    """Words an input method composes after a fence's closing marks start the line below
    them, as typed words do, so the marks still close the code."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Composing after code",
                "<h1>Composing after code</h1>"
                '<lf-draft id="source"><pre>Alpha.</pre></lf-draft>',
            )
        ),
    )
    draft_control(page, "edit", "source").click()
    editor = page.locator("#source leaf-text")
    write(editor, "```\ncode\n```")
    editor.press("ControlOrMeta+End")
    compose(page, "x")
    expect(editor).to_have_js_property("value", "```\ncode\n```\nx")


# The places where the field hides or covers a space or a line break: source with `^` at
# the caret, and the words typed there.
HIDING_PLACES = {
    "a wrapped line": ("We moved^\nand it helped.", " it now"),
    "a wrapped line, two spaces typed": ("We moved.^\nAnd it helped.", "  It did"),
    "a wrapped line ending in a space": ("We moved^ \nand it helped.", " it now"),
    "above an empty last line": ("Alpha.\n\n^\n", "one two"),
    "an item's wrapped line": ("- We moved^\n  and it helped.", " it now"),
    "an item's start": ("- ^We moved.", "now it "),
    "a quote's wrapped line": ("> We moved^\n> and it helped.", " it now"),
    "a quote's start": ("> ^We moved.", "now it "),
    "a break of two spaces": ("We moved^  \nand it helped.", " it now"),
    "a backslash ending its line": ("We moved^\\\nand it helped.", " it now"),
    "a double space": ("We^  moved.", " it now"),
    "a heading": ("# We^\n\nmoved.", " it now"),
    "an underlined heading": ("We^\nmoved\n---", " it now"),
    "a code span": ("We `moved^` it.", " it now"),
    "a wrapped code span": ("We `moved^\nit`.", " it now"),
    "bold words": ("We **moved^\nit**.", " it now"),
    "a link's words": ("We [moved^\nit](https://a.example).", " it now"),
    "code in an item": ("- We\n  ```\n  moved^\n  ```", " it now"),
    "a head's cell": ("| We^ | it |\n| - | - |\n| moved | it |", " it now"),
    "a cell": ("| a | b |\n| - | - |\n| We^ | it |", " it now"),
    "a cell's start": ("| a | b |\n| - | - |\n| We | ^it |", "now it "),
    "a last cell": ("| a | b |\n| - | - |\n| We | it^ |", " it now"),
    "an empty cell": ("| a | b |\n| - | - |\n| We | ^ |", "it now"),
    "a row left open": ("| a | b |\n| - | - |\n| We | it^", " it now"),
}


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_words_typed_where_a_space_or_break_is_hidden_stay_as_typed(
    engine, request, serve, subtests
):
    """The field draws a draft without some of its source's spaces and line breaks, as
    where it joins the lines a source wraps. Words typed beside one go in as they were
    typed, spaces and all, in a draft and in a comment. In a draft, coming to a wrapped
    line's end by key moves none of its words, undo takes back what was typed there, and
    Backspace at the start of the line below joins the two."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Hidden spaces",
                '<h1>Hidden spaces</h1><lf-draft id="hides"><pre>Words.</pre></lf-draft>',
            )
        ),
        init_script=MARGIN_EDITOR_ROOTS,
    )
    draft = page.locator("#hides")
    value = "field => field.value"
    place = "(field, at) => field.setSelectionRange(at, at)"

    def types_whole(field):
        expect(field).to_be_focused()
        for name, (marked, typed) in HIDING_PLACES.items():
            before, after = marked.split("^")
            write(field, before + after)
            field.evaluate(place, len(before))
            page.keyboard.type(typed)
            assert field.evaluate(value) == before + typed + after, name

    with subtests.test("draft"):
        draft_control(page, "edit", "hides").click()
        field = draft.locator("leaf-text")
        types_whole(field)
        source = "We moved the cache\nand builds got faster."
        write(field, source)
        field.evaluate(place, source.index("cache"))
        rendered(page)
        words = ["cache", "and", "faster"]
        stood = draft.evaluate(DRAFT_AS_DRAWN, words)
        for _ in "cache":
            page.keyboard.press("ArrowRight")
        rendered(page)
        assert draft.evaluate(DRAFT_AS_DRAWN, words) == stood
        page.keyboard.type(" for good")
        page.keyboard.press("ControlOrMeta+z")
        assert field.evaluate(value) == source
        page.keyboard.press("Space")
        compose(page, "正午")
        page.keyboard.type(" for good")
        assert field.evaluate(value) == source.replace("cache", "cache 正午 for good")
        write(field, source)
        field.evaluate(place, source.index("and"))
        page.keyboard.press("Backspace")
        assert field.evaluate(value) == source.replace("\n", "")
        page.keyboard.press("Escape")

    with subtests.test("comment"):
        types_whole(page_comment(page))


def test_draft_comparison_detects_format_changes_but_not_the_same_current_edit(
    browser, serve
):
    first = leaf_page(
        "Markdown revision comparison",
        "<h1>Markdown revision comparison</h1>"
        '<lf-draft id="source"><pre>Keep **these** words.</pre></lf-draft>'
        '<p id="following">Following passage.</p>',
    )
    url = serve(first)
    _publish(
        serve.page_dir, 2, first.replace("**these**", "*these*"), "Change emphasis"
    )
    page = open_page(browser, url.replace("v1.html", "v2.html"))
    compare_with(page)
    expect(page.locator("#source")).to_have_attribute("data-lf-ins-block", "")
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 2,
            "widget": "source",
            "verb": "edit",
            "detail": {"value": "Current **edit**."},
            "answered": True,
        },
    )
    _publish(
        serve.page_dir,
        3,
        first.replace("**these**", "*these*").replace(
            "Following passage.", "Revised following passage."
        ),
        "Revise following prose",
    )
    page.goto(url.replace("v1.html", "v3.html"))
    wait_until_ready(page)
    compare_with(page)
    expect(page.locator("#following")).to_have_attribute("data-lf-ins-block", "")
    expect(page.locator("#source")).not_to_have_attribute("data-lf-ins-block")
    expect(page.locator("#source .lf-draft-body strong")).to_have_text("edit")


def test_a_first_save_near_the_foot_of_a_draft_keeps_the_readers_place(browser, serve):
    paragraphs = "\n\n".join(f"Paragraph {n}. " + "Words " * 40 for n in range(8))
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Long letter",
                f'<h1>Reply</h1><lf-draft id="note"><pre>{paragraphs}</pre></lf-draft>'
                "<p>Check it before you send it.</p>",
            )
        ),
        context=browser.new_context(
            viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
        ),
    )
    draft_control(page, "edit", "note").tap()
    expect(page.locator("#note .lf-draft-edit")).to_be_focused()
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.type("I'll ring you on Friday.")
    page.evaluate("scrollTo(0, document.documentElement.scrollHeight)")
    scroll_settled(page)
    before = page.evaluate("scrollY")
    assert before > 0
    with sending(page, "the first save"):
        draft_control(page, "save", "note").tap()
    expect(page.locator("#note .lf-draft-body")).to_contain_text("ring you on Friday")
    scroll_settled(page)
    assert page.evaluate("scrollY") == pytest.approx(before, abs=2)


def test_a_draft_edited_under_a_finger_keeps_its_saved_words_room(iphone, serve):
    """Safari on iOS can lay the page out with the closing editor gone and the words not
    yet back, which this engine doesn't, so the test holds the room itself: a draft cut
    to a word stands as tall as its saved words until it's saved."""
    paragraphs = "\n\n".join(f"Paragraph {n}. " + "Words " * 20 for n in range(4))
    page = open_page(
        None,
        serve(
            leaf_page(
                "Letter",
                f'<h1>Reply</h1><lf-draft id="note"><pre>{paragraphs}</pre></lf-draft>',
            )
        ),
        context=iphone,
    )
    draft = page.locator("#note")
    height = "d => d.getBoundingClientRect().height"
    rest = draft.evaluate(height)
    draft_control(page, "edit", "note").tap()
    editor = page.locator("#note .lf-draft-edit")
    expect(editor).to_be_focused()
    write(editor, "Yes.")
    rendered(page)
    expect(draft.locator(".lf-draft-body")).to_be_hidden()
    assert draft.evaluate(height) == pytest.approx(rest, abs=1)
    with sending(page, "the save"):
        draft_control(page, "save", "note").tap()
    expect(draft.locator(".lf-draft-body")).to_have_text("Yes.")
    assert draft.evaluate(height) < rest / 2


def test_a_finger_s_reach_on_a_draft_copies_past_copy_and_stops_short_of_the_words(
    browser, serve, subtests
):
    """Under a finger, Copy's reach takes a press just past its face, and it copies.

    Under a finger the toolbar stands on the box's bottom border, and each mark's reach
    half a finger's floor above it. The box's padding keeps that reach off the words, so
    a press at the end of the last line puts the caret there. With less padding, the
    press 3px above the field's foot under Discard would discard the edit."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Finger draft",
                '<h1>Release note</h1><lf-draft id="note"><pre>Keep `this` note.</pre></lf-draft>',
            )
        ),
        context=context,
    )
    with subtests.test("a press on the last line under Discard"):
        draft_control(page, "edit", "note").tap()
        field = page.locator("#note .lf-draft-edit")
        expect(field).to_be_visible()
        discard = draft_control(page, "cancel", "note").bounding_box()
        words = field.bounding_box()
        # A mouse press, which Chrome's touch adjustment doesn't move.
        page.mouse.click(
            discard["x"] + discard["width"] / 2, words["y"] + words["height"] - 3
        )
        expect(field).to_be_focused()
        expect(draft_control(page, "cancel", "note")).to_be_visible()
        page.keyboard.press("Escape")
    with subtests.test("tapping prose under touch still opens the editor"):
        page.locator("#note .lf-draft-body").tap()
        expect(page.locator("#note .lf-draft-edit")).to_be_focused()
        page.keyboard.press("Escape")
        expect(page.locator("#note .lf-draft-edit")).to_have_count(0)
    with subtests.test("a press just past Copy"):
        copy = page.locator("#note .lf-draft-tools").get_by_role(
            "button", name="Copy draft"
        )
        copy_outcomes.hear(copy)
        x, top, bottom = copy.evaluate(
            """c => { const b = c.getBoundingClientRect();
            return [b.left + b.width / 2, b.top, b.bottom]; }"""
        )
        assert bottom - top < 44, "the face already meets a finger's floor"
        # A mouse press, which Chrome's touch adjustment doesn't move onto the button.
        page.mouse.click(x, top - 4)
        copy_outcomes.count.wait(page)
        assert copy_outcomes.count(page) == 1
        expect(page.locator("#note .lf-draft-edit")).to_have_count(0)


def test_a_draft_button_keeps_its_target_when_pointerdown_focuses_it(browser, serve):
    """Raw pointer down must not move the button before the matching up arrives. Either
    edge detects a button that moves under the press, so each action, pressed in turn
    on one draft, takes one."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Stable draft",
                '<h1>Release note</h1><lf-draft id="note"><pre>Keep `this` note.</pre></lf-draft>',
            )
        ),
    )
    draft = page.locator("#note")
    # Save keeps its words; cancel discards theirs.
    saved = "Keep this note."
    for action, edge in (
        ("edit", "left"),
        ("save", "right"),
        ("cancel", "left"),
    ):
        if action != "edit":
            draft_control(page, "edit", "note").click()
            write(
                draft.locator("leaf-text"),
                f"Keep `the corrected` note before {action}.",
            )
        # The pointer rests off the box; a press there would save the open draft.
        page.get_by_role("heading", name="Release note").hover()
        rendered(page)
        controls = draft.locator("[data-lf-draft-action]:visible")
        button = draft_control(page, action, "note")
        box = button.bounding_box()
        x = box["x"] + (2 if edge == "left" else box["width"] - 2)
        page.mouse.move(x, box["y"] + box["height"] / 2)
        # Typing put the toolbar away, and it takes presses once the pointer has
        # rested on it (draft.css).
        expect(draft.locator(".lf-draft-tools")).to_have_css("pointer-events", "auto")
        rendered(page)
        before = controls.evaluate_all(
            "ns => ns.map(n=>({action:n.dataset.lfDraftAction,box:n.getBoundingClientRect().toJSON()}))"
        )
        page.mouse.down()
        expect(button).to_be_focused()
        rendered(page)
        assert (
            controls.evaluate_all(
                "ns => ns.map(n=>({action:n.dataset.lfDraftAction,box:n.getBoundingClientRect().toJSON()}))"
            )
            == before
        ), action
        page.mouse.up()
        if action == "edit":
            expect(draft.locator("leaf-text")).to_be_focused()
            page.keyboard.press("Escape")
            expect(draft.locator("leaf-text")).to_have_count(0)
        else:
            expect(draft.locator("leaf-text")).to_have_count(0)
            round_trip(page)
        if action == "save":
            saved = "Keep the corrected note before save."
        expect(draft.locator(".lf-draft-body")).to_have_text(saved)
        round_trip(page)
        edits = [
            e
            for e in events_model.read_events(serve.page_dir)
            if e.get("verb") == "edit"
        ]
        assert len(edits) == (0 if saved == "Keep this note." else 1), action


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_pointer_cancel_returns_draft_room_without_delaying_reading_or_focus(
    engine, request, serve
):
    tall = "\n\n".join(
        f"Paragraph {i}: Restored prose taller than one line." for i in range(1, 7)
    )
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Cancel draft",
                '<h1>Review</h1><div style="height:1100px"></div>'
                '<lf-draft id="copy"><pre>Original short text.</pre></lf-draft>'
                '<p id="after">Next section</p>'
                f'<lf-draft id="tall"><pre>{tall}</pre></lf-draft>',
            )
        ),
        init_script=HOLD_MOTION,
    )
    page.emulate_media(reduced_motion="no-preference")
    draft = page.locator("#copy")
    rest = draft.bounding_box()["height"]
    draft_control(page, "edit", "copy").click()
    editor = draft.locator("leaf-text")
    editor.focus()
    editor.evaluate("e=>e.select()")
    page.keyboard.insert_text("\n\n".join(["A longer paragraph in the draft."] * 8))
    # The page scrolled until what follows the draft stands at the window's foot.
    page.locator("#after").evaluate("p => p.scrollIntoView({block: 'end'})")
    scroll_settled(page)
    before = draft.bounding_box()["height"]
    scroll_before = page.evaluate("scrollY")
    press_draft_control(page, "cancel", "copy")
    expect(editor).to_have_count(0)
    expect(draft.locator(".lf-draft-body")).to_have_text("Original short text.")
    expect(draft).to_be_focused()
    assert draft.bounding_box()["height"] == pytest.approx(before, abs=1)
    assert page.evaluate("scrollY") == pytest.approx(scroll_before, abs=1)
    assert draft.evaluate("d => getComputedStyle(d).clipPath").startswith("inset(")
    draft.evaluate("d=>d.getAnimations()[0].currentTime=90")
    middle = draft.bounding_box()["height"]
    assert rest < middle < before
    draft_control(page, "edit", "copy").click()
    expect(editor).to_be_focused()
    assert draft.evaluate("d=>d.getAnimations().length") == 0
    page.keyboard.insert_text("\n" * 8)
    draft_control(page, "cancel", "copy").focus()
    page.keyboard.press("Enter")
    expect(editor).to_have_count(0)
    assert draft.evaluate("d=>d.getAnimations().length") == 0
    # Restoring prose taller than the edited text clips inside the tweening box.
    tall_draft = page.locator("#tall")
    tall_rest = tall_draft.bounding_box()["height"]
    draft_control(page, "edit", "tall").click()
    tall_editor = tall_draft.locator("leaf-text")
    expect(tall_editor).to_be_focused()
    write(tall_editor, "Short.")
    rendered(page)
    short_height = tall_draft.bounding_box()["height"]
    press_draft_control(page, "cancel", "tall")
    expect(tall_editor).to_have_count(0)
    assert tall_draft.evaluate("d => getComputedStyle(d).clipPath").startswith("inset(")
    tall_draft.evaluate("d => d.getAnimations()[0].currentTime = 90")
    tall_middle = tall_draft.bounding_box()["height"]
    assert short_height < tall_middle < tall_rest
    tall_draft.evaluate("d => d.getAnimations().forEach(a => a.finish())")
    page.emulate_media(reduced_motion="reduce")
    draft_control(page, "edit", "copy").click()
    page.keyboard.insert_text("\n" * 8)
    press_draft_control(page, "cancel", "copy")
    assert draft.evaluate("d=>d.getAnimations().length") == 0


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_shift_tab_unformats_depth_one_and_stops_at_draft_margin(
    engine, request, serve
):
    """Shift+Tab in an lf-draft un-bullets a depth-1 item and then stops at the left
    margin instead of blurring backward onto preceding controls, while Tab on plain text
    still reaches Save."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Draft Shift+Tab",
                '<h1>Draft</h1><button id="before-draft" type="button">Before</button>'
                '<lf-draft id="notes"><pre>- Bring a mug\n- Meet in the hall</pre></lf-draft>',
            )
        ),
    )
    draft_control(page, "edit", "notes").click()
    editor = page.locator("#notes leaf-text")
    expect(editor).to_be_focused()
    editor.evaluate("el => el.setSelectionRange(el.value.length, el.value.length)")
    page.keyboard.press("Shift+Tab")
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", "- Bring a mug\nMeet in the hall")
    page.keyboard.press("Shift+Tab")
    expect(editor).to_be_focused()
    expect(page.locator("#before-draft")).not_to_be_focused()
    expect(editor).to_have_js_property("value", "- Bring a mug\nMeet in the hall")
    page.keyboard.press("Tab")
    expect(draft_control(page, "save", "notes")).to_be_focused()


def test_mod_s_saves_in_an_open_draft_and_leaves_the_browser_shortcut_outside(
    browser, serve
):
    """Mod+s saves and closes an open draft from its editor while preventing the
    browser's Save Page shortcut, and leaves that shortcut intact when the draft is
    closed or focus stands elsewhere."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Draft Mod+s save",
                '<h1>Draft</h1><button id="outside" type="button">Outside</button>'
                '<lf-draft id="note"><pre>Initial words.</pre></lf-draft>',
            )
        ),
    )
    page.evaluate(
        """() => {
          window.observedS = [];
          window.addEventListener(
            "keydown",
            (event) => {
              if (event.key.toLowerCase() === "s") window.observedS.push(event);
            },
            { capture: true },
          );
        }"""
    )

    def last_prevented() -> bool:
        return page.evaluate(
            "() => { const ev = window.observedS.pop(); return ev ? ev.defaultPrevented : null; }"
        )

    draft = page.locator("#note")
    editor = draft.locator("leaf-text")
    edit = draft_control(page, "edit", "note")

    # Outside the draft and on a closed draft: leave browser Save Page untouched.
    page.locator("#outside").click()
    page.keyboard.press("Meta+s")
    assert last_prevented() is False

    page.keyboard.press("Tab")
    expect(edit).to_be_focused()
    page.keyboard.press("Meta+s")
    assert last_prevented() is False
    expect(editor).to_have_count(0)

    # Inside the open editor: Mod+s saves, closes, and prevents browser Save Page.
    page.keyboard.press("Enter")
    expect(editor).to_be_focused()
    write(editor, "Saved with Mod+s.")
    with sending(page, "the Mod+s save"):
        page.keyboard.press("Meta+s")
    assert last_prevented() is True
    expect(editor).to_have_count(0)
    expect(draft).to_be_focused()
    expect(draft.locator(".lf-draft-body")).to_have_text("Saved with Mod+s.")
    edits = [
        e["detail"]["value"]
        for e in events_model.read_events(serve.page_dir)
        if e.get("verb") == "edit"
    ]
    assert edits == ["Saved with Mod+s."]


def test_a_drag_holds_the_draft_preview_until_release(browser, serve):
    """Mouse drags hold the preview still while crossing a link so lines do not
    reflow under the pointer, then settle on mouseup: a straddling drag reveals
    the partial link, and triple-clicking an expanded link collapses it."""
    paragraph = (
        "Context windows became much longer in "
        "[March 2026](https://claude.com/resources/articles/1m-context-ga) — should I "
        "compact when switching task?"
    )
    link_start = paragraph.index("[March")
    link_end = paragraph.index("ga)") + 3
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Draft highlight",
                f'<h1>Draft</h1><lf-draft id="essay"><pre>{html.escape(paragraph)}</pre></lf-draft>',
            )
        ),
        init_script=MARGIN_EDITOR_ROOTS,
    )
    resized(page, 1280, 800)
    body = page.locator("#essay .lf-draft-body")
    longer, march = (
        (spot["x"], spot["y"])
        for spot in (word_point(body, "longer"), word_point(body, "March"))
    )

    _mod_click(page, *longer)
    editor = page.locator("#essay leaf-text")
    expect(editor).to_be_focused()

    def syntax_marks():
        return editor.evaluate(
            "el => [...window.marginEditorRoots.get(el).querySelectorAll('.lf-md-mark')]"
            ".map(mark => mark.textContent)"
        )

    assert syntax_marks() == []

    # Dragging into the middle of the link holds its syntax hidden until release,
    # then reveals it on mouseup without losing the selection.
    hold_selection(page, longer, march, frame_the_press=True)
    held = editor.evaluate("el => [el.selectionStart, el.selectionEnd]")
    assert link_start < held[1] < link_end, held
    assert syntax_marks() == []
    page.mouse.up()
    rendered(page)
    assert syntax_marks() == [
        "[",
        "](https://claude.com/resources/articles/1m-context-ga)",
    ]
    assert editor.evaluate("el => [el.selectionStart, el.selectionEnd]") == held

    # Triple-clicking on an expanded link collapses it on click 3 mouseup.
    page.mouse.click(*march)
    rendered(page)
    assert syntax_marks() == [
        "[",
        "](https://claude.com/resources/articles/1m-context-ga)",
    ]
    page.mouse.click(*march, click_count=3)
    rendered(page)
    assert syntax_marks() == []


FORMULAS_DRAFT = """## Threshold with $`\\alpha`$

Asking it to estimate $`\\beta`$ alongside that threshold gives it a clear anchor, while $`2^\\beta`$ and $`\\frac{a}{b}`$, keep their place.

Paragraph with **bold $`\\gamma`$**, *italic $`\\delta`$*, and [link $`\\epsilon`$](https://example.com/e) end.

> Quoted $`\\theta`$ before display:
>
> ```math
> E = mc^2
> ```
>
> After quote math.

- List item with $`\\lambda`$
- ```math
  a^2 + b^2 = c^2
  ```
- Next list item after display math.

| Metric | Formula |
| --- | --- |
| Rate | $`\\mu = 0.25`$ |

Multiline $`x +
y`$ span.

```math
a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8 + a_9 + a_{10} + a_{11} + a_{12} + a_{13} + a_{14} + a_{15} + a_{16}
```

Closing plain paragraph."""

BROKEN_FORMULAS_DRAFT = """Broken inline $`\\frac{a}{`$ stays code.

```math
\\frac{a}{
```

After broken display math."""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_opening_a_draft_with_formulas_moves_nothing_until_the_caret_enters_one(
    engine, request, serve
):
    """Inline ($`…`$) and display (```math) formulas render as Temml MathML in edit mode
    while the caret is away, so clicking non-expanding prose moves no word or line;
    moving the caret into a formula shows its LaTeX and leaving restores the typeset
    height. Broken LaTeX stays as code in both modes with zero shift."""
    url = serve(
        leaf_page(
            "Draft formulas",
            "<h1>Draft formulas</h1>"
            f'<lf-draft id="formulas"><pre>{html.escape(FORMULAS_DRAFT)}</pre></lf-draft>'
            f'<lf-draft id="broken"><pre>{html.escape(BROKEN_FORMULAS_DRAFT)}</pre></lf-draft>',
        )
    )
    page = open_page(
        request.getfixturevalue(engine), url, init_script=MARGIN_EDITOR_ROOTS
    )
    resized(page, 961, 900)
    consume_browser_errors(page, "Unexpected end of input")

    draft = page.locator("#formulas")
    words = [
        "Threshold",
        "Asking",
        "alongside",
        "place",
        "Paragraph",
        "end",
        "Quoted",
        "After",
        "List",
        "Next",
        "Metric",
        "Rate",
        "Multiline",
        "span",
        "Closing",
    ]
    shown = draft.evaluate(DRAFT_AS_DRAWN, words)

    # Modifier-clicking non-expanding prose opens edit mode without shifting any word or line.
    spot = word_point(draft.locator(".lf-draft-body"), "Asking")
    _mod_click(page, spot["x"], spot["y"])
    editor = draft.locator("leaf-text")
    expect(editor).to_be_focused()
    rendered(page)

    editing = draft.evaluate(DRAFT_AS_DRAWN, words)
    for key, at in shown.items():
        assert editing[key] == pytest.approx(at, abs=0.01), (key, shown, editing)

    counts = """draft => {
      const root = window.marginEditorRoots.get(draft.querySelector('leaf-text'));
      return {
        inline: root.querySelectorAll('.lf-md-formula').length,
        display: root.querySelectorAll('.lf-md-formula-block').length,
        inlineMath: [...root.querySelectorAll('.lf-md-formula')].filter(
          (el) => el.shadowRoot?.querySelector('math'),
        ).length,
        displayMath: [...root.querySelectorAll('.lf-md-formula-block')].filter(
          (el) => el.firstElementChild?.shadowRoot?.querySelector('math'),
        ).length,
        codeLines: root.querySelectorAll('.lf-md-code-block').length,
      };
    }"""
    idle = draft.evaluate(counts)
    assert idle == {
        "inline": 11,
        "display": 3,
        "inlineMath": 11,
        "displayMath": 3,
        "codeLines": 0,
    }, idle

    # Moving the caret into an inline formula reveals its raw LaTeX, and moving away
    # collapses it back to the exact original height.
    beta_pos = FORMULAS_DRAFT.index("\\beta")
    editor.evaluate("(ed, pos) => ed.setSelectionRange(pos, pos)", beta_pos)
    rendered(page)
    in_inline = draft.evaluate(counts)
    assert in_inline["inline"] == idle["inline"] - 1, in_inline
    assert in_inline["display"] == idle["display"], in_inline

    # Moving the caret into a display formula reveals its fenced source lines.
    disp_pos = FORMULAS_DRAFT.index("a_1 + a_2")
    editor.evaluate("(ed, pos) => ed.setSelectionRange(pos, pos)", disp_pos)
    rendered(page)
    in_display = draft.evaluate(counts)
    assert in_display["inline"] == idle["inline"], in_display
    assert in_display["display"] == idle["display"] - 1, in_display
    assert in_display["codeLines"] == 3, in_display

    closing_pos = FORMULAS_DRAFT.index("Closing")
    editor.evaluate("(ed, pos) => ed.setSelectionRange(pos, pos)", closing_pos)
    rendered(page)
    assert draft.evaluate(counts) == idle
    assert draft.evaluate(DRAFT_AS_DRAWN, ["Closing"])["height"] == pytest.approx(
        shown["height"], abs=0.01
    )
    page.keyboard.press("Escape")
    expect(editor).to_have_count(0)

    # Modifier-clicking directly on a rendered inline or display formula in view mode
    # opens edit mode with the caret inside that formula and its raw source revealed.
    inline_el = draft.locator(".lf-draft-body code.language-math").nth(1)
    inline_el.evaluate("el => el.scrollIntoView({ block: 'center' })")
    scroll_settled(page)
    ib = inline_el.bounding_box()
    _mod_click(page, ib["x"] + ib["width"] / 2, ib["y"] + ib["height"] / 2)
    expect(editor).to_be_focused()
    rendered(page)
    assert draft.evaluate(counts)["inline"] == idle["inline"] - 1
    page.keyboard.press("Escape")
    expect(editor).to_have_count(0)

    disp_el = draft.locator(".lf-draft-body pre code.language-math").last
    disp_el.evaluate("el => el.scrollIntoView({ block: 'center' })")
    scroll_settled(page)
    db = disp_el.bounding_box()
    _mod_click(page, db["x"] + db["width"] / 2, db["y"] + db["height"] / 2)
    expect(editor).to_be_focused()
    rendered(page)
    assert draft.evaluate(counts)["display"] == idle["display"] - 1
    page.keyboard.press("Escape")
    expect(editor).to_have_count(0)

    # Invalid LaTeX stays as code in both view and edit modes without shifting layout.
    broken = page.locator("#broken")
    broken.evaluate("el => el.scrollIntoView({ block: 'center' })")
    scroll_settled(page)
    broken_words = ["Broken", "stays", "After"]
    broken_shown = broken.evaluate(DRAFT_AS_DRAWN, broken_words)
    broken_spot = word_point(broken.locator(".lf-draft-body"), "After")
    _mod_click(page, broken_spot["x"], broken_spot["y"])
    expect(broken.locator("leaf-text")).to_be_focused()
    rendered(page)
    broken_editing = broken.evaluate(DRAFT_AS_DRAWN, broken_words)
    for key, at in broken_shown.items():
        assert broken_editing[key] == pytest.approx(at, abs=0.01), (
            key,
            broken_shown,
            broken_editing,
        )
    assert broken.evaluate(counts)["inline"] == 0
    assert broken.evaluate(counts)["display"] == 0
    page.keyboard.press("Escape")


def test_typing_a_formula_in_a_plain_draft_loads_temml_and_typesets_it(browser, serve):
    """A page without initial formulas defers loading Temml until the user types one
    in a draft; once loaded, the formula typesets in place and reopens without shift."""
    url = serve(
        leaf_page(
            "Plain draft",
            '<h1>Plain</h1><lf-draft id="plain"><pre>Opening paragraph.\n\n'
            "Second paragraph.</pre></lf-draft>",
        )
    )
    page = open_page(browser, url, init_script=MARGIN_EDITOR_ROOTS)
    draft = page.locator("#plain")
    draft_control(page, "edit", "plain").click()
    editor = draft.locator("leaf-text")
    expect(editor).to_be_focused()
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.type(" Value $`\\beta`$ done.")
    page.wait_for_function(
        "draft => window.marginEditorRoots.get(draft.querySelector('leaf-text'))"
        "?.querySelector('.lf-md-formula')?.shadowRoot?.querySelector('math') != null",
        arg=draft.element_handle(),
    )
    page.keyboard.press("Escape")
    round_trip(page)
    expect(editor).to_have_count(0)

    shown = draft.evaluate(DRAFT_AS_DRAWN, ["Opening", "Value", "done"])
    spot = word_point(draft.locator(".lf-draft-body"), "Opening")
    _mod_click(page, spot["x"], spot["y"])
    expect(editor).to_be_focused()
    rendered(page)
    editing = draft.evaluate(DRAFT_AS_DRAWN, ["Opening", "Value", "done"])
    for key, at in shown.items():
        assert editing[key] == pytest.approx(at, abs=0.01), (key, shown, editing)
    page.keyboard.press("Escape")
