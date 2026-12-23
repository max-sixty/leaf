/* Where two captures of one screen differ: `compareImages` outlines the places in each,
 * and `describeDifference` puts the reading in a few words. `leaf-dev stills` loads this
 * module on its own, so it touches no document.
 *
 * Pixel highlights mark each pixel that differs, more opaque the farther its channels
 * moved (`changedPixels` states the rule), with no threshold and anti-aliased pixels
 * kept, so that subtle deliberate edits stay visible. Rejected: a floor that paints
 * every changed pixel at least 16% amber. It makes the theme's soft shadows
 * (`--lf-raise-1`, `--lf-raise-2`) look like changes: a box that moves redraws its
 * shadow's gradient a level or two at a time, and the floor paints each of those pixels
 * at about 16% amber, which reads as a banded slab around the box. So Pixels paints an
 * edit of under 10 levels below 10% amber, faint enough to miss, and the reading
 * describes a pair whose changes are all that small as "only slight changes".
 * Rejected too: BlazeDiff, which with its threshold at 0 marks the same pixels as a
 * plain comparison.
 *
 * Each image is read as blocks (a word, a paragraph, a control, a frame's lines), and each
 * block is looked for in the other image, so content that only moved is told from content
 * that changed.
 *
 * An outline sends the reader's eye to a place, so changes nearer to one another than
 * APART are one outline, and so are moves. */

import { canvas2D } from "/runtime/lib/canvas.js";

export type Rectangle = { x: number; y: number; width: number; height: number };
type PixelImage = {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
};
type SizedImage = Extract<CanvasImageSource, { width: number; height: number }>;
type Side = "before" | "after";
type Mark = Rectangle & { kind: "changed" | "moved" };
type Region = Mark & { side: Side };
type Block = Rectangle & { frame: boolean; cells: Map<number, Rectangle> };
type ReadBlock = Block & { changed: Rectangle[] };
type BlockReading = { block: ReadBlock; state: "same" | "changed" | "moved" };
type Difference = {
  width: number;
  height: number;
  changed: number;
  throughout: boolean;
  regions: Region[];
};

const SLIGHT = 48;
const STEP = 4;
const LINE = 40;
const CELL = 4;
const SPACING = 1;
const COARSE = 8;
const THROUGHOUT = 0.5;
// The gap between two places, as a share of a capture's longer side, up to a phone
// window's height for its width: a whole page's places stand no farther apart than a
// window's.
const APART = 1 / 20;
const PHONE = 2.2;

/* `changed` counts the pixels that differ at all, and `throughout` says that those moved
 * SLIGHT levels or more cover most of the image. Each region is in its own image's pixels. */
