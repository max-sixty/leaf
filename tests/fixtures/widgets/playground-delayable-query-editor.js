/* Compiled from playground-delayable-query-editor.ts by build/typescript.mjs; edit that file. */ /* `<lf-query-editor>` as a contributor that can join the playground late: it edits the
 * region in the playground's `filters` slice and writes the instruction from the
 * values. When `sessionStorage` holds `delay-query-contributors` it starts with no
 * slice, and joins each slice an `lf-test-join-slice` event on its element names. It
 * shows the values it last read in `data-test-values`. */
import {
  Command,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawAuthored,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";
import { PlaygroundMessage, PlaygroundShare } from "/widgets/lf-playground.js";

const DEFAULT_SLICES = {
  filters: { default: { region: "eu-west-1" }, editor: "query-editor" },
};

const Msg = UiSchema.TaggedEnum({
  Typed: { region: Schema.String },
  Sync: {},
  JoinSlice: { name: Schema.String, spec: Schema.Any },
});


const InitSync = Command.make("DelayableQueryEditor.initSync", {}, () =>
  Effect.succeed(Msg.Sync()),
);

const isRecord = (value         )                                             =>
  typeof value === "object" && value !== null;

const HearJoin = Mount.makeStream(
  "test/DelayableQueryEditorJoin",
  { args: {} },
  (node             ) =>
    Stream.callback     ((out) =>
      Effect.gen(function* () {
        const host = node.closest("lf-query-editor");
        const controller = new AbortController();
        yield* Effect.addFinalizer(() => Effect.sync(() => controller.abort()));
        host?.addEventListener(
          "lf-test-join-slice",
          (event) => {
            if (!(event instanceof CustomEvent) || !isRecord(event.detail)) return;
            const { name, spec } = event.detail;
            if (typeof name !== "string") return;
            Queue.offerUnsafe(out, Msg.JoinSlice({ name, spec }));
          },
          { signal: controller.signal },
        );
      }),
    ),
);

/** The region the playground's `filters` slice holds, if it holds one. */
const regionIn = (values         )                     => {
  const filters = isRecord(values) ? values.filters : undefined;
  return isRecord(filters) && typeof filters.region === "string"
    ? filters.region
    : undefined;
};

const instructionOf = (values         ) => {
  const region = regionIn(values) ?? "eu-west-1";
  const stream =
    isRecord(values) && typeof values.stream === "string" ? values.stream : "checkout";
  return `Implement ${stream} alerts for region ${region}.`;
};

const DelayableQueryEditor = Html.component({
  name: "DelayableQueryEditor",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ slices: Schema.Record(Schema.String, Schema.Any) }),
  message: Msg,
  reads: {
    playground: {
      provider: PlaygroundShare,
      optional: true,
      onChange: () => Msg.Sync(),
      report: (model) => ({ slices: model.slices }),
    },
  },
}).make({
  init: ($) =>
    $.set({
      slices:
        sessionStorage.getItem("delay-query-contributors") === "true"
          ? {}
          : DEFAULT_SLICES,
    }).run(InitSync.make()),
  update: {
    Typed: ($, { region }) =>
      $.send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({ values: { filters: { region } } }),
      ),
    JoinSlice: ($, { name, spec }) =>
      $.evolve({ slices: { ...$.model.slices, [name]: spec } }),
    Sync: ($) => {
      const values = $.reads.playground?.values;
      if (!values?.filters) return $.model;
      const text = instructionOf(values);
      if ($.reads.playground?.instruction === text) return $.model;
      return $.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ text }));
    },
  },
  view: (h, model) => {
    const values = h.reads.playground?.values ?? {};
    const region = regionIn(values) ?? "eu-west-1";
    return drawRoot(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .attr("data-test-values", JSON.stringify(values))
          .onMount(HearJoin({}))
          .children(
            h.label.attr("for", "region-filter").children("Region filter"),
            h.input
              .attr("id", "region-filter")
              .attr("type", "text")
              .value(model.slices.filters ? region : "")
              .on("input", ({ value }) => Msg.Typed({ region: value })),
            drawAuthored(h, h.props.children ?? []),
          ),
      ),
    );
  },
});

export default defineWidget("lf-query-editor", DelayableQueryEditor);
