/* Demonstrates scoped inline shortcut hints outside a question using `Contribute`
   and `HtmlCommand.focus`. */
import { Component, Html, HtmlCommand, Schema, UiSchema } from "/vendor/effect-ui.js";
import { Contribute, defineWidget, widgetProps } from "/runtime/effect-widget.js";

const NoteRef = Html.ref("ShortcutNote.input", "input");
const noop = () => Component.noop;

const Message = UiSchema.TaggedEnum({ FocusedNote: {} });

export const ShortcutNote = Html.component({
  name: "ShortcutNote",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: {
    FocusedNote: ($) => $.run(HtmlCommand.focus(NoteRef, noop)),
  },
  view: (h) =>
    h.div
      .style({ display: "contents" })
      .onMount(
        Contribute({
          keys: {
            title: "In the note sample",
            rows: [
              {
                id: "note.focus",
                contextKeys: ["1"],
                control: "#bg-shortcut-focus-note",
                bindingBadge: null,
                title: "Write note",
                description: "Focus the sample note",
                message: Message.FocusedNote(),
              },
            ],
          },
        }),
      )
      .children(
        h.button
          .attr("id", "bg-shortcut-focus-note")
          .attr("type", "button")
          .on("click", Message.FocusedNote())
          .children("Write sample note"),
        " ",
        h.label.children(
          "Sample note ",
          h.input.ref(NoteRef).attr("id", "bg-shortcut-note").attr("type", "text"),
        ),
      ),
});

export default defineWidget("lf-shortcut-note", ShortcutNote);
