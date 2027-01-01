/* The words of a draft or a rule: reading them from the markup, comparing two versions
 * and joining the agent's edit with the person's own. */
import { sourceText } from "/runtime/leaf.js";
import { elementChildren } from "/runtime/lib/source-nodes.js";
import { alignInlineText, alignText } from "/runtime/lib/text-alignment.js";

/** What `node` says on one line. A proposed change reads as its new words. */
const said = (node) => {
  if (typeof node === "string") return node.replace(/\s+/g, " ");
  if (node.tag === "br") return "\n";
  if (node.tag === "del" || node.tag === "lf-old") return "";
  if (node.markup !== undefined) return sourceText(node);
  return node.children.map(said).join("");
};
const tidy = (text) =>
  text
    .replace(/ *\n */g, "\n")
    .replace(/ {2,}/g, " ")
    .trim();

export const line = (node) => tidy(said(node));

/** A draft as plain text, its paragraphs a blank line apart, or null for none. One for
 *  somebody other than the sender opens with who it's to, so that is compared, edited and
 *  said yes to with the words. */
export const draftText = (node) => {
  if (!node) return null;
  const blocks = elementChildren(node.children).filter(
    ({ tag }) => !/^(br|a|b|i|em|strong|span|del|ins|lf-suggestion)$/.test(tag),
  );
  const parts = blocks.length
    ? blocks.map((block) =>
        /^[uo]l$/.test(block.tag)
          ? elementChildren(block.children)
              .map((item) => `– ${line(item)}`)
              .join("\n")
          : line(block),
      )
    : [line(node)];
  const to = node.attrs["data-to"];
  return [to && `To: ${to}`, ...parts].filter(Boolean).join("\n\n") || null;
};

/** What was cut, added and kept, a changed sentence whole where little of it is left. */
export const runsOf = (before, after) => alignInlineText(before ?? "", after ?? "");
/** Whether enough of the shorter stands in both for the two to read as an edit. */
export const isEdit = (before, after) => {
  const kept = runsOf(before, after)
    .filter(({ kind }) => kind === "same")
    .reduce((sum, { text }) => sum + text.length, 0);
  return kept >= Math.min(before.length, after.length) * 0.4;
};

/** The edits that turn `base` into `next`, each a stretch of `base` and its new words. */
const edits = (base, next) => {
  const found = [];
  let at = 0;
  for (const { kind, text } of alignText(base, next)) {
    if (kind === "same") {
      at += text.length;
      continue;
    }
    const last = found.at(-1);
    const edit = last?.to === at ? last : { from: at, to: at, put: "" };
    if (edit !== last) found.push(edit);
    if (kind === "delete") edit.to = at += text.length;
    else edit.put += text;
  }
  return found;
};

/** `theirs`, the agent's edit of `base`, made to `mine`, the person's. Where both changed
 *  the same words the agent's stand, since it's shown as a change the person can refuse. */
export const joined = (base, mine, theirs) => {
  const asked = edits(base, theirs);
  const own = edits(base, mine).filter((edit) =>
    asked.every(({ from, to }) => edit.to < from || edit.from > to),
  );
  let text = "";
  let at = 0;
  for (const { from, to, put } of [...asked, ...own].sort((a, b) => a.from - b.from)) {
    text += base.slice(at, from) + put;
    at = to;
  }
  return text + base.slice(at);
};

/** The changed words alone, each with a few either side, for one line of a list. */
export const excerpt = (before, after, around = 3) => {
  const runs = runsOf(before, after);
  return runs.flatMap((run, index) => {
    if (run.kind !== "same") return [run];
    const words = run.text.replace(/\s+/g, " ").match(/ ?\S+ ?/g) ?? [];
    const head = index ? words.slice(0, around).join("") : "";
    const tail = index < runs.length - 1 ? words.slice(-around).join("") : "";
    const whole = words.length <= around * 2 && index && index < runs.length - 1;
    return [{ kind: "same", text: whole ? run.text : [head, tail].join(" … ") }];
  });
};

/** Who a draft is to, where it says, and the words that go to them. */
export const addressed = (text) => {
  const [, to, body] = /^To: *([^\n]+)\n*([^]*)$/.exec(text ?? "") ?? [];
  if (!to) return { text };
  const [, name, address] = /^(.*?) *<([^>]+)>$/.exec(to) ?? [];
  return { to: address ?? to, name: name || to, text: body };
};

export const wordCount = (text) => text?.match(/\S+/g)?.length ?? 0;
