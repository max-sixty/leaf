/* Compiled from pending-proof.ts by build/typescript.mjs; edit that file. */ /* A widget that draws without Leaf's helpers and says it has drawing under way with a
 * `pending-task` event; the drawing is in once the page calls `releaseDrawing()`. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";

const DrawLater = Mount.make("test/PendingProof", { args: {} }, (node             ) =>
  Effect.sync(() => {
    const host = node.closest("lf-pending-proof");
    if (!host) return Component.noop;
    const held = Promise.withResolvers      ();
    Object.assign(window, { releaseDrawing: held.resolve });
    const drawing = held.promise.then(() => {
      node.textContent = "Drawn.";
    });
    host.dispatchEvent(new PendingTaskEvent(drawing));
    return Component.noop;
  }),
);

const PendingProof = Html.component({
  name: "PendingProof",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(h.span.onMount(DrawLater({})).children("Drawing.")),
    ),
});

export default defineWidget("lf-pending-proof", PendingProof);
