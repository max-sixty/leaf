/* Publishes one generated request or instructions document from the enclosing
 * `<lf-widget-builder>` as its `document` output so `<lf-text-document for="...">`
 * reads it through Leaf's standard output binding. */
import { Command, Effect, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  WidgetOutput,
  widgetProps,
} from "/runtime/effect-widget.js";
import { BuilderDocumentsShare } from "./lf-widget-builder.js";

const Msg = UiSchema.TaggedEnum({
  Sync: {},
});

const InitSync = Command.make("GeneratedDocument.initSync", {}, () =>
  Effect.succeed(Msg.Sync()),
);

const docFor = (props, docs) =>
  props.id && docs && Object.hasOwn(docs, props.id) ? docs[props.id] : null;

const GeneratedDocument = Html.component({
  name: "GeneratedDocument",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ text: Schema.NullOr(Schema.String) }),
  message: Msg,
  reads: {
    docs: {
      provider: BuilderDocumentsShare,
      optional: true,
      onChange: () => Msg.Sync(),
    },
    output: {
      provider: WidgetOutput,
      optional: true,
      report: (model) => ({ document: model.text }),
    },
  },
}).make({
  init: ($) => $.set({ text: null }).run(InitSync.make()),
  update: {
    Sync: ($) => {
      const text = docFor($.props, $.reads.docs);
      return $.model.text === text ? $ : $.evolve({ text });
    },
  },
  view: (h) =>
    renderHost(h, (root) => root.children(renderSource(h, h.props.children ?? []))),
});

export default defineWidget("lf-generated-document", GeneratedDocument);