export function differingRegions(a: PixelImage, b: PixelImage): Difference {
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const columns = Math.ceil(width / CELL);
  const one = words(a);
  const other = words(b);
  // Per square of the pair, whether a pixel in it moved SLIGHT levels or more, and the
  // same over the coarser squares THROUGHOUT is read in.
  const struck = new Uint8Array(columns * Math.ceil(height / CELL));
  const coarseColumns = Math.ceil(width / COARSE);
  const coarse = new Uint8Array(coarseColumns * Math.ceil(height / COARSE));
  let changed = 0;
  for (let y = 0; y < height; y += 1) {
    const row = Math.floor(y / CELL) * columns;
    const coarseRow = Math.floor(y / COARSE) * coarseColumns;
    for (let x = 0; x < width; x += 1) {
      const change = pixelChange(a, one, b, other, x, y);
      if (!change) continue;
      changed += 1;
      if (change === STRONG) {
        struck[row + Math.floor(x / CELL)] = 1;
        coarse[coarseRow + Math.floor(x / COARSE)] = 1;
      }
    }
  }
  if (coarse.reduce((sum, square) => sum + square, 0) >= THROUGHOUT * coarse.length)
    return { width, height, changed, throughout: true, regions: [] };
  // A block changed only where a square was struck, so with none, none did.
  if (!struck.includes(1))
    return { width, height, changed, throughout: false, regions: [] };
  // A frame is a line, so it changed only where it is drawn. A struck square at its edge
  // can hold only the ground beside it, as where the other image's border crosses a rule:
  // that is the border's change, not the rule's. The ground is the colour around the
  // frame, just outside the edge pixels that bound it.
  const readBlock = (
    block: Block,
    image: PixelImage,
    pixels: DataView,
    otherImage: PixelImage,
    otherPixels: DataView,
  ): ReadBlock => {
    const hit = [...block.cells].filter(([cell]) => struck[cell]).map(([, box]) => box);
    if (!block.frame || !hit.length) return { ...block, changed: hit };
    const ground = around(block, image, pixels);
    const changed = hit.filter((box) => {
      for (let y = box.y; y < box.y + box.height; y += 1)
        for (let x = box.x; x < box.x + box.width; x += 1) {
          const p = pixels.getUint32((y * image.width + x) * 4, true);
          if (ground !== undefined && distance(p, ground) <= STEP) continue;
          if (x >= otherImage.width || y >= otherImage.height) return true;
          const q = otherPixels.getUint32((y * otherImage.width + x) * 4, true);
          if (distance(p, q) >= SLIGHT) return true;
        }
      return false;
    });
    return { ...block, changed };
  };
  const before = blocksOf(a, one, columns).map((block) =>
    readBlock(block, a, one, b, other),
  );
  const after = blocksOf(b, other, columns).map((block) =>
    readBlock(block, b, other, a, one),
  );
  const reading = (
    blocks: ReadBlock[],
    image: PixelImage,
    pixels: DataView,
    others: ReadBlock[],
    otherImage: PixelImage,
    otherPixels: DataView,
  ): BlockReading[] =>
    blocks.map((block) => {
      if (!block.changed.length) return { block, state: "same" };
      let found: Block | null = null;
      let nearest = Infinity;
      for (const candidate of others) {
        // Content arrives only where the other image changed, so a block that stayed
        // where it was, such as one of a row of like icons, is never where this went.
        if (!candidate.changed.length) continue;
        if (candidate.width !== block.width || candidate.height !== block.height)
          continue;
        const away = Math.abs(candidate.x - block.x) + Math.abs(candidate.y - block.y);
        if (
          away < nearest &&
          alike(image, pixels, block, otherImage, otherPixels, candidate)
        )
          [found, nearest] = [candidate, away];
      }
      return { block, state: !found ? "changed" : nearest ? "moved" : "same" };
    });
  const readBefore = reading(before, a, one, after, b, other);
  const readAfter = reading(after, b, other, before, a, one);
  // A change where neither image draws an edge, such as rows of ground only the taller
  // image has, lies inside no block's box, so its squares are outlined too, in each
  // image that reaches them.
  const owned = new Uint8Array(struck.length);
  for (const block of [...before, ...after])
    for (let r = Math.floor(block.y / CELL); r * CELL < block.y + block.height; r += 1)
      owned.fill(
        1,
        r * columns + Math.floor(block.x / CELL),
        r * columns + Math.ceil((block.x + block.width) / CELL),
      );
  const bare: Rectangle[] = [];
  for (let cell = 0; cell < struck.length; cell += 1)
    if (struck[cell] && !owned[cell]) {
      const x = (cell % columns) * CELL;
      const y = Math.floor(cell / columns) * CELL;
      bare.push({
        x,
        y,
        width: Math.min(CELL, width - x),
        height: Math.min(CELL, height - y),
      });
    }
  const unowned = merged(bare, (p, q) => near(p, q, 2 * CELL));
  const apart = APART * Math.max(width, Math.min(height, PHONE * width));
  const regions = [
    ...outlines(readBefore, within(unowned, a), apart).map((mark): Region => ({
      ...mark,
      side: "before",
    })),
    ...outlines(readAfter, within(unowned, b), apart).map((mark): Region => ({
      ...mark,
      side: "after",
    })),
  ].sort((p, q) => p.y - q.y || p.x - q.x);
  return { width, height, changed, throughout: false, regions };
}

const within = (boxes: Rectangle[], image: PixelImage) =>
  boxes.flatMap(({ x, y, ...box }) => {
    const width = Math.min(box.width, image.width - x);
    const height = Math.min(box.height, image.height - y);
    return width > 0 && height > 0 ? [{ x, y, width, height }] : [];
  });

