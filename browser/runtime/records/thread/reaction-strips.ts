/* The strip below a reply's words, which holds its reactions: each a toggle whose emoji
   is its face and, read by its Unicode name, its accessible name. Closed, the strip is
   the row of the user's reactions in force, each their receipt and its eraser; open, the
   list of every reaction stands over the thread, hung below its trigger at the
   message's head (controls.css).

   The list is the kit's `Popover` (effect/ui/kit), its trigger the kit's detached trigger
   among the message's head controls (`reactionTrigger`). The view of a thread's messages
   draws both (transcript.ts) from the reply's reading (messages.ts, `messageReading`),
   holds whether the list stands open, and hears each press of a reaction as the message
   `picked` makes. The kit asks to open the list from its trigger and to close it on a
   press outside it or focus leaving it, and as it closes hands focus back to the trigger
   where focus was inside. While the list stands it keeps the keyboard (`reactionKeys`): a
   digit presses its reaction, an arrow or Tab steps through them, Escape closes the
   list, and any other printed key puts it away, so the keyboard's one fold of what each
   key does dismisses it before the kit could. A list whose trigger the user has
   scrolled out of view closes (`Departs`), since it would stand where nothing shows it
   while its keys still answered. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Popover,
  PopoverTrigger,
  Queue,
  Renderer,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { actionPress, pressAttributes } from "../../lib/controls.js";
import { contents } from "../../lib/effect-helpers.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { readAtom } from "../../base/state-atom.js";
import { shownRect, whenNone } from "../../dom/geometry.js";
import { scrollIntoView } from "../../readings/landing-scroll.js";
import { cycledRow, hasRows } from "../../dom/keyboard/bindings.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import type { KeyRow, KeyScope } from "../../dom/keyboard/key-reading.js";
import { rowArrows } from "../../lib/keys.js";
import type { createThreadActions } from "./actions.js";
import type { MessageReading } from "./messages.js";

export type ReactionCommands = {
  actions: Pick<ReturnType<typeof createThreadActions>, "setReaction">;
  // What the thread holds back, shown once a reaction is pressed (thread-card.ts).
  pressed?: () => void;
};
type StripReading = NonNullable<MessageReading["reactions"]>;

/** The id of the trigger of the list `palette` names, which the list hangs from. */
const triggerOf = (palette: string) => `${palette}-trigger`;

const TriggerRef = Html.ref("ReactionStrip.trigger", "button");
const ListRef = Html.ref("ReactionStrip.list", "div");

/** Moves focus one reaction on through the open list `palette`, or back for the key
 *  that steps back, coming round at either end, from the one focus is on, or from the
 *  end the step faces where it is on none. */
export const StepReaction = Command.make(
  "ReactionStrip.step",
  { args: { palette: Schema.String, binding: Schema.String } },
  ({ palette, binding }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const list = Option.getOrNull(yield* refs.lookup(ListRef.at(palette)));
      const choices = list ? [...list.querySelectorAll(".lf-react")] : [];
      if (!hasRows(choices)) return Component.noop;
      const backward = [rowArrows(choices[0])[0], "ArrowUp", "Shift+Tab"].includes(
        binding,
      );
      focusDestination(
        cycledRow(choices, focused(readAtom), backward ? -1 : 1),
        "move",
      );
      return Component.noop;
    }),
);

/** Brings the trigger of the list `palette` into view, as `e` opens the list on a reply
 *  the user may have scrolled away from: a list hung from a trigger out of view would
 *  neither show nor stay open (`Departs`). */
export const RevealReactions = Command.make(
  "ReactionStrip.reveal",
  { args: { palette: Schema.String } },
  ({ palette }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const trigger = Option.getOrNull(yield* refs.lookup(TriggerRef.at(palette)));
      if (trigger) scrollIntoView(trigger, { block: "nearest", behavior: "instant" });
      return Component.noop;
    }),
);

/** Says once the trigger of the open list `palette` is out of view: none of it within the
 *  window and the boxes around it (`shownRect`). The list stands in the top layer, above
 *  the floating panel, so the room the panel takes doesn't take it away; a scroll
 *  carrying the trigger out of sight does. */
const Departs = Mount.makeStream(
  "ReactionStrip.departs",
  { args: { palette: Schema.String } },
  (_strip: HTMLElement, { palette }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const trigger = Option.getOrNull(yield* refs.lookup(TriggerRef.at(palette)));
        return Stream.callback<"departed">((queue) =>
          trigger
            ? Effect.acquireRelease(
                Effect.sync(() =>
                  whenNone(
                    [trigger],
                    (node) => shownRect(node, new Map()),
                    () => Queue.offerUnsafe(queue, "departed"),
                  ),
                ),
                (stop) => Effect.sync(stop),
              )
            : Effect.void,
        );
      }),
    ),
);

