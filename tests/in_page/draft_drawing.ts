/* Where a draft's box draws its caret and its glyphs, read for
   `tests/e2e/browser/drafts/probes.ts`'s `caretTruthfulProbe` and `movedGlyphs`, and
   which lines a caret moves (`editor-principles.spec.ts`, `draft-fuzz.spec.ts`). */
import { type Decoration, EditorView, isolateHistory } from "/vendor/codemirror.esm.js";
import { markdownSourceOffset } from "/runtime/lib/markdown.js";

/** The closed shadow root `field` attached, which the suite's init script records as
 *  each field attaches it (`EDITOR_ROOTS` in `tests/e2e/harness/actions.ts`).
 *  The global is the init script's, so it is read by narrowing rather than declared
 *  for the whole program the runtime type-checks in. */
function editorRoot(field: Element): ShadowRoot {
  const roots: unknown = Reflect.get(window, "editorRoots");
  const root: unknown = roots instanceof WeakMap ? roots.get(field) : undefined;
  if (!(root instanceof ShadowRoot))
    throw new Error("no shadow root was recorded for the field");
  return root;
}

/** The CodeMirror view the field's shadow root draws. */
function editorView(root: ShadowRoot): EditorView {
  const editor = root.querySelector<HTMLElement>(".cm-editor");
  const view = editor && EditorView.findFromDOM(editor);
  if (!view) throw new Error("the field draws no editor");
  return view;
}

type Box = { left: number; top: number; bottom: number; width?: number };

/** Where the open draft's caret stands (`phase: "before"`), or where the letter just
 *  typed there drew (`phase: "after"`, given the line and column the first reading
 *  returned), with its line's hidden or dimmed markup and inline widgets. Returns
 *  null when the draft is closed. */
