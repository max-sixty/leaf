/* The digits that answer a widget's question.

   A widget's answers are the rows of its keys it marks `answer` (`/runtime/leaf.js`,
   `withKeys`). Each has a digit (lib/keys.ts, `answerDigits`), which gives it wherever the
   user is in the question: in the widget, or at anything that stands for the question
   (state/work/source.ts, `questionScope`), as the group round it does while they read its
   evidence.

   The digits are those the answers have as they now stand, whatever they were before a
   revision, so they read the same down the page, in another window and after a reload.
   For a moment after a revision moves them (`MOMENT`), a press gives the answer its digit
   stood beside before, since the user pressed what they had seen. */
import { Command, Effect, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { KeyRow } from "../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { answerDigits } from "../lib/keys.js";
import { questionScope } from "../state/work/source.js";

const Answers = Schema.Array(
  Schema.Struct({ ...KeyRow.fields, aside: Schema.optional(Schema.Boolean) }),
);

const Digits = Schema.Record(Schema.String, Schema.String);

// The digit of each command that has one.
const numbered = (answers: typeof Answers.Type): typeof Digits.Type => {
  const digits = answerDigits(answers);
  return Object.fromEntries(
    answers.flatMap(({ command }, at) => {
      const digit = digits[at];
      return digit === undefined ? [] : [[command, digit]];
    }),
  );
};
const answerAt = (digits: typeof Digits.Type, digit: string) =>
  Object.keys(digits).find((command) => digits[command] === digit);

const Pressed = { command: Schema.String, binding: Schema.NullOr(Schema.String) };
const DigitsMessage = UiSchema.TaggedEnum({
  Changed: {},
  Settled: {},
  Keyed: Pressed,
});
const DigitsEvents = UiSchema.TaggedEnum({ Pressed });

// How long a press can still be for the digits a revision has just moved: longer than it
// takes to see that they moved and hold back, and shorter than it takes to read the new
// ones and choose.
const MOMENT = 600;
const Settle = Command.make(
  "AnswerDigits.settle",
  { args: {}, mode: "switch" },
  () => Effect.as(Effect.sleep(MOMENT), DigitsMessage.Settled()),
);

/** Gives the answers of the widget `id`, as the drawing named `of` draws them, their
 *  digits for as long as the view draws it, and tells the view each press that gives one.
 *  It draws nothing. */
export const AnswerDigits = Html.component({
  name: "AnswerDigits",
  props: Schema.Struct({
    id: Schema.String,
    of: Schema.String,
    title: Schema.NullOr(Schema.String),
    answers: Answers,
  }),
  // The digits, and while a moment stands, those before it. The moment after the user gives
  // an answer holds none, so the answers that one brings have their own digits at once, as
  // the Undo of a decided suggestion does.
  model: Schema.Struct({ digits: Digits, before: Schema.NullOr(Digits) }),
  message: DigitsMessage,
  events: DigitsEvents,
}).make({
  init: ($) => ({ digits: numbered($.props.answers), before: null }),
  onPropsChange: () => DigitsMessage.Changed(),
  update: {
    Changed: ($) => {
      const { digits: last, before } = $.model;
      const digits = numbered($.props.answers);
      const moved = Object.entries(last).some(
        ([command, digit]) => answerAt(digits, digit) !== command,
      );
      return moved
        ? $.set({ digits, before: before ?? last }).run(Settle.make())
        : $.evolve({ digits });
    },
    Settled: ($) => $.evolve({ before: null }),
    Keyed: ($, { command: now, binding }) => {
      const { before } = $.model;
      // A command picked by its name has no digit to have moved.
      if (binding === null) return $.emit(DigitsEvents.Pressed({ command: now, binding }));
      const command = (before && answerAt(before, binding)) ?? now;
      const answer = $.props.answers.find((each) => each.command === command);
      if (answer?.does !== "runs") return $.model;
      const given = $.emit(DigitsEvents.Pressed({ command, binding }));
      return before ? given : given.evolve({ before: {} }).run(Settle.make());
    },
  },
  view: (h, { digits }) => {
    const { id, of, title, answers } = h.props;
    const rows = answers.map(({ aside: _, ...answer }) => {
      const digit = digits[answer.command];
      return { ...answer, keys: digit === undefined ? [] : [digit] };
    });
    return KeyScopeRows(h, {
      props: {
        scope: {
          scope: questionScope(`widget:${id}`),
          of,
          title,
          stands: "around",
          rows,
        },
      },
      onEmit: { Pressed: DigitsMessage.Keyed },
    });
  },
});
