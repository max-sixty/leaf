/** A seeded fuzzer that holds a draft's field to its promises in a real browser, the
 *  stage the Node fuzzer in `tests/runtime/field-editor.test.mjs` can't reach: the
 *  browser's own editing and layout, such as Home and the arrows on wrapped rows, a click
 *  or double-click on drawn words, and a paste from the clipboard.
 *
 *  Each case is a draft drawn from `tests/draft_fuzz_lines.json`, opened by its edit
 *  control and played a few random gestures. After each gesture that changes the words,
 *  one Undo gives back the words before it exactly, and Redo brings the gesture back.
 *  One that changes no words lays out no line again but those the selection was on or is
 *  on, though lines may move down as one of those takes another row for its source. A
 *  press, its pointer moving a little before the release, puts the caret at the character
 *  under it and selects nothing, and a drag selects from the character it began on to the
 *  one it ended on. A press anywhere else in the field puts the caret in the nearest
 *  line. An arrow key held down takes the caret to the end of the draft, never back, never
 *  past a line and never inside a character. Shift with the right arrow and then the left
 *  returns the selection to where it began. With the down arrow and then the up it returns
 *  to the line it began in, whose Markdown the selection may have hidden on the way. The
 *  field draws what a new one holding the same words and selection draws, whatever route
 *  it took there.
 *  Saving then records the words as typed, which open again unchanged, every word the
 *  saved draft draws standing where it drew it, and saving again records nothing. The
 *  letters checked are those of every word, each found by where it ends in the source.
 *  The one move left to an engine is `headingScroll`'s.
 *
 *  The budget is fixed (`DRAFTS` per engine), and the seed changes each day, so each
 *  nightly run explores new drafts. A failure names its seed, draft and gestures;
 *  `LEAF_FUZZ_SEED` replays a run and `LEAF_FUZZ_DRAFTS` widens it, as for the Node
 *  fuzzer. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as DraftDrawing from "../../../in_page/draft_drawing.ts";
import { random } from "../../../runtime/seeded.mjs";
import { EDITOR_ROOTS, type EditorRootsWindow } from "../../harness/actions.ts";
import { readCaret, setCaret } from "../../browser/drafts/helpers.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { escapeHtml } from "../../harness/pages.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import { exampleMediaDir, REPO_ROOT } from "../../harness/session.ts";
import {
  allowClipboard,
  draftControl,
  openPage,
  pressDraftControl,
  rendered,
  roundTrip,
} from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";
import {
  caretTruthfulProbe,
  draftBoxes,
  draftBoxParityDiffs,
  movedGlyphs,
} from "../../browser/drafts/probes.ts";

test.use({ watchShifts: false });

const draftDrawing = inPage<typeof DraftDrawing>("tests/in_page/draft_drawing.js");

// The Node fuzzer's lines, and one of characters that take several code units, which its
// model of a plain text box counts one by one.
const LINES: readonly string[] = [
  ...(JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "tests", "draft_fuzz_lines.json"), "utf8"),
  ) as string[]),
  "Bravo cafe\u0301 \u{1F469}\u200D\u{1F469}\u200D\u{1F467} \u6F22\u5B57 **n\u00E9** end.",
];
const DRAFTS = Number.parseInt(process.env["LEAF_FUZZ_DRAFTS"] ?? "24", 10);

// Gestures by how often each comes, weighted toward those only a browser carries out.
const GESTURES = [
  ...["Home", "End", "Shift+Home", "Shift+End", "ControlOrMeta+ArrowLeft"],
  ...["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight"],
  ...["Shift+ArrowUp", "Shift+ArrowDown", "Shift+ArrowLeft", "Shift+ArrowRight"],
  ...[
    "click",
    "click",
    "click",
    "dblclick",
    "dblclick",
    "drag",
    "drag",
    "click-anywhere",
  ],
  ...["hold:ArrowDown", "hold:ArrowUp", "hold:ArrowRight", "hold:ArrowLeft"],
  ...["out-and-back:ArrowDown", "out-and-back:ArrowRight"],
  ...["paste", "paste"],
  ...["Enter", "Shift+Enter", "Tab", "Shift+Tab", "Backspace", "Delete"],
  ...["insert:Z", "type:x", "type:Q", "type: ", "type:-", "type:#", "type:>", "type:*"],
  ...["cut-paste", "copy-paste"],
] as const;
const PASTES = ["a\nb", "p\n\nq", "word\n---", "one two"] as const;

interface SeededRng {
  next(): number;
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
}

function makeRng(seed: number): SeededRng {
  const next = random(seed);
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!,
  };
}

class FuzzFailure extends Error {
  readonly kind: string;
  readonly detail: string;

  constructor(kind: string, detail: string) {
    super(`${kind}: ${detail}`);
    this.kind = kind;
    this.detail = detail;
  }
}

/** The run's seed: `LEAF_FUZZ_SEED`, or the day number, so each nightly run
 *  draws new drafts. */
