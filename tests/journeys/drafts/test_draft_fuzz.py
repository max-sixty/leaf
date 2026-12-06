"""A seeded fuzzer that holds a draft's field to its promises in a real browser, the
stage the Node fuzzer in `tests/runtime/field-editor.test.mjs` can't reach: the
browser's own editing and layout, such as Home and the arrows on wrapped rows, a click
or double-click on drawn words, and a paste from the clipboard.

Each case is a draft drawn from `tests/draft_fuzz_lines.json`, opened by its edit
control and played a few random gestures. After each gesture that changes the words,
one Undo gives back the words before it exactly, and Redo brings the gesture back.
Saving then writes words that open again unchanged, with every word standing where the
saved draft drew it, except in a draft holding a construct `unchecked` names, and saving
those again records nothing.

The budget is fixed (`DRAFTS` per engine), and the seed changes each day, so each
nightly run explores new drafts. A failure names its seed, draft and gestures;
`LEAF_FUZZ_SEED` replays a run and `LEAF_FUZZ_DRAFTS` widens it, as for the Node
fuzzer."""

import datetime
import html
import json
import os
import random
from pathlib import Path

import pytest
from browser.margin import MARGIN_EDITOR_ROOTS
from playwright.sync_api import expect
from render_harness import (
    draft_control,
    example_media,
    leaf_page,
    open_page,
    press_draft_control,
    round_trip,
)

from leaf.log import event_log as events_model
from leaf.source.passages import markdown_dialect
from leaf.source.render_checks import rendered

pytestmark = pytest.mark.shifts_unsurveyed

LINES = json.loads((Path(__file__).parents[2] / "draft_fuzz_lines.json").read_text())
DRAFTS = int(os.environ.get("LEAF_FUZZ_DRAFTS", 24))

# Gestures by how often each comes, weighted toward those only a browser carries out.
GESTURES = [
    *["Home", "End", "Shift+Home", "Shift+End", "ControlOrMeta+ArrowLeft"],
    *["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight"],
    *["Shift+ArrowUp", "Shift+ArrowDown", "Shift+ArrowLeft"],
    *["click", "click", "dblclick", "dblclick", "paste", "paste"],
    *["Enter", "Backspace", "Delete", "type:x", "type:Q", "type: "],
]
PASTES = ["a\nb", "p\n\nq", "word\n---", "one two"]

# The left and top of each word the draft's box draws once, from the draft's corner:
# the saved draft's, or the open field's past the markup it hides and the line the
# caret stands on, which shows its markup as typed.
DRAWN_WORDS = """(draft) => {
  const box = draft.getBoundingClientRect();
  const editor = draft.querySelector('leaf-text');
  const root = editor ? window.marginEditorRoots.get(editor) : draft.querySelector('.lf-draft-body');
  const selection = editor && (root.getSelection?.() ?? document.getSelection());
  const focus = selection?.focusNode;
  const caretLine = focus && (focus.nodeType === 1 ? focus : focus.parentElement).closest('.cm-line');
  const seen = {};
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode()); ) {
    if (node.parentElement.closest('.lf-md-unseen, .lf-md-mark, style')) continue;
    const hidden = caretLine?.contains(node);
    for (const match of node.data.matchAll(/\\p{L}[\\p{L}\\p{N}]{2,}/gu)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + 1);
      const r = range.getBoundingClientRect();
      if (!r.width) continue;
      const at = [Math.round(r.left - box.left), Math.round(r.top - box.top)];
      seen[match[0]] = match[0] in seen || hidden ? null : at;
    }
  }
  return Object.fromEntries(Object.entries(seen).filter(([, at]) => at));
}"""

# A point on a character the open field draws, picked by `pick` in [0, 1), so a press
# lands on words rather than on blank space.
DRAWN_POINT = """(draft, pick) => {
  const root = window.marginEditorRoots.get(draft.querySelector('leaf-text'));
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const boxes = [];
  for (let node; (node = walker.nextNode()); )
    for (let i = 0; i < node.data.length; i++) {
      if (!node.data[i].trim()) continue;
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const r = range.getBoundingClientRect();
      if (r.width && r.height) boxes.push(r);
    }
  const r = boxes[Math.floor(pick * boxes.length)];
  return r && {x: r.left + r.width / 2, y: r.top + r.height / 2};
}"""


def seed():
    """The run's seed: `LEAF_FUZZ_SEED`, or the day's number, so each nightly run
    draws new drafts."""
    if "LEAF_FUZZ_SEED" in os.environ:
        return int(os.environ["LEAF_FUZZ_SEED"])
    return datetime.date.today().toordinal()


