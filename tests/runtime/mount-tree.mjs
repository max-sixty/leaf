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
  Schema,
  Scope,
  UiAtom,
} from "/vendor/effect-ui.js";
import { documentRuntimeFor } from "/runtime/base/effect-runtime.js";
import { widgetHostLayer } from "/runtime/host/widget-host.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { drawNodes } from "/runtime/readings/authored-tree.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { afterDraw, contextWithLayer, withKeyboard } from "./chrome-root.mjs";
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
 *  optional Effect `layer` merged over explicit `context` (defaulting to the document's
 *  base runtime) for the tree's scope.
 *  @param {Element} container
 *  @param {readonly any[]} nodes
 *  @param {{ keys?: boolean, layer?: any, context?: any }} [options]
 */
export function mountTree(
  container,
  nodes,
  { keys = false, layer, context: base } = {},
) {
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
  container.replaceChildren();
  const context = contextWithLayer(
    base ?? documentRuntimeFor(container.ownerDocument).context,
    layer,
    scope,
  );
  const registry = Context.get(context, AtomRegistry.AtomRegistry);
  Effect.runSync(
    // The tree hosts the keys the document's root hosts, so a widget reports its keys as
    // it would on a page.
    mountRoot(
      Component.provide(
        keys
          ? withKeyboard(Component.provide(AuthoredTree, widgetHostLayer))
          : Component.provide(AuthoredTree, widgetHostLayer),
        [TooltipDismissal],
      ),
      {},
      container,
      {
        key: `tree-${++trees}`,
      },
    ).pipe(Effect.provideContext(context), Scope.provide(scope)),
  );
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
