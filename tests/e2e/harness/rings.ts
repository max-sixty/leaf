/** Thin Playwright/CDP wrapper over the canonical focus-ring reader in
 *  `dev/leaf_dev/in_page/focus_rings.ts` (shared with `dev/leaf_dev/rings.py`). */
import { type CDPSession, expect, type Locator, type Page } from "playwright/test";
import type * as FocusRings from "../../../dev/leaf_dev/in_page/focus_rings.ts";
import { openDevtools } from "./actions.ts";
import { inPage } from "./in-page.ts";
import { rendered } from "./waits.ts";

export type Rgb = readonly [number, number, number];
export type DrawnRing = FocusRings.DrawnRing;

const focusRingsInPage = inPage<typeof FocusRings>(
  "dev/leaf_dev/in_page/focus_rings.js",
);

/** Decode a Playwright PNG screenshot in the browser via `focus_rings.samplePng`. */
export function samplePng(
  page: Page,
  png: Uint8Array,
  points: readonly (readonly [number, number])[],
  viewportWidth?: number,
): Promise<{
  readonly width: number;
  readonly height: number;
  readonly pixels: readonly Rgb[];
}> {
  return focusRingsInPage.call(
    "samplePng",
    page,
    Buffer.from(png.buffer, png.byteOffset, png.byteLength).toString("base64"),
    points,
    viewportWidth ?? null,
  );
}

