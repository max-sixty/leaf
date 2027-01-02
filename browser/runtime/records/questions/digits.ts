/* The digits that answer a widget's question.

   A widget's answers are the rows of its keys it marks `answer` (`/runtime/leaf.js`,
   `withKeys`). Each has a digit (lib/keys.ts, `answerDigits`), which gives it wherever the
   user is in the question: in the widget, or at anything that stands for the question
   (state/work/source.ts, `questionScope`), as the group round it does while they read its
   evidence. An answer keeps its digit as a revision adds or drops others. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { KeyRow } from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { answerDigits } from "../../lib/keys.js";

const Answers = Schema.Array(
  Schema.Struct({ ...KeyRow.fields, aside: Schema.optional(Schema.Boolean) }),
);

const Digits = Schema.Record(Schema.String, Schema.String);

// The digit of each command that has one, those in `held` keeping theirs.
const numbered = (answers: typeof Answers.Type, held: typeof Digits.Type) => {
  const digits = answerDigits(
    answers.map(({ command, title, keys, aside }) => {
      const kept = held[command];
      return { title, aside, keys: kept === undefined ? keys : [...keys, kept] };
    }),
  );
  return Object.fromEntries(
    answers.flatMap(({ command }, at) => {
      const digit = digits[at];
      return digit === undefined ? [] : [[command, digit]];
    }),
  );
};

const Pressed = { command: Schema.String, binding: Schema.NullOr(Schema.String) };
const DigitsMessage = UiSchema.TaggedEnum({ Changed: {}, Keyed: Pressed });
const DigitsEvents = UiSchema.TaggedEnum({ Pressed });

/** Gives the answers of `question`, as the drawing named `of` draws them, their digits for
 *  as long as the view draws it, and tells the view each press of one. It draws nothing. */
export const AnswerDigits = Html.component({
  name: "AnswerDigits",
  props: Schema.Struct({
    question: Schema.String,
    of: Schema.String,
    title: Schema.NullOr(Schema.String),
    answers: Answers,
  }),
  model: Digits,
  message: DigitsMessage,
  events: DigitsEvents,
}).make({
  init: ($) => numbered($.props.answers, {}),
  onPropsChange: () => DigitsMessage.Changed(),
  update: {
    Changed: ($) => $.set(numbered($.props.answers, $.model)),
    Keyed: ($, pressed) => $.emit(DigitsEvents.Pressed(pressed)),
  },
  view: (h, digits) => {
    const { question, of, title, answers } = h.props;
    const rows = answers.map(({ aside: _, ...answer }) => {
      const digit = digits[answer.command];
      return { ...answer, keys: digit === undefined ? [] : [digit] };
    });
    return KeyScopeRows(h, {
      props: { scope: { scope: question, of, title, stands: "around", rows } },
      onEmit: { Pressed: DigitsMessage.Keyed },
    });
  },
});
