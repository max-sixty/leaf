// Hold a document as the `document` output and say `change`; the reader that names this
// element owns its views.
import {
  Command,
  Component,
  Effect,
  Html,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";

const Host = Schema.instanceOf(HTMLElement);
const Message = UiSchema.TaggedEnum({ Updated: {} });

export const Publish = Command.make(
  "PublishGalleryDocument",
  { args: { host: Host } },
  ({ host }) =>
    Effect.sync(() => {
      host.dispatchEvent(new Event("change"));
      return Component.noop;
    }),
);

export const DocumentGallery = Html.component({
  name: "DocumentGallery",
  props: Schema.Struct({ host: Host }),
  model: Schema.Struct({ edition: Schema.Number }),
  message: Message,
}).make({
  init: ($) => $.set({ edition: 1 }).run(Publish.make({ host: $.props.host })),
  update: {
    Updated: ($) =>
      $.set({ edition: $.model.edition + 1 }).run(Publish.make({ host: $.props.host })),
  },
  view: (h) =>
    h.button
      .attr("type", "button")
      .on("click", Message.Updated())
      .children("Update document"),
});

defineWidget("lf-document-gallery", DocumentGallery, {
  inputs: (host) => ({ host }),
  members: {
    document: {
      get: ({ edition }) =>
        `# Release note ${edition}\n\nThe library opens on **Sunday**.\n`,
      set: () => {
        throw new TypeError("The gallery document is a read-only output");
      },
    },
  },
});
