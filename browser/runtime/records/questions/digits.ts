/* The digits that answer a widget's question.

   A widget's answers are the rows of its keys it marks `answer` (`/runtime/leaf.js`,
   `withKeys`). Each has a digit, which gives it wherever the user is in the question: in
   the widget, or at anything that stands for the question (state/work/source.ts,
   `questionScope`), as the group round it does while they read its evidence.

   An answer that is a digit already, by a key of its own or by its name, has that one, so
   pressing 3 never gives an answer other than the one the page calls 3. The others take
   1–9 in the widget's order, from those left. An answer keeps its digit as a revision adds
   or drops others, and one that arrives takes the first digit no answer standing has. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { KeyRow } from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";

const Answers = Schema.Array(KeyRow);

const Digits = Schema.Record(Schema.String, Schema.String);
const COUNTED = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
const isDigit = (key: string) => /^[0-9]$/u.test(key);

// The digit of each command that has one: its own, or the one it `held`, or the next.
const numbered = (answers: typeof Answers.Type, held: typeof Digits.Type) => {
  const digits = new Map<string, string>();
  const give = (command: string, digit: string | undefined) => {
    if (digit === undefined || digits.has(command)) return;
    if (![...digits.values()].includes(digit)) digits.set(command, digit);
  };
  for (const { command, keys, title } of answers)
    give(command, [...keys, title.trim()].find(isDigit));
  for (const { command } of answers) give(command, held[command]);
  for (const { command } of answers)
    give(
      command,
      COUNTED.find((digit) => ![...digits.values()].includes(digit)),
    );
  return Object.fromEntries(digits);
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
    const rows = answers.map((answer) => {
      const digit = digits[answer.command];
      return { ...answer, keys: digit === undefined ? [] : [digit] };
    });
    return KeyScopeRows(h, {
      props: { scope: { scope: question, of, title, stands: "around", rows } },
      onEmit: { Pressed: DigitsMessage.Keyed },
    });
  },
});
