/* Compiled from presentation.ts by build/typescript.mjs; edit that file. */ /* The signature of the page's authored markup, which `page check --render` compares
   across a replay (server/render/render-probes/replay.js): each authored element with an
   id, with its attributes less the ones the runtime paints. */
import { authored } from "../../readings/passages.js";
import { isPagePaint } from "../../readings/declared-marks.js";
import { builtIn } from "../../lib/shadow-tree.js";

export function shallowSigs(root         ) {
  const sigs = new Map();
  const siblingPositions = new Map                                      ();
  const isAuthored = (node         ) =>
    Boolean(builtIn(node, "id")) && authored(node)(node);
  for (const node of [root, ...root.querySelectorAll("[id]")]) {
    if (!isAuthored(node)) continue;
    const attrs = Object.fromEntries(
      [...builtIn(node, "attributes")]
        .filter((attribute) => !isPagePaint(attribute.name))
        .map((attribute) => ({ name: attribute.name, value: attribute.value }))
        .sort((left, right) => left.name.localeCompare(right.name))
        .map(({ name, value }) => [name, value]),
    );
    const parent = node.parentElement;
    let positions = siblingPositions.get(parent);
    if (!positions) {
      positions = new Map();
      for (const sibling of parent ? builtIn(parent, "children") : [])
        if (isAuthored(sibling)) positions.set(sibling, positions.size);
      siblingPositions.set(parent, positions);
    }
    sigs.set(
      builtIn(node, "id"),
      JSON.stringify({
        tag: node.tagName,
        attrs,
        parent: parent && isAuthored(parent) ? builtIn(parent, "id") : "",
        index: positions.get(node) ?? -1,
      }),
    );
  }
  return sigs;
}