export function caretProbe(
  draft: HTMLElement,
  {
    phase,
    lineFrom = null,
    col = 0,
  }: { phase: "before" | "after"; lineFrom?: number | null; col?: number },
) {
  const editor = draft.querySelector("leaf-text");
  if (!editor) return null;
  const root = editorRoot(editor);
  const view = editorView(root);
  const sel = view.state.selection.main;
  const box = draft.getBoundingClientRect();
  const line = view.state.doc.lineAt(sel.head);
  const afterCol = sel.head - line.from;
  const delta =
    phase === "after" && line.from === lineFrom && afterCol > col ? afterCol - col : 0;
  const shiftAt = col + delta;
  const norm = (pos: number) => (delta && pos >= shiftAt ? pos - delta : pos);
  const out: string[] = [];
  for (const d of view.state.facet(EditorView.decorations)) {
    const set = typeof d === "function" ? d(view) : d;
    set.between(line.from, line.to, (from, to, val) => {
      // CodeMirror types the decoration's config as `any`.
      const spec: Pick<Parameters<typeof Decoration.mark>[0], "class" | "attributes"> =
        val.spec;
      if (
        // A replacement spans source. A widget beside it, like the picture after
        // its Markdown, can also disappear on typing and rewrap the words.
        (val.point && (from !== to || "widget" in spec)) ||
        // The first word after a fence's marks is its code, drawn below its padding, and
        // one typed over a line of `-` makes a heading.
        /\blf-md-(unseen|mark|code-pad-start|heading)\b/.test(spec.class ?? "") ||
        spec.attributes?.part === "lf-external-mark"
      ) {
        out.push(
          `${norm(from - line.from)}:${norm(to - line.from)}:${spec.class ?? "r"}:${spec.attributes?.part ?? ""}`,
        );
      }
    });
  }
  const decos = out.sort().join(",");
  const charRect = (pos: number): Box | null => {
    let { node, offset } = view.domAtPos(pos);
    const child = node.childNodes[offset];
    if (node.nodeType === 1 && child instanceof Text) {
      node = child;
      offset = 0;
    }
    if (
      node instanceof Text &&
      offset < node.data.length &&
      view.posAtDOM(node, offset) === pos
    ) {
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      const r = range.getBoundingClientRect();
      if (r.width || r.height) {
        return {
          left: r.left - box.left,
          top: r.top - box.top,
          bottom: r.bottom - box.top,
          width: r.width,
        };
      }
    }
    return null;
  };
  if (phase === "before") {
    if (!sel.empty) return { skipped: "selection" };
    // A collapsed DOM range can report the end of the row before a wrap even
    // when Home put the caret at the next row's start. CodeMirror's association
    // picks the row. Within it prefer the native caret, since CodeMirror can
    // report the position past an external link's symbol in Chromium.
    const nativeSel = root.getSelection?.() ?? document.getSelection();
    const nativeRect = nativeSel?.rangeCount
      ? nativeSel.getRangeAt(0).getBoundingClientRect()
      : null;
    const row = view.coordsAtPos(sel.head, sel.assoc || 1);
    const coords =
      nativeRect &&
      nativeRect.height > 0 &&
      (!sel.assoc ||
        !row ||
        (row.top < nativeRect.bottom && row.bottom > nativeRect.top))
        ? nativeRect
        : row;
    if (!coords) return { skipped: "unmeasured" };
    const content = view.contentDOM.getBoundingClientRect();
    // The room a typed letter has before it rewraps the row: past the row's last
    // character, not past the caret, since the word the caret stands in grows with
    // the letter and wraps whole when it no longer fits.
    const rowEnd = view.coordsAtPos(view.moveToLineBoundary(sel, true).head, -1);
    // Where a line wraps, one offset ends a row and starts the next. End leaves the
    // caret at the row's end, as a textarea's does, and a letter typed there joins the
    // word that starts the next row.
    const end = view.coordsAtPos(sel.head, -1);
    const next = view.coordsAtPos(sel.head, 1);
    const nextRow =
      end &&
      next &&
      next.top >= end.bottom - 2 &&
      coords.top < end.bottom &&
      coords.bottom > end.top &&
      Math.abs(coords.left - end.left) <= 1.5
        ? {
            left: next.left - box.left,
            top: next.top - box.top,
            bottom: next.bottom - box.top,
          }
        : null;
    const prev = sel.head > line.from ? charRect(sel.head - 1) : null;
    // Keep the probe letter in its own Undo group so Undo never merges into the preceding edit.
    view.dispatch({ annotations: isolateHistory.of("full") });
    return {
      value: editor.value,
      head: sel.head,
      lineFrom: line.from,
      col: afterCol,
      left: coords.left - box.left,
      top: coords.top - box.top,
      bottom: coords.bottom - box.top,
      nextRow,
      prevWidth: prev?.width ?? null,
      roomRight: content.right - Math.max(coords.left, rowEnd?.right ?? coords.left),
      blankLine: !line.text.trim(),
      decos,
    };
  }
  let rect = sel.head > 0 ? charRect(sel.head - 1) : null;
  if (!rect && sel.head > 0) {
    const c = view.coordsAtPos(sel.head - 1);
    if (c)
      rect = {
        left: c.left - box.left,
        top: c.top - box.top,
        bottom: c.bottom - box.top,
      };
  }
  const prevAfter = sel.head > line.from + 1 ? charRect(sel.head - 2) : null;
  return {
    value: editor.value,
    head: sel.head,
    rect,
    prevWidth: prevAfter?.width ?? null,
    decos,
  };
}

/** Every visible non-whitespace grapheme the draft's box draws — letters and
 *  punctuation alike — as [glyph, sourceEnd, left, top, width] relative to the draft's
 *  box, and how far its field has scrolled. Each grapheme is keyed by its source end
 *  offset (`markdownSourceOffset` in view mode; CodeMirror's `posAtDOM` in edit mode,
 *  using the parent slot past a `[contenteditable="false"]` widget so `Spelled` entities
 *  map to their source end rather than start). */
