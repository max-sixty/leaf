/* The digits that answer a widget's question.

   A widget's answers are the rows of its keys it marks `answer` (`/runtime/leaf.js`,
   `withKeys`). Each has a digit (lib/keys.ts, `answerDigits`), which gives it wherever the
   user is in the question: in the widget, or at anything that stands for the question
   (state/work/source.ts, `questionScope`), as the group round it does while they read its
   evidence. An answer keeps its digit as a revision adds or drops others.

   So a digit can give an answer that stands outside the window, and the control it
   pressed comes into view with it, as the control an arrow key reaches does. The badge or
   the control that names the command says which that is (`/runtime/leaf.js`,
   `WidgetKeys`). One the user already sees moves nothing. */
import {
  Effect,
  Html,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect.js";
import { pressAt } from "../../dom/focus-box.js";
import { KeyRow } from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows, onCommand } from "../../dom/keyboard/key-scopes.js";
import { answerDigits } from "../../lib/keys.js";
import { scrollIntoView } from "../../readings/landing-scroll.js";
import { elementById } from "../../readings/passages.js";

const Answers = Schema.Array(KeyRow);

const Digits = Schema.Record(Schema.String, Schema.String);

// The digit of each command that has one, those in `held` keeping theirs.
const numbered = (answers: typeof Answers.Type, held: typeof Digits.Type) => {
  const digits = answerDigits(
    answers.map(({ command, title, keys }) => {
      const kept = held[command];
      return { title, keys: kept === undefined ? keys : [...keys, kept] };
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

// Brings into view what the digit of each command pressed in `question` presses in
// `widget`, where it names it, as the drawing named `of` draws it. The widget hears the
// press after, so the move of focus or the scroll its answer makes, as to a deck's next
// card, stands.
const showAnswers = (question: string, widget: string, of: string) =>
  Subscription.make("show-answers", [question, widget, of], () =>
    onCommand(question, (to) => {
      if (to.of !== of) return;
      const named = CSS.escape(to.command);
      const key = elementById(widget)?.querySelector(
        `[data-lf-key-for="${named}"], [data-lf-command="${named}"]`,
      );
      scrollIntoView(key && pressAt(key)?.box, { block: "nearest" });
    }).pipe(
      Effect.andThen(Effect.never),
      Effect.scoped,
      Stream.fromEffect,
      Stream.drain,
    ),
  );

/** Gives the answers of `question`, which `widget` asks, as the drawing named `of` draws
 *  them, their digits for as long as the view draws it, and tells the view each press of
 *  one. It draws nothing. */
export const AnswerDigits = Html.component({
  name: "AnswerDigits",
  props: Schema.Struct({
    question: Schema.String,
    widget: Schema.String,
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
  subscriptions: ({ props: { question, widget, of } }) => [
    showAnswers(question, widget, of),
  ],
  view: (h, digits) => {
    const { question, of, title, answers } = h.props;
    const rows = answers.map((answer) => {
      const digit = digits[answer.command];
      return { ...answer, keys: digit === undefined ? [] : [digit], travels: true };
    });
    return KeyScopeRows(h, {
      props: { scope: { scope: question, of, title, stands: "around", rows } },
      onEmit: { Pressed: DigitsMessage.Keyed },
    });
  },
});
