/* Reveals the stamped-v2 embedding scenario when the served page carries version 2,
   and loads its durable pinned iframe on demand. */
import {
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, drawSource, widgetProps } from "/runtime/effect-widget.js";
import { afterPresentation } from "/runtime/widget-api.js";

const FrameRef = Html.ref("DurableEmbed.frame", "iframe");
const noop = () => Component.noop;

const Message = UiSchema.TaggedEnum({
  Available: { root: Schema.String },
  Opened: {},
});

const CheckVersion = Mount.makeStream("CheckDurableVersion", {}, () =>
  Stream.callback((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        const { signal } = controller;
        const pageRoot = document.querySelector(
          'link[rel="canonical"][data-lf-runtime]',
        )?.href;
        if (pageRoot) {
          void afterPresentation(async () => {
            if (signal.aborted) return;
            const response = await fetch(new URL("api/state", pageRoot), { signal });
            if (!response.ok) throw new Error(`Page history: HTTP ${response.status}`);
            const state = await response.json();
            if (
              !signal.aborted &&
              Array.isArray(state.versions) &&
              state.versions.some(({ version }) => version === 2)
            ) {
              Queue.offerUnsafe(queue, Message.Available({ root: pageRoot }));
            }
          });
        }
        return controller;
      }),
      (controller) => Effect.sync(() => controller.abort()),
    ),
  ),
);

export const DurableEmbed = Html.component({
  name: "DurableEmbed",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({
    available: Schema.Boolean,
    root: Schema.NullOr(Schema.String),
    opened: Schema.Boolean,
  }),
  message: Message,
}).make({
  init: () => ({ available: false, root: null, opened: false }),
  update: {
    Available: ($, { root }) => $.evolve({ available: true, root }),
    Opened: ($) =>
      $.model.opened
        ? $
        : $.evolve({ opened: true }).run(
            HtmlCommand.scrollIntoView(FrameRef, noop, { block: "nearest" }),
          ),
  },
  view: (h, model) => {
    const children = h.props.children ?? [];
    const section = children.find(
      (child) => typeof child !== "string" && child.tag === "section",
    );
    const frameSrc =
      model.opened && model.root
        ? new URL("versions/v2.html?pin", model.root).href
        : "about:blank";
    const hostBox = h.div
      .key("host")
      .attr("id", "bg-durable-frame-host")
      .children(
        h.button
          .attr("id", "bg-durable-frame-open")
          .attr("type", "button")
          .attr("disabled", model.opened ? "" : undefined)
          .on("click", Message.Opened())
          .children("Open the earlier map decision"),
        h.iframe
          .ref(FrameRef)
          .attr("id", "bg-durable-frame")
          .attr("src", frameSrc)
          .attr("title", "The gallery's stamped v2 map decision")
          .attr("loading", "lazy")
          .attr("hidden", model.opened ? undefined : "")
          .style({
            width: "100%",
            height: "460px",
            border: "1px solid var(--lf-border)",
          }),
      );
    return h.div
      .style({ display: "contents" })
      .onMount(CheckVersion())
      .children(
        section
          ? drawSource(h, section, {
              attrs: { hidden: model.available ? undefined : "" },
              children: [...drawSource(h, section.children), hostBox],
            })
          : hostBox,
      );
  },
});

export default defineWidget("lf-durable-embed", DurableEmbed);
