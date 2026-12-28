/* Compiled from digits.ts by build/typescript.mjs; edit that file. */ /* The digits that answer a widget's question.

   A widget's answers are the rows of its keys it marks `answer` (effect-widget.ts,
   `withKeys`). Each has a digit, 1–9 in the widget's order, which gives it wherever the
   user is in the question: in the widget, or at anything that stands for the question
   (state/work/source.ts, `questionScope`), as the group round it does while they read its
   evidence. An answer keeps its digit as a revision adds or drops others, and one that
   arrives takes the first digit no answer standing has. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { KeyRow } from "../../dom/keyboard/key-reading.js";
import { KeyScopeHere } from "../../dom/keyboard/key-scopes.js";

const Answers = Schema.Array(KeyRow);

// The commands in the order their digits count: those of `held` that stand keep theirs,
// and each that came since takes the place of one that has gone, or else the next.
const numbered = (answers                     , held                   ) => {
  const commands = answers.map(({ command }) => command);
  const arrived = commands.filter((command) => !held.includes(command));
  const kept = held.map((command) =>
    commands.includes(command) ? command : (arrived.shift() ?? command),
  );
  return [...kept, ...arrived];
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
  model: Schema.Struct({ digits: Schema.Array(Schema.String) }),
  message: DigitsMessage,
  events: DigitsEvents,
}).make({
  init: ($) => ({ digits: numbered($.props.answers, []) }),
  onPropsChange: () => DigitsMessage.Changed(),
  update: {
    Changed: ($) => $.set({ digits: numbered($.props.answers, $.model.digits) }),
    Keyed: ($, pressed) => $.emit(DigitsEvents.Pressed(pressed)),
  },
  view: (h, { digits }) => {
    const { question, of, title, answers } = h.props;
    const rows = answers.map((answer) => {
      const digit = digits.indexOf(answer.command) + 1;
      return { ...answer, keys: digit <= 9 ? [String(digit)] : [] };
    });
    return KeyScopeHere(h, {
      props: { scope: { scope: question, of, title, stands: "around", rows } },
      onEmit: { Pressed: DigitsMessage.Keyed },
    });
  },
});
