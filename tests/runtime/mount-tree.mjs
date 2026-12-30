/* Test-only `AuthoredTree` / `mountTree` wrapper for isolated runtime tests.
   Mounts `drawNodes` in its own Effect UI tree from a per-tree atom, leaving the
   production `pageSourceAtom` free of per-tree families and test helpers. */
import {
  Atom,
  AtomRegistry,
  Component,
  Context,
  Effect,
  Exit,
  Html,
  Layer,
  Schema,
  Scope,
  UiAtom,
} from "/vendor/effect-ui.js";
import { seatLayer } from "/runtime/host/widget-seat.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { drawNodes } from "/runtime/readings/authored-tree.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { afterDraw, withKeyboard } from "./chrome-root.mjs";
import { documentContextFor } from "/runtime/base/document-context.js";
import { TooltipDismissal } from "/runtime/dom/tooltip-keys.js";
import { settled } from "./timing.mjs";

let trees = 0;

/** Let a draw settle: the draw under way commits, the Mounts and Seats it started run
 *  in a later task, and what they changed draws in turn. */
export const drawSettled = async () => {
  await afterDraw(() => {});
  await settled();
  await afterDraw(() => {});
};

/** Mount an isolated `AuthoredTree` drawing `nodes` directly as `container`'s children,
 *  beside the keyboard where the tree's widgets are to run their keys (`keys`), with an
 *  optional Effect `layer` merged over `documentContextFor(doc)` for the tree's scope.
 *  @param {Element} container
 *  @param {readonly any[]} nodes
 *  @param {boolean | { keys?: boolean, layer?: any }} [options]
 */
export function mountTree(container, nodes, options = false) {
  const { keys = false, layer } =
    typeof options === "boolean" ? { keys: options, layer: undefined } : options;
  const sourceAtom = Atom.make(nodes);
  const TreeSource = UiAtom.share(sourceAtom, { name: "TreeSource" });
  const AuthoredTree = Html.component({
    name: "leaf/AuthoredTree",
    model: Schema.Null,
    message: Schema.Never,
    reads: { nodes: TreeSource },
  }).make({
    init: () => null,
    update: {},
    view: (h) => contents(h, drawNodes(h, h.reads.nodes)),
  });
  const scope = Scope.makeUnsafe();
  const base = documentContextFor(container.ownerDocument);
  let registry;
  container.replaceChildren();
  try {
    const context = layer
      ? Effect.runSync(
          Layer.buildWithScope(
            layer.pipe(Layer.provideMerge(Layer.succeedContext(base))),
            scope,
          ),
        )
      : base;
    registry = Context.get(context, AtomRegistry.AtomRegistry);
    Effect.runSync(
      // The tree hosts the keys the document's root hosts, so a widget reports its keys as
      // it would on a page.
      mountRoot(
        Component.provide(
          keys
            ? withKeyboard(Component.provide(AuthoredTree, seatLayer))
            : Component.provide(AuthoredTree, seatLayer),
          [TooltipDismissal],
        ),
        {},
        container,
        {
          key: `tree-${++trees}`,
        },
      ).pipe(Effect.provideContext(context), Scope.provide(scope)),
    );
  } catch (error) {
    void Effect.runFork(Scope.close(scope, Exit.void));
    throw error;
  }
  return {
    /** @param {readonly any[]} next */
    revise: (next) => {
      registry.set(sourceAtom, next);
    },
    close: () => {
      void Effect.runFork(Scope.close(scope, Exit.void));
    },
  };
}
