"""A seeded fuzzer that holds a draft's field to its promises in a real browser, the
stage the Node fuzzer in `tests/runtime/field-editor.test.mjs` can't reach: the
browser's own editing and layout, such as Home and the arrows on wrapped rows, a click
or double-click on drawn words, and a paste from the clipboard.

Each case is a draft drawn from `tests/draft_fuzz_lines.json`, opened by its edit
control and played a few random gestures. After each gesture that changes the words,
one Undo gives back the words before it exactly, and Redo brings the gesture back.
Saving then records the words as typed, which open again unchanged, every word the
saved draft draws standing where it drew it, and saving again records nothing. The
letters checked are those of every word, each found by where it ends in the source,
but those on the caret's line, which shows its markup; the one move left to an engine
is `heading_scroll`'s.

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

# Each letter of each word the draft's box draws, as the letter, where it ends in the
# draft's source, its left and top from the draft's corner, and whether it stands on the
# line the caret is on, which shows its markup as typed: the saved draft's letters,
# placed in the source as a click on them is (`markdownSourceOffset`), or the open
# field's past the markup it hides, placed by its editor. A letter's end has one place
# in the source, where a word's start can stand before or after the markup that opens
# it, and the two views may split a word into nodes at different places, as the field
# does at an escape. The field's scroll is its own, read beside them.
DRAWN_LETTERS = """async (draft) => {
  const { markdownSourceOffset } = await import('/runtime/lib/markdown.js');
  const { textUnits } = await import('/runtime/lib/text-alignment.js');
  const box = draft.getBoundingClientRect();
  const editor = draft.querySelector('leaf-text');
  let root, source;
  if (editor) {
    root = window.marginEditorRoots.get(editor);
    const { EditorView } = await import('/vendor/codemirror.esm.js');
    const view = EditorView.findFromDOM(root.querySelector('.cm-editor'));
    source = (node, at) => view.posAtDOM(node, at);
  } else {
    root = draft.querySelector('.lf-draft-body');
    source = (node, at) =>
      markdownSourceOffset(root, root.dataset.lfSourceWords, node, at, false);
  }
  const selection = editor && (root.getSelection?.() ?? document.getSelection());
  const focus = selection?.focusNode;
  const caretLine = focus && (focus.nodeType === 1 ? focus : focus.parentElement).closest('.cm-line');
  const letters = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode()); ) {
    if (node.parentElement.closest('.lf-md-unseen, .lf-md-mark, style')) continue;
    const onCaret = Boolean(caretLine?.contains(node));
    for (const { segment, index, isWordLike } of textUnits.segment(node.data)) {
      if (!isWordLike) continue;
      let at = index;
      for (const letter of segment) {
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + letter.length);
        at += letter.length;
        const r = range.getBoundingClientRect();
        if (!r.width) continue;
        letters.push([letter, source(node, at), Math.round(r.left - box.left),
          Math.round(r.top - box.top), onCaret]);
      }
    }
  }
  return {letters, scroll: editor?.scrollTop ?? 0};
}"""

# A point on a character the open field draws, picked by `pick` in [0, 1), so a press
# lands on words rather than on blank space. A character under the draft's toolbar,
# which covers the first line's end until the user types (draft.css, `.lf-draft-tools`),
# is never picked, since a press there is the toolbar's.
DRAWN_POINT = """(draft, pick) => {
  const editor = draft.querySelector('leaf-text');
  const root = window.marginEditorRoots.get(editor);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const points = [];
  for (let node; (node = walker.nextNode()); )
    for (let i = 0; i < node.data.length; i++) {
      if (!node.data[i].trim()) continue;
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const r = range.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const point = {x: r.left + r.width / 2, y: r.top + r.height / 2};
      if (document.elementFromPoint(point.x, point.y) === editor) points.push(point);
    }
  return points[Math.floor(pick * points.length)];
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


def heading_scroll(saved, engine):
    """How far the field may scroll as it opens over `saved`, which moves every word
    it draws by as much: Firefox counts a heading's glyphs that reach below its line as
    overflow, and scrolls the field about 2px to show the caret where it opens, at the
    end of a heading on the last line. An engine's difference, left as it is
    (browser/AGENTS.md, "The browser answers first"); anywhere else the field doesn't
    scroll."""
    tokens = markdown_dialect(False).parse(saved)
    last_heading = (
        tokens
        and tokens[-1].type == "heading_close"
        and tokens[-3].map[1] == saved.count("\n") + 1
    )
    return 2 if engine == "firefox" and last_heading else 0


def moved_letters(drawn, reopened):
    """Each letter the saved draft drew that the open field moves more than a pixel, or
    draws nowhere: matched by where it ends in the source, so a letter the field draws
    and the draft doesn't, such as one in a link's definition, matches none, and less
    the field's own scroll. A letter on the caret's line, which shows its markup as
    typed, only has to be there."""
    shown = {
        at: (letter, left, top, on_caret)
        for letter, at, left, top, on_caret in reopened["letters"]
    }
    moved = []
    for letter, at, x, y, _ in drawn["letters"]:
        match = shown.get(at)
        if match is None or match[0] != letter:
            moved.append((letter, at, [x, y], "missing"))
            continue
        _, left, top, on_caret = match
        top += reopened["scroll"]
        if not on_caret and (abs(left - x) > 1 or abs(top - y) > 1):
            moved.append((letter, at, [x, y], [left, top]))
    return moved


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

    # The words the draft holds, as its `pre` gave them: a newline opening the `pre` is
    # its markup's, not the draft's.
    held = value()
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

    saved = value()
    press_draft_control(page, "save", draft_id)
    round_trip(page)
    expect(editor).to_have_count(0)
    saved_edits = edits()
    check(
        saved_edits == ([saved] if saved != held else []),
        "saving",
        f"typed {json.dumps(saved)}, recorded {json.dumps(saved_edits)}",
    )
    drawn = draft.evaluate(DRAWN_LETTERS)

    draft_control(page, "edit", draft_id).click()
    expect(editor).to_be_focused()
    rendered(page)
    reopened_value = value()
    check(
        reopened_value == saved,
        "reopening",
        f"saved {json.dumps(saved)}, reopened {json.dumps(reopened_value)}",
    )
    reopened = draft.evaluate(DRAWN_LETTERS)
    allowed = heading_scroll(saved, page.context.browser.browser_type.name)
    check(
        reopened["scroll"] <= allowed,
        "opening scrolled the field",
        f"saved {json.dumps(saved)}, scrolled {reopened['scroll']}px",
    )
    moved = moved_letters(drawn, reopened)
    check(
        not moved,
        "opening moved words",
        f"saved {json.dumps(saved)}, moved {moved}",
    )
    press_draft_control(page, "save", draft_id)
    round_trip(page)
    expect(editor).to_have_count(0)
    check(edits() == saved_edits, "saving again", f"saved {json.dumps(saved)}")