def generated(rng):
    """A draft's source, holding words, so the saved draft draws a box to compare."""
    while True:
        source = "\n".join(rng.choice(LINES) for _ in range(rng.randint(1, 7)))
        if any(ch.isalpha() for ch in source):
            return source


# Item contents `standBlocks` (field-editor-faces.js) stands no gaps around.
SPACED_IN_ITEMS = {
    *["bullet_list_open", "ordered_list_open", "blockquote_open", "heading_open"],
    *["fence", "code_block", "table_open", "hr", "html_block"],
}


def unchecked(saved, engine):
    """The construct in `saved`, as the draft's prose reads it, that the field draws
    elsewhere than the prose, so opening the draft may move its words; None where it
    holds none. The word check leaves such a draft out."""
    env = {}
    tokens = markdown_dialect(False).parse(saved, env)
    if env.get("references"):
        # A link's definition is source the field draws as typed.
        return "a link definition"
    # Firefox counts a heading's glyphs that reach below its line as overflow, and
    # scrolls the field about 2px to show the caret where it opens, at the end of a
    # heading on the last line: an engine's difference, left as it is (browser/AGENTS.md,
    # "The browser answers first").
    if (
        engine == "firefox"
        and tokens
        and tokens[-1].type == "heading_close"
        and tokens[-3].map[1] == saved.count("\n") + 1
    ):
        return "a heading on the last line, in Firefox"
    quote_end = None
    items = 0
    for at, token in enumerate(tokens):
        if token.type == "blockquote_open" and token.level == 0:
            quote_end = token.map[1]
        # The prose draws an empty quote as no line, and the field draws its `>` as a
        # line, as it does every line of source. A rare construct, which would need a
        # line face of its own.
        if (
            token.type == "blockquote_open"
            and tokens[at + 1].type == "blockquote_close"
        ):
            return "an empty quote"
        # A heading's `===` or `---` underline is a line the prose doesn't draw. Rare
        # beside a `#` heading, and it would need a line face of its own.
        if token.type == "heading_open" and token.markup in ("=", "-"):
            return "a heading underlined"
        # The prose drops one space at each end of a code span padded with spaces, and
        # the field still draws both, until the preview takes a code span's words from
        # the reading's `shownSpan` rather than from inside its backticks.
        if token.type == "inline" and any(
            f"{code.markup} {code.content} {code.markup}" in token.content
            for code in token.children or []
            if code.type == "code_inline"
        ):
            return "a code span padded with spaces"
        # A quote's padding below stands on its last line, which a file's reading joins
        # to the line before where a paragraph runs on across lines, and the joined line
        # loses it, until `standBlocks` reads which lines the preview's joints keep.
        if (
            token.type == "paragraph_open"
            and token.map[1] == quote_end
            and token.map[1] - token.map[0] > 1
        ):
            return "a quote ending on a paragraph of several lines"
        # `standBlocks` stands gaps between a list's items but none inside one, so a
        # nested list, a loose list's paragraphs, or code in an item stand closer than
        # the prose's, until it stands an item's blocks as it does the draft's.
        items += {"list_item_open": 1, "list_item_close": -1}.get(token.type, 0)
        if items and (
            token.type in SPACED_IN_ITEMS
            or (token.type == "paragraph_open" and not token.hidden)
        ):
            return "blocks inside a list item"
    return None


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_draft_s_field_keeps_its_promises_over_generated_gestures(
    engine, request, serve
):
    start = seed()
    # Each draft draws from its own generator, so it replays the same at any budget.
    rngs = [random.Random(f"{start} {n}") for n in range(DRAFTS)]
    cases = [(generated(rng), rng.choice(PASTES)) for rng in rngs]
    url = serve(
        leaf_page(
            "Draft fuzz",
            "<h1>Draft fuzz</h1>"
            + "".join(
                f'<lf-draft id="d{n}"><pre>{html.escape(source)}</pre></lf-draft>'
                for n, (source, _) in enumerate(cases)
            ),
        )
    )
    context = request.getfixturevalue(engine).new_context()
    # The pictures the lines name, so each loads as an author's would.
    picture = (example_media() / "051bee487bfb5d13.png").read_bytes()
    for name in ("p.png", "long-target"):
        context.route(
            f"**/{name}",
            lambda route: route.fulfill(body=picture, content_type="image/png"),
        )
    page = open_page(None, url, context=context, init_script=MARGIN_EDITOR_ROOTS)
    # Each kind of failure with how often it came and its first case, so one run says
    # what each kind costs rather than stopping at the first.
    failures = {}
    for n, (source, pasted) in enumerate(cases):
        # Every other draft at a phone's width, where its rows wrap most.
        page.set_viewport_size({"width": 420 if n % 2 else 1100, "height": 900})
        label = f"seed {start} draft {n} in {engine}"
        try:
            play(page, serve, rngs[n], f"d{n}", source, pasted, label)
        except AssertionError as failure:
            kind, case = failure.args[0]
            seen = failures.setdefault(kind, [0, case])
            seen[0] += 1
            # Leave the draft as Escape does, so the next opens on a page at rest.
            if page.locator(f"#d{n} leaf-text").count():
                page.keyboard.press("Escape")
    assert not failures, "\n".join(
        f"{kind}: {count}, first {case} (replay with LEAF_FUZZ_SEED={start})"
        for kind, (count, case) in failures.items()
    )