function outlines(states: BlockReading[], bare: Rectangle[], apart: number): Mark[] {
  const marks = states.flatMap(({ block, state }) =>
    // A frame alone that moved, such as a rule, is not a place to look.
    state === "same" || (state === "moved" && block.frame)
      ? []
      : [{ ...box(block), kind: state, block }],
  );
  // A container, such as a card, whose contents all changed or all moved with it is
  // outlined whole. Any other gives way to what changed in it and to the changed squares
  // of its own edge.
  const whole = marks.filter(
    (mark) =>
      marks.some((inner) => contains(mark, inner)) &&
      states.every(({ block, state }) => state === mark.kind || !contains(mark, block)),
  );
  const inWhole = (mark: Rectangle) => whole.some((outer) => contains(outer, mark));
  const holds = (mark: (typeof marks)[number]) =>
    !whole.includes(mark) &&
    (mark.kind === "changed" ? states : marks).some(
      ({ block }) => block !== mark.block && contains(mark, block),
    );
  const shown: Mark[] = marks.filter((mark) => !holds(mark) && !inWhole(mark));
  for (const mark of marks) {
    if (!holds(mark) || inWhole(mark) || mark.kind !== "changed") continue;
    const loose = mark.block.changed.filter(
      (square) => !shown.some((other) => contains(other, square)),
    );
    for (const group of merged(loose, (p, q) => near(p, q, 2 * CELL)))
      shown.push({ ...group, kind: "changed" });
  }
  for (const box of bare) shown.push({ ...box, kind: "changed" });
  const places = (kind: Mark["kind"], within: Mark[]) =>
    merged(
      shown
        .filter(
          (mark) => mark.kind === kind && !within.some((at) => contains(at, mark)),
        )
        .map(box),
      (p, q) => near(p, q, apart),
    ).map((place) => ({ ...place, kind }));
  const changed = places("changed", []);
  return [...changed, ...places("moved", changed)];
}

/* The blocks of one image: each with its box, its squares (numbered in the pair's
 * `columns`), each square's own box of edge pixels, and whether it is a frame. */
