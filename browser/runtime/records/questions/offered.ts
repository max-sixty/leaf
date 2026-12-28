/* A question's answers as the widget asking it offers them, for a surface that answers it
   away from the widget, as Questions does (`choicesOf`), and a press of one from there.

   A widget's answers are the rows of its keys it marks `answer` (effect-widget.ts,
   `withKeys`), which it knows from the same Model that draws their controls. Each drawing
   of the question, on the page or in a thread's message, offers them with `OfferAnswers`
   under the question's name (state/work/source.ts, `questionScope`) for as long as
   it draws them, whether or not the user is in the question, and a surface away from the
   widget reads the first drawing's offer.

   A press there names the drawing (`of`) and the answer, and only that drawing hears it,
   so a key pressed or an answer given anywhere else wakes no question. The drawing sends
   the message the answer's control sends on a click, so the answer is the widget's,
   recorded as a press there would be.

   Each answer has a digit, 1–9 in the widget's order, which gives it wherever the user is
   in the question. It keeps that digit as a revision adds or drops others, and one that
   arrives takes the first digit no answer standing has. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Queue,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { createStateAtom, type AtomRead } from "../../base/state-atom.js";
import { InlineSchema, inlineText } from "../../lib/inline.js";
import { questionScope } from "../../state/work/source.js";
import { KeyScopeRows, SayRan } from "../../dom/keyboard/key-scopes.js";
import type { Question, Task } from "../../state/semantic-application.js";

/** One answer as the widget offers it now: the press that gives it (`command`), its words,
 *  whether it can be given now, and whether the page advises it, the user has given it, and
 *  it commits the answer the user has composed, as a group's Done does. */
const OfferedAnswer = Schema.Struct({
  command: Schema.String,
  title: InlineSchema,
  description: Schema.optional(InlineSchema),
  available: Schema.Boolean,
  recommended: Schema.Boolean,
  chosen: Schema.Boolean,
  commits: Schema.Boolean,
});

/** The answers one drawing of a question (`of`) offers now, each one a press gives, and
 *  the heading `?` lists them under. */
const Offer = Schema.Struct({
  question: Schema.String,
  of: Schema.String,
  title: Schema.NullOr(Schema.String),
  answers: Schema.Array(OfferedAnswer),
});
type Offer = typeof Offer.Type;
const rowOf = (
  { command, title, description, available }: typeof OfferedAnswer.Type,
  keys: readonly string[],
) => ({
  command,
  title: inlineText(title),
  ...(description && { description: inlineText(description) }),
  keys,
  does: available ? ("runs" as const) : ("unavailable" as const),
});

// The commands in the order their digits count: those of `held` that stand keep theirs,
// and each that came since takes the place of one that has gone, or else the next.
const numbered = ({ answers }: Offer, held: readonly string[]) => {
  const commands = answers.map(({ command }) => command);
  const arrived = commands.filter((command) => !held.includes(command));
  const kept = held.map((command) =>
    commands.includes(command) ? command : (arrived.shift() ?? command),
  );
  return [...kept, ...arrived];
};

/** Which answer of which drawing a press gives. */
type AnswerAddress = { question: string; of: string; command: string };

// What each drawing of a question offers, in the order the drawings began to.
const offers = Atom.family((_question: string) =>
  Atom.make<readonly Offer[]>([]).pipe(Atom.keepAlive),
);
/** What each drawing of the question named `question` offers now. */
export const offered = (get: AtomRead, question: string) => get(offers(question));
const withdrawn = (held: readonly Offer[], of: string) =>
  held.filter((offer) => offer.of !== of);

// A drawing whose offer changes keeps its place, so the first drawing stays first. Its
// subscription alone puts the offer up and takes it back (`OfferAnswers`), so a change
// before the offer stands, or after it is taken back, changes nothing.
const Reoffered = Command.make(
  "Answers.reoffer",
  { args: { offer: Offer } },
  ({ offer }) =>
    Effect.sync(() => {
      const { registry } = documentRuntime;
      const at = offers(offer.question);
      const held = registry.get(at);
      if (held.some(({ of }) => of === offer.of))
        registry.set(
          at,
          held.map((standing) => (standing.of === offer.of ? offer : standing)),
        );
      return Component.noop;
    }),
);

// The last answer pressed from away from its widget, and for each question the press of
// one of its own answers, so a press wakes the drawings of that question alone.
const pressed = createStateAtom<(AnswerAddress & { count: number }) | null>(null);
const pressedIn = Atom.family((question: string) =>
  Atom.make((get) => {
    const press = get(pressed.atom);
    return press?.question === question ? press : null;
  }),
);
const AnswerPresses = UiAtom.family(pressedIn, { name: "AnswerPresses" });