function runSeed(): number {
  const raw = process.env["LEAF_FUZZ_SEED"];
  if (raw !== undefined) return Number.parseInt(raw, 10);
  return Math.floor(Date.now() / 86_400_000);
}

/** A draft's source, including empty starts so typing from empty is exercised. */
function generated(rng: SeededRng): string {
  if (rng.next() < 0.12) return "";
  const count = rng.int(1, 7);
  return Array.from({ length: count }, () => rng.pick(LINES)).join("\n");
}

const lineAt = (source: string, at: number) => source.slice(0, at).split("\n").length;

/** Each place the caret can stand in `source`: before a character, or at the end. */
const characterStops = (source: string) =>
  new Set([
    ...Array.from(new Intl.Segmenter().segment(source), ({ index }) => index),
    source.length,
  ]);

/** Whether the saved draft draws a heading from the last line of its source. */
async function endsInHeading(draft: Locator, saved: string): Promise<boolean> {
  if (!saved.split("\n").at(-1)?.trim()) return false;
  return (
    (await draft
      .locator(".lf-draft-body > :is(h1, h2, h3, h4, h5, h6):last-child")
      .count()) === 1
  );
}

/** How far the field may scroll as it opens over a draft whose last line is a heading:
 *  a heading's glyphs reach below its line, which counts as overflow, and the field
 *  scrolls to show the caret at the heading's end, about 2px in Firefox and at most 1px in
 *  the other engines, as Chromium does on Linux. */
function headingScroll(lastHeading: boolean, engineName: string): number {
  return lastHeading ? (engineName === "firefox" ? 2 : 1) : 0;
}

async function fillClipboard(page: Page, text: string): Promise<void> {
  await allowClipboard(page.context());
  await page.evaluate((t: string) => navigator.clipboard.writeText(t), text);
}