function blocksOf(image: PixelImage, pixels: DataView, columns: number): Block[] {
  const { width, height } = image;
  // Whether each pixel is unlike the one below it, and the one to its right.
  const belowDiffers = new Uint8Array(width * height);
  const rightDiffers = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const p = pixels.getUint32(i * 4, true);
    if (
      i + width < width * height &&
      p !== pixels.getUint32((i + width) * 4, true) &&
      distance(p, pixels.getUint32((i + width) * 4, true)) > STEP
    )
      belowDiffers[i] = 1;
    if (
      (i + 1) % width &&
      p !== pixels.getUint32((i + 1) * 4, true) &&
      distance(p, pixels.getUint32((i + 1) * 4, true)) > STEP
    )
      rightDiffers[i] = 1;
  }
  // An edge across rows (the pixel below differs) and across columns, on both pixels.
  const acrossRows = new Uint8Array(width * height);
  const acrossColumns = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    if (belowDiffers[i]) acrossRows[i] = acrossRows[i + width] = 1;
    if (rightDiffers[i]) acrossColumns[i] = acrossColumns[i + 1] = 1;
  }
  // A line: LINE or more pixels along a row (or a column) on one edge, each like the
  // last.
  const line = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let start = 0;
    for (let x = 1; x <= width; x += 1) {
      const i = row + x;
      if (x < width && acrossRows[i] && acrossRows[i - 1] && !rightDiffers[i - 1])
        continue;
      if (x - start >= LINE && acrossRows[row + start])
        line.fill(1, row + start, row + x);
      start = x;
    }
  }
  for (let x = 0; x < width; x += 1) {
    let start = 0;
    for (let y = 1; y <= height; y += 1) {
      const i = y * width + x;
      if (
        y < height &&
        acrossColumns[i] &&
        acrossColumns[i - width] &&
        !belowDiffers[i - width]
      )
        continue;
      if (y - start >= LINE && acrossColumns[start * width + x])
        for (let k = start; k < y; k += 1) line[k * width + x] = 1;
      start = y;
    }
  }

  const rows = Math.ceil(height / CELL);
  const ownColumns = Math.ceil(width / CELL);
  const count = ownColumns * rows;
  const boxes = new DataView(new Uint8Array(count * 16).fill(255).buffer);
  const marked = new Uint8Array(count);
  const lined = new Uint8Array(count);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (!acrossRows[i] && !acrossColumns[i]) continue;
      const cell = Math.floor(y / CELL) * ownColumns + Math.floor(x / CELL);
      if (!line[i]) marked[cell] = 1;
      else lined[cell] = 1;
      const k = cell * 4;
      if (boxes.getInt32(k * 4, true) < 0) {
        boxes.setInt32(k * 4, x, true);
        boxes.setInt32((k + 2) * 4, x, true);
        boxes.setInt32((k + 1) * 4, y, true);
        boxes.setInt32((k + 3) * 4, y, true);
      } else {
        boxes.setInt32(k * 4, Math.min(boxes.getInt32(k * 4, true), x), true);
        boxes.setInt32(
          (k + 1) * 4,
          Math.min(boxes.getInt32((k + 1) * 4, true), y),
          true,
        );
        boxes.setInt32(
          (k + 2) * 4,
          Math.max(boxes.getInt32((k + 2) * 4, true), x),
          true,
        );
        boxes.setInt32(
          (k + 3) * 4,
          Math.max(boxes.getInt32((k + 3) * 4, true), y),
          true,
        );
      }
    }
  const parent = new DataView(new ArrayBuffer(count * 4));
  for (let cell = 0; cell < count; cell++) parent.setInt32(cell * 4, cell, true);
  const root = (cell: number) => {
    let owner = parent.getInt32(cell * 4, true);
    while (owner !== cell) {
      const ancestor = parent.getInt32(owner * 4, true);
      parent.setInt32(cell * 4, ancestor, true);
      cell = ancestor;
      owner = parent.getInt32(cell * 4, true);
    }
    return cell;
  };
  const join = (one: number, other: number) => {
    const from = root(one),
      to = root(other);
    if (from !== to) parent.setInt32(to * 4, from, true);
  };
  // Squares that touch join.
  for (let r = 0; r < rows; r += 1)
    for (let c = 0; c < ownColumns; c += 1) {
      const cell = r * ownColumns + c;
      if (boxes.getInt32(cell * 4 * 4, true) < 0) continue;
      for (const near of [
        cell + 1,
        cell + ownColumns - 1,
        cell + ownColumns,
        cell + ownColumns + 1,
      ])
        if (
          near < count &&
          Math.abs((near % ownColumns) - c) <= 1 &&
          boxes.getInt32(near * 4 * 4, true) >= 0
        )
          join(cell, near);
    }
  // Only components without structural lines join across whitespace. A rounded
  // frame's corners are marks too; letting those make it a text candidate joins the
  // entire frame to neighbouring paragraphs and controls.
  // Marks join the marks beside them, in a row or a column, across a gap no wider
  // than SPACING times the shorter one's height: the space between words, or between the
  // lines of a paragraph, scales with the text, whatever the capture's pixel density.
  type Piece = {
    id: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
    marked: boolean;
    lined: boolean;
  };
  const pieces = new Map<number, Piece>();
  for (let cell = 0; cell < count; cell += 1) {
    const k = cell * 4;
    if (boxes.getInt32(k * 4, true) < 0) continue;
    const id = root(cell);
    const piece = pieces.get(id);
    if (!piece)
      pieces.set(id, {
        id,
        left: boxes.getInt32(k * 4, true),
        top: boxes.getInt32((k + 1) * 4, true),
        right: boxes.getInt32((k + 2) * 4, true),
        bottom: boxes.getInt32((k + 3) * 4, true),
        marked: !!marked[cell],
        lined: !!lined[cell],
      });
    else {
      piece.left = Math.min(piece.left, boxes.getInt32(k * 4, true));
      piece.top = Math.min(piece.top, boxes.getInt32((k + 1) * 4, true));
      piece.right = Math.max(piece.right, boxes.getInt32((k + 2) * 4, true));
      piece.bottom = Math.max(piece.bottom, boxes.getInt32((k + 3) * 4, true));
      piece.marked ||= !!marked[cell];
      piece.lined ||= !!lined[cell];
    }
  }
  const ruled = (above: Piece, below: Piece) => {
    const left = Math.max(above.left, below.left);
    const x = Math.floor((left + Math.min(above.right, below.right)) / 2);
    for (let y = above.bottom + 1; y < below.top; y += 1)
      if (line[y * width + x]) return true;
    return false;
  };
  const marks = [...pieces.values()]
    .filter((piece) => piece.marked && !piece.lined)
    .sort((p, q) => p.top - q.top);
  for (const [i, p] of marks.entries()) {
    const height = p.bottom - p.top + 1;
    for (const q of marks.slice(i + 1)) {
      if (q.top > p.bottom + SPACING * height) break;
      const reach = SPACING * Math.min(height, q.bottom - q.top + 1);
      const across = Math.max(q.left - p.right, p.left - q.right) - 1;
      const down = Math.max(q.top - p.bottom, p.top - q.bottom) - 1;
      // Beside one another, not one inside the other.
      if (
        (down < 0 && across >= 0 && across <= reach) ||
        (across < 0 && down >= 0 && down <= reach && !ruled(p, q))
      )
        join(p.id, q.id);
    }
  }
  const groups = new Map<
    number,
    {
      left: number;
      top: number;
      right: number;
      bottom: number;
      frame: boolean;
      boxes: Map<number, Rectangle>;
    }
  >();
  for (let cell = 0; cell < count; cell += 1) {
    const k = cell * 4;
    if (boxes.getInt32(k * 4, true) < 0) continue;
    const id = root(cell);
    let group = groups.get(id);
    if (!group)
      groups.set(
        id,
        (group = {
          left: Infinity,
          top: Infinity,
          right: -1,
          bottom: -1,
          frame: true,
          boxes: new Map(),
        }),
      );
    group.left = Math.min(group.left, boxes.getInt32(k * 4, true));
    group.top = Math.min(group.top, boxes.getInt32((k + 1) * 4, true));
    group.right = Math.max(group.right, boxes.getInt32((k + 2) * 4, true));
    group.bottom = Math.max(group.bottom, boxes.getInt32((k + 3) * 4, true));
    if (marked[cell]) group.frame = false;
    const pairCell = Math.floor(cell / ownColumns) * columns + (cell % ownColumns);
    group.boxes.set(pairCell, {
      x: boxes.getInt32(k * 4, true),
      y: boxes.getInt32((k + 1) * 4, true),
      width: boxes.getInt32((k + 2) * 4, true) - boxes.getInt32(k * 4, true) + 1,
      height: boxes.getInt32((k + 3) * 4, true) - boxes.getInt32((k + 1) * 4, true) + 1,
    });
  }
  return [...groups.values()].map((group) => ({
    x: group.left,
    y: group.top,
    width: group.right - group.left + 1,
    height: group.bottom - group.top + 1,
    frame: group.frame,
    cells: group.boxes,
  }));
}

