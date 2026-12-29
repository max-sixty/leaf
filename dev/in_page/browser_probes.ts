/* Browser-side settlement, focus, and canvas image helpers shared by
   `dev/ts/lib/browser.ts` and `dev/ts/lib/images.ts`. */

export interface CanvasBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export type CanvasRect = readonly [
  left: number,
  top: number,
  right: number,
  bottom: number,
];

export interface CanvasMark {
  readonly color: readonly [number, number, number];
  readonly outlined?: readonly CanvasBox[];
  readonly filled?: readonly CanvasBox[];
}

export interface CanvasImageEdit {
  readonly b64: string;
  readonly wash?: string;
  readonly marks?: readonly CanvasMark[];
  readonly scale?: number;
  readonly crop?: CanvasRect;
  readonly resize?: readonly [width: number, height: number];
  readonly format?: "png" | "jpeg";
}

/** Whether document `:hover` has caught up to the element under the resting pointer. */
export function hoverCaughtUp(): boolean {
  const at = Reflect.get(globalThis, "__lfPointer") as
    | { readonly x: number; readonly y: number; readonly buttons: number }
    | undefined;
  if (!at || at.buttons) return true;
  const hovered = [...document.querySelectorAll(":hover")];
  const ends = hovered.filter(
    (n, i) => !hovered[i + 1] || !n.contains(hovered[i + 1]!),
  );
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
  if (at instanceof HTMLElement || at instanceof SVGElement) at.blur();
}

/** Crop, wash, annotate, resize, and encode a base64 image in an OffscreenCanvas. */
export async function editImageInCanvas(req: CanvasImageEdit): Promise<string> {
  const blob = new Blob([Uint8Array.fromBase64(req.b64)]);
  const bmp = await createImageBitmap(
    blob,
    req.resize
      ? {
          resizeWidth: req.resize[0],
          resizeHeight: req.resize[1],
          resizeQuality: "high",
        }
      : undefined,
  );
  try {
    const scale = req.scale ?? 1;
    const [x0, y0, x1, y1] = req.crop
      ? [
          Math.max(0, Math.min(bmp.width, Math.round(req.crop[0] * scale))),
          Math.max(0, Math.min(bmp.height, Math.round(req.crop[1] * scale))),
          Math.max(1, Math.min(bmp.width, Math.round(req.crop[2] * scale))),
          Math.max(1, Math.min(bmp.height, Math.round(req.crop[3] * scale))),
        ]
      : [0, 0, bmp.width, bmp.height];
    const canvas = new OffscreenCanvas(Math.max(1, x1 - x0), Math.max(1, y1 - y0));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    ctx.save();
    ctx.translate(-x0, -y0);
    ctx.drawImage(bmp, 0, 0);
    if (req.wash) {
      ctx.fillStyle = req.wash;
      ctx.fillRect(0, 0, bmp.width, bmp.height);
    }
    for (const mark of req.marks ?? []) {
      const [r, g, b] = mark.color;
      if (mark.filled && mark.filled.length > 0) {
        ctx.fillStyle = `rgba(${r},${g},${b},${70 / 255})`;
        for (const box of mark.filled) {
          ctx.fillRect(
            scale * (box.left - 1),
            scale * box.top,
            scale * (box.right - box.left + 2),
            scale * (box.bottom - box.top),
          );
        }
      }
      if (mark.outlined && mark.outlined.length > 0) {
        ctx.strokeStyle = `rgb(${r},${g},${b})`;
        ctx.lineWidth = 3 * scale;
        const inset = 1.5 * scale;
        for (const box of mark.outlined) {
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
    }
    ctx.restore();
    const encoded = await canvas.convertToBlob(
      req.format === "jpeg"
        ? { type: "image/jpeg", quality: 0.82 }
        : { type: "image/png" },
    );
    return new Uint8Array(await encoded.arrayBuffer()).toBase64();
  } finally {
    bmp.close();
  }
}

/** Decode a base64 image to its RGBA pixels in an OffscreenCanvas. */
export async function decodeImageInCanvas(b64: string): Promise<{
  readonly width: number;
  readonly height: number;
  readonly rgba: string;
}> {
  const bmp = await createImageBitmap(new Blob([Uint8Array.fromBase64(b64)]));
  try {
    const { width, height } = bmp;
    const ctx = new OffscreenCanvas(width, height).getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    ctx.drawImage(bmp, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    return { width, height, rgba: new Uint8Array(pixels.buffer).toBase64() };
  } finally {
    bmp.close();
  }
}