/** Give the answer at `to` as its widget would for a click on its control. */
export const pressAnswer = (to: AnswerAddress) =>
  void pressed.set({ ...to, count: (pressed.peek()?.count ?? 0) + 1 });

const OfferMessage = UiSchema.TaggedEnum({
  Changed: {},
  Heard: { command: Schema.String, of: Schema.String },
  Keyed: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
});
const OfferEvents = UiSchema.TaggedEnum({
  /** The user gave the answer `command`, by its digit or from away from the widget. */
  Pressed: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
});

/** Offers `offer` and its digits for as long as the view draws it, and tells the view each
 *  press of one of its answers. It draws nothing. */
export const OfferAnswers = Html.component({
  name: "OfferAnswers",
  props: Schema.Struct({ offer: Offer }),
  model: Schema.Struct({ digits: Schema.Array(Schema.String) }),
  message: OfferMessage,
  events: OfferEvents,
  reads: {
    pressed: {
      provider: AnswerPresses,
      select: (_model, { offer }) => offer.question,
      onChange: (press) =>
        press
          ? OfferMessage.Heard({ command: press.command, of: press.of })
          : undefined,
    },
  },
}).make({
  init: ($) => ({ digits: numbered($.props.offer, []) }),
  onPropsChange: () => OfferMessage.Changed(),
  update: {
    Changed: ($) =>
      $.evolve({ digits: numbered($.props.offer, $.model.digits) }).run(
        Reoffered.make({ offer: $.props.offer }),
      ),
    Keyed: ($, pressed) => $.emit(OfferEvents.Pressed(pressed)),
    // The drawing named gives the answer, and says it ran as a key's answer does
    // (dom/keyboard/key-scopes.ts, `SayRan`).
    Heard: ($, { command, of }) => {
      const answer =
        of === $.props.offer.of
          ? $.props.offer.answers.find(
              (each) => each.command === command && each.available,
            )
          : undefined;
      return answer
        ? $.emit(OfferEvents.Pressed({ command, binding: null })).run(
            SayRan.make({ row: rowOf(answer, []), binding: null }),
          )
        : $.model;
    },
  },
  // The offer stands for the subscription's life, put up and taken back in its one scope,
  // so a drawing that goes, or moves to another question, takes it back. A drawing that
  // goes before its subscription starts, as a loading view's does when the widget's code
  // arrives in the same task, never puts it up. The subscription starts a task after it
  // is declared, so it puts up the offer it was declared with and asks for the drawing's
  // offer as it stands (`Changed`), which carries each later one too.
  subscriptions: ({ props: { offer } }) => [
    Subscription.make("offered", [offer.question, offer.of], () =>
      Stream.callback<typeof OfferMessage.Type>((queue) => {
        const { registry } = documentRuntime;
        const at = offers(offer.question);
        return Effect.acquireRelease(
          Effect.sync(() => {
            registry.set(at, [...registry.get(at), offer]);
            Queue.offerUnsafe(queue, OfferMessage.Changed());
          }),
          () =>
            Effect.sync(() => registry.set(at, withdrawn(registry.get(at), offer.of))),
        );
      }),
    ),
  ],
  view: (h, { digits }) => {
    const { question, of, title, answers } = h.props.offer;
    const rows = answers.map((answer) => {
      const digit = digits.indexOf(answer.command) + 1;
      return rowOf(answer, digit <= 9 ? [String(digit)] : []);
    });
    return KeyScopeRows(h, {
      props: { scope: { scope: question, of, title, stands: "around", rows } },
      onEmit: { Pressed: OfferMessage.Keyed },
    });
  },
});

/** The answers a question's question offers, for a surface that answers it away from
 *  where it stands, as the floating panel's tabbed view does: each answer a drawing of the
 *  asking widget offers that can be given now, with its words, whether the page advises
 *  it, whether the user has given it, whether it commits the answer, and where its press
 *  goes (`pressAnswer`). Null while no drawing offers them, as in a thread turn not yet
 *  drawn; the caller then offers the arrival instead. */
export function choicesOf(get: AtomRead, item: Question | Task) {
  const [offer] = offered(get, questionScope(item.id));
  if (!offer) return null;
  return offer.answers
    .filter(({ available }) => available)
    .map((answer) =>
      Object.freeze({
        key: `${answer.commits ? "commit" : "answer"}:${answer.command}`,
        id: answer.command,
        label: answer.title,
        description: answer.description ?? "",
        recommended: answer.recommended,
        commits: answer.commits,
        chosen: answer.chosen,
        to: { question: offer.question, of: offer.of, command: answer.command },
      }),
    );
}
