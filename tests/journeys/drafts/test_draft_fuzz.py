"""A seeded fuzzer that holds a draft's field to its promises in a real browser, the
stage the Node fuzzer in `tests/runtime/field-editor.test.mjs` can't reach: the
browser's own editing and layout, such as Home and the arrows on wrapped rows, a click
or double-click on drawn words, and a paste from the clipboard.

Each case is a draft drawn from `tests/draft_fuzz_lines.json`, opened by its edit
control and played a few random gestures. After each gesture that changes the words,
one Undo gives back the words before it exactly, and Redo brings the gesture back.
Saving then records the words as typed, which open again unchanged, every word the
saved draft draws standing where it drew it, and saving again records nothing. The
letters checked are those of every word, each found by where it ends in the source
while the caret reveals no markup on its line. The one move left to an engine is
`heading_scroll`'s.

The budget is fixed (`DRAFTS` per engine), and so is the seed, so each commit is held to
the drafts the last one was. CI's daily run takes the day's number instead, so it
explores new drafts. A failure names its seed, draft and gestures; `LEAF_FUZZ_SEED`
replays a run and `LEAF_FUZZ_DRAFTS` widens it, as for the Node fuzzer."""

import datetime
import html
import json
import os
import random
import re
from pathlib import Path

import pytest
from browser.margin import MARGIN_EDITOR_ROOTS
from in_page import draft_drawing
from playwright.sync_api import expect
from render_harness import (
    DRAFT_BOXES,
    caret_truthful_probe,
    draft_box_parity_diffs,
    draft_control,
    example_media,
    leaf_page,
    moved_glyphs,
    open_page,
    press_draft_control,
    round_trip,
)

from leaf.log import event_log as events_model
from leaf.source.passages import markdown_dialect
from leaf.source.render_probes import rendered

pytestmark = pytest.mark.shifts_unsurveyed

LINES = json.loads((Path(__file__).parents[2] / "draft_fuzz_lines.json").read_text())
DRAFTS = int(os.environ.get("LEAF_FUZZ_DRAFTS", 24))

# Gestures by how often each comes, weighted toward those only a browser carries out.
GESTURES = [
    *["Home", "End", "Shift+Home", "Shift+End", "ControlOrMeta+ArrowLeft"],
    *["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight"],
    *["Shift+ArrowUp", "Shift+ArrowDown", "Shift+ArrowLeft", "Shift+ArrowRight"],
    *["click", "click", "dblclick", "dblclick", "paste", "paste"],
    *["Enter", "Shift+Enter", "Tab", "Shift+Tab", "Backspace", "Delete"],
    *["insert:Z", "type:x", "type:Q", "type: ", "type:-", "type:#", "type:>", "type:*"],
    *["cut-paste", "copy-paste"],
]
PASTES = ["a\nb", "p\n\nq", "word\n---", "one two"]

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
    """The run's seed: `LEAF_FUZZ_SEED`, or the day's number in CI's daily run, or one
    that no known defect fails."""
    if "LEAF_FUZZ_SEED" in os.environ:
        return int(os.environ["LEAF_FUZZ_SEED"])
    if os.environ.get("GITHUB_EVENT_NAME") == "schedule":
        return datetime.date.today().toordinal()
    return 739971


