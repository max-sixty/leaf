/* Exercises generated Leaf source through the same disposable-page host as templates. */
import {
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { mountSample } from "/runtime/widget-api.js";

const SOURCE = `<!doctype html><html lang="en"><head><title>Generated delivery choice</title></head>
<body><main><h1>Delivery</h1>
<lf-group id="delivery-ask" label="Which delivery?">
<h2>Which delivery?</h2>
<lf-options id="delivery">
  <lf-option id="standard">Standard delivery</lf-option>
  <lf-option id="express">Express delivery</lf-option>
</lf-options></lf-group></main></body></html>`;

const Phase = Schema.Literals(["idle", "opening", "ready", "removing"]);

const Message = UiSchema.TaggedEnum({
  ClickedCreate: {},
  ClickedRemove: {},
  Ready: {},
  Removed: {},
  Failed: { message: Schema.String },
});

const GeneratedFrame = Mount.makeStream(
  "GeneratedSampleFrame",
  { args: { removing: Schema.Boolean } },
  (frame, _initial, changes) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const controller = new AbortController();
        const { signal } = controller;
        let host = null;
        let destroying = false;
        const send = (message) => Queue.offerUnsafe(queue, message);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            controller.abort();
            void host?.destroy();
          }),
        );
        void Promise.resolve()
          .then(async () => {
            host = await mountSample(frame, { source: SOURCE, signal });
            await host.ready;
            if (!signal.aborted) send(Message.Ready());
          })
          .catch((error) => {
            if (!signal.aborted)
              send(
                Message.Failed({
                  message: error instanceof Error ? error.message : String(error),
                }),
              );
          });
        yield* Stream.runForEach(changes, ({ removing }) =>
          Effect.sync(() => {
            if (!removing || destroying) return;
            destroying = true;
            void Promise.resolve(host?.destroy())
              .then(() => {
                if (!signal.aborted) send(Message.Removed());
              })
              .catch((error) => {
                if (!signal.aborted)
                  send(
                    Message.Failed({
                      message: error instanceof Error ? error.message : String(error),
                    }),
                  );
              });
          }),
        );
      }),
    ),
);

export const GeneratedSample = Html.component({
  name: "GeneratedSample",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({
    phase: Phase,
    status: Schema.String,
    run: Schema.Number,
  }),
  message: Message,
}).make({
  init: () => ({ phase: "idle", status: "", run: 0 }),
  update: {
    ClickedCreate: ($) =>
      $.model.phase !== "idle" || $.props.exhibit
        ? $
        : $.evolve({
            phase: "opening",
            status: "Opening sample…",
            run: $.model.run + 1,
          }),
    ClickedRemove: ($) =>
      $.model.phase !== "ready" || $.props.exhibit
        ? $
        : $.evolve({ phase: "removing" }),
    Ready: ($) =>
      $.model.phase === "opening"
        ? $.evolve({ phase: "ready", status: "Choose a delivery in the sample." })
        : $,
    Removed: ($) => $.evolve({ phase: "idle", status: "Sample removed." }),
    Failed: ($, { message }) => $.evolve({ phase: "idle", status: message }),
  },
  view: (h, model) => {
    const exhibit = Boolean(h.props.exhibit);
    return h.div.style({ display: "contents" }).children(
      h.div.children(
        h.button
          .attr("id", "bg-create-sample")
          .attr("type", "button")
          .attr("disabled", model.phase !== "idle" || exhibit ? "" : undefined)
          .on("click", Message.ClickedCreate())
          .children("Create sample"),
        " ",
        h.button
          .attr("id", "bg-remove-sample")
          .attr("type", "button")
          .attr("disabled", model.phase !== "ready" || exhibit ? "" : undefined)
          .on("click", Message.ClickedRemove())
          .children("Remove sample"),
      ),
      h.p
        .attr("id", "bg-generated-sample-status")
        .attr("role", "status")
        .children(model.status),
      h.div
        .attr("id", "bg-generated-sample-preview")
        .children(
          model.phase !== "idle"
            ? h.iframe
                .key(String(model.run))
                .attr("title", "Generated delivery choice")
                .style({ display: "block", width: "100%", border: "0" })
                .onMount(GeneratedFrame({ removing: model.phase === "removing" }))
            : null,
        ),
    );
  },
});

export default defineWidget("lf-generated-sample", GeneratedSample);
