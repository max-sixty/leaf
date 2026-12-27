/* Compiled from draft_drawing.ts by build/typescript.mjs; edit that file. */ /* Where a draft's box draws its caret and its glyphs, read for
   `tests/e2e/browser/drafts/probes.ts`'s `caretTruthfulProbe` and `movedGlyphs`. */
import {                  EditorView, isolateHistory } from "/vendor/codemirror.esm.js";
import { markdownSourceOffset } from "/runtime/lib/markdown.js";

/** The closed shadow root `field` attached, which the suite's init script records as
 *  each field attaches it (`MARGIN_EDITOR_ROOTS` in
 *  `tests/e2e/browser/drafts/helpers.ts`).
 *  The global is the init script's, so it is read by narrowing rather than declared
 *  for the whole program the runtime type-checks in. */
function editorRoot(field         )             {
  const roots          = Reflect.get(window, "marginEditorRoots");
  const root          = roots instanceof WeakMap ? roots.get(field) : undefined;
  if (!(root instanceof ShadowRoot))
    throw new Error("no shadow root was recorded for the field");
  return root;
}

/** The CodeMirror view the field's shadow root draws. */
function editorView(root            )             {
  const editor = root.querySelector             (".cm-editor");
  const view = editor && EditorView.findFromDOM(editor);
  if (!view) throw new Error("the field draws no editor");
  return view;
}



/** Where the open draft's caret stands (`phase: "before"`), or where the letter just
 *  typed there drew (`phase: "after"`, given the line and column the first reading
 *  returned), with its line's hidden or dimmed markup and inline widgets. Returns
 *  null when the draft is closed. */
export function caretProbe(
  draft             ,
  {
    phase,
    lineFrom = null,
    col = 0,
  }                                                                       ,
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
  const norm = (pos        ) => (delta && pos >= shiftAt ? pos - delta : pos);
  const out           = [];
  for (const d of view.state.facet(EditorView.decorations)) {
    const set = typeof d === "function" ? d(view) : d;
    set.between(line.from, line.to, (from, to, val) => {
      // CodeMirror types the decoration's config as `any`.
      const spec                                                                      =
        val.spec;
      if (
        // A replacement spans source. A widget beside it, like the picture after
        // its Markdown, can also disappear on typing and rewrap the words.
        (val.point && (from !== to || "widget" in spec)) ||
        // The first word after a fence's marks is its code, drawn below its padding.
        /\blf-md-(unseen|mark|code-pad-start)\b/.test(spec.class ?? "") ||
        spec.attributes?.part === "lf-external-mark"
      ) {
        out.push(
          `${norm(from - line.from)}:${norm(to - line.from)}:${spec.class ?? "r"}:${spec.attributes?.part ?? ""}`,
        );
      }
    });
  }
  const decos = out.sort().join(",");
  const charRect = (pos        )             => {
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
 *  punctuation alike — as [glyph, sourceEnd, left, top, width, aside] relative to the
 *  draft's box. `aside` marks characters on the caret's line (which reveals its own
 *  markup) or below a picture whose revealed source adds a row
 *  (`field-editor-preview.ts`). Each grapheme is keyed by its source end offset
 *  (`markdownSourceOffset` in view mode; CodeMirror's `posAtDOM` in edit mode, using
 *  the parent slot past a `[contenteditable="false"]` widget so `Spelled` entities map
 *  to their source end rather than start). */
export function drawnGlyphs(draft             ) {
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const box = draft.getBoundingClientRect();
  const editor = draft.querySelector("leaf-text");
  let root                          ;
  let source                                           ;
  let caretLine                 = null;
  let reveals = false;
  let below = Infinity;
  if (editor) {
    const shadow = editorRoot(editor);
    const view = editorView(shadow);
    root = shadow;
    source = (node, at) => {
      const widget = node.parentElement?.closest('[contenteditable="false"]');
      if (widget && widget.parentNode) {
        const idx = [...widget.parentNode.childNodes].indexOf(widget);
        return view.posAtDOM(widget.parentNode, idx + 1);
      }
      return view.posAtDOM(node, at);
    };
    const selection = shadow.getSelection?.() ?? document.getSelection();
    const focus = selection?.isCollapsed ? selection.focusNode : null;
    caretLine =
      (focus instanceof Element ? focus : focus?.parentElement)?.closest(".cm-line") ??
      null;
    if (caretLine) {
      // A picture drawn in place of its source stands where the source starts; one
      // drawn after its revealed source stands where it ends.
      reveals = [...caretLine.querySelectorAll(".lf-md-picture")].some((picture) => {
        const at = view.posAtDOM(picture);
        return view.state.doc.sliceString(at, at + 2) !== "![";
      });
      if (reveals) below = caretLine.getBoundingClientRect().bottom;
    }
  } else {
    const body = draft.querySelector             (".lf-draft-body");
    const words = body?.dataset.lfSourceWords;
    if (!body || words === undefined) throw new Error("the draft draws no saved words");
    root = body;
    source = (node, at) => markdownSourceOffset(body, words, node, at);
  }
  const glyphs                                                             = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text)) continue;
    if (
      node.parentElement?.closest(
        ".lf-md-unseen, .lf-md-mark, code[data-lf-formula], style",
      )
    )
      continue;
    const onCaret = Boolean(caretLine?.contains(node));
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
        onCaret || r.top >= below,
      ]);
    }
  }
  const lines = editor ? [...root.querySelectorAll(".cm-line")] : [];
  const firstHeight = lines[0]?.getBoundingClientRect().height ?? 0;
  const lastHeight = lines.at(-1)?.getBoundingClientRect().height ?? 0;
  const caretHeight = caretLine?.getBoundingClientRect().height ?? 0;
  return {
    glyphs,
    scroll: editor?.scrollTop ?? 0,
    reveals,
    firstHeight,
    lastHeight,
    caretHeight,
  };
}
