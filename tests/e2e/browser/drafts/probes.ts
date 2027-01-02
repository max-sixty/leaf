/** Caret truthfulness and saved/reopened box-parity probes for `lf-draft` editors. */
import type { Locator, Page } from "playwright/test";
import type * as DraftDrawing from "../../../in_page/draft_drawing.ts";
import type { EditorRootsWindow } from "../../harness/actions.ts";
import { inPage } from "../../harness/in-page.ts";
import { rendered } from "../../harness/waits.ts";

const draftDrawing = inPage<typeof DraftDrawing>("tests/in_page/draft_drawing.js");

export interface DraftBoxGeometry {
  readonly height: number;
  readonly boxes: readonly (readonly [string, number, number, number])[];
}

export function draftBoxes(draft: Locator): Promise<DraftBoxGeometry> {
  return draft.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const editor = el.querySelector("leaf-text");
    const root = editor
      ? (window as EditorRootsWindow).editorRoots?.get(editor)
      : el.querySelector(".lf-draft-body");
    if (!root) throw new Error("missing draft root");
    const boxes = [
      ...root.querySelectorAll(editor ? ".lf-md-quote, .lf-md-item" : "blockquote, li"),
    ].map((node) => {
      const r = node.getBoundingClientRect();
      const kind =
        node.tagName === "BLOCKQUOTE" || node.classList.contains("lf-md-quote")
          ? "quote"
          : "item";
      const gapPad =
        !editor && node.tagName === "LI"
          ? Number.parseFloat(getComputedStyle(node).paddingTop) || 0
          : 0;
      return [
        kind,
        r.left - box.left,
        r.right - box.left,
        r.top + gapPad - box.top,
      ] as const;
    });
    return { height: box.height, boxes };
  });
}

export async function caretTruthfulProbe(
  page: Page,
  draft: Locator,
): Promise<string | null> {
  const before = await draftDrawing.call("caretProbe", draft, { phase: "before" });
  if (!before || "skipped" in before || before.lineFrom === undefined) return null;
  await page.keyboard.type("Z");
  await rendered(page);
  const after = await draftDrawing.call("caretProbe", draft, {
    phase: "after",
    lineFrom: before.lineFrom,
    col: before.col,
  });
  await page.keyboard.press("ControlOrMeta+z");
  await rendered(page);
  const restored = await draft
    .locator("leaf-text")
    .evaluate((el) => (el as HTMLTextAreaElement).value);
  if (!after || after.rect === undefined)
    return "caret probe after-phase returned null";
  if (restored !== before.value) {
    return `caret probe Undo failed: before=${JSON.stringify(before.value)}, after=${JSON.stringify(after.value)}, restored=${JSON.stringify(restored)}`;
  }
  if (after.decos !== before.decos || !after.rect) return null;
  const rect = after.rect;
  const inBand = (c: { top: number; bottom: number }) =>
    rect.top >= c.top - 2 && rect.bottom <= c.bottom + 2;
  const inCaretBand = inBand(before);
  if (
    before.nextRow &&
    inBand(before.nextRow) &&
    Math.abs(rect.left - before.nextRow.left) <= 1.5
  )
    return null;
  const plain =
    after.value ===
    `${before.value.slice(0, before.head)}Z${before.value.slice(before.head)}`;
  const kernDelta =
    plain && before.prevWidth !== null && after.prevWidth !== null
      ? after.prevWidth - before.prevWidth
      : 0;
  if (inCaretBand || before.blankLine || before.roomRight > 30) {
    const moved = rect.left - (before.left + kernDelta);
    // Words right under a list or a quote join it, so the first one there can land right of
    // an empty line's caret, or of one after a marker's first keys (PRINCIPLES.md, 2).
    const lines = before.value.slice(0, before.head).split("\n");
    const line = lines.pop()!;
    const block = lines.slice(lines.findLastIndex((above) => !above.trim()) + 1);
    const joins =
      moved > 0 &&
      block.some((above) => /^[ \t]*(?:[->+*]|\d{1,9}[.)])/.test(above)) &&
      /^[ \t]*(?:[-+*]|\d{1,9}[.)]?)?$/.test(line);
    if (Math.abs(moved) > 1.5 && !joins) {
      return `caret lied horizontally: caret left=${before.left.toFixed(1)}px vs typed 'Z' left=${rect.left.toFixed(1)}px (value=${JSON.stringify(before.value)} @${before.head})`;
    }
    if (plain && !inCaretBand) {
      return `caret lied vertically: caret band=[${before.top.toFixed(1)},${before.bottom.toFixed(1)}] vs typed 'Z' band=[${rect.top.toFixed(1)},${rect.bottom.toFixed(1)}] (value=${JSON.stringify(before.value)} @${before.head})`;
    }
  }
  return null;
}

