// Hold a document as the `document` output and say `change`; the reader that names this
// element owns its views.
import {
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";

const Host = Schema.instanceOf(HTMLElement);
const Message = UiSchema.TaggedEnum({ Updated: {} });

const Publish = Mount.make(
  "PublishGalleryDocument",
  { args: { host: Host, text: Schema.String } },
  (_button, _args, changes) =>
    Stream.runForEach(changes, ({ host, text }) =>
      Effect.sync(() => {
        Object.assign(host, { document: text });
        host.dispatchEvent(new Event("change"));
      }),
    ).pipe(Effect.as(Component.noop)),
);

export const DocumentGallery = Html.component({
  name: "DocumentGallery",
  props: Schema.Struct({ host: Host }),
  model: Schema.Struct({ edition: Schema.Number }),
  message: Message,
}).make({
  init: () => ({ edition: 1 }),
  update: {
    Updated: ($) => $.set({ edition: $.model.edition + 1 }),
  },
  view: (h, { edition }) =>
    h.button
      .attr("type", "button")
      .on("click", Message.Updated())
      .onMount(
        Publish({
          host: h.props.host,
          text: `# Release note ${edition}\n\nThe library opens on **Sunday**.\n`,
        }),
      )
      .children("Update document"),
});

defineWidget("lf-document-gallery", DocumentGallery, {
  inputs: (host) => ({ host }),
});
