/** Focus-ring geometry, pixel-edge sampling, PNG encoding/decoding, and Chromium
 *  CDP matched-rule verification shared by focus and ring specs. */
import zlib from "node:zlib";
import { type CDPSession, type Locator, type Page } from "playwright/test";
import type * as FocusRings from "../../../dev/leaf_dev/in_page/focus_rings.ts";
import { openDevtools } from "./actions.ts";
import { inPage } from "./in-page.ts";
import { rendered } from "./waits.ts";

export type Rgb = readonly [number, number, number];

export interface DecodedPng {
  readonly width: number;
  readonly height: number;
  readonly channels: 3 | 4;
  readonly data: Uint8Array;
}

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function pngChunk(tag: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(tag, "ascii"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body) >>> 0, 0);
  return Buffer.concat([length, body, crc]);
}

/** Generate a solid-colour 8-bit RGB PNG buffer without external dependencies. */
export function solidPng(width: number, height: number, rgb: Rgb): Buffer {
  const rowBytes = 1 + width * 3;
  const raw = Buffer.alloc(rowBytes * height);
  for (let y = 0; y < height; y += 1) {
    const start = y * rowBytes;
    raw[start] = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = start + 1 + x * 3;
      raw[offset] = rgb[0];
      raw[offset + 1] = rgb[1];
      raw[offset + 2] = rgb[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    PNG_SIG,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function filterPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Decode a standard non-interlaced 8-bit RGB or RGBA Playwright PNG screenshot. */
export function decodePng(buffer: Uint8Array): DecodedPng {
  const view = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (view.length < 8 || !view.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error("invalid PNG signature");
  }
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  let offset = 8;
  while (offset + 8 <= view.length) {
    const length = view.readUInt32BE(offset);
    const type = view.subarray(offset + 4, offset + 8).toString("ascii");
    const body = view.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const bitDepth = body[8];
      colorType = body[9] ?? 0;
      const interlace = body[12] ?? 0;
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
        throw new Error(
          `unsupported PNG format (depth=${bitDepth}, colorType=${colorType}, interlace=${interlace})`,
        );
      }
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
  }
  const channels: 3 | 4 = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const inflated = zlib.inflateSync(Buffer.concat(idat));
  const data = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[y * (stride + 1)] ?? 0;
    const srcStart = y * (stride + 1) + 1;
    const dstStart = y * stride;
    for (let i = 0; i < stride; i += 1) {
      const raw = inflated[srcStart + i] ?? 0;
      const left = i >= channels ? (data[dstStart + i - channels] ?? 0) : 0;
      const up = y > 0 ? (data[dstStart - stride + i] ?? 0) : 0;
      const upLeft =
        y > 0 && i >= channels ? (data[dstStart - stride + i - channels] ?? 0) : 0;
      let recon = raw;
      if (filter === 1) recon = (raw + left) & 0xff;
      else if (filter === 2) recon = (raw + up) & 0xff;
      else if (filter === 3) recon = (raw + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) recon = (raw + filterPredictor(left, up, upLeft)) & 0xff;
      else if (filter !== 0) throw new Error(`unsupported PNG filter ${filter}`);
      data[dstStart + i] = recon;
    }
  }
  return { width, height, channels, data };
}

export function readRgbPixel(png: DecodedPng, x: number, y: number): Rgb {
  const clampedX = Math.min(Math.max(x, 0), png.width - 1);
  const clampedY = Math.min(Math.max(y, 0), png.height - 1);
  const idx = (clampedY * png.width + clampedX) * png.channels;
  return [png.data[idx] ?? 0, png.data[idx + 1] ?? 0, png.data[idx + 2] ?? 0];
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
  const png = decodePng(await page.screenshot({ clip }));
  const scale = await page.evaluate(() => devicePixelRatio);
  if (png.width !== clip.width * scale || png.height !== clip.height * scale) {
    throw new Error(
      `clip asked for ${clip.width}x${clip.height} at dpr ${scale}, got ${png.width}x${png.height}`,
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

  const quarters = (size: number) =>
    [Math.floor(size / 4), Math.floor(size / 2), Math.floor((3 * size) / 4)] as const;

  const columns = quarters(png.width).map((x) =>
    Array.from({ length: png.height }, (_, y) => readRgbPixel(png, x, y)),
  );
  const rows = quarters(png.height).map((y) =>
    Array.from({ length: png.width }, (_, x) => readRgbPixel(png, x, y)),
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

const RING_CARRIERS: Readonly<Record<"outline" | "box-shadow", readonly string[]>> = {
  outline: ["outline", "outline-style"],
  "box-shadow": ["box-shadow"],
};
const RING_TOKEN: Readonly<Record<"outline" | "box-shadow", RegExp>> = {
  outline: /--lf-(?:focus-ring|band-ink)(?![\w-])/,
  "box-shadow": /--lf-focus-shadow(?![\w-])/,
};
const RUN_DRAWN = 0.9;
const RUN_MISSED = 3;
const RUN_SNAP = [0, -1, 1] as const;
const RUN_INK = 90;

interface CdpProperty {
  readonly name: string;
  readonly value: string;
  readonly text?: string;
  readonly disabled?: boolean;
  readonly parsedOk?: boolean;
  readonly important?: boolean;
}

interface CdpRuleMatch {
  readonly matchingSelectors: readonly number[];
  readonly rule: {
    readonly origin: string;
    readonly selectorList?: { readonly text: string };
    readonly scopes?: readonly { readonly text: string }[];
    readonly nestingSelectors?: readonly string[];
    readonly style: {
      readonly cssProperties: readonly CdpProperty[];
      readonly shorthandEntries?: readonly CdpProperty[];
    };
  };
}

function splitTopLevelSelectors(selectorText: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < selectorText.length; i += 1) {
    const ch = selectorText[i]!;
    if (quote) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(" || ch === "[") {
      depth += 1;
    } else if (ch === ")" || ch === "]") {
      depth = Math.max(0, depth - 1);
    } else if (ch === "," && depth === 0) {
      parts.push(selectorText.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(selectorText.slice(start).trim());
  return parts;
}

function matchedSelector(match: CdpRuleMatch): string {
  const { rule } = match;
  if (rule.origin === "inline") return "style attribute";
  const selectors = splitTopLevelSelectors(rule.selectorList?.text ?? "");
  const said = match.matchingSelectors
    .map((index) => selectors[index] ?? "")
    .join(", ");
  const context = [
    ...(rule.scopes ?? []).map((scope) => `@scope ${scope.text}`),
    ...[...(rule.nestingSelectors ?? [])].reverse(),
  ];
  return [...context, said].join(" { ");
}

function winningDeclaration(
  matches: readonly CdpRuleMatch[],
  carrier: "outline" | "box-shadow",
): readonly [CdpRuleMatch, string] | null {
  let normal: readonly [CdpRuleMatch, string] | null = null;
  let important: readonly [CdpRuleMatch, string] | null = null;
  const names = RING_CARRIERS[carrier];
  for (const match of matches) {
    const { cssProperties, shorthandEntries } = match.rule.style;
    const withText = cssProperties.filter((prop) => prop.text !== undefined);
    const props =
      withText.length > 0 ? withText : [...cssProperties, ...(shorthandEntries ?? [])];
    for (const prop of props) {
      if (names.includes(prop.name) && !prop.disabled && (prop.parsedOk ?? true)) {
        if (prop.important) important = [match, prop.value];
        else normal = [match, prop.value];
      }
    }
  }
  return important ?? normal;
}

const ringSessions = new WeakMap<Page, Promise<CDPSession>>();

function ringSession(page: Page): Promise<CDPSession> {
  const existing = ringSessions.get(page);
  if (existing) return existing;
  const created = (async () => {
    const cdp = await openDevtools(page);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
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
  readonly rule: string;
}

/** Read every visible focus ring on `page` with its matched CSS rule and cut/cover
 *  diagnostics (`dev/leaf_dev/in_page/focus_rings.ts`). Returns `[]` immediately when
 *  no candidate exists so Firefox tests asserting no ring drawn run without skipping. */
export async function ringsDrawn(page: Page): Promise<DrawnRing[]> {
  await rendered(page);
  const candidates = await focusRingsInPage.call("ringCandidates", page);
  if (candidates.length === 0) return [];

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

  const rules: string[] = [];
  const rectangles: (RingBoxEdges | null)[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    const objectId = ids.get(i)!;
    const { nodeId } = (await cdp.send("DOM.requestNode", { objectId })) as {
      nodeId: number;
    };
    const styles = (await cdp.send("CSS.getMatchedStylesForNode", { nodeId })) as {
      matchedCSSRules?: readonly CdpRuleMatch[];
      inlineStyle?: CdpRuleMatch["rule"]["style"];
      pseudoElements?: readonly {
        pseudoType: string;
        matches: readonly CdpRuleMatch[];
      }[];
    };
    let matches: CdpRuleMatch[];
    if (candidate.pseudo) {
      const entry = styles.pseudoElements?.find(
        (p) => p.pseudoType === candidate.pseudo,
      );
      matches = [...(entry?.matches ?? [])];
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
      const xs = [
        model.border[0]!,
        model.border[2]!,
        model.border[4]!,
        model.border[6]!,
      ];
      const ys = [
        model.border[1]!,
        model.border[3]!,
        model.border[5]!,
        model.border[7]!,
      ];
      rectangles.push({
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
      });
    } else {
      matches = [...(styles.matchedCSSRules ?? [])];
      if (styles.inlineStyle) {
        matches.push({
          matchingSelectors: [0],
          rule: { origin: "inline", style: styles.inlineStyle },
        });
      }
      rectangles.push(null);
    }
    const won = winningDeclaration(matches, candidate.carrier);
    const drew = won !== null && RING_TOKEN[candidate.carrier].test(won[1]);
    rules.push(drew ? matchedSelector(won[0]) : "");
  }
  await cdp.send("Runtime.releaseObjectGroup", group);

  const answers = await focusRingsInPage.call("ringsDrawn", page, rectangles);
  let screenshotPng: DecodedPng | null = null;
  let scale = 1;
  if (answers.some((seen) => seen.runs.length > 0 || seen.coverPoints.length > 0)) {
    screenshotPng = decodePng(await page.screenshot());
    const viewport = page.viewportSize();
    scale = viewport ? screenshotPng.width / viewport.width : 1;
  }

  const drawn: DrawnRing[] = [];
  for (let i = 0; i < answers.length; i += 1) {
    const seen = answers[i]!;
    const rule = rules[i] ?? "";
    const covers = [...seen.covers];
    if (screenshotPng) {
      const png = screenshotPng;
      const ink: Rgb = [seen.ink[0] ?? 0, seen.ink[1] ?? 0, seen.ink[2] ?? 0];
      const paintedAt = ([x, y]: readonly [number, number]): boolean => {
        const px = readRgbPixel(png, Math.trunc(x * scale), Math.trunc(y * scale));
        return (
          Math.abs(px[0] - ink[0]) +
            Math.abs(px[1] - ink[1]) +
            Math.abs(px[2] - ink[2]) <
          RUN_INK
        );
      };
      const visible = new Set(
        seen.coverPoints.filter((c) => paintedAt(c.point)).map((c) => c.index),
      );
      const filtered = covers.filter((_, idx) => !visible.has(idx));
      covers.length = 0;
      covers.push(...filtered);
      for (const run of seen.runs) {
        const level = run.side === "top" || run.side === "bottom";
        let best: boolean[] = [];
        let bestCount = -1;
        for (const off of RUN_SNAP) {
          const sample = run.points.map(([x, y]) =>
            paintedAt(level ? [x, y + off] : [x + off, y]),
          );
          const count = sample.filter(Boolean).length;
          if (count > bestCount) {
            best = sample;
            bestCount = count;
          }
        }
        const share = best.length > 0 ? bestCount / best.length : 1;
        const missed = best.length - bestCount;
        if (share < RUN_DRAWN && missed >= RUN_MISSED) {
          covers.push(
            `its ${run.side} edge shows the ring at ${Math.round(share * 100)}% of its ` +
              `${best.length} samples where nothing in front takes hits: paint ` +
              `hit testing can't see is over it, or it isn't painted (ring ${seen.ringAt})`,
          );
        }
      }
    }
    if (seen.mark && !seen.focused && !rule) continue;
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
      rule,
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