type DrawnGlyphsResult = Awaited<ReturnType<typeof DraftDrawing.drawnGlyphs>>;

/** The glyphs a saved draft draws that its open field draws elsewhere, or not at all. The
 *  field's read is taken with all its words selected, which shows none of their Markdown. */
export function movedGlyphs(
  drawn: DrawnGlyphsResult["glyphs"],
  opened: DrawnGlyphsResult,
) {
  const places = new Map(opened.glyphs.map((glyph) => [glyph[1], glyph]));
  const moved: unknown[] = [];
  const r2 = (n: number) => Math.round(n * 100) / 100;
  for (const [glyph, at, x, y, w] of drawn) {
    const match = places.get(at);
    if (!match || match[0] !== glyph) {
      moved.push([glyph, at, [r2(x), r2(y), r2(w)], "missing"]);
      continue;
    }
    const [, , left, top, width] = match;
    if (
      Math.abs(left - x) > 0.35 ||
      Math.abs(top + opened.scroll - y) > 0.35 ||
      Math.abs(width - w) > 0.15
    )
      moved.push([glyph, at, [r2(x), r2(y), r2(w)], [r2(left), r2(top), r2(width)]]);
  }
  return moved;
}

export function draftBoxParityDiffs(
  savedGeo: DraftBoxGeometry,
  openedGeo: DraftBoxGeometry,
  opts?: {
    readonly scroll?: number;
    readonly checkHeight?: boolean;
    readonly checkItemTops?: boolean;
  },
): string[] {
  const tol = 1.5;
  const scroll = opts?.scroll ?? 0;
  const diffs: string[] = [];
  if (
    (opts?.checkHeight ?? true) &&
    Math.abs(openedGeo.height - savedGeo.height) > tol
  ) {
    diffs.push(
      `height saved=${savedGeo.height.toFixed(1)} opened=${openedGeo.height.toFixed(1)}`,
    );
  }
  if (savedGeo.boxes.length !== openedGeo.boxes.length) {
    diffs.push(
      `box count saved=${savedGeo.boxes.length} opened=${openedGeo.boxes.length}`,
    );
    return diffs;
  }
  for (let i = 0; i < savedGeo.boxes.length; i += 1) {
    const s = savedGeo.boxes[i]!;
    const o = openedGeo.boxes[i]!;
    if (s[0] !== o[0]) {
      diffs.push(`box[${i}] kind saved=${s[0]} opened=${o[0]}`);
      continue;
    }
    for (const [axis, sv, ov] of [
      ["left", s[1], o[1]],
      ["right", s[2], o[2]],
      ["top", s[3], o[3] + scroll],
    ] as const) {
      if (axis === "top" && s[0] === "item" && opts?.checkItemTops === false) continue;
      if (Math.abs(ov - sv) > tol)
        diffs.push(
          `box[${i}] ${s[0]} ${axis} saved=${sv.toFixed(1)} opened=${ov.toFixed(1)}`,
        );
    }
  }
  return diffs;
}

export const attachmentBoxes = (field: Locator, passage: string) =>
  field.evaluate((node, selector: string) => {
    const a = node.getBoundingClientRect();
    const b = document.querySelector(selector)!.getBoundingClientRect();
    return [
      { x: a.x, y: a.y },
      { x: b.x, y: b.y },
    ] as const;
  }, passage);
