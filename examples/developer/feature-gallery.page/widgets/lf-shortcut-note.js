/* Demonstrates a scoped key and its badge outside a question using `withKeys` and
   `HtmlCommand.focus`. */
import { Component, Html, HtmlCommand, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";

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
    renderHost(h, (root) =>
      root.children(
        withKeys(
          h,
          {
            title: "In the note sample",
            at: "host",
            rows: [
              {
                id: "note.focus",
                keys: ["1"],
                title: "Write note",
                description: "Focus the sample note",
                message: Message.FocusedNote(),
              },
            ],
          },
          (keys) => [
            keys
              .control(h.button, "note.focus")
              .attr("id", "bg-shortcut-focus-note")
              .attr("type", "button")
              .style({ position: "relative" })
              .on("click", Message.FocusedNote())
              .children(
                "Write sample note",
                keys
                  .badge(h.span, "note.focus")
                  .style({ top: "0", left: "0", translate: "-50% -50%" }),
              ),
            " ",
            h.label.children(
              "Sample note ",
              h.input.ref(NoteRef).attr("id", "bg-shortcut-note").attr("type", "text"),
            ),
          ],
        ),
      ),
    ),
});

export default defineWidget("lf-shortcut-note", ShortcutNote);