// Whether `block` of `image` holds what `other` does at `candidate`, no pixel SLIGHT apart.
function alike(
  image: PixelImage,
  pixels: DataView,
  block: Rectangle,
  otherImage: PixelImage,
  otherPixels: DataView,
  candidate: Rectangle,
) {
  for (let j = 0; j < block.height; j += 1) {
    const p = (block.y + j) * image.width + block.x;
    const q = (candidate.y + j) * otherImage.width + candidate.x;
    for (let i = 0; i < block.width; i += 1) {
      const u = pixels.getUint32((p + i) * 4, true);
      const v = otherPixels.getUint32((q + i) * 4, true);
      if (u !== v && distance(u, v) >= SLIGHT) return false;
    }
  }
  return true;
}

const box = ({ x, y, width, height }: Rectangle) => ({ x, y, width, height });
const contains = (outer: Rectangle, inner: Rectangle) =>
  outer !== inner &&
  outer.x <= inner.x &&
  outer.y <= inner.y &&
  outer.x + outer.width >= inner.x + inner.width &&
  outer.y + outer.height >= inner.y + inner.height;
const near = (p: Rectangle, q: Rectangle, reach: number) =>
  p.x - reach < q.x + q.width &&
  q.x - reach < p.x + p.width &&
  p.y - reach < q.y + q.height &&
  q.y - reach < p.y + p.height;
const union = (p: Rectangle, q: Rectangle) => {
  const x = Math.min(p.x, q.x);
  const y = Math.min(p.y, q.y);
  return {
    x,
    y,
    width: Math.max(p.x + p.width, q.x + q.width) - x,
    height: Math.max(p.y + p.height, q.y + q.height) - y,
  };
};

