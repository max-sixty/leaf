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
import { counted } from "/runtime/lib/text-format.js";

type Rectangle = { x: number; y: number; width: number; height: number };
type SizedImage = Extract<CanvasImageSource, { width: number; height: number }>;
type PixelImage = {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
};
// An image with each pixel's four channels read as one number.
type Raster = { width: number; height: number; words: Uint32Array };
type Side = "before" | "after";
type Mark = Rectangle & { kind: "changed" | "moved" };
type Region = Mark & { side: Side };
// A square of an image that holds edges: their box in it, its number among the pair's
// squares, whether it holds a line's pixels (`lined`) or any other edge's (`marked`), and
// a square joined to it, itself where it leads the squares joined so far.
type Square = Rectangle & {
  at: number;
  marked: boolean;
  lined: boolean;
  leader: Square;
};
// Joined squares, with the box round them. One with no mark, only lines, is a frame.
type Block = Rectangle & { marked: boolean; lined: boolean; squares: Square[] };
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
  const one = raster(a);
  const other = raster(b);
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
      const change = distance(at(one, x, y), at(other, x, y));
      if (!change) continue;
      changed += 1;
      if (change >= SLIGHT) {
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
  // that is the border's change, not the rule's. The ground is the color around the
  // frame, just outside the edge pixels that bound it.
  const readBlock = (block: Block, image: Raster, otherImage: Raster): ReadBlock => {
    const hit = block.squares.filter((square) => struck[square.at]);
    if (block.marked || !hit.length) return { ...block, changed: hit };
    const ground = around(block, image);
    const changed = hit.filter((box) =>
      holdsPixel(box, (x, y) => {
        const p = at(image, x, y);
        return (
          distance(p, ground) > STEP && distance(p, at(otherImage, x, y)) >= SLIGHT
        );
      }),
    );
    return { ...block, changed };
  };
  const before = blocksOf(one, columns).map((block) => readBlock(block, one, other));
  const after = blocksOf(other, columns).map((block) => readBlock(block, other, one));
  const reading = (
    blocks: ReadBlock[],
    image: Raster,
    others: ReadBlock[],
    otherImage: Raster,
  ): BlockReading[] => {
    const drawn = new Set(
      blocks.flatMap(({ squares }) => squares.map((square) => square.at)),
    );
    return blocks.map((block) => {
      if (!block.changed.length) return { block, state: "same" };
      let found: Block | null = null;
      let nearest = Infinity;
      for (const candidate of others) {
        if (candidate.width !== block.width || candidate.height !== block.height)
          continue;
        // Content arrives only where the other image changed, so a block that stayed
        // where it was, such as one of a row of like icons, is never where this went. A
        // card's pale border can arrive without changing a pixel by SLIGHT, but only a
        // block that faint can, and its lines then cross squares where this image draws
        // nothing. Both are asked, so that a pale tint or ring on a block that stayed
        // doesn't pass one that was removed off as moved there.
        if (
          !candidate.changed.length &&
          (!faint(candidate, otherImage) ||
            candidate.squares.every((square) => !square.lined || drawn.has(square.at)))
        )
          continue;
        const away = Math.abs(candidate.x - block.x) + Math.abs(candidate.y - block.y);
        if (away < nearest && alike(image, block, otherImage, candidate))
          [found, nearest] = [candidate, away];
      }
      return { block, state: !found ? "changed" : nearest ? "moved" : "same" };
    });
  };
  const readBefore = reading(before, one, after, other);
  const readAfter = reading(after, other, before, one);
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
    ...outlines(readBefore, within(unowned, one), apart).map((mark): Region => ({
      ...mark,
      side: "before",
    })),
    ...outlines(readAfter, within(unowned, other), apart).map((mark): Region => ({
      ...mark,
      side: "after",
    })),
  ].sort((p, q) => p.y - q.y || p.x - q.x);
  return { width, height, changed, throughout: false, regions };
}

const within = (boxes: Rectangle[], image: Raster) =>
  boxes.flatMap(({ x, y, ...box }) => {
    const width = Math.min(box.width, image.width - x);
    const height = Math.min(box.height, image.height - y);
    return width > 0 && height > 0 ? [{ x, y, width, height }] : [];
  });

