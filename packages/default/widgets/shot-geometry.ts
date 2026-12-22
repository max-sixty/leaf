/* Fit the capture plane and its viewport in CSS pixels. The crop is measured in
   the captures' original CSS pixels, regardless of the selected view. */
import type { Rectangle } from "./image-difference.js";

type ShotGeometryInput = {
  available: number;
  availableHeight?: number | undefined;
  screenHeight: number;
  labelHeight: number;
  sourceWidth?: number | undefined;
  sourceHeight?: number | undefined;
  focus?: Rectangle | undefined;
  full?: boolean;
  actual?: boolean;
  view?: string;
  gap: number;
};

export type ShotGeometry = NonNullable<ReturnType<typeof fitShotGeometry>>;

const pct = (part: number, whole: number) => `${(100 * part) / whole}%`;

export function fitShotGeometry({
  available,
  availableHeight,
  screenHeight,
  labelHeight,
  sourceWidth,
  sourceHeight,
  focus = undefined,
  full = false,
  actual = false,
  view = "slider",
  gap,
}: ShotGeometryInput) {
  const crop = focus && !full ? focus : null;
  if (!available) return null;
  const dimensions =
    crop ??
    (sourceWidth && sourceHeight ? { width: sourceWidth, height: sourceHeight } : null);
  if (!dimensions) return null;
  const { width, height } = dimensions;
  const fit = (columns: number, rows: number, captions = 0, bound = availableHeight) =>
    Math.max(
      0,
      Math.min(
        1,
        (available - columns * 2 - (columns - 1) * gap) / (columns * width),
        bound === undefined
          ? Infinity
          : (bound - rows * (captions + 2) - (rows - 1) * gap) / (rows * height),
      ),
    );
  // Pair takes whichever arrangement draws the captures larger, so short wide
  // captures stack and tall narrow ones sit side by side. Frames side by side share
  // rows, so in flow the page's scrolling keeps them aligned; a single frame and
  // stacked frames must fit the room.
  const room = availableHeight ?? screenHeight;
  const side = fit(2, 1);
  const stack = fit(1, 2, labelHeight, room);
  const layout: "side" | "stack" = side >= stack ? "side" : "stack";
  const pairScale = layout === "side" ? side : stack;
  const fitScale = view === "pair" ? pairScale : fit(1, 1, 0, room);
  const scale = actual ? 1 : fitScale;
  // An image's scale and its viewing window are different dimensions. At actual
  // size each window uses its share of the allocation while both remain visible.
  const columns = view === "pair" && layout === "side" ? 2 : 1;
  const rows = view === "pair" && layout === "stack" ? 2 : 1;
  const captionHeight = rows === 2 ? labelHeight : 0;
  const viewportWidth = Math.min(
    width * scale,
    (available - columns * 2 - (columns - 1) * gap) / columns,
  );
  const viewportHeight =
    availableHeight === undefined
      ? height * (view === "pair" ? pairScale : scale)
      : Math.min(
          height * scale,
          Math.max(
            0,
            (availableHeight - rows * (captionHeight + 2) - (rows - 1) * gap) / rows,
          ),
        );
  const sourceW = sourceWidth || (focus ? focus.x + focus.width : width);
  const sourceH = sourceHeight || (focus ? focus.y + focus.height : height);
  return {
    layout,
    scale,
    fitScale,
    crop: Boolean(crop),
    focus: Boolean(focus),
    lengths: {
      room,
      "frame-width": width * scale,
      "viewport-width": viewportWidth,
      "viewport-height": viewportHeight,
    },
    // Crop, source and focus positions are scale-invariant ratios of the frame/plane
    // box, so scale cancels out in CSS %.
    props: {
      ratio: `${width} / ${height}`,
      "source-width": pct(sourceW, width),
      "source-height": pct(sourceH, height),
      "crop-x": crop ? pct(crop.x, width) : "0%",
      "crop-y": crop ? pct(crop.y, height) : "0%",
      ...(focus && {
        "focus-x": pct(focus.x, sourceW),
        "focus-y": pct(focus.y, sourceH),
        "focus-width": pct(focus.width, sourceW),
        "focus-height": pct(focus.height, sourceH),
      }),
    },
  };
}
