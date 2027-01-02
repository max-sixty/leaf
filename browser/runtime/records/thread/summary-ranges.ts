/* Summary ranges over retained thread messages on every surface.

   The server names each fold with the exact message ids it covers.
   This module places those disjoint folds in message order and keeps disclosure
   mechanical. Original message nodes remain connected inside their range, so the
   widgets in messages, direct arrivals, and focus identities keep their native lifetime.
   Progress stands in no range: the transcript draws it as the working message, at its
   foot. */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { readAtom } from "../../base/state-atom.js";
import type { Thread } from "../../../types/domain.js";
import { threadNamed, threadStateAtom } from "./state.js";

type Summary = Thread["summaries"][number];
export type MessageRange<M> =
  | { kind: "message"; message: M; summary?: never; messages?: never }
  | {
      kind: "summary";
      summary: Summary;
      messages: readonly [M, ...M[]];
      message?: never;
    };

export function summaryRanges<M extends { id: string; progress: boolean }>(
  messages: readonly M[],
  summaries: readonly Summary[],
): readonly MessageRange<M>[] {
  // Reactions drawn as strips are absent.
  const turns = messages.filter((message) => !message.progress);
  const owner = new Map<string, Summary>();
  for (const summary of summaries)
    for (const id of summary.covers) owner.set(id, summary);
  const groups = Map.groupBy(turns, ({ id }) => owner.get(id) ?? id);
  const ranges: MessageRange<M>[] = [];
  for (const [key, group] of groups) {
    // Every group starts with the turn that created it.
    if (typeof key === "string")
      ranges.push(Object.freeze({ kind: "message", message: group[0]! }));
    else
      ranges.push(
        Object.freeze({
          kind: "summary",
          summary: key,
          messages: Object.freeze(group as [M, ...M[]]),
        }),
      );
  }
  return Object.freeze(ranges);
}

export type Folds = Readonly<Record<string, boolean>>;
const NO_FOLDS: Folds = Object.freeze({});
const foldsValue = Atom.family((_key: string) =>
  Atom.make<Folds>(NO_FOLDS).pipe(Atom.keepAlive),
);
/** The summaries the user opened or closed in a thread, by the thread's key. They are
 *  the
 *  thread's, not one transcript's, so the thread drawn on another surface shows them as
 *  the user left them (card.ts, the header); they read as none once the thread has left
 *  the page. */
export const foldsAtom = Atom.family((key: string) =>
  Atom.writable(
    (get): Folds =>
      threadNamed(key, get(threadStateAtom)) ? get(foldsValue(key)) : NO_FOLDS,
    (ctx, folds: Folds) => ctx.set(foldsValue(key), folds),
  ),
);
/** Open the fold over message `message` of the thread `key`, where a summary covers it. */
export function openFoldOver(key: string, message: string) {
  const thread = threadNamed(key, readAtom(threadStateAtom));
  const over = thread?.summaries.findLast(({ covers }) => covers.includes(message));
  if (over)
    documentRuntime.registry.update(foldsAtom(key), (folds) => ({
      ...folds,
      [over.id]: true,
    }));
}