def play(page, serve, rng, draft_id, source, pasted, label):
    """Open one draft, play its gestures and save it, raising each failure as its kind
    and the case: the draft's source, the gestures so far and what they left."""
    gestures = []

    def check(ok, kind, detail):
        if not ok:
            case = (
                f"{label}, source {json.dumps(source)}, gestures {json.dumps(gestures)}"
            )
            raise AssertionError((kind, f"{case}, {detail}"))

    # The clipboard holds this draft's paste before the field opens, since a press
    # away from an open draft saves it.
    page.evaluate(
        """text => { const scratch = document.createElement('textarea');
        scratch.value = text; document.body.append(scratch);
        scratch.focus(); scratch.select(); window.__lfScratch = scratch; }""",
        pasted,
    )
    page.keyboard.press("ControlOrMeta+c")
    page.evaluate("() => window.__lfScratch.remove()")

    draft = page.locator(f"#{draft_id}")
    editor = draft.locator("leaf-text")
    draft_control(page, "edit", draft_id).click()
    expect(editor).to_be_focused()
    rendered(page)

    def value():
        return editor.evaluate("field => field.value")

    for _ in range(rng.randint(2, 8)):
        gesture = rng.choice(GESTURES)
        was = value()
        if gesture in ("click", "dblclick"):
            point = draft.evaluate(DRAWN_POINT, rng.random())
            if not point:
                continue
            gestures.append(f"{gesture} at {round(point['x'])},{round(point['y'])}")
            getattr(page.mouse, gesture)(point["x"], point["y"])
        elif gesture == "paste":
            gestures.append(f"paste {pasted}")
            page.keyboard.press("ControlOrMeta+v")
        elif gesture.startswith("type:"):
            gestures.append(gesture)
            page.keyboard.type(gesture[5:])
        else:
            gestures.append(gesture)
            page.keyboard.press(gesture)
        rendered(page)
        check(editor.evaluate("field => field.matches(':focus')"), "left the field", "")
        now = value()
        if now == was:
            continue
        page.keyboard.press("ControlOrMeta+z")
        rendered(page)
        undone = value()
        check(undone == was, "one Undo", f"left {json.dumps(undone)}")
        # A keyboard with Shift held sends `Z`; a `z` with Shift, which none sends, can
        # reach the field as Undo.
        page.keyboard.press("ControlOrMeta+Shift+Z")
        rendered(page)
        redone = value()
        check(
            redone == now, "Redo", f"left {json.dumps(redone)}, not {json.dumps(now)}"
        )

    def edits():
        return [
            event["detail"]["value"]
            for event in events_model.read_events(serve.page_dir)
            if event.get("action") == "edit" and event.get("widget") == draft_id
        ]

    typed = value()
    before = edits()
    press_draft_control(page, "save", draft_id)
    round_trip(page)
    expect(editor).to_have_count(0)
    saved_edits = edits()
    saved = saved_edits[-1] if len(saved_edits) > len(before) else typed
    drawn = draft.evaluate(DRAWN_WORDS)

    draft_control(page, "edit", draft_id).click()
    expect(editor).to_be_focused()
    rendered(page)
    reopened_value = value()
    check(
        reopened_value == saved,
        "reopening",
        f"saved {json.dumps(saved)}, reopened {json.dumps(reopened_value)}",
    )
    reopened = draft.evaluate(DRAWN_WORDS)
    moved = {
        word: (at, reopened[word])
        for word, at in drawn.items()
        if word in reopened
        and (abs(at[0] - reopened[word][0]) > 1 or abs(at[1] - reopened[word][1]) > 1)
    }
    check(
        not moved or unchecked(saved, page.context.browser.browser_type.name),
        "opening moved words",
        f"saved {json.dumps(saved)}, moved {moved}",
    )
    press_draft_control(page, "save", draft_id)
    round_trip(page)
    expect(editor).to_have_count(0)
    check(edits() == saved_edits, "saving again", f"saved {json.dumps(saved)}")