/** The keys of the open list `palette`, which stands over whatever the user is in and
 *  keeps every key but `?` from the scopes around them: a digit presses its reaction,
 *  an arrow or Tab steps to the next, Escape closes the list, and any other printed key
 *  puts it away. */
export const reactionKeys = (palette: string, choices: number): KeyScope => {
  const count = Math.min(choices, 9);
  const rows: KeyRow[] = [
    {
      command: "reaction.choose",
      listed: "keys",
      keys: Array.from({ length: count }, (_, at) => String(at + 1)),
      label: count > 1 ? `1–${count}` : "1",
      title: "react",
      does: "runs",
    },
    {
      command: "reaction.move",
      listed: "keys",
      keys: ["Tab", "Shift+Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"],
      title: "move",
      repeat: true,
      does: "runs",
    },
    { command: "reaction.cancel", keys: ["Escape"], title: "cancel", does: "runs" },
    {
      command: "reaction.dismiss",
      title: "put the reactions away",
      keys: [],
      does: "runs",
      misses: true,
      listed: "never",
    },
  ];
  return {
    scope: "reactions",
    of: palette,
    title: "With reactions open",
    stands: "over",
    claims: "all",
    rows,
  };
};

const reaction = <Msg>(
  h: Html.H<Msg>,
  { emoji, inForce }: StripReading["choices"][number],
  picked: (emoji: string) => Msg,
) =>
  h.button
    .key(emoji)
    .attrs(pressAttributes("reaction", "lf-react"))
    .attr("data-lf-emoji", emoji)
    .attr("aria-pressed", `${Boolean(inForce)}`)
    .on("click", picked(emoji))
    .children(h.span.class("lf-react-glyph").children(emoji));

/** The reply's strip, its reactions each a toggle, pressed where the user's is in force:
 *  closed, the row of those in force, and open, the list of every reaction over the
 *  thread. `picked(emoji)` is the message a press on one sends, and `asked(open)` the
 *  one the kit's request to open or close the list sends, and its trigger leaving view
 *  as a close. */
export const reactionStrip = <Msg>(
  h: Html.H<Msg>,
  reactions: StripReading,
  palette: string,
  {
    open,
    picked,
    asked,
  }: {
    open: boolean;
    picked: (emoji: string) => Msg;
    asked: (open: boolean) => Msg;
  },
) => {
  const strip = h.div.key("reactions").class("lf-react-strip lf-react-surface");
  return (
    open
      ? strip.onMount(Departs({ palette }).pipe(Mount.map(() => asked(false))))
      : strip
  ).children(
    open
      ? null
      : reactions.choices
          .filter(({ inForce }) => inForce)
          .map((choice) => reaction(h, choice, picked)),
    Popover(h, {
      key: "list",
      props: {
        open,
        id: palette,
        triggerId: triggerOf(palette),
        side: "bottom",
        align: "end",
        sideOffset: 4,
        collisionPadding: 8,
      },
      onEmit: {
        RequestedOpen: () => asked(true),
        RequestedClose: () => asked(false),
        Settled: () => undefined,
      },
      view: (popover) =>
        popover.portal(h.div.class("lf-react-layer"))?.children(
          // The keyboard's place for the list, so its keys stand over a user in a modal
          // it stands within (dom/keyboard/key-location.ts).
          popover
            .positioner(h.div.class("lf-react-place").attr(KEY_SCOPE, "reactions"))
            .children(
              popover
                .popup(
                  h.div
                    .ref(ListRef.at(palette))
                    .class("lf-react-palette lf-popover")
                    .attr("aria-label", "Reactions for this reply"),
                )
                .children(
                  reactions.choices.map((choice) => reaction(h, choice, picked)),
                ),
            ),
        ) ?? contents(h, []),
    }),
  );
};

/** The strip's trigger, among its message's head controls, which opens the list
 *  `palette` names and wears whether it stands open. */
export const reactionTrigger = <Msg>(h: Html.H<Msg>, palette: string, open: boolean) =>
  actionPress(
    h,
    "symbol",
    "lf-msg-control lf-react-trigger",
    undefined,
    {
      action: "react",
      key: "react",
    },
    (press) =>
      PopoverTrigger(h, {
        element: press.ref(TriggerRef.at(palette)).attr("id", triggerOf(palette)),
        props: { open, popupId: palette },
      }),
  );
