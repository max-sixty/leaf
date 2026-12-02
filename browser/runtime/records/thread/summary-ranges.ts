/* Summary ranges over retained thread messages on every surface.

   The server names each active contiguous range with the exact message ids it covers.
   This module only places those ranges into message order and keeps disclosure
   mechanical. Original message nodes remain connected inside their range, so the
   widgets in messages, direct arrivals, and focus identities keep their native lifetime.
   Progress stands in no range: the transcript draws a step as a face, and each face,
   the working message's included, stands among the ranges where its words were said
   (`facePlaces`). */
import type { Thread } from "../../../types/domain.js";

type Summary = Thread["summaries"][number];
export type MessageRange<M> =
  | { kind: "message"; message: M; summary?: never; messages?: never }
  | {
      kind: "summary";
      summary: Summary;
      messages: readonly [M, ...M[]];
      message?: never;
    };

export function summaryRanges<M extends { id: string }>(
  messages: readonly M[],
  summaries: readonly Summary[],
): readonly MessageRange<M>[] {
  const index = new Map(messages.map((message, at) => [message.id, { message, at }]));
  const byStart: Map<number, { summary: Summary; messages: [M, ...M[]] }> = new Map();
  const covered = new Set();
  for (const summary of summaries) {
    // Reaction replies may be absent from the visible turns. Resolve identities once,
    // keeping the originals shown in the same contiguous order as the server range.
    const visible = summary.covers.flatMap((id) => index.get(id) ?? []);
    const first = visible.at(0);
    if (!first) continue;
    for (const { message } of visible) covered.add(message.id);
    byStart.set(first.at, {
      summary,
      messages: [first.message, ...visible.slice(1).map(({ message }) => message)],
    });
  }
  const ranges: MessageRange<M>[] = [];
  let skipThrough = -1;
  for (const [at, message] of messages.entries()) {
    if (at <= skipThrough) continue;
    const range = byStart.get(at);
    if (range) {
      ranges.push(
        Object.freeze({
          kind: "summary",
          summary: range.summary,
          messages: Object.freeze(range.messages),
        }),
      );
      skipThrough = at + range.messages.length - 1;
    } else if (!covered.has(message.id)) {
      ranges.push(Object.freeze({ kind: "message", message }));
    }
  }
  return Object.freeze(ranges);
}

// Where faces stand among `ranges`: given a face's original log position, the index of
// the range it stands after, or -1 before every range. A range stands before a face
// when it holds a message said before it, so a summary keeps all its originals together
// even where the face falls inside its covered interval. The turns are read once, as
// the first face is placed, and each face then costs a halving search, so placing every
// face a thread draws grows with the thread rather than with its square, and a thread
// with no face reads none.
export function facePlaces<M extends { sequence: number }>(
  ranges: readonly MessageRange<M>[],
) {
  // The earliest a turn was said in each range or any range after it. It rises along
  // the ranges, and the last range holding a turn said before a position is the last
  // whose earliest stands at or before that position.
  let earliest: number[] | null = null;
  const read = () => {
    const found: number[] = [];
    let from = Infinity;
    for (let at = ranges.length - 1; at >= 0; at--) {
      const range = ranges[at]!;
      for (const { sequence } of range.kind === "message"
        ? [range.message]
        : range.messages)
        from = Math.min(from, sequence);
      found[at] = from;
    }
    return found;
  };
  return (position: number) => {
    earliest ??= read();
    let low = 0;
    let high = ranges.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (earliest[middle]! <= position) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  };
}
