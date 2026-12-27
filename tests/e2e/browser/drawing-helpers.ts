/** Shared drawing fixtures, stroke drivers, and mark-geometry readers. */
import type { Locator, Page } from "playwright/test";
import { expect } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { sending } from "../harness/waits.ts";
import { expectNear } from "./margin/helpers.ts";
import { boxOf } from "./widgets/helpers.ts";

export type Point = readonly [number, number];
export type Box = { x: number; y: number; width: number; height: number };

export interface DrawingPayload {
  readonly box: readonly [number, number];
  readonly strokes: readonly (readonly Point[])[];
  readonly viewport?: readonly [number, number];
  readonly scheme?: string;
  readonly frame?: {
    readonly root: string;
    readonly path: readonly {
      readonly tag: string;
      readonly index: number;
      readonly siblings: number;
    }[];
  };
  readonly says?: string;
}

export const STROKE: readonly [Point, Point, Point] = [
  [0.22, 0.62],
  [0.5, 0.25],
  [0.78, 0.62],
];

const FILLER = Array.from(
  { length: 12 },
  (_, i) => `<p id='filler-${i}'>Paragraph ${i}. ${"Filler. ".repeat(20)}</p>`,
).join("\n");

export const MAP_CHOICE_PAGE = leafPage(
  "map choice",
  `<h1 id="title">Field day</h1>${FILLER.replaceAll("filler-", "before-")}` +
    `<lf-group id="map-ask" label="Which map should the sample team carry?"><h3 id="map-ask-h">Which map should the sample team carry?</h3>` +
    `<lf-options id="map"><lf-option id="map-street">Street map</lf-option><lf-option id="map-trail">Trail map</lf-option></lf-options></lf-group>` +
    FILLER.replaceAll("filler-", "after-"),
);

export const SWATCH_PAGE = leafPage(
  "drawn swatch",
  '<h1 id="t">Swatch</h1><p id="lede">The swatch below is half the window wide.</p><div id="pane"><div id="filler"></div><div id="swatch"></div></div>',
  {
    head:
      "<style>#pane { height: 320px; overflow: auto } #filler { height: 600px }" +
      " #swatch { width: 50vw; height: 600px; background: linear-gradient(rgb(0, 200, 0) 84%, rgb(0, 0, 220) 84%) }</style>",
  },
);

export const UNDO_PAGE = leafPage(
  "undo",
  `
<h1 id="h">Undo</h1>
<lf-draft id="note-cli"><pre>
First line of the note.

Second paragraph of the note.
</pre></lf-draft>
<lf-group id="picks-decision" label="Should we keep the mounts?"><h2 id="picks-decision-h">Should we keep the mounts?</h2>
<lf-options id="picks">
  <lf-option id="opt-a">Keep the mounts</lf-option>
  <lf-option id="opt-b" selected>Replace the mounts</lf-option>
</lf-options></lf-group>
`,
);

export function expectNearArray(
  a: readonly number[],
  b: readonly number[],
  tol: number,
  detail?: unknown,
): void {
  expect(a.length, String(detail ?? "")).toBe(b.length);
  b.forEach((v, i) => expectNear(a[i]!, v, tol, detail ?? { a, b }));
}

export const expectDrawMode = (page: Page, on = true) =>
  on
    ? expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "")
    : expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");

export const sendDrawing = (page: Page, what: string) =>
  sending(page, what, () => page.keyboard.press("ControlOrMeta+Enter"));

// Firefox delivers a pointer at whole CSS pixels, dropping any fraction.
export const pressed = (box: Box, [fx, fy]: Point): Point => [
  Math.round(box.x + box.width * fx),
  Math.round(box.y + box.height * fy),
];

export const cursorAt = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([px, py]) => {
      let at: Element | null = document.elementFromPoint(px, py);
      while (at?.shadowRoot) {
        const inner = at.shadowRoot.elementFromPoint(px, py);
        if (!inner || inner === at) break;
        at = inner;
      }
      return getComputedStyle(at!).cursor;
    },
    [x, y] as const,
  );

export async function trace(
  page: Page,
  points: readonly Point[],
  steps = 6,
): Promise<void> {
  const [first, ...rest] = points.map(
    ([x, y]) => [Math.round(x), Math.round(y)] as const,
  );
  await page.mouse.move(...first!);
  await page.mouse.down();
  for (const pt of rest) await page.mouse.move(...pt, { steps });
  await page.mouse.up();
}

export async function strokeOver(
  page: Page,
  locator: Locator,
  points: readonly [Point, Point, Point] = STROKE,
  steps = 8,
): Promise<Point> {
  await locator.scrollIntoViewIfNeeded();
  const box = await boxOf(locator);
  const pts = points.map((p) => pressed(box, p));
  await trace(page, pts, steps);
  return pts[0]!;
}

export async function drawOver(
  page: Page,
  locator: Locator,
  points: readonly [Point, Point, Point] = STROKE,
  steps = 8,
): Promise<Point> {
  await locator.scrollIntoViewIfNeeded();
  const start = pressed(await boxOf(locator), points[0]);
  await page.mouse.move(...start);
  await page.keyboard.press("w");
  await expectDrawMode(page);
  expect(await cursorAt(page, ...start)).toBe("crosshair");
  await expect(page.locator("[data-lf-aimed]")).toHaveCount(0);
  return strokeOver(page, locator, points, steps);
}

// Read box and scrollY in one page call because a repaint can replace the node.
export const markBox = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const r = document.querySelector(sel)!.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, scrollY };
  }, selector);

export const markRelation = (page: Page, mark: string, target: string) =>
  page.evaluate(
    ([m, t]) => {
      const [d, a] = [
        document.querySelector(m)!.getBoundingClientRect(),
        document.querySelector(t)!.getBoundingClientRect(),
      ];
      return [d.x - a.x, d.y - a.y, d.width, d.height] as const;
    },
    [mark, target] as const,
  );
