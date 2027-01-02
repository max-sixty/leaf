/* The digits that answer a widget's question.

   A widget's answers are the rows of its keys it marks `answer` (`/runtime/leaf.js`,
   `withKeys`). Each has a digit (lib/keys.ts, `answerDigits`), which gives it wherever the
   user is in the question: in the widget, or at anything that stands for the question
   (state/work/source.ts, `questionScope`), as the group round it does while they read its
   evidence. An answer keeps its digit as a revision adds or drops others.

   A digit whose answer the user can't see whole, or as much of as the window has room
   for, brings it into view and gives nothing. The next press, made with the answer in
   front of them, gives it. What shows the answer is the element that names its command
   (`data-lf-command`), or the widget where none does. An answer that takes the user
   somewhere (`travels`), as to a field, shows itself. */
import {
  Command,
  Component,
  Effect,
  Html,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { focusDestination } from "../dom/focus.js";
import { placeBox } from "../dom/geometry.js";
import { KeyRow } from "../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { queryAllUnder } from "../dom/shadow.js";
import { inputCount } from "../dom/user-inputs.js";
import { objectRef } from "../lib/effect-helpers.js";
import { answerDigits } from "../lib/keys.js";
import { hasArea } from "../lib/rect.js";
import {
  alreadyShown,
  landsStill,
  scrollIntoView,
} from "../readings/landing-scroll.js";
import { drawnWidget } from "../readings/references.js";
import { focusInSight } from "../readings/user-place.js";
import type { WidgetIdentity } from "../state/widget-output.js";
import { Notifications } from "../transport/notifications.js";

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

/** How the user sees the answers of one widget. */
type AnswerSight = Readonly<{
  /** Whether the page could show more of the answer `command` gives. */
  hides: (command: string) => boolean;
  /** Brings that answer into view, and says that it isn't given yet. */
  show: (command: string, title: string) => void;
}>;
const AnswerSightRef = objectRef<AnswerSight>();

/** The sight of the answers of the widget that asks, in its own drawing. */
export class WatchAnswers extends Command.Service<WatchAnswers>()("leaf/WatchAnswers", {
  success: AnswerSightRef,
}) {}

/** `WatchAnswers` for the widget `identity` names. */
export const watchAnswersLayer = (identity: WidgetIdentity) =>
  WatchAnswers.toLayer(
    Effect.gen(function* () {
      const notifications = yield* Notifications;
      const shownBy = (command: string) => {
        const widget = drawnWidget(identity);
        if (!widget) return null;
        const named = `[data-lf-command="${CSS.escape(command)}"]`;
        const answer = [...queryAllUnder(widget, named), widget].find((element) =>
          hasArea(placeBox(element)),
        );
        return answer ? { widget, answer } : null;
      };
      const sight: AnswerSight = {
        hides: (command) => {
          const at = shownBy(command);
          return (
            at !== null && !alreadyShown(at.answer) && !landsStill(at.answer, "nearest")
          );
        },
        show: (command, title) => {
          const at = shownBy(command);
          if (!at) return;
          const { widget, answer } = at;
          scrollIntoView(answer, { block: "nearest", including: widget });
          // The keys follow the user to what they can see.
          if (!focusInSight()) focusDestination(widget, "move");
          // The control that gives an answer leads what shows it.
          const [control] = queryAllUnder(answer, "[aria-checked], [aria-pressed]");
          const chosen = control?.matches("[aria-checked=true], [aria-pressed=true]");
          const inputs = inputCount();
          notifications.notice(`${chosen ? "Chosen" : "Not chosen yet"}: ${title}`, {
            stands: (get) => inputCount(get) === inputs,
          });
        },
      };
      return () => Effect.succeed(sight);
    }),
  );

const Show = Command.make(
  "AnswerDigits.show",
  { args: { sight: AnswerSightRef, command: Schema.String, title: Schema.String } },
  ({ sight, command, title }) =>
    Effect.sync(() => {
      sight.show(command, title);
      return Component.noop;
    }),
);

const Pressed = { command: Schema.String, binding: Schema.NullOr(Schema.String) };
const DigitsMessage = UiSchema.TaggedEnum({
  Watched: { sight: AnswerSightRef },
  Changed: {},
  // Whether the page hid some of the answer as the user pressed. It is read then, so the
  // widget hears an answer in the task of its press.
  Keyed: { ...Pressed, hidden: Schema.Boolean },
});
const DigitsEvents = UiSchema.TaggedEnum({ Pressed });

/** Gives the answers of `question`, as the drawing named `of` draws them, their digits for
 *  as long as the view draws it, and tells the view each press that gives one. It draws
 *  nothing. */
export const AnswerDigits = Html.component({
  name: "AnswerDigits",
  props: Schema.Struct({
    question: Schema.String,
    of: Schema.String,
    title: Schema.NullOr(Schema.String),
    answers: Answers,
  }),
  model: Schema.Struct({ digits: Digits, sight: Schema.NullOr(AnswerSightRef) }),
  message: DigitsMessage,
  events: DigitsEvents,
}).make({
  init: ($) =>
    $.set({ digits: numbered($.props.answers, {}), sight: null }).run(
      WatchAnswers.make().pipe(
        Command.map((sight) => DigitsMessage.Watched({ sight })),
      ),
    ),
  onPropsChange: () => DigitsMessage.Changed(),
  update: {
    Watched: ($, { sight }) => $.evolve({ sight }),
    Changed: ($) => $.evolve({ digits: numbered($.props.answers, $.model.digits) }),
    Keyed: ($, { command, binding, hidden }) => {
      const { sight } = $.model;
      const answer = $.props.answers.find((each) => each.command === command);
      return hidden && sight && answer && !answer.travels
        ? $.run(Show.make({ sight, command, title: answer.title }))
        : $.emit(DigitsEvents.Pressed({ command, binding }));
    },
  },
  view: (h, { digits, sight }) => {
    const { question, of, title, answers } = h.props;
    const rows = answers.map((answer) => {
      const digit = digits[answer.command];
      return { ...answer, keys: digit === undefined ? [] : [digit] };
    });
    return KeyScopeRows(h, {
      props: {
        scope: { scope: question, of, title, stands: "around", rows },
      },
      // A command picked by its name, with no key, is given wherever it stands.
      onEmit: {
        Pressed: ({ command, binding }) =>
          DigitsMessage.Keyed({
            command,
            binding,
            hidden: binding !== null && (sight?.hides(command) ?? false),
          }),
      },
    });
  },
});
