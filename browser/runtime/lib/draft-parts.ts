/* Which words of a joined draft each generation put there.

   Two copies of a draft that meet become one text (`../records/drafts.ts`, `adopt`),
   under an attempt the log knows nothing of. So a joined draft lists its parts: each
   generation that went into it, and where its words stand in the text. The browser moves
   the parts as the user writes around them, and drops one whose own words they change.
   Once the log holds a part, the server takes just its words out
   (`server/serving/drafts.ts`). A part can hold others, as a draft joined twice does. */

export type JoinedPart = Readonly<{ attempt: string; start: number; end: number }>;
export type Parted = Readonly<{
  text: string;
  parts?: readonly JoinedPart[] | undefined;
}>;

/** `draft` without the words of each part whose attempt is `gone`, or the blank line or
 *  space that set them apart. */
export const withoutParts = (
  draft: Parted,
  gone: (attempt: string) => boolean,
): { text: string; parts: readonly JoinedPart[] } => {
  let { text, parts = [] } = draft;
  for (;;) {
    const part = parts.find(({ attempt }) => gone(attempt));
    if (!part) return { text, parts };
    const end = part.end + /^(\n\n|\s)?/.exec(text.slice(part.end))![0].length;
    const last = end === text.length && text.slice(0, part.start).endsWith("\n\n");
    const start = part.start - (last ? 2 : 0);
    const at = (place: number) =>
      place <= start ? place : Math.max(start, place - (end - start));
    text = text.slice(0, start) + text.slice(end);
    parts = parts
      .map((each) => ({ ...each, start: at(each.start), end: at(each.end) }))
      .filter((each) => each.end > each.start);
  }
};
