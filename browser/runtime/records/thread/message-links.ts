/* A message's links to places on the page.

   A link to a section the shown version lacks goes nowhere. It reads as going nowhere
   where the message draws it: `drawWords` writes `linkMarks` on the words it draws, and
   an authored message's Source takes them before its view draws it (`withMissingLinks`).
   A press on it says why rather than following it (transcript.js, `MessageNode`).
   Whether a place stands is a reading of the page's filings (`MissingSections`), through
   `get`, so a revision that brings the section back, or takes it away, redraws the link. */
import { Atom, UiAtom } from "/vendor/effect-ui.js";
import { fragmentId } from "../../base/anchor-coordinate.js";
import { fragmentTarget } from "../../readings/anchor-resolution.js";
import { followFiling } from "../../readings/passages.js";
import {
  sealed,
  type SourceElement,
  type SourceNode,
} from "../../state/page-source.js";

/** Why a link to a section the shown version lacks goes nowhere. */
export const missingReference = (href: string) =>
  `§ ${fragmentId(href)} isn't in the version shown`;

/** Whether `href` names a place on the page. */
export const pageLink = (href: string | null | undefined): href is string =>
  Boolean(href?.startsWith("#"));

// Whether a link names a place the page doesn't hold, as the page's filings stand: each
// link asked once for each filing.
const missingAtom = Atom.make((get) => {
  followFiling(get);
  const known = new Map<string, boolean>();
  return (href: string) => {
    let missing = known.get(href);
    if (missing === undefined) known.set(href, (missing = !fragmentTarget(href)));
    return missing;
  };
});
export const MissingSections = UiAtom.share(missingAtom, { name: "MissingSections" });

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
  missing: (href: string) => boolean,
): readonly SourceNode[] {
  const mark = (node: SourceNode): SourceNode => {
    if (typeof node === "string") return node;
    const children = node.children.map(mark);
    const href = node.tag === "a" ? node.attrs.href : undefined;
    const missed = pageLink(href) && missing(href);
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