function outlines(states: BlockReading[], bare: Rectangle[], apart: number): Mark[] {
  const marks = states.flatMap(({ block, state }) =>
    // A frame alone that moved, such as a rule, is not a place to look.
    state === "same" || (state === "moved" && !block.marked)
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

/* The blocks of one image, their squares numbered in the pair's `columns`. */
function blocksOf({ width, height, words }: Raster, columns: number): Block[] {
  const size = width * height;
  // Whether each pixel is unlike the one below it, and the one to its right.
  const belowDiffers = new Uint8Array(size);
  const rightDiffers = new Uint8Array(size);
  // An edge across rows (the pixel below differs) and across columns, on both pixels.
  const acrossRows = new Uint8Array(size);
  const acrossColumns = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    if (i + width < size && distance(words[i], words[i + width]) > STEP)
      belowDiffers[i] = acrossRows[i] = acrossRows[i + width] = 1;
    if ((i + 1) % width && distance(words[i], words[i + 1]) > STEP)
      rightDiffers[i] = acrossColumns[i] = acrossColumns[i + 1] = 1;
  }
  // A line: LINE or more pixels along a row (or a column) on one edge, each like the
  // last. `step` is the distance from one pixel of a row to the next, and `turn` from one
  // row to the next.
  const line = new Uint8Array(size);
  const trace = (edge: Uint8Array, differs: Uint8Array, step: number, turn: number) => {
    const length = step === 1 ? width : height;
    for (let first = 0; first < (size / length) * turn; first += turn) {
      let start = first;
      const end = first + length * step;
      for (let i = first + step; i <= end; i += step) {
        if (i < end && edge[i] && edge[i - step] && !differs[i - step]) continue;
        if (i - start >= LINE * step && edge[start])
          for (; start < i; start += step) line[start] = 1;
        start = i;
      }
    }
  };
  trace(acrossRows, rightDiffers, 1, width);
  trace(acrossColumns, belowDiffers, width, 1);

  const ownColumns = Math.ceil(width / CELL);
  const squares: (Square | undefined)[] = Array.from({
    length: ownColumns * Math.ceil(height / CELL),
  });
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (!acrossRows[i] && !acrossColumns[i]) continue;
      const row = Math.floor(y / CELL);
      const column = Math.floor(x / CELL);
      const pixel = { x, y, width: 1, height: 1 };
      let square = squares[row * ownColumns + column];
      if (square) Object.assign(square, union(square, pixel));
      else {
        const drawn = {
          ...pixel,
          at: row * columns + column,
          marked: false,
          lined: false,
        };
        square = Object.assign(drawn, { leader: drawn as Square });
        squares[row * ownColumns + column] = square;
      }
      square[line[i] ? "lined" : "marked"] = true;
    }
  const leader = (square: Square): Square => {
    while (square.leader !== square) square = square.leader = square.leader.leader;
    return square;
  };
  const join = (one: Square, other: Square) => {
    leader(other).leader = leader(one);
  };
  // Squares that touch join.
  squares.forEach((square, i) => {
    if (!square) return;
    const right = (i + 1) % ownColumns !== 0;
    for (const near of [
      right && squares[i + 1],
      i % ownColumns !== 0 && squares[i + ownColumns - 1],
      squares[i + ownColumns],
      right && squares[i + ownColumns + 1],
    ])
      if (near) join(square, near);
  });
  const joined = () => {
    const blocks = new Map<Square, Block>();
    for (const square of squares) {
      if (!square) continue;
      const { marked, lined } = square;
      const block = blocks.get(leader(square));
      if (!block)
        blocks.set(leader(square), {
          ...box(square),
          marked,
          lined,
          squares: [square],
        });
      else {
        Object.assign(block, union(block, square));
        block.marked ||= marked;
        block.lined ||= lined;
        block.squares.push(square);
      }
    }
    return [...blocks.values()];
  };
  // Only components without structural lines join across whitespace. A rounded
  // frame's corners are marks too; letting those make it a text candidate joins the
  // entire frame to neighboring paragraphs and controls.
  // Marks join the marks beside them, in a row or a column, across a gap no wider
  // than SPACING times the shorter one's height: the space between words, or between the
  // lines of a paragraph, scales with the text, whatever the capture's pixel density.
  const ruled = (above: Rectangle, below: Rectangle) => {
    const right = Math.min(above.x + above.width, below.x + below.width) - 1;
    const x = Math.floor((Math.max(above.x, below.x) + right) / 2);
    for (let y = above.y + above.height; y < below.y; y += 1)
      if (line[y * width + x]) return true;
    return false;
  };
  const marks = joined()
    .filter((block) => block.marked && !block.lined)
    .sort((p, q) => p.y - q.y);
  for (const [i, p] of marks.entries())
    for (const q of marks.slice(i + 1)) {
      const down = q.y - p.y - p.height;
      if (down >= SPACING * p.height) break;
      const reach = SPACING * Math.min(p.height, q.height);
      const across = Math.max(q.x - p.x - p.width, p.x - q.x - q.width);
      // Beside one another, not one inside the other.
      if (
        (down < 0 && across >= 0 && across <= reach) ||
        (across < 0 && down >= 0 && down <= reach && !ruled(p, q))
      )
        join(p.squares[0] as Square, q.squares[0] as Square);
    }
  return joined();
}

// Whether any pixel of `box` is one that `test` accepts.
function holdsPixel(box: Rectangle, test: (x: number, y: number) => boolean) {
  for (let y = box.y; y < box.y + box.height; y += 1)
    for (let x = box.x; x < box.x + box.width; x += 1) if (test(x, y)) return true;
  return false;
}

// Whether nothing `block` draws stands SLIGHT levels off the ground around it.
function faint(block: Block, image: Raster) {
  const ground = around(block, image);
  return !block.squares.some((square) =>
    holdsPixel(square, (x, y) => distance(at(image, x, y), ground) >= SLIGHT),
  );
}

