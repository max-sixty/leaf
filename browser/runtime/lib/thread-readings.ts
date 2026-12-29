/* What a thread's record says of its news and its turns, read alike by the browser over
   its reading of a thread and by the server over the thread it folds. The browser lists
   a thread's unread messages, and the server maps each to its version. */

type NewsThread = {
  readonly resolved?: unknown;
  readonly unread: readonly unknown[] | Readonly<Record<string, string>>;
};

/** Whether a thread announces the words that reach it: only while it stands open. A
 * resolved thread's unread words are no news, so the news the panel counts never
 * outnumbers the open threads; the user's reply reopens its thread, and the user chose
 * to leave what reaches a closed one unannounced, as the agent's message in a thread
 * they resolved is. */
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

/** The widget whose outlet holds a thread or pending comment: an element anchor naming
 *  that widget and carrying nothing else, unless the comment is `about` something else. */
export const outletOf = <
  A extends { readonly element?: unknown } = { readonly element?: unknown },
>({
  anchor,
  about,
}: {
  readonly anchor?: A | null | undefined;
  readonly about?: unknown;
}): string | null => {
  if (about !== undefined && about !== null && about !== "") return null;
  if (!anchor) return null;
  const keys = Object.keys(anchor);
  if (keys.length !== 1 || keys[0] !== "element") return null;
  return typeof anchor.element === "string" ? anchor.element : null;
};

/** Whether a turn is the user's reaction on a message (a reply with an emoji), which
 *  stands as a chip on its target rather than as a conversation turn of its own. A
 *  reaction that opens a thread is its `comment`. */
export const isReactionChip = (turn: {
  readonly kind?: string | undefined;
  readonly author?: string | undefined;
  readonly emoji?: string | undefined;
}): boolean => turn.kind === "reply" && turn.author === "user" && Boolean(turn.emoji);
