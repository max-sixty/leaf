/* lf-tally: how many of a region's obligations are still open, whose turn each is, and the
 * way to the next one waiting on the user.
 *
 * The region is the element `for` names, and which obligations it holds is
 * `readObligations(get, region)`, the rule a side list's rows read too, so the total
 * counts the obligations whose marks the queue shows. An obligation stays open until the
 * page adopts the reading that admits its answer, never on a guess. The count splits the
 * open ones by the server's next actor, in the words `tally` and `tallyWords`
 * (runtime/lib/obligation-tally.js) give, which say why they split as they do. Until
 * the page's first reading is in, the tally says nothing rather than a count of an
 * inventory it has not seen.
 *
 * With `next`, a Next On Me control steps to the next obligation waiting on the user inside
 * the region `for` names (`Navigate`, effect-widget.js), from where the user is, so a press keeps
 * them there rather than taking focus onto the control, as the On
 * panel's Next On Me does. It is a native button: Tab and Enter reach it, and a
 * finger taps it. Pressed by keyboard, focus is on the control outside the region, so
 * the walk counts from the obligation the user last went to there, else the first in sight,
 * else the region's start (panel/queue-walk.js says how). Once nothing in the region waits
 * on the user, the button hides so a finished tally leaves only the count chip.
 *
 * An Effect UI component (runtime/effect-widget.js) draws the server's reading from props, in
 * the same nodes of its own `<lf-tally>` each time. Next On Me stands before the count,
 * so a count whose words widen or narrow leaves it under the pointer while the tally's
 * own start holds still; a row that rewraps as the count widens moves the whole tally.
 * The chip sizes to its words. */
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import { agentName, readObligations, sourceById } from "/runtime/widget-api.js";
import {
  defineWidget,
  drawRoot,
  Navigate,
  type SourceElement,
  widgetProps,
} from "/runtime/effect-widget.js";
import { tally, tallyWords } from "/runtime/lib/obligation-tally.js";
import { actionPress } from "/runtime/lib/controls.js";

export type TallyReadingValue = Readonly<{
  region: string | null;
  ready: boolean;
  words: string;
  onUser: number;
  onAgent: number;
}>;

/** The region a tally counts: the id its `for` names, in its scope; none for the page. */
type TallyKey = Readonly<{ address: string; scope: string }>;

export const TallyReading = UiAtom.family(
  Atom.family(({ address, scope }: TallyKey) =>
    Atom.make((get): TallyReadingValue => {
      // Read page obligations even before a named region exists so the reading that
      // brings the region redraws the tally.
      const page = readObligations(get);
      const target = address
        ? (sourceById(get, address, scope || undefined) as SourceElement | undefined)
        : undefined;
      const ready = page.phase === "ready" && (!address || Boolean(target));
      const regional = ready ? (target ? readObligations(get, target) : page) : null;
      const count = tally(regional?.all ?? [], regional?.user ?? []);
      return {
        region: target ? address : null,
        ready,
        words: tallyWords(count, agentName(get)),
        onUser: count.onUser,
        onAgent: count.onAgent,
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
  model: Schema.Struct({}),
  message: TallyMessage,
  reads: {
    reading: {
      provider: TallyReading,
      select: (_model, props): TallyKey => ({
        address: props.attrs?.for ?? "",
        scope: props.scope ?? "",
      }),
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedNext: ($) => {
      const region = $.reads.reading.region;
      return region ? $.run(Navigate.make({ to: { nextOnMeIn: region } })) : $;
    },
  },
  view: (h) => {
    const next = Object.hasOwn(h.props.attrs ?? {}, "next");
    const { ready, words, onUser, onAgent } = h.reads.reading;
    const tone = onUser ? "ok" : onAgent ? "accent" : undefined;
    return drawRoot(h, (root) =>
      root.children(
        ready
          ? [
              next && onUser > 0
                ? actionPress(
                    h,
                    "word",
                    "lf-tally-next",
                    undefined,
                    { key: "lf-tally-next" },
                    (press) =>
                      press
                        .on("mousedown", () => undefined, { preventDefault: "always" })
                        .on("click", TallyMessage.ClickedNext())
                        .children("Next On Me"),
                  )
                : null,
              h.span
                .class("lf-tally-count lf-chip")
                .attr("data-lf-gen", "1")
                .attr("data-lf-tone", tone)
                .children(words),
            ]
          : null,
      ),
    );
  },
});

export default defineWidget("lf-tally", Tally);
