/* Compiled from lf-tally.ts by build/typescript.mjs; edit that file. */ /* lf-tally: how many of a region's obligations are still open, whose turn each is, and the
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
 * the same nodes each time. Its room holds the widest words, both sides two digits
 * wide and the agent called "the agent", so the words change without moving the control
 * beside them or what follows. A longer count or agent name widens the room once. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { agentName, elementById, readObligations } from "/runtime/widget-api.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { defineWidget, Navigate, widgetProps } from "/runtime/effect-widget.js";
import { tally, tallyWords } from "/runtime/lib/obligation-tally.js";

const TallyProps = Schema.Struct({
  ...widgetProps,
  // The address `for` gives the region, once it names an element.
  region: Schema.NullOr(Schema.String),
  next: Schema.Boolean,
  ready: Schema.Boolean,
  generic: Schema.String,
  named: Schema.String,
  words: Schema.String,
  onUser: Schema.Number,
  onAgent: Schema.Number,
});
const TallyMessage = UiSchema.TaggedEnum({ ClickedNext: {} });

export const Tally = Html.component({
  name: "Tally",
  props: TallyProps,
  model: Schema.Struct({}),
  message: TallyMessage,
}).make({
  init: () => ({}),
  update: {
    ClickedNext: ($) =>
      $.props.region ? $.run(Navigate.make({ to: { nextOnMeIn: $.props.region } })) : $,
  },
  view: (h) => {
    const { ready, generic, named, words, next, onUser, onAgent } = h.props;
    const tone = onUser ? "ok" : onAgent ? "accent" : undefined;
    return h.span
      .class("lf-tally-face")
      .attr("data-lf-gen", "1")
      .attr("data-lf-ready", ready ? "" : undefined)
      .children(
        h.span
          .class("lf-tally-count lf-chip")
          .attr("data-lf-tone", tone)
          .children(
            h.span.class("lf-tally-room").attr("aria-hidden", "true").children(generic),
            h.span.class("lf-tally-room").attr("aria-hidden", "true").children(named),
            h.span.class("lf-tally-words").children(words),
          ),
        next && (!ready || onUser > 0)
          ? h.button
              .attrs(pressAttributes("word", "lf-tally-next"))
              .attr("disabled", !ready ? "" : undefined)
              .on("mousedown", () => undefined, { preventDefault: "always" })
              .on("click", TallyMessage.ClickedNext())
              .children("Next On Me")
          : null,
      );
  },
});

defineWidget("lf-tally", Tally, {
  inputs: (element, { get }) => {
    const address = element.getAttribute("for");
    const region = elementById(get, address, element);
    // The page's reading is read with no region yet too, so the reading that brings
    // the region draws the tally again.
    const ready = readObligations(get).phase === "ready" && Boolean(region);
    const regional = ready && region ? readObligations(get, region) : null;
    const held = regional?.all ?? [];
    const user = regional?.user ?? [];
    const count = tally(held, user);
    // The drawing's two rooms hold the widest words, one calling the agent "the
    // agent" and one by its name; a longer count widens them once.
    const digits = "0".repeat(
      Math.max(2, String(Math.max(held.length, user.length)).length),
    );
    const widest = {
      onUser: digits,
      onAgent: digits,
      open: digits,
      total: digits,
    };
    return {
      region: region ? address : null,
      next: element.hasAttribute("next"),
      ready,
      generic: tallyWords(widest, "the agent"),
      named: tallyWords(widest, agentName(get)),
      words: ready ? tallyWords(count, agentName(get)) : "",
      onUser: count.onUser,
      onAgent: count.onAgent,
    };
  },
});
