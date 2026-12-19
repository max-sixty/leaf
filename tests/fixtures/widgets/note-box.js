/* Compiled from note-box.ts by build/typescript.mjs; edit that file. */ /* A package's own widget whose verb declares the words it records (a body record): a
 * box kept in the draft Leaf keeps for that verb (`draft`), and Save recording the verb
 * with the draft's generation (`RecordAction`). It holds no code for undo. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { draft } from "/runtime/widget-api.js";
import {
  defineWidget,
  drawRoot,
  RecordAction,
  widgetProps,
} from "/runtime/effect-widget.js";

const NoteBox = Mount.make(
  "test/NoteBox",
  { args: { id: Schema.String } },
  (box             , { id }) =>
    Effect.gen(function* () {
      const record = yield* RecordAction;
      // A press runs the recording with the services this Mount runs with.
      const services =
        yield* Effect.context                                            ();
      const words = draft(id, "write");
      const field = box.querySelector("textarea");
      const save = box.querySelector("button");
      if (!field || !save) return Component.noop;
      field.value = words.read()?.text ?? "";
      field.addEventListener("input", () => words.save(field.value));
      save.addEventListener("click", () => {
        const generation = words.read();
        if (generation)
          void Effect.runPromiseWith(services)(
            record({
              verb: "write",
              detail: { value: generation.text },
              attempt: generation.attempt,
            }),
          );
      });
      const stop = words.watch((value) => (field.value = value ?? ""), {
        input: field,
      });
      yield* Effect.addFinalizer(() => Effect.sync(stop));
      return Component.noop;
    }),
);

const Note = Html.component({
  name: "Note",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.div.children(
          h.p.class("note-saved").children(String(h.props.state?.write?.value ?? "")),
          h.div
            .onMount(NoteBox({ id: h.props.id ?? "" }))
            .children(
              h.textarea.attr("aria-label", "Note"),
              h.button.attr("type", "button").children("Save"),
            ),
        ),
      ),
    ),
});

export default defineWidget("lf-note", Note);
