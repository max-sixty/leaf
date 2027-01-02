/* Where a finding is, in words its author can find in the source.
 *
 * A finding is read by whoever wrote the page, usually an agent that cannot see it
 * drawn, so a bare `<code>` on a page holding forty of them names nothing. An element
 * with an id its author wrote (`ADDRESSABLE`, which leaves out the ids the runtime
 * lends) is named by it. One without is named with the nearest element that has one,
 * across any shadow root between them, since those ids are what `page state` addresses
 * content by.
 *
 * Written once, for the reason `open-roots.ts` is: a probe that names elements its own
 * way reports the same box under two names. */
import { ADDRESSABLE, visualAt, builtIn } from "/runtime/check-api.js";

const tag = (el: Element): string =>
  `<${el.localName}${el.matches(ADDRESSABLE) ? " id=" + builtIn(el, "id") : ""}>`;

export const at = (el: Node | null | undefined): string => {
  if (!(el instanceof Element)) return "<?>";
  if (el.matches(ADDRESSABLE)) return tag(el);
  let node: Element | null = el;
  for (; node;) {
    const named = node.closest?.(ADDRESSABLE);
    if (named) return `${tag(el)} in ${tag(named)}`;
    const root = node.getRootNode();
    node = root instanceof ShadowRoot ? root.host : null;
  }
  return tag(el);
};

// The same, saying between the two which item or part of a widget drew the element, by
// the key a comment on it carries, for words that a widget draws many alike of. A part is
// read as a comment reads it, so the widget itself needs no id.
export const atItem = (el: Element): string => {
  const named = el.closest(ADDRESSABLE);
  const item = el.closest("[data-lf-item]");
  const datum = item && !item.contains(named) && item.getAttribute("data-lf-item");
  const visual = visualAt(el, { unclaimed: false });
  const [key, seat] = datum ? [datum, named] : [visual?.part?.id, visual?.seat];
  return key && seat ? `${tag(el)} in ${JSON.stringify(key)} in ${tag(seat)}` : at(el);
};

/** A pane the page wrote, rather than one a widget draws. */
export const AUTHORED_PANE = '[data-lf-reading-role="pane"]:not([data-lf-generated])';

// A structured path under the nearest authored id, or the document when none exists.
// Child indices and explicit shadow steps keep two id-less boxes distinct. Consumers
// serialize it only when they need a map key.
export interface Place {
  id: string | null;
  steps: ({ shadow: number } | { child: number })[];
}

export const place = (el: Element): Place => {
  const steps: Place["steps"] = [];
  let node: Element | null = el;
  for (; node;) {
    const id = builtIn(node, "id");
    if (node.matches?.(ADDRESSABLE) && document.getElementById(id) === node)
      return { id, steps };
    const parent: ParentNode | null = builtIn(node, "parentNode");
    if (parent instanceof ShadowRoot) {
      steps.unshift({ shadow: [...parent.children].indexOf(node) });
      node = parent.host;
    } else if (parent instanceof Element || parent instanceof Document) {
      steps.unshift({ child: [...builtIn(parent, "children")].indexOf(node) });
      node = parent instanceof Element ? parent : null;
    } else node = null;
  }
  return { id: null, steps };
};

// Each record once, where a probe meets the same finding more than once.
export const unique = <T>(records: T[]): T[] => {
  const seen = new Set<string>();
  return records.filter((record) => {
    const key = JSON.stringify(record);
    return !seen.has(key) && seen.add(key);
  });
};
