/* The page in miniature, as the views that map it lay it out: its picture cut into columns
 * beside which each keeps a lane of its own. */
import { Mount, Stream } from "/vendor/effect-ui.js";
import { observeSize } from "../../lib/effect-helpers.js";
import type { Place, PlacePart } from "./place-history.js";

export const GAP = 28;
/** The most the page is scaled to, past which it is no map. */
const MOST = 0.62;
export type Room = Readonly<{ width: number; height: number }>;
/** `parts` are the places of its parts in the list given. */
export type Column = { from: number; to: number; parts: number[] };

/** The page cut into columns between its parts, at the largest scale at which they all
 *  stand in the room, or in one that scrolls where that leaves them smaller than `least`.
 *  Beside each goes a lane, `lane.least` to `lane.most` px wide. */
export function layOut(
  area: Place["area"],
  parts: readonly Pick<PlacePart, "box" | "heading">[],
  { width, height }: Room,
  least: number,
  lane: Readonly<{ least: number; most: number }>,
) {
  const inOrder = [...parts.keys()].sort((a, b) => parts[a]!.box.y - parts[b]!.box.y);
  const cut = (tallest: number) => {
    const columns: Column[] = [];
    let column: Column | null = null;
    for (const [n, i] of inOrder.entries()) {
      const { box, heading } = parts[i]!;
      // A heading stays with what it heads.
      const last = (heading && parts[inOrder[n + 1]!]?.box) || box;
      if (!column || last.y + last.height - column.from > tallest) {
        const from: number = column ? Math.max(column.to, box.y - 8) : area.y;
        columns.push((column = { from, to: from, parts: [] }));
      }
      column.parts.push(i);
      column.to = Math.max(column.to, box.y + box.height + 4);
    }
    return columns;
  };
  const fit = (count: number) =>
    Math.min(MOST, ((width + GAP) / count - GAP - lane.least) / area.width);
  for (let scale = MOST; scale >= least; scale *= 0.97) {
    const columns = cut(height / scale);
    if (scale <= fit(columns.length)) {
      const spare = (width + GAP) / columns.length - GAP - area.width * scale;
      return { scale, columns, lane: Math.min(lane.most, spare) };
    }
  }
  // A room too narrow for a second column, as a phone's is, is filled by the one.
  const narrow = 2 * (least * area.width + lane.least) + GAP > width;
  const filled = narrow ? Math.min(1, (width - lane.most) / area.width) : 0;
  const scale = Math.max(fit(1), filled);
  return {
    scale,
    lane: Math.min(lane.most, width - area.width * scale),
    columns: cut(Infinity),
  };
}

/** The room in the map's box as it changes. */
export const ReadRoom = Mount.makeStream("PageMap.room", {}, (node: Element) =>
  observeSize(node).pipe(
    // Hidden behind another view, the map keeps what it drew, and so its scroll.
    Stream.filter(() => node.clientWidth > 0),
    Stream.map(({ contentRect: { width, height } }): Room => ({ width, height })),
  ),
);