/** Resolve a CSS custom property colour as serialized by the browser. */
export function tokenColour(page: Page, name: string): Promise<string> {
  return page.evaluate((token: string) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${token})`;
    document.body.append(probe);
    const seen = getComputedStyle(probe).color;
    probe.remove();
    return seen;
  }, name);
}

/** Assert a drawing's part wears its mark along every shape it draws, each stroked in
 *  `ink` at `width` CSS px, with no outline round the part. */
export async function expectDrawnIn(
  part: Locator,
  ink: string,
  width: number,
): Promise<void> {
  const drawn = await part.evaluate((node) => {
    const shapes = "path, rect, circle, ellipse, line, polyline, polygon";
    const list = node.matches(shapes) ? [node] : [...node.querySelectorAll(shapes)];
    return {
      outline: getComputedStyle(node).outlineStyle,
      strokes: list.map((shape) => {
        const s = getComputedStyle(shape);
        return [s.stroke, Number.parseFloat(s.strokeWidth)];
      }),
    };
  });
  expect(drawn.outline).toBe("none");
  expect(drawn.strokes.length).toBeGreaterThan(0);
  expect(drawn.strokes).toEqual(drawn.strokes.map(() => [ink, width]));
}

export function parseRgb(colour: string): Rgb {
  const nums = colour.match(/\d+/g)?.map(Number) ?? [];
  if (nums.length < 3)
    throw new Error(`cannot parse RGB from ${JSON.stringify(colour)}`);
  return [nums[0]!, nums[1]!, nums[2]!];
}

const MARK_PAD = 6;
const MARK_NEAR = 12;

export type EdgeSide = "top" | "bottom" | "left" | "right";
export type MarkEdgesResult = Record<EdgeSide, Set<number>>;

/** Measure painted mark width (in device pixels) along each side of `#ident`. */
export async function markEdges(
  page: Page,
  ident: string,
  ink: Rgb,
  outset?: Partial<Record<EdgeSide, number>>,
): Promise<MarkEdgesResult> {
  const out = outset ?? {};
  const pad = MARK_PAD + Math.max(0, ...Object.values(out).map((v) => v ?? 0));
  const box = await page.locator(`#${ident}`).boundingBox();
  if (!box) throw new Error(`#${ident} has no bounding box`);
  const clipX = Math.floor(box.x - pad);
  const clipY = Math.floor(box.y - pad);
  const clip = {
    x: clipX,
    y: clipY,
    width: Math.ceil(box.x + box.width + pad) - clipX,
    height: Math.ceil(box.y + box.height + pad) - clipY,
  };
  const fits = await page.evaluate(
    ([x, y, w, h]: readonly [number, number, number, number]) =>
      x >= 0 && y >= 0 && x + w <= innerWidth && y + h <= innerHeight,
    [clip.x, clip.y, clip.width, clip.height] as const,
  );
  if (!fits) {
    throw new Error(`#${ident} is not wholly on screen with ${pad}px padding`);
  }
  const shot = await page.screenshot({ clip });
  const scale = await page.evaluate(() => devicePixelRatio);
  const width = clip.width * scale;
  const height = clip.height * scale;
  const quarters = (size: number) =>
    [Math.floor(size / 4), Math.floor(size / 2), Math.floor((3 * size) / 4)] as const;
  const colXs = quarters(width);
  const rowYs = quarters(height);
  const points: [number, number][] = [];
  for (const x of colXs) {
    for (let y = 0; y < height; y += 1) points.push([x, y]);
  }
  for (const y of rowYs) {
    for (let x = 0; x < width; x += 1) points.push([x, y]);
  }
  const sampled = await samplePng(page, shot, points);
  if (sampled.width !== width || sampled.height !== height) {
    throw new Error(
      `clip asked for ${clip.width}x${clip.height} at dpr ${scale}, got ${sampled.width}x${sampled.height}`,
    );
  }
  const lead = {
    top: box.y - clip.y - (out.top ?? 0),
    left: box.x - clip.x - (out.left ?? 0),
  };
  const trail = {
    bottom: clip.y + clip.height - box.y - box.height - (out.bottom ?? 0),
    right: clip.x + clip.width - box.x - box.width - (out.right ?? 0),
  };
  const edge = {
    top: Math.round(Math.floor(lead.top + 0.5) * scale),
    left: Math.round(Math.floor(lead.left + 0.5) * scale),
    bottom: Math.round(Math.ceil(trail.bottom - 0.5) * scale),
    right: Math.round(Math.ceil(trail.right - 0.5) * scale),
  };

  const stroke = (scan: readonly Rgb[], at: number): number => {
    const inked = scan.map(
      (pixel) =>
        Math.abs(pixel[0] - ink[0]) <= MARK_NEAR &&
        Math.abs(pixel[1] - ink[1]) <= MARK_NEAR &&
        Math.abs(pixel[2] - ink[2]) <= MARK_NEAR,
    );
    let start: number | null = null;
    for (let i = at - 1; i <= at + 1; i += 1) {
      if (inked[i]) {
        start = i;
        break;
      }
    }
    if (start === null) return 0;
    let seen = 0;
    while (start + seen < inked.length && inked[start + seen]) seen += 1;
    return seen;
  };

  const columns = colXs.map((_, i) =>
    sampled.pixels.slice(i * height, (i + 1) * height),
  );
  const rowBase = colXs.length * height;
  const rows = rowYs.map((_, i) =>
    sampled.pixels.slice(rowBase + i * width, rowBase + (i + 1) * width),
  );
  return {
    top: new Set(columns.map((c) => stroke(c, edge.top))),
    bottom: new Set(columns.map((c) => stroke([...c].reverse(), edge.bottom))),
    left: new Set(rows.map((r) => stroke(r, edge.left))),
    right: new Set(rows.map((r) => stroke([...r].reverse(), edge.right))),
  };
}

export interface ElementMark {
  readonly style: string;
  readonly width: number;
  readonly offset: number;
  readonly color: string;
  readonly brackets: boolean;
}

/** Read computed outline mark geometry off a box (`element-marks.css`). */
export function readMark(locator: Locator): Promise<ElementMark | null> {
  return locator.evaluate((box) => {
    const s = getComputedStyle(box);
    if (s.outlineStyle === "none") return null;
    return {
      style: s.outlineStyle,
      width: Number.parseFloat(s.outlineWidth) || 0,
      offset: Number.parseFloat(s.outlineOffset) || 0,
      color: s.outlineColor,
      brackets: s.clipPath !== "none",
    };
  });
}

const ringSessions = new WeakMap<Page, Promise<CDPSession>>();

function ringSession(page: Page): Promise<CDPSession> {
  const existing = ringSessions.get(page);
  if (existing) return existing;
  const created = (async () => {
    const cdp = await openDevtools(page);
    await cdp.send("DOM.enable");
    return cdp;
  })();
  ringSessions.set(page, created);
  created.catch(() => {
    if (ringSessions.get(page) === created) ringSessions.delete(page);
  });
  return created;
}

interface RingBoxEdges {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

async function pseudoRectangles(
  page: Page,
  candidates: readonly { readonly pseudo: "after" | null }[],
): Promise<(RingBoxEdges | null)[]> {
  if (!candidates.some((c) => c.pseudo)) {
    await page.evaluate(() => {
      delete (globalThis as { __lfRingBoxes?: unknown }).__lfRingBoxes;
    });
    return candidates.map(() => null);
  }
  const cdp = await ringSession(page);
  await cdp.send("DOM.getDocument", { depth: 0 });
  const group = { objectGroup: "lf-rings" };
  const evaluated = (await cdp.send("Runtime.evaluate", {
    expression: "globalThis.__lfRingBoxes",
    ...group,
  })) as { result: { objectId: string } };
  await cdp.send("Runtime.evaluate", { expression: "delete globalThis.__lfRingBoxes" });
  const listed = (await cdp.send("Runtime.getProperties", {
    objectId: evaluated.result.objectId,
    ownProperties: true,
  })) as { result: readonly { name: string; value?: { objectId?: string } }[] };
  const ids = new Map<number, string>();
  for (const prop of listed.result) {
    if (/^\d+$/.test(prop.name) && prop.value?.objectId) {
      ids.set(Number(prop.name), prop.value.objectId);
    }
  }

  const rectangles: (RingBoxEdges | null)[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    if (!candidate.pseudo) {
      rectangles.push(null);
      continue;
    }
    const { nodeId } = (await cdp.send("DOM.requestNode", {
      objectId: ids.get(i)!,
    })) as { nodeId: number };
    const { node } = (await cdp.send("DOM.describeNode", { nodeId })) as {
      node: {
        pseudoElements?: readonly { pseudoType: string; backendNodeId: number }[];
      };
    };
    const pseudoNode = node.pseudoElements?.find(
      (p) => p.pseudoType === candidate.pseudo,
    );
    if (!pseudoNode) {
      throw new Error(`missing pseudo-element ${candidate.pseudo} for node`);
    }
    const { model } = (await cdp.send("DOM.getBoxModel", {
      backendNodeId: pseudoNode.backendNodeId,
    })) as { model: { border: readonly number[] } };
    const xs = [model.border[0]!, model.border[2]!, model.border[4]!, model.border[6]!];
    const ys = [model.border[1]!, model.border[3]!, model.border[5]!, model.border[7]!];
    rectangles.push({
      left: Math.min(...xs),
      right: Math.max(...xs),
      top: Math.min(...ys),
      bottom: Math.max(...ys),
    });
  }
  await cdp.send("Runtime.releaseObjectGroup", group);
  return rectangles;
}

/** Read every visible focus ring on `page` with cut/cover diagnostics via the canonical
 *  `dev/leaf_dev/in_page/focus_rings.ts` reader. Only opens Chromium CDP when a
 *  candidate wears a pseudo-element ring, so ordinary and no-ring assertions run on
 *  Firefox too. */
export async function ringsDrawn(page: Page): Promise<DrawnRing[]> {
  await rendered(page);
  const candidates = await focusRingsInPage.call("ringCandidates", page);
  if (candidates.length === 0) return [];

  const rectangles = await pseudoRectangles(page, candidates);
  const immediate = await focusRingsInPage.call("ringsDrawn", page, rectangles);
  if (immediate !== null) return immediate;

  const shot = await page.screenshot();
  return focusRingsInPage.call(
    "confirmRings",
    page,
    Buffer.from(shot.buffer, shot.byteOffset, shot.byteLength).toString("base64"),
    page.viewportSize()?.width ?? null,
  );
}

export async function currentLocationRing(page: Page): Promise<DrawnRing | null> {
  return (await ringsDrawn(page)).find((seen) => seen.focused) ?? null;
}

export function ringFaults(drawn: readonly DrawnRing[], where: string): string[] {
  return drawn.flatMap((seen) => (seen.fault ? [`${where}, ${seen.fault}`] : []));
}

/** The CIELAB distance from which two colours read visibly apart. */
export const SEEN_APART = 2.3;

/** How far apart two sRGB colours look in CIELAB. */
export function cielabApart(one: Rgb, other: Rgb): number {
  const toLab = (rgb: Rgb) => {
    const [r, g, b] = rgb.map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const x = f((r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047);
    const y = f(r * 0.2126729 + g * 0.7151522 + b * 0.072175);
    const z = f((r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)] as const;
  };
  const [a, b] = [toLab(one), toLab(other)];
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** The WCAG contrast ratio of two sRGB colours. */
export function contrastRatio(one: Rgb, other: Rgb): number {
  const luminance = (rgb: Rgb) =>
    rgb
      .map((channel) => channel / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  const [a, b] = [luminance(one), luminance(other)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The ground behind a passage's words, their glyph ink and their computed colour, by `[element id, words]`.
 *  Read from screenshots, since Chromium has painted a highlight in another scheme
 *  than its computed style says (browser/browser-support.md). */
export async function drawnPassage(page: Page, passage: readonly [string, string]) {
  const { box, own } = await page.evaluate(([id, text]: readonly [string, string]) => {
    const walker = document.createTreeWalker(
      document.getElementById(id)!,
      NodeFilter.SHOW_TEXT,
    );
    let node = walker.nextNode() as Text | null;
    while (node && !node.data.includes(text)) node = walker.nextNode() as Text | null;
    node!.parentElement!.scrollIntoView({ block: "center", behavior: "instant" });
    const r = new Range();
    const start = node!.data.indexOf(text);
    r.setStart(node!, start);
    r.setEnd(node!, start + text.length);
    const b = r.getBoundingClientRect();
    return {
      box: {
        x: Math.round(b.x),
        y: Math.round(b.y),
        width: Math.round(b.width),
        height: Math.round(b.height),
      },
      own: getComputedStyle(node!.parentElement!).color,
    };
  }, passage);
  const points: [number, number][] = [];
  for (let y = 0; y < box.height; y += 1) {
    for (let x = 0; x < box.width; x += 1) points.push([x, y]);
  }
  const { pixels } = await samplePng(
    page,
    await page.screenshot({ clip: box }),
    points,
    box.width,
  );
  const counts = new Map<number, number>();
  for (const [r, g, b] of pixels) {
    const k = (r << 16) | (g << 8) | b;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const unpack = (k: number): Rgb => [(k >> 16) & 255, (k >> 8) & 255, k & 255];
  const groundKey = [...counts.entries()].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const ground = unpack(groundKey);
  const dists = [...counts.keys()].map(
    (k) => [k, Math.hypot(...unpack(k).map((v, i) => v - ground[i]!))] as const,
  );
  const top = Math.max(...dists.map(([, d]) => d));
  const inkKey = dists
    .filter(([, d]) => d >= 0.85 * top)
    .reduce((a, b) => (counts.get(b[0])! > counts.get(a[0])! ? b : a))[0];
  return { ground, ink: unpack(inkKey), own: parseRgb(own), box };
}
