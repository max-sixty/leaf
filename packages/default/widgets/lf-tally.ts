/* lf-tally: how many of a region's questions, or the page's, are still open, whose turn
 * each is, and the way to the next one waiting on the user.
 *
 * The region is the element `for` names, and which questions it holds is
 * `readWork(get, region)`, the rule a side list's rows read too, so the total
 * counts the questions whose marks the queue shows. With no `for` it counts every
 * question on the page (`readWork(get)`), those in threads included, as the floating
 * panel's badge does. A question stays open until the
 * page adopts the reading that admits its answer, never on a guess. The count splits the
 * open ones by the server's next actor, in the words `tally` and `tallyWords`
 * (runtime/lib/tally.js) give, which say why they split as they do. Until
 * the page's first reading is in, the tally says nothing rather than a count of an
 * inventory it has not seen.
 *
 * With `next`, a Next question control steps to the next question waiting on the user
 * among those it counts (`Navigate`, `/runtime/leaf.js`), from where the user is, so a
 * press keeps them there rather than taking focus onto the control, as the floating
 * panel's Next question does. It is a native button: Tab and Enter reach it, and a finger
 * taps it. Pressed by keyboard, focus is on the control, so the walk counts from the
 * question the user last went to there, else the first in sight, else the start
 * (panel/question-walk.js says how). Once nothing it counts waits on the user, the button
 * hides so a finished tally leaves only the count chip.
 *
 * An Effect UI component (`/runtime/leaf.js`) draws the server's reading from props, in
 * the same nodes of its own `<lf-tally>` each time. Next question stands before the count,
 * so a count whose words widen or narrow leaves it under the pointer while the tally's
 * own start holds still; a row that rewraps as the count widens moves the whole tally.
 * The chip sizes to its words. */
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import {
  readWork,
  sourceById,
  AgentName,
  type WidgetComponent,
  renderHost,
  Navigate,
  type SourceElement,
  widgetProps,
} from "/runtime/leaf.js";
import { tally, tallyWords } from "/runtime/lib/tally.js";
import { buttonView } from "/runtime/lib/controls.js";
import { keepsFocus } from "/runtime/lib/effect-helpers.js";

export type TallyReadingValue = Readonly<{
  ready: boolean;
  words: string;
  awaitingUser: number;
  awaitingAgent: number;
}>;

/** Whether a record of the page's own reading, which holds the agent's tasks too, is a
 *  question, in a widget or in words, that wasn't withdrawn. */
const asked = ({ source, outcome }: ReturnType<typeof readWork>["all"][number]) =>
  (source.kind === "widget" || source.kind === "message") && outcome !== "dropped";

/** The region a tally counts: the id its `for` names, in its scope; none for the page. */
type TallyKey = Readonly<{ address: string; scope: string }>;

export const TallyReading = UiAtom.family(
  Atom.family(({ address, scope }: TallyKey) =>
    Atom.make((get): TallyReadingValue => {
      // Read page questions even before a named region exists so the reading that
      // brings the region redraws the tally.
      const page = readWork(get);
      const target = address
        ? (sourceById(get, address, scope || undefined) as SourceElement | undefined)
        : undefined;
      const ready = page.phase === "ready" && (!address || Boolean(target));
      const regional = ready && target ? readWork(get, target) : null;
      const count = address
        ? tally(regional?.all ?? [], regional?.user ?? [])
        : tally(
            page.all.filter(asked),
            page.work.questions.flatMap((row) => row[0] ?? []),
          );
      return {
        ready,
        words: tallyWords(count, get(AgentName.atom)),
        awaitingUser: count.awaitingUser,
        awaitingAgent: count.awaitingAgent,
      };
    }),
  ),
  { name: "Tally.reading" },
);

const TallyProps = Schema.Struct({
  ...widgetProps,
});
const TallyMessage = UiSchema.TaggedEnum({ ClickedNext: {} });

export const Tally = Html.component({
  name: "Tally",
  props: TallyProps,
  model: Schema.Null,
  message: TallyMessage,
  reads: {
    reading: {
      provider: TallyReading,
      select: (_model, props): TallyKey => ({
        address: props.attrs.for ?? "",
        scope: props.scope ?? "",
      }),
    },
  },
}).make({
  init: () => null,
  update: {
    ClickedNext: ($) => {
      if (!$.reads.reading.ready) return $;
      const region = $.props.attrs.for || null;
      return $.run(Navigate.make({ to: { nextQuestionIn: region } }));
    },
  },
  view: (h) => {
    const next = Object.hasOwn(h.props.attrs, "next");
    const { ready, words, awaitingUser, awaitingAgent } = h.reads.reading;
    const tone = awaitingUser ? "ok" : awaitingAgent ? "accent" : undefined;
    return renderHost(h, (root) =>
      root.children(
        ready
          ? [
              next && awaitingUser > 0
                ? buttonView(
                    h,
                    "inline",
                    "lf-tally-next",
                    undefined,
                    { key: "lf-tally-next" },
                    (press) =>
                      press
                        .attr("data-lf-control", "")
                        .attr("data-lf-tone", "user")
                        .on("mousedown", () => undefined, keepsFocus)
                        .on("click", TallyMessage.ClickedNext())
                        .children("Next question"),
                  )
                : null,
              h.span
                .class("lf-tally-count lf-tag")
                .attr("data-lf-gen", "1")
                .attr("data-lf-tone", tone)
                .children(words),
            ]
          : null,
      ),
    );
  },
});

export default Tally satisfies WidgetComponent;