export function drawnGlyphs(draft: HTMLElement) {
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const box = draft.getBoundingClientRect();
  const editor = draft.querySelector("leaf-text");
  let root: ShadowRoot | HTMLElement;
  let source: (node: Node, at: number) => number | null;
  if (editor) {
    root = editorRoot(editor);
    const view = editorView(root);
    source = (node, at) => {
      const widget = node.parentElement?.closest('[contenteditable="false"]');
      if (widget && widget.parentNode) {
        const idx = [...widget.parentNode.childNodes].indexOf(widget);
        return view.posAtDOM(widget.parentNode, idx + 1);
      }
      return view.posAtDOM(node, at);
    };
  } else {
    const body = draft.querySelector<HTMLElement>(".lf-draft-body");
    const words = body?.dataset.lfSourceWords;
    if (!body || words === undefined) throw new Error("the draft draws no saved words");
    root = body;
    source = (node, at) => markdownSourceOffset(body, words, node, at);
  }
  const glyphs: [string, number | null, number, number, number][] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text)) continue;
    if (
      node.parentElement?.closest(
        ".lf-md-unseen, .lf-md-mark, .lf-md-drawn-cells, code[data-lf-formula], style",
      )
    )
      continue;
    for (const { segment, index } of graphemes.segment(node.data)) {
      if (!segment.trim()) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + segment.length);
      const r = range.getBoundingClientRect();
      if (!r.width) continue;
      glyphs.push([
        segment,
        source(node, index + segment.length),
        r.left - box.left,
        r.top - box.top,
        r.width,
      ]);
    }
  }
  return { glyphs, scroll: editor?.scrollTop ?? 0 };
}

/** Where each line of the open draft stands and how its words are laid out in it, by
 *  line number, and the lines the selection is on. The marks a line shows, or keeps
 *  unseen, are left out. */
export function laidLines(draft: HTMLElement) {
  const view = editorView(editorRoot(draft.querySelector("leaf-text")!));
  const { doc, selection } = view.state;
  const box = draft.getBoundingClientRect();
  const lines: Record<number, { top: number; words: number[] }> = {};
  for (const line of view.contentDOM.querySelectorAll(".cm-line")) {
    const { top } = line.getBoundingClientRect();
    const words: number[] = [];
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest(".lf-md-unseen, .lf-md-mark, .lf-md-drawn-cells"))
        continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects())
        words.push(r.left - box.left, r.top - top, r.width);
    }
    lines[doc.lineAt(view.posAtDOM(line)).number] = { top: top - box.top, words };
  }
  const { from, to } = selection.main;
  return { on: [doc.lineAt(from).number, doc.lineAt(to).number] as const, lines };
}

type LaidLines = ReturnType<typeof laidLines>;

// A line of markers that ends in the first keys of one (`STARTING`,
// field-editor-reading.ts).
const BEGUN =
  /^(?:[ \t>]|(?:[-+*]|\d{1,9}[.)])[ \t])*(?:(?:[-+*]|\d{1,9}[.)])[ \t]|[-+*=]{1,2}|\d{1,9}[.)]|#{1,6})$/;

/** The lines that stand or lay out their words elsewhere in `after` than in `before`,
 *  apart from those the selection was on or is on, each as the source it holds. With
 *  `within`, a line that only stands higher or lower hasn't moved. A line gone from
 *  `after` gave way to the formula its source makes. A marker's first keys can restyle the
 *  words right above them as the caret comes or goes (PRINCIPLES.md, 4), which doesn't
 *  count. */
export function movedLines(
  draft: HTMLElement,
  { before, within = false }: { before: LaidLines; within?: boolean },
) {
  const after = laidLines(draft);
  const own = (line: number) =>
    [before, after].some(({ on: [first, last] }) => first <= line && line <= last);
  const far = (a: number, b: number | undefined) =>
    b === undefined || Math.abs(a - b) > 0.5;
  const source = draft.querySelector("leaf-text")!.value.split("\n");
  const restyled = (line: number) => {
    let below = line + 1;
    while (source[below - 1]?.trim() && !(own(below) && BEGUN.test(source[below - 1]!)))
      below++;
    return Boolean(source[below - 1]?.trim());
  };
  return Object.entries(before.lines)
    .filter(([number, was]) => {
      const is = after.lines[Number(number)];
      return (
        !own(Number(number)) &&
        !restyled(Number(number)) &&
        is !== undefined &&
        ((!within && far(was.top, is.top)) ||
          was.words.length !== is.words.length ||
          was.words.some((at, n) => far(at, is.words[n])))
      );
    })
    .map(([number]) => source[Number(number) - 1]!);
}

