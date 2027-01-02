/** Focus rings, element marks and drawn colors as a browser test reads them. */
import { expect, type Locator, type Page, test } from "playwright/test";
import {
  type DrawnRing,
  focusRingsInPage,
  PseudoRingUnmeasured,
  readRings,
} from "./ring-reader.ts";
import { rendered } from "./waits.ts";

export type Rgb = readonly [number, number, number];
export type { DrawnRing };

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

/** Sample every pixel in `[left, top, right, bottom)`, row by row. */
export function sampleRect(
  page: Page,
  png: Uint8Array,
  [left, top, right, bottom]: readonly [number, number, number, number],
  viewportWidth?: number,
): ReturnType<typeof samplePng> {
  const points: [number, number][] = [];
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) points.push([x, y]);
  }
  return samplePng(page, png, points, viewportWidth);
}

/** Resolve a CSS custom property color as serialized by the browser. */
export function tokenColor(page: Page, name: string): Promise<string> {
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

export function parseRgb(color: string): Rgb {
  const nums = color.match(/\d+/g)?.map(Number) ?? [];
  if (nums.length < 3)
    throw new Error(`cannot parse RGB from ${JSON.stringify(color)}`);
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

/** Read the mark a box draws, as its outline or its border image (`element-marks.css`). */
export function readMark(locator: Locator): Promise<ElementMark | null> {
  return locator.evaluate((box) => {
    const s = getComputedStyle(box);
    const clipped = s.clipPath !== "none";
    if (s.outlineStyle !== "none")
      return {
        style: s.outlineStyle,
        width: Number.parseFloat(s.outlineWidth) || 0,
        offset: Number.parseFloat(s.outlineOffset) || 0,
        color: s.outlineColor,
        brackets: clipped,
      };
    if (s.borderImageSource === "none") return null;
    // A gradient in one color, or in the ink at its ends and another color between.
    const inks = s.borderImageSource.match(/[a-z]+\([^()]*\)/g)!;
    const width = Number.parseFloat(s.borderImageWidth);
    return {
      style: "solid",
      width,
      offset: Number.parseFloat(s.borderImageOutset) - width,
      color: inks[0]!,
      brackets: clipped || new Set(inks).size > 1,
    };
  });
}

/** Every visible focus ring on `page`, read once the runtime has rendered. It skips the
 *  rest of the test where the engine can't measure a ring, so what came before still ran. */
export async function ringsDrawn(page: Page): Promise<DrawnRing[]> {
  await rendered(page);
  try {
    return await readRings(page);
  } catch (error) {
    if (error instanceof PseudoRingUnmeasured) test.skip(true, error.message);
    throw error;
  }
}

export async function currentLocationRing(page: Page): Promise<DrawnRing | null> {
  return (await ringsDrawn(page)).find((seen) => seen.focused) ?? null;
}

export function ringFaults(drawn: readonly DrawnRing[], where: string): string[] {
  return drawn.flatMap((seen) => (seen.fault ? [`${where}, ${seen.fault}`] : []));
}

/** The CIELAB distance from which two colors read visibly apart. */
export const SEEN_APART = 2.3;

/** How far apart two sRGB colors look in CIELAB. */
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

/** The ground behind a passage's words and their glyph ink, by `[element id, words]`.
 *  Read from screenshots, since Chromium has painted a highlight in another scheme
 *  than its computed style says (browser/browser-support.md). */
export async function drawnPassage(page: Page, passage: readonly [string, string]) {
  const box = await page.evaluate(([id, text]: readonly [string, string]) => {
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
      x: Math.round(b.x),
      y: Math.round(b.y),
      width: Math.round(b.width),
      height: Math.round(b.height),
    };
  }, passage);
  const { pixels } = await sampleRect(
    page,
    await page.screenshot({ clip: box }),
    [0, 0, box.width, box.height],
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
  return { ground, ink: unpack(inkKey) };
}

export const decodePngRgba = (page: Page, png: Uint8Array) =>
  page.evaluate(async (encoded: string) => {
    const raw = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([raw], { type: "image/png" }));
    const canvas = Object.assign(document.createElement("canvas"), {
      width: bmp.width,
      height: bmp.height,
    });
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width, height, data: [...data] };
  }, Buffer.from(png).toString("base64"));

/** How far apart two pictures of one size stand at the channel that differs most. A browser
 *  can draw the same words a shade apart, so two that look alike needn't be equal. */
export async function furthestApart(page: Page, one: Uint8Array, other: Uint8Array) {
  const [a, b] = [await decodePngRgba(page, one), await decodePngRgba(page, other)];
  expect([b.width, b.height]).toEqual([a.width, a.height]);
  return a.data.reduce(
    (most, value, at) => Math.max(most, Math.abs(value - b.data[at]!)),
    0,
  );
}
