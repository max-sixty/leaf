/* The option the author did not list: its draft, the `add` and `choose` bound to that
 * draft generation, and the inline-Markdown markup of each `add` in force.
 *
 * The field is Leaf's comment field (`CommentField`) on the draft Leaf keeps for `add`
 * (`draft`), which the group's view draws in its cell (`AnotherOption`). Its words go
 * to the draft as the user writes them, with the pick they were written beside, and a
 * send records the add, as the draft's generation, and its pick through `RecordAction`:
 * the draft hears how the send went, and gives the words back to the field if the log
 * refuses it or the user takes the option back. */
import {
  Command,
  Component,
  Effect,
  FiberSet,
  Html,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { CommentField, draft, pageLinks } from "/runtime/widget-api.js";
import { RecordAction } from "/runtime/effect-widget.js";
import { renderInlineMarkdown } from "/runtime/lib/markdown.js";

const ANOTHER = "Another option";

const AdditionProps = Schema.Struct({
  // The group's id, which names its draft and the options the user adds.
  group: Schema.String,
  picked: Schema.Array(Schema.String),
  chose: Schema.NullOr(Schema.Array(Schema.String)),
  added: Schema.Array(Schema.String),
  authoredIds: Schema.Array(Schema.String),
  multiple: Schema.Boolean,
  canChoose: Schema.Boolean,
  canAdd: Schema.Boolean,
});
type Addition = typeof AdditionProps.Type;

const AdditionMessage = UiSchema.TaggedEnum({
  Edited: { value: Schema.String },
  Chose: { picked: Schema.Array(Schema.String) },
  Sent: { text: Schema.String },
  Settled: {},
});

// The words being written keep the pick they were written beside, so a resend after a
// reload picks what the user had picked. The user's own pick is remembered as they make
// it (`Chose`); a pick another tab makes arrives as the state's, which the words keep
// only once they are written again.
const Remember = Command.make(
  "AnotherOption.remember",
  {
    args: {
      group: Schema.String,
      text: Schema.NullOr(Schema.String),
      picked: Schema.Array(Schema.String),
    },
  },
  ({ group, text, picked }) =>
    Effect.sync(() => {
      const kept = draft(group, "add");
      const words = text ?? kept.read()?.text ?? "";
      if (words || kept.read() !== null) kept.save(words, { value: [...picked] });
      return Component.noop;
    }),
);

type RecordActionFn = (args: {
  readonly verb: string;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly says?: string;
  readonly attempt?: string;
}) => Effect.Effect<"admitted" | "refused" | "unrecorded">;

/* The choice the generation recorded, less any option the group no longer holds: an
 * undo since then may have taken back an added option the draft still names, and the
 * door refuses a pick of an option the group lacks. Membership is the authored options
 * and the adds in force of the latest reading, not whatever this tab last painted. */
const draftChoice = (addition: Addition, payload: unknown): string[] => {
  if (
    !payload ||
    typeof payload !== "object" ||
    !("value" in payload) ||
    !Array.isArray(payload.value) ||
    !payload.value.every((id): id is string => typeof id === "string")
  )
    return [...addition.picked];
  return payload.value.filter(
    (id) => addition.added.includes(id) || addition.authoredIds.includes(id),
  );
};

/* The generation of the draft holding the words names the option, so a resend after
 * reload names the same one and the log answers it as the same `add`, which sends that
 * generation: words written since stay in the box. The pick is absolute state and needs
 * no such identity. A refused `add` answers the draft at once: its words go back to the
 * box while the pick behind it is still in the wire, and the door refuses that pick
 * too, since it names no option the group holds. */
class Submit extends Command.Service<Submit>()("AnotherOption.submit", {
  args: { addition: AdditionProps, text: Schema.String },
}) {}
const submitLayer = Submit.toLayer(
  Effect.gen(function* () {
    const record = (yield* RecordAction) as RecordActionFn;
    return ({ addition, text }) =>
      Effect.gen(function* () {
        const kept = draft(addition.group, "add");
        const generation = kept.read();
        if (!generation || !addition.canAdd || !addition.canChoose) return;
        const { attempt, payload } = generation;
        const option = `${addition.group}-option-${attempt}`;
        const picked = new Set(addition.multiple ? draftChoice(addition, payload) : []);
        picked.add(option);
        // The add and the pick travel together. The add claims its generation as it
        // starts, which takes the generation out of the draft's reading; one it didn't
        // claim, as during a delivery reload, still stands there, and a pick sent then
        // would name an option the group never gets.
        const sending = yield* FiberSet.make();
        yield* FiberSet.run(
          sending,
          record({
            verb: "add",
            detail: { option, text },
            says: `Added “${text}”`,
            attempt,
          }),
        );
        if (kept.read()?.attempt !== attempt)
          yield* FiberSet.run(
            sending,
            record({
              verb: "choose",
              detail: { value: [...picked] },
              says: `Chose “${text}”`,
            }),
          );
        yield* FiberSet.awaitEmpty(sending);
      }).pipe(Effect.scoped);
  }),
);

/** The field a group offers for an option of the user's own, in the cell its view
 *  draws. */
export const AnotherOption = Html.component({
  name: "AnotherOption",
  props: AdditionProps,
  model: Schema.Struct({ sending: Schema.Boolean }),
  message: AdditionMessage,
})
  .make({
    init: () => ({ sending: false }),
    update: {
      Edited: ($, { value }) =>
        $.run(
          Remember.make({ group: $.props.group, text: value, picked: $.props.picked }),
        ),
      Chose: ($, { picked }) =>
        $.run(Remember.make({ group: $.props.group, text: null, picked })),
      Sent: ($, { text }) =>
        $.evolve({ sending: true }).run(
          Submit.make({ addition: $.props, text }).pipe(
            Command.map(() => AdditionMessage.Settled()),
          ),
        ),
      Settled: ($) => $.evolve({ sending: false }),
    },
    onPropsChange: (props, previous) =>
      props.chose !== null && props.chose.join(" ") !== previous.chose?.join(" ")
        ? AdditionMessage.Chose({ picked: props.chose })
        : undefined,
    view: (h, model) => {
      const { group, canChoose } = h.props;
      const kept = draft(group, "add");
      return CommentField(h, {
        key: "field",
        props: {
          draft: kept.context,
          initialValue: kept.read()?.text ?? "",
          name: "option",
          label: ANOTHER,
          hint: "Add another option…",
          sends: "add and select option",
          action: "add",
          sendClass: "lf-option-add",
          refusesMedia: "Images can be added to comments, not options",
          busy: !canChoose || model.sending,
          sendable: "words",
          // An option's title is one line, so Return adds it from a phone's keyboard too.
          oneLine: true,
        },
        onEmit: {
          Edited: ({ value }) => AdditionMessage.Edited({ value }),
          RequestedSend: ({ text }) => AdditionMessage.Sent({ text }),
          PressedKey: () => undefined,
          PressedRest: () => undefined,
          PressedWords: () => undefined,
          Heard: () => undefined,
          PressedLeave: () => undefined,
        },
      });
    },
  })
  .pipe(Component.provide(submitLayer));

/** Inline Markdown for one user-added option's words. */
export const addedWordsHtml = (text: string): string =>
  renderInlineMarkdown(text, pageLinks);
