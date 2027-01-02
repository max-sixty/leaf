/* What a thread's record says of its news and its turns, read alike by the browser over
   its reading of a thread and by the server over the thread it folds. The browser lists
   a thread's unread messages, and the server maps each to its version. */
import type { ServedAnchor } from "../../types/contract.js";

type NewsThread = {
  readonly resolved?: unknown;
  readonly unread: readonly unknown[] | Readonly<Record<string, string>>;
};

/** Whether a thread announces the words that reach it: only while it stands open. A
 * resolved thread's unread words are no news, so the news the panel counts never
 * outnumbers the open threads. */
export const announces = (thread: Pick<NewsThread, "resolved">) => !thread.resolved;

/** Whether a thread is news: one that announces its words (`announces`) and holds some
 * the user hasn't read. */
export const isNews = (thread: NewsThread) =>
  announces(thread) && Object.keys(thread.unread).length > 0;

/** What the panel and the page's listing count of its threads: those still open, which
 * Threads' tab says, and those that are news (`isNews`), which the icon's dot says. */
export const threadCounts = (threads: readonly NewsThread[]) => ({
  open: threads.filter(announces).length,
  unread: threads.filter(isNews).length,
});

/** The message a turn shows on: a rewrite's message, else its own. */
export const turnMessage = (turn: {
  readonly kind: string;
  readonly id: string;
  readonly message?: string;
}): string => (turn.kind === "edit" && turn.message ? turn.message : turn.id);

/** Whether an anchor is on the whole of its element, as none of the fields that narrow it
 *  to a place inside says (server/records/events.md, "Anchors"). */
export const namesWhole = (anchor: object) =>
  !["quote", "item", "part", "name"].some((field) => Object.hasOwn(anchor, field));

/** The widget whose outlet holds a thread or pending comment: an element anchor on the
 *  whole of that widget (`namesWhole`), unless the comment is `about` something else. */
export const outletOf = ({
  anchor,
  about,
}: {
  readonly anchor?: ServedAnchor | undefined;
  readonly about?: unknown;
}): string | null =>
  about || !anchor || !namesWhole(anchor) ? null : (anchor.element ?? null);

/** The words an anchor quotes, as the user saw them: the term they selected, where the
 *  quote is the whole formula's LaTeX (`shown`, server/records/events.md). */
export const quotedWords = (
  anchor:
    | { readonly quote?: string; readonly shown?: { readonly excerpt?: string } }
    | null
    | undefined,
): string => (anchor?.quote && (anchor.shown?.excerpt ?? anchor.quote)) || "";

/** The line that ends an anchor's `shown.excerpt` where the user pressed on a picture. */
export const pressedPlace = (
  [x, y]: readonly [number, number],
  { width, height }: { readonly width: number; readonly height: number },
  revision: number | null,
) => `Pressed at (${x}, ${y}) of ${width} × ${height} on revision ${revision}`;
/** An anchor's `shown.excerpt` without that line. */
export const withoutPlace = (excerpt: string) =>
  excerpt.replace(/(^|\n)Pressed at \(\d+, \d+\) of \d+ × \d+ on revision \d+$/, "");

/** Whether a turn is the user's reaction on a message (a reply with an emoji), which
 *  stands as a chip on its target rather than as a conversation turn of its own. A
 *  reaction that opens a thread is its `comment`. */
export const isReactionChip = (turn: {
  readonly kind?: string | undefined;
  readonly author?: string | undefined;
  readonly emoji?: string | undefined;
}): boolean => turn.kind === "reply" && turn.author === "user" && Boolean(turn.emoji);
