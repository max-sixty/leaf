/* Which words of a joined draft each generation put there.

   Two copies of a draft that meet become one text (`../records/drafts.ts`, `adopt`),
   under an attempt the log knows nothing of. So a joined draft lists its parts: each
   generation that went into it, and where its words stand in the text. Once the log holds
   one, the server takes just those words out (`server/serving/drafts.ts`). A part can hold
   others, as a draft joined twice does. One whose words the user has since changed is no
   longer a part, and its words are the draft's own. */

export type JoinedPart = Readonly<{ attempt: string; start: number; end: number }>;
export type Parted = Readonly<{
  text: string;
  parts?: readonly JoinedPart[] | undefined;
}>;

/** The parts of `was` that stand unchanged in `text`, a later writing of the same draft:
 *  those outside the stretch where the two differ. */
export const partsIn = (text: string, { text: was, parts }: Parted): JoinedPart[] => {
  if (!parts?.length) return [];
  let ahead = 0;
  while (ahead < was.length && was[ahead] === text[ahead]) ahead += 1;
  const rest = Math.min(was.length, text.length - ahead);
  let after = 0;
  while (after < rest && was.at(-1 - after) === text.at(-1 - after)) after += 1;
  const by = text.length - was.length;
  return parts.flatMap((part) => {
    if (part.end <= ahead) return [part];
    if (part.start < was.length - after) return [];
    return [{ ...part, start: part.start + by, end: part.end + by }];
  });
};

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