// Whether `block` of `image` holds what `other` does at `candidate`, no pixel SLIGHT apart.
function alike(image: Raster, block: Rectangle, other: Raster, candidate: Rectangle) {
  for (let j = 0; j < block.height; j += 1)
    for (let i = 0; i < block.width; i += 1) {
      const p = at(image, block.x + i, block.y + j);
      if (distance(p, at(other, candidate.x + i, candidate.y + j)) >= SLIGHT)
        return false;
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

// The commonest color on the ring of pixels just outside `block`'s box: the ground the
// block stands on.
function around({ x, y, width, height }: Rectangle, image: Raster) {
  const ring: number[] = [];
  const add = (column: number, row: number) => {
    const p = at(image, column, row);
    if (p !== undefined) ring.push(p);
  };
  for (let column = x - 1; column <= x + width; column += 1) {
    add(column, y - 1);
    add(column, y + height);
  }
  for (let row = y; row < y + height; row += 1) {
    add(x - 1, row);
    add(x + width, row);
  }
  return commonest(ring);
}

// The value that comes most often, the first to reach that count winning.
function commonest(values: Iterable<number>) {
  const counts = new Map<number, number>();
  let best: number | undefined;
  let most = 0;
  for (const value of values) {
    const count = (counts.get(value) ?? 0) + 1;
    counts.set(value, count);
    if (count > most) [best, most] = [value, count];
  }
  return best;
}

const raster = ({ width, height, data }: PixelImage): Raster => {
  // Four bytes read as one number have to start at a multiple of four in their buffer,
  // where a view that Node shares a buffer among may not.
  const { buffer, byteOffset } = data.byteOffset % 4 ? Uint8Array.from(data) : data;
  return { width, height, words: new Uint32Array(buffer, byteOffset, width * height) };
};

// The pixel at `x`, `y`, or undefined outside the image.
const at = ({ width, height, words }: Raster, x: number, y: number) =>
  x >= 0 && y >= 0 && x < width && y < height ? words[y * width + x] : undefined;

// The farthest any channel of two pixels lies apart: without limit where there is no
// pixel to compare.
function distance(p: number | undefined, q: number | undefined) {
  if (p === undefined || q === undefined) return Infinity;
  if (p === q) return 0;
  return Math.max(
    Math.abs((p & 255) - (q & 255)),
    Math.abs(((p >>> 8) & 255) - ((q >>> 8) & 255)),
    Math.abs(((p >>> 16) & 255) - ((q >>> 16) & 255)),
    Math.abs((p >>> 24) - (q >>> 24)),
  );
}

// How far a changed pixel moves, in levels of channel distance, to be opaque.
const FAR = 2 * SLIGHT;

/* One black RGBA alpha mask at the pair's size. A pixel changed where any channel
 * differs, alpha included, unless both are fully transparent; its alpha rises with
 * that distance from none to opaque at FAR levels. Pixels inside only one image's
 * extent are opaque changes, even if the image's edge is transparent. The reader
 * supplies the highlight color. */
export function changedPixels(a: PixelImage, b: PixelImage) {
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const data = new Uint8ClampedArray(width * height * 4);
  const one = raster(a);
  const other = raster(b);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const p = at(one, x, y);
      const q = at(other, x, y);
      // Nothing to show where neither image has a pixel, or both are clear there.
      if (p === q || (p !== undefined && q !== undefined && !((p | q) >>> 24)))
        continue;
      data[(y * width + x) * 4 + 3] = (255 * Math.min(distance(p, q), FAR)) / FAR;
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
  if (!changedCount) return `${counted(movedCount, "area")} moved`;
  return `${counted(changedCount, "changed area")}${movedCount ? `, ${movedCount} moved` : ""}`;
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
const OPAQUE = 0xff000000;

/** The color most of an image lies on, with the scheme whose inks read on it: a
 * screenshot's page background, for the Pixels view to fade the image toward. Null where
 * most of the image is transparent, since it then lies on whatever stands behind it.
 * A thumbnail costs little enough to read in the task that chooses the view. */
export function paperOf(
  image: HTMLImageElement,
): { color: string; scheme: "light" | "dark" } | null {
  const context = readingContext(PAPER_SAMPLE, PAPER_SAMPLE);
  context.drawImage(image, 0, 0, PAPER_SAMPLE, PAPER_SAMPLE);
  const { data } = context.getImageData(0, 0, PAPER_SAMPLE, PAPER_SAMPLE);
  // A nearly transparent pixel's channels say nothing, so all of them share one count.
  const { words } = raster({ width: PAPER_SAMPLE, height: PAPER_SAMPLE, data });
  const paper = commonest(words.map((word) => (word >>> 24 < 128 ? 0 : word | OPAQUE)));
  if (!paper) return null;
  const [r = 0, g = 0, b = 0] = [paper, paper >> 8, paper >> 16].map((c) => c & 255);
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
