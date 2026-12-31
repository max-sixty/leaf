/* A package's own widget whose verb declares the words it records (a body record): a
 * box kept in the draft Leaf keeps for that verb (`Draft`), and Save recording the verb
 * with the draft's generation (`RecordAction`). It holds no code for undo. */
import {
  AtomRegistry,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
} from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  Draft,
  renderHost,
  RecordAction,
  widgetProps,
} from "/runtime/effect-widget.js";

const NoteBox = Mount.make(
  "test/NoteBox",
  { args: { id: Schema.String } },
  (box: HTMLElement, { id }) =>
    Effect.gen(function* () {
      const record = yield* RecordAction;
      const registry = yield* AtomRegistry.AtomRegistry;
      // A press runs the recording with the services this Mount runs with.
      const services =
        yield* Effect.context<Effect.Services<ReturnType<typeof record>>>();
      const key = { id, verb: "write" };
      const atom = Draft.family(key);
      const field = box.querySelector("textarea");
      const save = box.querySelector("button");
      if (!field || !save) return Component.noop;
      field.value = registry.get(atom)?.text ?? "";
      field.addEventListener("input", () => registry.set(atom, field.value));
      save.addEventListener("click", () => {
        const generation = registry.get(atom);
        if (generation)
          void Effect.runPromiseWith(services)(
            record({
              verb: "write",
              detail: { value: generation.text },
              attempt: generation.attempt,
            }),
          );
      });
      yield* Draft.register(key, { input: field });
      const stop = registry.subscribe(atom, (next) => {
        field.value = next?.text ?? "";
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
    renderHost(h, (root) =>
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

export default Note satisfies WidgetComponent;
