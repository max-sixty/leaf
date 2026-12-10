/* Test-only `AuthoredTree` / `mountTree` wrapper for isolated Node runtime tests.
   Mounts `drawNodes` in its own Effect UI tree from a per-tree atom, leaving the
   production `pageSourceAtom` free of per-tree families and test helpers. */
import {
  Atom,
  Effect,
  Exit,
  Html,
  Schema,
  Scope,
  UiAtom,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { Contents } from "/runtime/lib/effect-helpers.js";
import { drawNodes, seatFocusSubscription } from "/runtime/readings/authored-tree.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { EMPTY_SOURCE } from "/runtime/state/page-source.js";

/** @type {(tree: string) => any} */
const treeSourceAtom = Atom.family(() => Atom.make(EMPTY_SOURCE));
const TreeSource = UiAtom.family(treeSourceAtom, { name: "TreeSource" });

const AuthoredTree = Html.component({
  name: "leaf/AuthoredTree",
  props: Schema.Struct({ tree: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  reads: { nodes: { provider: TreeSource, select: (_model, props) => props.tree } },
}).make({
  init: () => null,
  update: {},
  subscriptions: ({ props }) => [seatFocusSubscription(treeSourceAtom(props.tree))],
  view: (h) => Contents(h, { slots: { content: drawNodes(h, h.reads.nodes) } }),
});

let trees = 0;

/** Mount an isolated `AuthoredTree` drawing `nodes` directly as `container`'s children.
 *  @param {Element} container
 *  @param {readonly any[]} nodes
 *  @param {(cause: unknown) => void} [failed]
 */
export function mountTree(container, nodes, failed = () => {}) {
  const tree = `tree-${++trees}`;
  const sourceAtom = treeSourceAtom(tree);
  documentRuntime.registry.set(sourceAtom, nodes);
  const scope = Scope.makeUnsafe();
  container.replaceChildren();
  Effect.runSync(
    mountRoot(AuthoredTree, { tree }, container, {
      key: tree,
      fallback: (failure, h) => {
        queueMicrotask(() => failed(failure.cause));
        return h.span;
      },
    }).pipe(Scope.provide(scope)),
  );
  return {
    /** @param {readonly any[]} next */
    revise: (next) => {
      documentRuntime.registry.set(sourceAtom, next);
    },
    close: () => {
      void Effect.runFork(Scope.close(scope, Exit.void));
      documentRuntime.registry.set(sourceAtom, EMPTY_SOURCE);
    },
  };
}
