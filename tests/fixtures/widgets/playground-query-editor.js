/* Compiled from playground-query-editor.ts by build/typescript.mjs; edit that file. */ /* `<lf-query-editor>`: a playground contributor that edits the region in the
 * playground's `filters` slice through its own field, and writes the playground's
 * instruction from the values. With `multiline` the instruction runs over several
 * lines; with `fail-on`, choosing that region throws once, outside the drawing. */
import { Command, Effect, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawAuthored,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";
import { PlaygroundMessage, PlaygroundShare } from "/widgets/lf-playground.js";

const Msg = UiSchema.TaggedEnum({
  Typed: { region: Schema.String },
  Sync: {},
});

const InitSync = Command.make("QueryEditor.initSync", {}, () =>
  Effect.succeed(Msg.Sync()),
);

const isRecord = (value         )                                             =>
  typeof value === "object" && value !== null;

/** The region the playground's `filters` slice holds, if it holds one. */
const regionIn = (values         )                     => {
  const filters = isRecord(values) ? values.filters : undefined;
  return isRecord(filters) && typeof filters.region === "string"
    ? filters.region
    : undefined;
};

const instructionOf = (
  attrs                                              ,
  values         ,
) => {
  const region = regionIn(values) ?? "eu-west-1";
  if (attrs && Object.hasOwn(attrs, "multiline")) {
    return `Implement checkout alerts.\n\nRegion: ${region}\n  Keep the stable release available.`;
  }
  const stream =
    isRecord(values) && typeof values.stream === "string" ? values.stream : "checkout";
  return `Implement ${stream} alerts for region ${region}.`;
};

const QueryEditor = Html.component({
  name: "QueryEditor",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ failed: Schema.NullOr(Schema.String) }),
  message: Msg,
  reads: {
    playground: {
      provider: PlaygroundShare,
      optional: true,
      onChange: () => Msg.Sync(),
      report: () => ({
        slices: {
          filters: { default: { region: "eu-west-1" }, editor: "query-editor" },
        },
      }),
    },
  },
}).make({
  init: ($) => $.set({ failed: null }).run(InitSync.make()),
  update: {
    Typed: ($, { region }) =>
      $.send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({ values: { filters: { region } } }),
      ),
    Sync: ($) => {
      const values = $.reads.playground?.values;
      if (!values?.filters) return $.model;
      const text = instructionOf($.props.attrs, values);
      const failOn = $.props.attrs?.["fail-on"];
      const failing =
        failOn && regionIn(values) === failOn && $.model.failed !== failOn;
      if (failing)
        queueMicrotask(() => {
          throw new Error(`The query preview cannot draw ${failOn}`);
        });
      const next = failing ? $.evolve({ failed: failOn }) : $;
      if ($.reads.playground?.instruction === text) return next;
      return next.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ text }));
    },
  },
  view: (h) => {
    const region = regionIn(h.reads.playground?.values) ?? "eu-west-1";
    return drawRoot(h, (root) =>
      root.children(
        h.div.style({ display: "contents" }).children(
          h.label.attr("for", "region-filter").children("Region filter"),
          h.input
            .attr("id", "region-filter")
            .attr("type", "text")
            .value(region)
            .on("input", ({ value }) => Msg.Typed({ region: value })),
          drawAuthored(h, h.props.children ?? []),
        ),
      ),
    );
  },
});

export default defineWidget("lf-query-editor", QueryEditor);