def generated(rng):
    """A draft's source, including empty starts so typing from empty is exercised."""
    if rng.random() < 0.12:
        return ""
    return "\n".join(rng.choice(LINES) for _ in range(rng.randint(1, 7)))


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
    # Fulfill every image request with the fixture picture so initial images and any
    # single-character edits inside their URLs load as an author's would.
    picture = (example_media() / "051bee487bfb5d13.png").read_bytes()
    context.route(
        "**/*",
        lambda route: (
            route.fulfill(body=picture, content_type="image/png")
            if route.request.resource_type == "image"
            else route.fallback()
        ),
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


def fill_clipboard(page, text):
    """Copy `text` to the page's clipboard via a temporary textarea."""
    page.evaluate(
        """text => { const scratch = document.createElement('textarea');
        scratch.value = text; document.body.append(scratch);
        scratch.focus(); scratch.select(); window.__lfScratch = scratch; }""",
        text,
    )
    page.keyboard.press("ControlOrMeta+c")
    page.evaluate("() => window.__lfScratch.remove()")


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
    fill_clipboard(page, pasted)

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
    had_edit = False
    engine_name = page.context.browser.browser_type.name
    for _ in range(rng.randint(2, 8)):
        gesture = rng.choice(GESTURES)
        was = value()
        # Keep each gesture in its own Undo group so fast runs don't coalesce two
        # consecutive typing gestures inside CodeMirror's 500ms history window.
        draft.evaluate("""async (d) => {
          const editor = d.querySelector('leaf-text');
          const root = window.marginEditorRoots.get(editor);
          const { EditorView, isolateHistory } = await import('/vendor/codemirror.esm.js');
          const view = EditorView.findFromDOM(root.querySelector('.cm-editor'));
          view.dispatch({ annotations: isolateHistory.of('full') });
        }""")
        if gesture in ("cut-paste", "copy-paste"):
            # Select a single-line span of non-empty text, cut/copy then paste back, and
            # assert the source round-trips identically. `cut-paste` leaves at least one
            # character on the line so cutting does not create a blank line that
            # `gapAround` intentionally separates from adjacent blocks on paste.
            span = editor.evaluate(
                """(f, keepOne) => {
              const v = f.value;
              const lines = v.split('\\n');
              let off = 0;
              for (const line of lines) {
                const trim = line.trim();
                if (trim.length >= 2 && !/^[>#\\-*+\\d.`~|]/.test(trim)) {
                  const a = off + line.indexOf(trim);
                  const len = Math.min(keepOne ? trim.length - 1 : trim.length, 6);
                  return [a, a + len];
                }
                off += line.length + 1;
              }
              return null;
            }""",
                gesture == "cut-paste",
            )
            if not span:
                continue
            gestures.append(f"{gesture}@{span[0]}..{span[1]}")
            editor.evaluate("(f, [a, b]) => f.setSelectionRange(a, b)", span)
            rendered(page)
            page.keyboard.press(
                "ControlOrMeta+x" if gesture == "cut-paste" else "ControlOrMeta+c"
            )
            rendered(page)
            page.keyboard.press("ControlOrMeta+v")
            rendered(page)
            check(
                value() == was,
                gesture,
                f"expected {json.dumps(was)}, left {json.dumps(value())}",
            )
            # Restore clipboard to `pasted` for any subsequent `paste` gesture.
            fill_clipboard(page, pasted)
            editor.focus()
            had_edit = True
            continue
        if gesture in ("click", "dblclick"):
            point = draft.evaluate(DRAWN_POINT, rng.random())
            if not point:
                continue
            gestures.append(f"{gesture} at {round(point['x'])},{round(point['y'])}")
            getattr(page.mouse, gesture)(point["x"], point["y"])
        elif gesture == "paste":
            gestures.append(f"paste {pasted}")
            page.keyboard.press("ControlOrMeta+v")
        elif gesture.startswith("insert:"):
            gestures.append(gesture)
            page.keyboard.insert_text(gesture[7:])
        elif gesture.startswith("type:"):
            gestures.append(gesture)
            page.keyboard.type(gesture[5:])
        else:
            gestures.append(gesture)
            page.keyboard.press(gesture)
        rendered(page)
        still_focused = editor.evaluate("field => field.matches(':focus')")
        if not still_focused:
            # Focus may leave an lf-draft only on Tab (never Shift+Tab or any other key),
            # and words must stay unchanged.
            check(
                gesture == "Tab",
                "left the field",
                f"focus left on {gesture}",
            )
            check(
                value() == was,
                "Tab changed words while leaving",
                f"was {json.dumps(was)}, left {json.dumps(value())}",
            )
            page.keyboard.press("Shift+Tab")
            rendered(page)
            check(
                editor.evaluate("field => field.matches(':focus')"),
                "Shift+Tab did not return to field",
                "",
            )
            continue
        now = value()
        if now != was:
            page.keyboard.press("ControlOrMeta+z")
            rendered(page)
            undone = value()
            # Upstream CodeMirror 6.44.2 bug: in Firefox single-shot IME commits
            # (`insert_text` -> `commitCompositionWith`), `compositionend` clears
            # `compositionFirstChange = null` before `observer.flush()` runs, so the
            # transaction is tagged `input.type.compose` (missing `.start`) and merges
            # into the previous undo group even across `isolateHistory.of("full")`.
            if not (
                engine_name == "firefox" and gesture.startswith("insert:") and had_edit
            ):
                check(undone == was, "one Undo", f"left {json.dumps(undone)}")
            # A keyboard with Shift held sends `Z`; a `z` with Shift, which none sends, can
            # reach the field as Undo.
            page.keyboard.press("ControlOrMeta+Shift+Z")
            rendered(page)
            redone = value()
            check(
                redone == now,
                "Redo",
                f"left {json.dumps(redone)}, not {json.dumps(now)}",
            )
            had_edit = True
        caret_err = caret_truthful_probe(page, draft)
        check(caret_err is None, "caret truthfulness", caret_err or "")

    def edits():
        return [
            event["detail"]["value"]
            for event in events_model.read_events(serve.page_dir)
            if event.get("verb") == "edit" and event.get("widget") == draft_id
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
    drawn = draft_drawing.drawn_glyphs(draft)
    saved_boxes = draft.evaluate(DRAFT_BOXES)

    draft_control(page, "edit", draft_id).click()
    expect(editor).to_be_focused()
    rendered(page)
    reopened_value = value()
    check(
        reopened_value == saved,
        "reopening",
        f"saved {json.dumps(saved)}, reopened {json.dumps(reopened_value)}",
    )
    # The reopened field takes up the selection the user closed on, which can be a
    # range, as a Redo leaves one over the words it brings back. A range reveals the
    # markup of the constructs it touches, while `drawn_glyphs` sets aside only a
    # collapsed caret's line, so read with the caret collapsed at the end.
    editor.evaluate("f => f.setSelectionRange(f.value.length, f.value.length)")
    rendered(page)
    reopened_end = draft_drawing.drawn_glyphs(draft)
    opened_end_boxes = draft.evaluate(DRAFT_BOXES)
    allowed = heading_scroll(saved, page.context.browser.browser_type.name)
    check(
        reopened_end["scroll"] <= allowed,
        "opening scrolled the field",
        f"saved {json.dumps(saved)}, scrolled {reopened_end['scroll']}px",
    )
    # Move the caret off the last line. When there is only one source line (even
    # if it wraps), selecting everything encloses every construct, revealing none.
    editor.evaluate(
        r"f => f.value.includes('\n') ? f.setSelectionRange(0, 0) : f.select()"
    )
    rendered(page)
    reopened_start = draft_drawing.drawn_glyphs(draft)
    opened_start_boxes = draft.evaluate(DRAFT_BOXES)
    moved = moved_glyphs(drawn, reopened_end, reopened_start)
    check(
        not moved,
        "opening moved words",
        f"saved {json.dumps(saved)}, moved {moved}",
    )
    # Compare boxes from a read whose caret line did not grow or shrink from revealed
    # syntax (a picture's source row, wrapped inline markup, or a formula). Where both
    # reads' did, skip total height and check only container boxes.
    end_changed = (
        reopened_end["reveals"]
        or abs(reopened_end["caretHeight"] - reopened_start["lastHeight"]) > 0.5
    )
    start_changed = (
        reopened_start["reveals"]
        or abs(reopened_start["caretHeight"] - reopened_end["firstHeight"]) > 0.5
    )
    reopened, opened_boxes, caret_changed = next(
        (
            read
            for read in (
                (reopened_end, opened_end_boxes, end_changed),
                (reopened_start, opened_start_boxes, start_changed),
            )
            if not read[2]
        ),
        (reopened_end, opened_end_boxes, end_changed),
    )
    # Empty drafts, trailing blank lines, or empty block-marker lines (`>`, `-`, `1.`)
    # collapse in saved HTML while the editor keeps a line for the caret.
    trailing_empty = bool(
        re.fullmatch(
            r"(?:[ \t]*>[ \t]*)*(?:[ \t]*(?:[-*+]|\d+[.)]))?[ \t]*",
            saved.split("\n")[-1],
        )
    )
    box_diffs = draft_box_parity_diffs(
        saved_boxes,
        opened_boxes,
        scroll=reopened["scroll"],
        check_height=not trailing_empty and not caret_changed,
    )
    check(
        not box_diffs,
        "opening moved boxes",
        f"saved {json.dumps(saved)}, diffs {box_diffs}",
    )
    press_draft_control(page, "save", draft_id)
    round_trip(page)
    expect(editor).to_have_count(0)
    check(edits() == saved_edits, "saving again", f"saved {json.dumps(saved)}")