/** Puts the caret at each position of the open draft's source in turn, a task apart, and
 *  returns each step that moved a line the caret wasn't on. */
export async function movedByCaret(draft: HTMLElement) {
  const field = draft.querySelector("leaf-text")!;
  const { value } = field;
  const moves: { at: string; moved: string[] }[] = [];
  field.setSelectionRange(0, 0);
  for (let at = 1; at <= value.length; at++) {
    const before = laidLines(draft);
    await new Promise((done) => setTimeout(done));
    field.setSelectionRange(at, at);
    const moved = movedLines(draft, { before });
    if (moved.length)
      moves.push({
        at: `${value.slice(at - 8, at)}^${value.slice(at, at + 8)}`,
        moved,
      });
  }
  return moves;
}

/** A point on a character the open draft draws, picked by `pick` in [0, 1), and the
 *  offsets in the source where that character starts and ends, null where the field draws
 *  another in its place, as for an entity. Characters under the draft's toolbar are left
 *  out, and so is a quote's `>`, where a press goes to the line's words. */
export function drawnPoint(draft: HTMLElement, pick: number) {
  const field = draft.querySelector("leaf-text");
  if (!field) return null;
  const view = editorView(editorRoot(field));
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const walker = document.createTreeWalker(view.contentDOM, NodeFilter.SHOW_TEXT);
  const points: { x: number; y: number; at: readonly [number, number] | null }[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (
      !(node instanceof Text) ||
      node.parentElement?.closest(".lf-md-unseen, .lf-md-markers, .lf-md-drawn-cells")
    )
      continue;
    const drawn = node.parentElement?.closest('[contenteditable="false"]');
    for (const { segment, index } of graphemes.segment(node.data)) {
      if (!segment.trim()) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + segment.length);
      const r = range.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const point = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      if (document.elementFromPoint(point.x, point.y) !== field) continue;
      const at = drawn ? null : view.posAtDOM(node, index);
      points.push({ ...point, at: at === null ? null : [at, at + segment.length] });
    }
  }
  return points[Math.floor(pick * points.length)] ?? null;
}

/** A point anywhere in the open draft's field, `across` and `down` it in [0, 1), and the
 *  source of the line nearest it, or null where the draft's toolbar covers the field. */
export function fieldPoint(
  draft: HTMLElement,
  { across, down }: { across: number; down: number },
) {
  const field = draft.querySelector("leaf-text")!;
  const view = editorView(editorRoot(field));
  const box = field.getBoundingClientRect();
  const [x, y] = [box.left + across * box.width, box.top + down * box.height];
  if (document.elementFromPoint(x, y) !== field) return null;
  // Two lines are as near where one ends and the next starts.
  const line = (by: number) => view.lineBlockAtHeight(y + by - view.documentTop);
  return { x, y, from: line(-3).from, to: line(3).to };
}

/** Where the open draft's field draws other than a new one would, holding the same words
 *  and selection, or null. Writing the words again has the new one read and draw them
 *  afresh, so a difference is one that the route to them left behind. */
export function leftover(draft: HTMLElement) {
  const root = editorRoot(draft.querySelector("leaf-text")!);
  const view = editorView(root);
  const { doc, selection } = view.state;
  const { state } = view.state.update({
    changes: { from: 0, to: doc.length, insert: doc },
    selection,
  });
  const fresh = new EditorView({ state, parent: root });
  const [now, anew] = [view, fresh].map(({ contentDOM }) =>
    contentDOM.innerHTML.replace(/ (?:style|class)=""/g, ""),
  ) as [string, string];
  fresh.destroy();
  if (now === anew) return null;
  let at = 0;
  while (now[at] === anew[at]) at++;
  return [now, anew].map((html) => html.slice(Math.max(0, at - 60), at + 80));
}
