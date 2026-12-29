/* Compiled from progressive-proof.ts by build/typescript.mjs; edit that file. */ /* A progressive widget that keeps its native authored children, slotted beneath a
 * control in its own shadow root whose words are its `label` attribute. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { keepsText } from "/runtime/lib/keeps.js";

const AttachProof = Mount.make(
  "test/ProgressiveProof",
  { args: { label: Schema.String } },
  (node             , initial, changes) =>
    Effect.suspend(() => {
      const host = node.closest("lf-progressive-proof");
      let button = host?.shadowRoot?.querySelector(".proof-control") ?? null;
      if (host && !host.shadowRoot) {
        const root = host.attachShadow({ mode: "open" });
        button = document.createElement("button");
        button.className = "proof-control";
        root.append(button, document.createElement("slot"));
      }
      keepsText(button, initial.label);
      return Stream.runForEach(Stream.drop(changes, 1), ({ label }) =>
        Effect.sync(() => keepsText(button, label)),
      ).pipe(Effect.as(Component.noop));
    }),
);

const ProgressiveProof = Html.component({
  name: "ProgressiveProof",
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
          .onMount(AttachProof({ label: h.props.attrs?.label ?? "" }))
          .children(
            h.span
              .attr("data-lf-authored", "")
              .style({ display: "contents" })
              .children(drawSource(h, h.props.children ?? [])),
          ),
      ),
    ),
});

export default defineWidget("lf-progressive-proof", ProgressiveProof);
