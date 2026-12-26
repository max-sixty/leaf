/* Browser-side settlement, scrolling, focus, and PNG canvas helpers shared by
   `dev/ts/lib/browser.ts` and `dev/ts/commands/_placement/`. */

type Box = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

type Rect = readonly [left: number, top: number, right: number, bottom: number];

interface PointerState {
  readonly x: number;
  readonly y: number;
  readonly buttons: number;
}

interface ScrollStillState {
  readonly at: number;
  readonly frames: number;
}

export interface PngEditRequest {
  readonly b64: string;
  readonly color?: readonly [number, number, number];
  readonly outlined?: readonly Box[];
  readonly filled?: readonly Box[];
  readonly scale?: number;
  readonly crop?: Rect;
}

const isPointerState = (value: unknown): value is PointerState =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "x") === "number" &&
  typeof Reflect.get(value, "y") === "number" &&
  typeof Reflect.get(value, "buttons") === "number";

const isScrollStillState = (value: unknown): value is ScrollStillState =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "at") === "number" &&
  typeof Reflect.get(value, "frames") === "number";

/** Wait until all declared web fonts in the document have finished loading. */
export async function fontsReady(): Promise<void> {
  await document.fonts.ready;
}

/** Whether document `:hover` has caught up to the element under the resting pointer. */
export function hoverCaughtUp(): boolean {
  const at = Reflect.get(globalThis, "__lfPointer");
  if (!isPointerState(at) || at.buttons) return true;
  const hovered = [...document.querySelectorAll(":hover")];
  const ends = hovered.filter((n, i) => !hovered[i + 1] || !n.contains(hovered[i + 1]!));
  if (ends.some((n) => n instanceof HTMLIFrameElement && n.checkVisibility())) {
    return true;
  }
  const under = document.elementFromPoint(at.x, at.y);
  if (under === document.documentElement) {
    return ends.every((n) => n === under || !n.checkVisibility());
  }
  const control = under instanceof HTMLLabelElement ? under.control : null;
  return !under || ends.some((n) => under === n || control === n);
}

/** Reset the consecutive-frame scroll stability tracker before polling `scrollStill`. */
export function resetScrollStill(): void {
  Reflect.deleteProperty(globalThis, "__lfScrollStill");
}

/** Whether `selector` (or the document scroller) has held one offset for `frames` rAFs. */
export function scrollStill(
  selector: string | null,
  axis: "x" | "y",
  frames: number,
): boolean {
  const box = selector ? document.querySelector(selector) : document.scrollingElement;
  if (!box) return false;
  const at = axis === "x" ? box.scrollLeft : box.scrollTop;
  const raw = Reflect.get(globalThis, "__lfScrollStill");
  const held = isScrollStillState(raw) ? raw : null;
  const next: ScrollStillState =
    held && held.at === at ? { at, frames: held.frames + 1 } : { at, frames: 0 };
  Object.assign(globalThis, { __lfScrollStill: next });
  return next.frames >= frames;
}

/** Current vertical scroll offset of the window. */
export function scrollYPosition(): number {
  return scrollY;
}

/** Wait two animation frames. */
export function twoFrames(): Promise<void> {
  return new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(() => done()));
  });
}

/** Blur the deepest active element across open shadow roots. */
export function blurActive(): void {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  if (at instanceof HTMLElement) at.blur();
}

/** Crop and annotate a base64 PNG in an offscreen 2D canvas, returning base64 PNG. */
export async function editPngInCanvas(req: PngEditRequest): Promise<string> {
  const bin = atob(req.b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const scale = req.scale ?? 1;
  const [x0, y0, x1, y1] = req.crop
    ? [
        Math.max(0, Math.min(bmp.width, Math.round(req.crop[0] * scale))),
        Math.max(0, Math.min(bmp.height, Math.round(req.crop[1] * scale))),
        Math.max(1, Math.min(bmp.width, Math.round(req.crop[2] * scale))),
        Math.max(1, Math.min(bmp.height, Math.round(req.crop[3] * scale))),
      ]
    : [0, 0, bmp.width, bmp.height];
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, x1 - x0);
  canvas.height = Math.max(1, y1 - y0);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bmp.close();
    throw new Error("2D canvas context unavailable");
  }
  ctx.save();
  ctx.translate(-x0, -y0);
  ctx.drawImage(bmp, 0, 0);
  if (req.color) {
    const [r, g2, b] = req.color;
    ctx.fillStyle = `rgba(${r},${g2},${b},${70 / 255})`;
    for (const box of req.filled ?? []) {
      ctx.fillRect(
        scale * (box.left - 1),
        scale * box.top,
        scale * (box.right - box.left + 2),
        scale * (box.bottom - box.top),
      );
    }
    ctx.strokeStyle = `rgb(${r},${g2},${b})`;
    ctx.lineWidth = 3 * scale;
    const inset = 1.5 * scale;
    for (const box of req.outlined ?? []) {
      const bw = scale * (box.right - box.left + 8) - 2 * inset;
      const bh = scale * (box.bottom - box.top + 6) - 2 * inset;
      if (bw <= 0 || bh <= 0) continue;
      ctx.beginPath();
      ctx.roundRect(
        scale * (box.left - 4) + inset,
        scale * (box.top - 3) + inset,
        bw,
        bh,
        Math.max(0, 4 * scale - inset),
      );
      ctx.stroke();
    }
  }
  ctx.restore();
  bmp.close();
  return canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
}
