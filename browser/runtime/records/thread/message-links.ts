/* A message's links to places on the page.

   A link to a section the shown revision lacks goes nowhere. It reads as going nowhere
   where the message draws it: `drawWords` writes `linkMarks` on the words it draws, and
   an authored message's Source takes them before its view draws it (`withMissingLinks`).
   A press on it says why rather than following it (transcript.js, `MessageNode`).
   Whether a place stands is a reading through `get` of the ids the walk files
   (`MissingLinks`), so a revision that brings the section back, or takes it away,
   redraws the link.

   A drawing's own link (`DrawingLink`) goes to what it was drawn on: on the version
   shown, or on the version it was drawn on once this one no longer shows it. */
import { Atom, Equal, UiAtom } from "/vendor/effect-ui.js";
import { fragmentId } from "../../base/anchor-coordinate.js";
import { fragmentAddress } from "../../readings/anchor-resolution.js";
import { elementByIdWith, settledAway } from "../../readings/passages.js";
import { pageUrl } from "../../state/context.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { pageLinks } from "../page-markdown.js";
import type { MarkdownLinks } from "../../lib/markdown.js";
import {
  sealed,
  type SourceElement,
  type SourceNode,
} from "../../state/page-source.js";

/** Why a link to a section the shown revision lacks goes nowhere. */
export const missingReference = (href: string) =>
  `§ ${fragmentId(href)} isn't in the version shown`;

/** Whether `href` names a place on the page. */
export const pageLink = (href: string | null | undefined): href is string =>
  Boolean(href?.startsWith("#"));

/** The page's links (`pageLinks`), noting in `links` each place on the page that a
 *  rendering's links name, as the rendering writes it. */
export const collectingLinks = (links: string[]): MarkdownLinks => ({
  ...pageLinks,
  link: (href) => {
    if (pageLink(href)) links.push(href);
    return pageLinks.link?.(href);
  },
});

// Which of a message's links (`messageLinks`, which keeps one list for each rendering)
// name a place the shown revision doesn't hold, as a fragment's arrival reads it
// (`fragmentAddress`): an element by the whole id first, else a widget and a key, each
// looked up through `get` as the walk files ids and settles content away.
const missingLinks = Atom.family((links: readonly string[]) =>
  Atom.make((get) => {
    const named = (id: string) => {
      const element = elementByIdWith(get, id);
      return element && !settledAway(get, element) ? element : null;
    };
    return links.filter((href) => !fragmentAddress(href, { named, shown: null }));
  }),
);
/** The links among a message's (`messageLinks`) to places the shown revision lacks. */
export const MissingLinks = UiAtom.family(missingLinks, { name: "MissingLinks" });

const drawingLink = Atom.family((message: string) =>
  Atom.make((get) => {
    const thread = threadNamed(message, get(threadStateAtom));
    if (thread?.root.id !== message || !thread.root.drawing) return null;
    const { drawn_on: drawnOn, root } = thread;
    const place = `#${root.anchor?.element ?? ""}`;
    if (!drawnOn) return { href: place, words: "Drawing comment" };
    return {
      href: `${pageUrl(drawnOn.url.slice(1))}?pin${place}`,
      words:
        drawnOn.version === null
          ? "See it on the draft it was drawn on"
          : `See it on version ${drawnOn.version}`,
    };
  }).pipe(Atom.withEquality(Equal.equals)),
);
/** Where the link in a message that carries a drawing goes, and its words. */
export const DrawingLink = UiAtom.family(drawingLink, { name: "DrawingLink" });

/** What a link to a missing place wears: muted ink and a dashed underline
 *  (`data-lf-detached`), its press refused, and its title saying why to a resting
 *  pointer. A live link opens the card of the place it names (previews.js), so it
 *  carries no title. */
export const linkMarks = (href: string): Readonly<Record<string, string>> => ({
  "data-lf-detached": "",
  "aria-disabled": "true",
  title: missingReference(href),
});

// An authored message's Source with the links to missing places marked, the same
// Source where none is, so a message linking to no missing place draws nothing anew.
export function withMissingLinks(
  nodes: readonly SourceNode[],
  links: readonly string[],
): readonly SourceNode[] {
  if (!links.length) return nodes;
  const missing = new Set(links);
  const mark = (node: SourceNode): SourceNode => {
    if (typeof node === "string") return node;
    const children = node.children.map(mark);
    const href = node.tag === "a" ? node.attrs.href : undefined;
    const missed = pageLink(href) && missing.has(href);
    if (!missed && children.every((child, at) => child === node.children[at]))
      return node;
    return sealed<SourceElement>({
      ...node,
      attrs: missed ? { ...node.attrs, ...linkMarks(href) } : node.attrs,
      children: sealed(children),
    });
  };
  const next = nodes.map(mark);
  return next.every((node, at) => node === nodes[at]) ? nodes : sealed(next);
}