// `items` with every two that `joins` accepts replaced by their union, until it accepts
// no two.
function merged(
  items: readonly Rectangle[],
  joins: (a: Rectangle, b: Rectangle) => boolean,
): Rectangle[] {
  const list = new Set(items.map((item) => ({ ...item })));
  for (const item of list) {
    let grew: boolean;
    do {
      grew = false;
      for (const other of list) {
        if (item === other || !joins(item, other)) continue;
        Object.assign(item, union(item, other));
        list.delete(other);
        grew = true;
        break;
      }
    } while (grew);
  }
  return [...list];
}

// The commonest colour on the ring of pixels just outside `block`'s box: the ground the
// block stands on.
function around(
  { x, y, width, height }: Rectangle,
  image: PixelImage,
  pixels: DataView,
) {
  const counts = new Map<number, number>();
  let best: number | undefined;
  let population = 0;
  const count = (column: number, row: number) => {
    if (column < 0 || row < 0 || column >= image.width || row >= image.height) return;
    const p = pixels.getUint32((row * image.width + column) * 4, true);
    const n = (counts.get(p) ?? 0) + 1;
    counts.set(p, n);
    if (n > population) {
      best = p;
      population = n;
    }
  };
  for (let column = x - 1; column <= x + width; column += 1) {
    count(column, y - 1);
    count(column, y + height);
  }
  for (let row = y; row < y + height; row += 1) {
    count(x - 1, row);
    count(x + width, row);
  }
  return best;
}

function words(image: PixelImage) {
  return new DataView(
    image.data.buffer,
    image.data.byteOffset,
    image.width * image.height * 4,
  );
}

// The farthest any channel of two RGBA words lies apart.
function distance(p: number, q: number) {
  return Math.max(
    Math.abs((p & 255) - (q & 255)),
    Math.abs(((p >>> 8) & 255) - ((q >>> 8) & 255)),
    Math.abs(((p >>> 16) & 255) - ((q >>> 16) & 255)),
    Math.abs((p >>> 24) - (q >>> 24)),
  );
}

const SLIGHT_CHANGE = 1;
const STRONG = 2;

/* How the pixel at `x`, `y` changed between `a` and `b`, read as `one` and `other`:
 * 0 not at all, SLIGHT_CHANGE by less than SLIGHT levels, or STRONG, which a pixel
 * only one image has also is. */
function pixelChange(
  a: PixelImage,
  one: DataView,
  b: PixelImage,
  other: DataView,
  x: number,
  y: number,
) {
  const p =
    x < a.width && y < a.height
      ? one.getUint32((y * a.width + x) * 4, true)
      : undefined;
  const q =
    x < b.width && y < b.height
      ? other.getUint32((y * b.width + x) * 4, true)
      : undefined;
  if (p === q && p !== undefined) return 0;
  return p === undefined || q === undefined || distance(p, q) >= SLIGHT
    ? STRONG
    : SLIGHT_CHANGE;
}

// How far a changed pixel moves, in levels of channel distance, to be opaque.
const FAR = 2 * SLIGHT;

/* One black RGBA alpha mask at the pair's size. A pixel changed where any channel
 * differs, alpha included, unless both are fully transparent; its alpha rises with
 * that distance from none to opaque at FAR levels. Pixels inside only one image's
 * extent are opaque changes, even if the image's edge is transparent. The reader
 * supplies the highlight colour. */
export function changedPixels(a: PixelImage, b: PixelImage) {
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const data = new Uint8ClampedArray(width * height * 4);
  const one = words(a);
  const other = words(b);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = (y * width + x) * 4 + 3;
      const inA = x < a.width && y < a.height;
      const inB = x < b.width && y < b.height;
      if (inA !== inB) data[alpha] = 255;
      else if (inA) {
        const p = one.getUint32((y * a.width + x) * 4, true);
        const q = other.getUint32((y * b.width + x) * 4, true);
        if (p !== q && (p >>> 24 || q >>> 24))
          data[alpha] = (255 * Math.min(distance(p, q), FAR)) / FAR;
      }
    }
  }
  return { width, height, data };
}

