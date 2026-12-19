/* Compiled from delayed-body.ts by build/typescript.mjs; edit that file. */ /* `<lf-delayed-body>`: a body that an asynchronous renderer rewrites for presentation.
 * As it mounts it says it has work under way (a `PendingTaskEvent`) that replaces its
 * `<pre>`'s text in the next frame; afterwards it writes its `edit` verb's value into
 * the `<pre>`. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { keepsText } from "/runtime/lib/keeps.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";

const DelayedSync = Mount.make(
  "test/DelayedBodySync",
  { args: { value: Schema.Any } },
  (node             , _initial, changes) =>
    Effect.sync(() => {
      const host = node.closest("lf-delayed-body");
      if (!host) return;
      host.dispatchEvent(
        new PendingTaskEvent(
          new Promise      ((resolve) =>
            requestAnimationFrame(() => {
              const pre = node.querySelector("pre");
              if (pre) pre.textContent = "Presentation-only rewrite.";
              resolve();
            }),
          ),
        ),
      );
    }).pipe(
      Effect.andThen(
        Stream.runForEach(Stream.drop(changes, 1), ({ value }) =>
          Effect.sync(() => {
            keepsText(node.querySelector("pre"), value);
          }),
        ),
      ),
      Effect.as(Component.noop),
    ),
);

const DelayedBody = Html.component({
  name: "DelayedBody",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(DelayedSync({ value: h.props.state?.edit?.value ?? "" }))
          .children(drawSource(h, h.props.children ?? [])),
      ),
    ),
});

export default defineWidget("lf-delayed-body", DelayedBody);