async function play(
  page: Page,
  served: ServedPage,
  rng: SeededRng,
  draftId: string,
  source: string,
  pasted: string,
  label: string,
  engineName: string,
): Promise<void> {
  const gestures: string[] = [];
  const check = (ok: boolean, kind: string, detail: string) => {
    if (!ok) {
      const info = `${label}, source ${JSON.stringify(source)}, gestures ${JSON.stringify(gestures)}`;
      throw new FuzzFailure(kind, `${info}, ${detail}`);
    }
  };

  // The clipboard holds this draft's paste before the field opens, since a press
  // away from an open draft saves it.
  await fillClipboard(page, pasted);

  const draft = page.locator(`#${draftId}`);
  const editor = draft.locator("leaf-text");
  await draftControl(page, "edit", draftId).click();
  await expect(editor).toBeFocused();
  await rendered(page);

  const value = () => editor.evaluate((field) => (field as HTMLTextAreaElement).value);

  // The words the draft holds, as its `pre` gave them: a newline opening the `pre` is
  // its markup's, not the draft's.
  const held = await value();
  let hadEdit = false;
  const steps = rng.int(2, 8);
  for (let step = 0; step < steps; step += 1) {
    const gesture = rng.pick(GESTURES);
    const was = await value();
    // Keep each gesture in its own Undo group so fast runs don't coalesce two
    // consecutive typing gestures inside CodeMirror's 500ms history window.
    await draft.evaluate(async (d) => {
      const ed = d.querySelector("leaf-text")!;
      const root = (window as EditorRootsWindow).editorRoots!.get(ed)!;
      const { EditorView, isolateHistory } = await import("/vendor/codemirror.esm.js");
      const view = EditorView.findFromDOM(
        root.querySelector<HTMLElement>(".cm-editor")!,
      )!;
      view.dispatch({ annotations: isolateHistory.of("full") });
    });

    if (gesture === "cut-paste" || gesture === "copy-paste") {
      // Select a single-line span of non-empty text, cut/copy then paste back, and
      // assert the source round-trips identically.
      const span = await editor.evaluate((f): readonly [number, number] | null => {
        const v = (f as HTMLTextAreaElement).value;
        let off = 0;
        for (const line of v.split("\n")) {
          const trim = line.trim();
          if (trim.length >= 2 && !/^[>#\-*+\d.`~|]/.test(trim)) {
            const a = off + line.indexOf(trim);
            return [a, a + Math.min(trim.length, 6)];
          }
          off += line.length + 1;
        }
        return null;
      });
      if (!span) continue;
      gestures.push(`${gesture}@${span[0]}..${span[1]}`);
      await editor.evaluate(
        (f, [a, b]: readonly [number, number]) =>
          (f as HTMLTextAreaElement).setSelectionRange(a, b),
        span,
      );
      await rendered(page);
      await page.keyboard.press(
        gesture === "cut-paste" ? "ControlOrMeta+x" : "ControlOrMeta+c",
      );
      await rendered(page);
      await page.keyboard.press("ControlOrMeta+v");
      await rendered(page);
      const afterPaste = await value();
      check(
        afterPaste === was,
        gesture,
        `expected ${JSON.stringify(was)}, left ${JSON.stringify(afterPaste)}`,
      );
      // Restore clipboard to `pasted` for any subsequent `paste` gesture.
      await fillClipboard(page, pasted);
      await editor.focus();
      hadEdit = true;
      continue;
    }

    const laid = await draftDrawing.call("laidLines", draft);
    if (gesture === "click" || gesture === "dblclick" || gesture === "drag") {
      // Dragging words already selected would move them.
      if (gesture === "drag") {
        await setCaret(editor, 0);
        await rendered(page);
      }
      const point = await draftDrawing.call("drawnPoint", draft, rng.next());
      if (!point) continue;
      const { x, y } = point;
      gestures.push(`${gesture} at ${Math.round(x)},${Math.round(y)}`);
      const to =
        gesture === "drag"
          ? await draftDrawing.call("drawnPoint", draft, rng.next())
          : null;
      // A hand moves the pointer a little while the button is down, which one press in
      // seven does on Leaf's own pages.
      await page.mouse.move(x, y);
      for (const clickCount of gesture === "dblclick" ? [1, 2] : [1]) {
        await page.mouse.down({ clickCount });
        await page.mouse.move(x + 1, y + 1);
        await page.mouse.move(to?.x ?? x, to?.y ?? y, { steps: to ? 5 : 1 });
        await page.mouse.up({ clickCount });
      }
      await rendered(page);
      const [start, end] = await readCaret(editor);
      const near = (at: number, pressed: readonly [number, number] | null) =>
        pressed === null || pressed.includes(at);
      const ends =
        to && [point, to].sort((a, b) => (a.at?.[0] ?? 0) - (b.at?.[0] ?? 0));
      if (gesture === "click")
        check(
          start === end && near(start, point.at),
          "a press selected or missed",
          `pressed ${point.at}, selection ${start}-${end}`,
        );
      if (ends && ends.every(({ at }) => at !== null))
        check(
          near(start, ends[0]!.at) && near(end, ends[1]!.at),
          "a drag selected other words",
          `dragged ${ends[0]!.at} to ${ends[1]!.at}, selection ${start}-${end}`,
        );
    } else if (gesture === "click-anywhere") {
      const point = await draftDrawing.call("fieldPoint", draft, {
        across: rng.next(),
        down: rng.next(),
      });
      if (!point) continue;
      const { x, y } = point;
      gestures.push(`${gesture} at ${Math.round(x)},${Math.round(y)}`);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 1, y);
      // Let go where it went down, since crossing a character's middle selects it.
      await page.mouse.move(x, y);
      await page.mouse.up();
      await rendered(page);
      const [start, end] = await readCaret(editor);
      check(
        start === end && point.from <= start && start <= point.to,
        "a press selected or left its line",
        `pressed ${point.from}-${point.to}, selection ${start}-${end}`,
      );
    } else if (gesture.startsWith("hold:")) {
      gestures.push(gesture);
      const key = gesture.slice(5);
      const forward = key === "ArrowDown" || key === "ArrowRight";
      const end = forward ? was.length : 0;
      const stops = characterStops(was);
      await setCaret(editor, was.length - end);
      let [at] = await readCaret(editor);
      for (let next = -1; next !== at;) {
        if (next >= 0) at = next;
        await page.keyboard.press(key);
        [next] = await readCaret(editor);
        check(
          (forward ? next >= at : next <= at) &&
            Math.abs(lineAt(was, next) - lineAt(was, at)) < 2 &&
            stops.has(next),
          "a held arrow turned back, skipped a line or stopped inside a character",
          `from ${at} to ${next}`,
        );
      }
      check(lineAt(was, at) === lineAt(was, end), "a held arrow stuck", `at ${at}`);
    } else if (gesture.startsWith("out-and-back:")) {
      const out = gesture.slice(13);
      // Within the spaces that indent a line, which never show, the arrows pass several
      // places at once, so start from a line's start or past them.
      const from = rng.pick(
        [...characterStops(was)].filter(
          (at) => !/(?:^|\n)[ >]+$/.test(was.slice(0, at)),
        ),
      );
      const presses = rng.int(1, 5);
      gestures.push(`${gesture} ${presses} from ${from}`);
      await setCaret(editor, from);
      const head = () =>
        editor.evaluate((f) => {
          const { selectionStart, selectionEnd, selectionDirection } =
            f as HTMLTextAreaElement;
          return selectionDirection === "backward" ? selectionStart : selectionEnd;
        });
      let far = from;
      let stuck = false;
      for (let n = 0; n < presses; n += 1) {
        await page.keyboard.press(`Shift+${out}`);
        const next = await head();
        stuck ||= next === far;
        far = next;
      }
      // Down on the last line goes to its end, from where Up keeps another column.
      if (
        stuck ||
        (out === "ArrowDown" && lineAt(was, far) === lineAt(was, was.length))
      )
        continue;
      const back = out === "ArrowDown" ? "ArrowUp" : "ArrowLeft";
      for (let n = 0; n < presses; n += 1) await page.keyboard.press(`Shift+${back}`);
      const [start, end] = await readCaret(editor);
      check(
        out === "ArrowDown"
          ? lineAt(was, start) === lineAt(was, from) &&
              lineAt(was, end) === lineAt(was, from)
          : start === from && end === from,
        "Shift and the arrows did not return",
        `out to ${far}, back to ${start}-${end}`,
      );
    } else if (gesture === "paste") {
      gestures.push(`paste ${pasted}`);
      await page.keyboard.press("ControlOrMeta+v");
    } else if (gesture.startsWith("insert:")) {
      gestures.push(gesture);
      await page.keyboard.insertText(gesture.slice(7));
    } else if (gesture.startsWith("type:")) {
      gestures.push(gesture);
      await page.keyboard.type(gesture.slice(5));
    } else {
      gestures.push(gesture);
      await page.keyboard.press(gesture);
    }
    await rendered(page);

    const stillFocused = await editor.evaluate((field) => field.matches(":focus"));
    if (!stillFocused) {
      // Focus leaves an lf-draft only on Tab or Shift+Tab, and the words stay as they
      // were.
      const back = { Tab: "Shift+Tab", "Shift+Tab": "Tab" }[gesture as string];
      if (!back) throw new FuzzFailure("left the field", `focus left on ${gesture}`);
      const leftVal = await value();
      check(
        leftVal === was,
        `${gesture} changed words while leaving`,
        `was ${JSON.stringify(was)}, left ${JSON.stringify(leftVal)}`,
      );
      await page.keyboard.press(back);
      await rendered(page);
      check(
        await editor.evaluate((field) => field.matches(":focus")),
        `${back} did not return to the field`,
        "",
      );
      continue;
    }

    const now = await value();
    if (now === was) {
      const moved = await draftDrawing.call("movedLines", draft, {
        before: laid,
        within: true,
      });
      check(moved.length === 0, "the caret moved other lines", JSON.stringify(moved));
    } else {
      await page.keyboard.press("ControlOrMeta+z");
      await rendered(page);
      const undone = await value();
      // Upstream CodeMirror 6.44.x bug: in Firefox single-shot IME commits
      // (`insertText` -> `commitCompositionWith`), `compositionend` clears
      // `compositionFirstChange = null` before `observer.flush()` runs, so the
      // transaction is tagged `input.type.compose` (missing `.start`) and merges
      // into the previous undo group even across `isolateHistory.of("full")`.
      if (!(engineName === "firefox" && gesture.startsWith("insert:") && hadEdit)) {
        check(undone === was, "one Undo", `left ${JSON.stringify(undone)}`);
      }
      // A keyboard with Shift held sends `Z`; a `z` with Shift, which none sends, can
      // reach the field as Undo.
      await page.keyboard.press("ControlOrMeta+Shift+Z");
      await rendered(page);
      const redone = await value();
      check(
        redone === now,
        "Redo",
        `left ${JSON.stringify(redone)}, not ${JSON.stringify(now)}`,
      );
      hadEdit = true;
    }
    const leftover = await draftDrawing.call("leftover", draft);
    check(leftover === null, "the route left its mark", JSON.stringify(leftover));
    const caretErr = await caretTruthfulProbe(page, draft);
    check(caretErr === null, "caret truthfulness", caretErr ?? "");
  }

  const edits = async () =>
    (await served.readEvents())
      .filter((event) => event["verb"] === "edit" && event["widget"] === draftId)
      .map((event) => (event["detail"] as { value: string }).value);

  const saved = await value();
  await pressDraftControl(page, "save", draftId);
  await roundTrip(page);
  await expect(editor).toHaveCount(0);
  const savedEdits = await edits();
  const expectedEdits = saved !== held ? [saved] : [];
  check(
    JSON.stringify(savedEdits) === JSON.stringify(expectedEdits),
    "saving",
    `typed ${JSON.stringify(saved)}, recorded ${JSON.stringify(savedEdits)}`,
  );

  const drawn = await draftDrawing.call("drawnGlyphs", draft);
  const savedBoxes = await draftBoxes(draft);
  const lastHeading = await endsInHeading(draft, saved);

  await draftControl(page, "edit", draftId).click();
  await expect(editor).toBeFocused();
  await rendered(page);
  const reopenedValue = await value();
  check(
    reopenedValue === saved,
    "reopening",
    `saved ${JSON.stringify(saved)}, reopened ${JSON.stringify(reopenedValue)}`,
  );
  const allowed = headingScroll(lastHeading, engineName);
  const scrolled = await editor.evaluate((field) => field.scrollTop);
  check(
    scrolled <= allowed,
    "opening scrolled the field",
    `saved ${JSON.stringify(saved)}, scrolled ${scrolled}px`,
  );

  // A selection round all the words shows none of their Markdown.
  await editor.evaluate((field) => (field as HTMLTextAreaElement).select());
  await rendered(page);
  const opened = await draftDrawing.call("drawnGlyphs", draft);
  const openedBoxes = await draftBoxes(draft);
  // A last line of markers alone is where the next words go, and the field draws it as it
  // will with them (`BARE`, field-editor-reading.ts). Sent, it takes no room, an empty
  // task's box is its brackets, and a code block opened just above it shows its language,
  // having no code to show.
  const lastLine = saved.lastIndexOf("\n") + 1;
  const settled = saved.search(/(?:[^\n]*(?:```|~~~)[^\n]*\n)?[^\n]*$/);
  const trailingEmpty =
    /^(?:[ \t]*>[ \t]*)*(?:[ \t]*(?:[-*+]|\d+[.)])(?:[ \t]+\[[ xX]\])?)?[ \t]*$/.test(
      saved.slice(lastLine),
    );
  const moved = movedGlyphs(
    drawn.glyphs.filter(([, at]) => !trailingEmpty || at === null || at <= settled),
    opened,
  );
  check(
    moved.length === 0,
    "opening moved words",
    `saved ${JSON.stringify(saved)}, moved ${JSON.stringify(moved)}`,
  );

  // An item whose marker stands alone over its words begins at the marker's line in the
  // field, and at its words as sent.
  const bareItem = /^(?:[ \t]*>)*[ \t]*(?:[-*+]|\d+[.)])[ \t]*\n/m.test(saved);
  const boxDiffs = draftBoxParityDiffs(savedBoxes, openedBoxes, {
    scroll: opened.scroll,
    checkHeight: !trailingEmpty,
    checkItemTops: !bareItem,
  });
  check(
    boxDiffs.length === 0,
    "opening moved boxes",
    `saved ${JSON.stringify(saved)}, diffs ${JSON.stringify(boxDiffs)}`,
  );

  await pressDraftControl(page, "save", draftId);
  await roundTrip(page);
  await expect(editor).toHaveCount(0);
  check(
    JSON.stringify(await edits()) === JSON.stringify(savedEdits),
    "saving again",
    `saved ${JSON.stringify(saved)}`,
  );

  // An edit can leave a formula no one could typeset, which the page reports as it draws
  // the source.
  const problems = takeBrowserErrors(page).filter(
    ({ values }) => !String(values["text"]).includes("A formula failed to typeset"),
  );
  check(problems.length === 0, "the page reported a problem", JSON.stringify(problems));
}

test("a draft's field keeps its promises over generated gestures", async ({
  browserName,
  context,
  page,
  serve,
}) => {
  test.setTimeout(0);
  const start = runSeed();
  // Each draft draws from its own generator, seeded from a stream so it replays the
  // same at any budget without adjacent LCG seeds drawing near-identical starts.
  const seeds = random(start);
  const rngs = Array.from({ length: DRAFTS }, () => makeRng(seeds() * 2 ** 32));
  const cases = rngs.map((rng) => [generated(rng), rng.pick(PASTES)] as const);
  const served = await serve(
    leafPage(
      "Draft fuzz",
      // A control before the first draft gives its Shift+Tab somewhere on the page to
      // go. Tabbing past the document's start leaves headless Firefox focused on the
      // body with `document.hasFocus()` still true, which the draft reads as a press
      // away and saves on, where a browser window's toolbar would take focus.
      "<h1>Draft fuzz</h1><button type='button'>Before the drafts</button>" +
        cases
          .map(
            ([source], n) =>
              `<lf-draft id="d${n}"><pre>${escapeHtml(source)}</pre></lf-draft>`,
          )
          .join(""),
    ),
  );
  // Fulfill every image request with the fixture picture so initial images and any
  // single-character edits inside their URLs load as an author's would.
  const picture = fs.readFileSync(path.join(exampleMediaDir(), "051bee487bfb5d13.png"));
  await context.route("**/*", (route) =>
    route.request().resourceType() === "image"
      ? route.fulfill({ body: picture, contentType: "image/png" })
      : route.fallback(),
  );
  await page.addInitScript(EDITOR_ROOTS);
  await openPage(page, served.url);

  // Each kind of failure with how often it came and its first case, so one run says
  // what each kind costs rather than stopping at the first.
  const failures = new Map<string, { count: number; first: string }>();
  for (let n = 0; n < cases.length; n += 1) {
    const [source, pasted] = cases[n]!;
    // Every other draft at a phone's width, where its rows wrap most.
    await page.setViewportSize({ width: n % 2 ? 420 : 1100, height: 900 });
    const label = `seed ${start} draft ${n} in ${browserName}`;
    try {
      await play(page, served, rngs[n]!, `d${n}`, source, pasted, label, browserName);
    } catch (error) {
      if (!(error instanceof FuzzFailure)) throw error;
      const seen = failures.get(error.kind);
      if (seen) seen.count += 1;
      else failures.set(error.kind, { count: 1, first: error.detail });
      // Leave the draft as Escape does, so the next opens on a page at rest.
      if ((await page.locator(`#d${n} leaf-text`).count()) > 0) {
        await page.keyboard.press("Escape");
      }
    }
  }

  expect(
    failures.size,
    [...failures.entries()]
      .map(
        ([kind, { count, first }]) =>
          `${kind}: ${count}, first ${first} (replay with LEAF_FUZZ_SEED=${start})`,
      )
      .join("\n"),
  ).toBe(0);
});