/* Which of four readings a difference is: "identical", "throughout", "slight" (it
 * changed, but nowhere far enough to point at), or "areas", the one with regions. */
function differenceKind({ changed, throughout, regions }: Difference) {
  if (!changed) return "identical";
  if (throughout) return "throughout";
  return regions.length ? "areas" : "slight";
}

/* The reading in a few words: "identical", "changed throughout", "only slight
 * changes", or how many areas changed and moved. An area that changed in place counts
 * once, though both frames outline it; one that moved counts once for its pair. */
export function describeDifference(reading: Difference) {
  const kind = differenceKind(reading);
  if (kind !== "areas")
    return {
      identical: "identical",
      throughout: "changed throughout",
      slight: "only slight changes",
    }[kind];
  const { changed: changedCount, moved: movedCount } = countAreas(reading.regions);
  const areas = (n: number) => `${n} ${n === 1 ? "area" : "areas"}`;
  if (!changedCount) return `${areas(movedCount)} moved`;
  return `${areas(changedCount).replace(" ", " changed ")}${movedCount ? `, ${movedCount} moved` : ""}`;
}

/* How many areas `regions` mark: `changed` and `moved`. A change outlined in both frames,
 * where the two outlines overlap, is one change seen twice and counts once. Each frame
 * leaves out its own moves inside a change, so a move can be drawn in one frame alone;
 * the frame that draws more moves gives their count. */
function countAreas(regions: Region[]) {
  const changes = regions.filter((region) => region.kind === "changed");
  const before = changes.filter((region) => region.side === "before");
  const after = changes.filter((region) => region.side === "after");
  const shared = before.filter((p) => after.some((q) => near(p, q, 0))).length;
  return {
    changed: before.length + after.length - shared,
    moved: Math.max(
      ...["before", "after"].map(
        (side) =>
          regions.filter((region) => region.kind === "moved" && region.side === side)
            .length,
      ),
    ),
  };
}

export function compareImages(a: SizedImage, b: SizedImage) {
  return differingRegions(pixels(a), pixels(b));
}

/* `changedPixels` for two decoded images, read as `compareImages` reads them. */
export function compareImagePixels(a: SizedImage, b: SizedImage) {
  return changedPixels(pixels(a), pixels(b));
}

// A canvas of that size to read an image's pixels back from.
const readingContext = (width: number, height: number) =>
  canvas2D(new OffscreenCanvas(width, height), { willReadFrequently: true });

// The side of a thumbnail `paperOf` counts, enough that a screenshot's background
// outnumbers everything drawn on it.
const PAPER_SAMPLE = 48;

/** The colour most of an image lies on, with the scheme whose inks read on it: a
 * screenshot's page background, for the Pixels view to fade the image toward. Null where
 * most of the image is transparent, since it then lies on whatever stands behind it.
 * A thumbnail costs little enough to read in the task that chooses the view. */
export function paperOf(
  image: HTMLImageElement,
): { color: string; scheme: "light" | "dark" } | null {
  const context = readingContext(PAPER_SAMPLE, PAPER_SAMPLE);
  context.drawImage(image, 0, 0, PAPER_SAMPLE, PAPER_SAMPLE);
  const { data } = context.getImageData(0, 0, PAPER_SAMPLE, PAPER_SAMPLE);
  const counts = new Map<number, number>();
  let paper = -1;
  let most = 0;
  for (let at = 0; at < data.length; at += 4) {
    const r = data[at] as number;
    const g = data[at + 1] as number;
    const b = data[at + 2] as number;
    // A nearly transparent pixel's channels say nothing, so all of them share one count.
    const key = (data[at + 3] as number) < 128 ? -1 : (r << 16) | (g << 8) | b;
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count > most) {
      most = count;
      paper = key;
    }
  }
  if (paper < 0) return null;
  const [r, g, b] = [paper >> 16, (paper >> 8) & 255, paper & 255];
  return {
    color: `rgb(${r} ${g} ${b})`,
    scheme: 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 ? "dark" : "light",
  };
}

function pixels(image: SizedImage) {
  const width = "naturalWidth" in image ? image.naturalWidth : image.width;
  const height = "naturalHeight" in image ? image.naturalHeight : image.height;
  const context = readingContext(width, height);
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, width, height);
}
