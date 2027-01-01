/* The marks on a playback's strip: stretches of moving the pointer and of scrolling, each
   press, each run of typing, and what Leaf did. */
import {
  EventType,
  IncrementalSource,
  MouseInteractions,
  type eventWithTime,
} from "/vendor/rrweb-record.esm.js";
import type { Mark } from "./recording.js";

// Moves, scrolls or letters this close together are one stretch.
const GAP_MS = 700;

/** A mark as the recorder notes it, `typed` where its key went into a field. */
export type Noted = Mark & { readonly typed?: boolean };

// What a mark runs on with: a move with moves, a scroll with scrolls and a typed letter
// with letters. A press, a command's key and an act of Leaf's each stand alone.
const runOf = ({ row, label, typed }: Noted) =>
  !label || (typed && label.length === 1) ? row : null;

/** The marks of `events` and of `did`, whose times are the clock's, from `from` on. */
export function recordingMarks(
  events: readonly eventWithTime[],
  did: readonly Noted[],
  from: number,
): Mark[] {
  const drawn = events.flatMap((event): Noted[] => {
    if (event.type !== EventType.IncrementalSnapshot) return [];
    const { data, timestamp: until } = event;
    switch (data.source) {
      case IncrementalSource.MouseMove:
      case IncrementalSource.TouchMove:
      case IncrementalSource.Drag:
        return [
          {
            row: "pointer",
            at: until + (data.positions[0]?.timeOffset ?? 0),
            until,
            label: "",
          },
        ];
      case IncrementalSource.Scroll:
        return [{ row: "scroll", at: until, until, label: "" }];
      case IncrementalSource.MouseInteraction:
        return data.type === MouseInteractions.Click
          ? [{ row: "pointer", at: until, until, label: "Press" }]
          : [];
      default:
        return [];
    }
  });
  const marks: Mark[] = [];
  const runs = new Map<Mark["row"], number>();
  for (const mark of [...drawn, ...did].toSorted((a, b) => a.at - b.at)) {
    // What stands at the very start is how the window found the page.
    if (mark.at < from || (mark.until === from && !mark.label)) continue;
    const { row, label } = mark;
    const placed = { row, label, at: mark.at - from, until: mark.until - from };
    const run = runOf(mark);
    const index = (run && runs.get(run)) ?? -1;
    const before = marks[index];
    if (before && placed.at - before.until <= GAP_MS) {
      marks[index] = {
        ...before,
        until: Math.max(before.until, placed.until),
        label: before.label + placed.label,
      };
      continue;
    }
    // A named key ends the letters before it, and a press leaves the moving round it.
    if (run) runs.set(run, marks.length);
    else if (mark.row === "keys") runs.delete("keys");
    marks.push(placed);
  }
  return marks;
}
