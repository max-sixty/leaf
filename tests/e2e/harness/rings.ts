/** Focus-ring geometry, browser-decoded PNG pixel sampling, and pseudo-element
 *  ring inspection shared by focus and ring specs. */
import { type CDPSession, type Locator, type Page } from "playwright/test";
import type * as FocusRings from "../../../dev/leaf_dev/in_page/focus_rings.ts";
import { openDevtools } from "./actions.ts";
import { inPage } from "./in-page.ts";
import { rendered } from "./waits.ts";

export type Rgb = readonly [number, number, number];

/** Decode a Playwright PNG screenshot in the browser via `createImageBitmap` +
 *  `OffscreenCanvas` and read RGB triples at `points` (optionally scaled from CSS
 *  pixels against `viewportWidth`). */
export async function samplePng(
  page: Page,
  png: Uint8Array,
  points: readonly (readonly [number, number])[],
  viewportWidth?: number,
): Promise<{
  readonly width: number;
  readonly height: number;
  readonly pixels: readonly Rgb[];
}> {
  return page.evaluate(
    async ({
      base64,
      coords,
      cssWidth,
    }: {
      base64: string;
      coords: readonly (readonly [number, number])[];
      cssWidth: number | null;
    }) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const { width, height } = bitmap;
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const { data } = ctx.getImageData(0, 0, width, height);
      const scale = cssWidth ? width / cssWidth : 1;
      const pixels: Rgb[] = coords.map(([x, y]) => {
        const cx = Math.min(Math.max(Math.trunc(x * scale), 0), width - 1);
        const cy = Math.min(Math.max(Math.trunc(y * scale), 0), height - 1);
        const idx = (cy * width + cx) * 4;
        return [data[idx] ?? 0, data[idx + 1] ?? 0, data[idx + 2] ?? 0];
      });
      return { width, height, pixels };
    },
    {
      base64: Buffer.from(png.buffer, png.byteOffset, png.byteLength).toString(
        "base64",
      ),
      coords: points,
      cssWidth: viewportWidth ?? null,
    },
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

const focusRingsInPage = inPage<typeof FocusRings>(
  "dev/leaf_dev/in_page/focus_rings.js",
);

const RUN_DRAWN = 0.9;
const RUN_MISSED = 3;
const RUN_SNAP = [0, -1, 1] as const;
const RUN_INK = 90;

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

export interface DrawnRing {
  readonly who: string;
  readonly here: boolean;
  readonly pseudo: "after" | null;
  readonly carrier: "outline" | "box-shadow";
  readonly focused: boolean;
  readonly sample: boolean;
  readonly scrolled: boolean;
  readonly cuts: readonly string[];
  readonly covers: readonly string[];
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

/** Read every visible focus ring on `page` with cut/cover diagnostics
 *  (`dev/leaf_dev/in_page/focus_rings.ts`). Only opens Chromium CDP when a candidate
 *  wears a pseudo-element ring, so ordinary and no-ring assertions run on Firefox too. */
export async function ringsDrawn(page: Page): Promise<DrawnRing[]> {
  await rendered(page);
  const candidates = await focusRingsInPage.call("ringCandidates", page);
  if (candidates.length === 0) return [];

  const rectangles = await pseudoRectangles(page, candidates);
  const answers = await focusRingsInPage.call("ringsDrawn", page, rectangles);

  const samplePoints: [number, number][] = [];
  for (const seen of answers) {
    for (const c of seen.coverPoints) samplePoints.push(c.point);
    for (const run of seen.runs) {
      const level = run.side === "top" || run.side === "bottom";
      for (const off of RUN_SNAP) {
        for (const [x, y] of run.points) {
          samplePoints.push(level ? [x, y + off] : [x + off, y]);
        }
      }
    }
  }
  const sampledPixels =
    samplePoints.length > 0
      ? (
          await samplePng(
            page,
            await page.screenshot(),
            samplePoints,
            page.viewportSize()?.width,
          )
        ).pixels
      : null;

  let cursor = 0;
  const drawn: DrawnRing[] = [];
  for (const seen of answers) {
    const ink: Rgb = [seen.ink[0] ?? 0, seen.ink[1] ?? 0, seen.ink[2] ?? 0];
    const nextPainted = (): boolean => {
      const px = sampledPixels![cursor++]!;
      return (
        Math.abs(px[0] - ink[0]) + Math.abs(px[1] - ink[1]) + Math.abs(px[2] - ink[2]) <
        RUN_INK
      );
    };
    const visible = new Set<number>();
    if (sampledPixels) {
      for (const c of seen.coverPoints) {
        if (nextPainted()) visible.add(c.index);
      }
    }
    const covers = seen.covers.filter((_, idx) => !visible.has(idx));
    if (sampledPixels) {
      for (const run of seen.runs) {
        let bestCount = -1;
        for (const _off of RUN_SNAP) {
          let count = 0;
          for (let i = 0; i < run.points.length; i += 1) {
            if (nextPainted()) count += 1;
          }
          if (count > bestCount) bestCount = count;
        }
        const total = run.points.length;
        const share = total > 0 ? bestCount / total : 1;
        const missed = total - bestCount;
        if (share < RUN_DRAWN && missed >= RUN_MISSED) {
          covers.push(
            `its ${run.side} edge shows the ring at ${Math.round(share * 100)}% of its ` +
              `${total} samples where nothing in front takes hits: paint ` +
              `hit testing can't see is over it, or it isn't painted (ring ${seen.ringAt})`,
          );
        }
      }
    }
    drawn.push({
      who: seen.who,
      here: seen.here,
      pseudo: seen.pseudo,
      carrier: seen.carrier,
      focused: seen.focused,
      sample: seen.sample,
      scrolled: seen.scrolled,
      cuts: seen.cuts,
      covers,
    });
  }
  return drawn;
}

export async function currentLocationRing(page: Page): Promise<DrawnRing | null> {
  return (await ringsDrawn(page)).find((seen) => seen.focused) ?? null;
}

export function ringFaults(drawn: readonly DrawnRing[], where: string): string[] {
  return drawn
    .filter((seen) => seen.cuts.length > 0 || seen.covers.length > 0)
    .map(
      (seen) =>
        `${where}, the ring on ${seen.who} is not all there: ${[
          ...seen.cuts,
          ...seen.covers,
        ].join("; ")}`,
    );
}
