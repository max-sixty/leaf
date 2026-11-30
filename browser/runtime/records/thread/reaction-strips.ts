/* The strip below a reply's words, which holds its reactions: each a toggle whose emoji
   is its face and, read by its Unicode name, its accessible name. Closed, the list is the
   strip's own row of the reactions in force; open, it is a popover over the thread
   (controls.css). Its trigger stands with the message's other controls at its head.

   The view of a thread's messages draws both (transcript.js), the strip with
   `reactionStrip` and the trigger with `reactionTrigger`, from the reply's row
   (messages.js, `MessageHandle.present`), and hears a reaction pressed as the message
   `picked` makes. The list's opening and closing belong to the reaction controller
   (annotations/reactions.js), which the strip's Mount registers the strip and its trigger
   with (`ReactionList`): the view writes `popover` as an attribute and leaves the list's
   state to that controller and the browser. */
import { Component, Effect, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import type { Html } from "/vendor/effect-ui.js";
import { actionPress, pressAttributes } from "../../lib/controls.js";
import { isHTML } from "../../lib/shadow-tree.js";
import type { createThreadActions } from "./actions.js";
import type { MessageRow } from "./messages.js";

export type ReactionCommands = {
  registerSurface: (
    surface: Element,
    picker: { palette: HTMLElement; trigger: HTMLElement },
  ) => { toggle: () => unknown; close: () => unknown };
  actions: Pick<ReturnType<typeof createThreadActions>, "setReaction">;
  pressed?: () => void;
};
type StripReading = NonNullable<MessageRow["reactions"]>;

// The controller's callbacks, compared as themselves: a Mount's args that differ by
// reference are compared with `Equal.equals`, which would walk a function's closure.
const Callback = <T extends (...args: never[]) => unknown>() =>
  Schema.declare<T>((value): value is T => typeof value === "function").annotate({
    toEquivalence: () => (a: T, b: T) => a === b,
  });

// The strip registers with the reaction controller once its draw has committed, with its
// list and the trigger its message's head drew, and answers for both while it stands: a
// press on the trigger opens or closes the list, the list closing tells the controller,
// and a reaction pressed closes the list and shows what the thread holds back
// (thread-card.js), after the view's own handler has sent the reaction (`picked`), as
// Effect UI hears a press before the strip does. It lets go as the strip leaves.
const ReactionList = Mount.make(
  "ReactionList",
  {
    args: {
      register: Callback<ReactionCommands["registerSurface"]>(),
      pressed: Schema.NullOr(Callback<() => void>()),
    },
  },
  (
    strip: HTMLElement,
    args: {
      register: ReactionCommands["registerSurface"];
      pressed: (() => void) | null;
    },
    changes: Stream.Stream<{ pressed: (() => void) | null }>,
  ) =>
    Effect.gen(function* () {
      const palette = strip.querySelector(":scope > .lf-react-palette");
      const trigger = strip
        .closest(".lf-msg")
        ?.querySelector(":scope > .lf-msg-head .lf-react-trigger");
      if (!isHTML(palette, "span") || !isHTML(trigger, "button")) return Component.noop;
      let { pressed } = args;
      const registration = args.register(strip, { palette, trigger });
      const toggle = () => registration.toggle();
      const closed = (event: Event) => {
        if (event instanceof ToggleEvent && event.newState === "closed")
          registration.close();
      };
      const reacted = (event: Event) => {
        const chosen = event
          .composedPath()
          .some(
            (node) =>
              node instanceof HTMLButtonElement &&
              node.matches(".lf-react[data-lf-emoji]"),
          );
        if (!chosen) return;
        registration.close();
        pressed?.();
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          trigger.addEventListener("click", toggle);
          palette.addEventListener("toggle", closed);
          palette.addEventListener("click", reacted);
        }),
        () =>
          Effect.sync(() => {
            trigger.removeEventListener("click", toggle);
            palette.removeEventListener("toggle", closed);
            palette.removeEventListener("click", reacted);
            registration.close();
          }),
      );
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          pressed = next.pressed;
        }),
      );
      return Component.noop;
    }),
);

/** The reply's strip, its reactions each a toggle, pressed where the user's is in force;
 * `picked(emoji)` is the message a press on one sends. */
export const reactionStrip = <Msg>(
  h: Html.H<Msg>,
  reactions: StripReading,
  {
    picked,
    commands,
  }: { picked: (emoji: string) => Msg; commands: Omit<ReactionCommands, "actions"> },
) =>
  h.div
    .key("reactions")
    .class("lf-react-strip lf-react-surface", reactions.latest && "lf-open")
    .onMount(
      ReactionList({
        register: commands.registerSurface,
        pressed: commands.pressed ?? null,
      }),
    )
    .children(
      h.span
        .class("lf-react-palette lf-popover")
        .attr("id", reactions.id)
        .attr("popover", "auto")
        .attr("role", "group")
        .attr("aria-label", "Reactions for this reply")
        .children(
          ...reactions.choices.map(({ emoji, pressed }) =>
            h.button
              .key(emoji)
              .attrs(pressAttributes("reaction", "lf-react"))
              .attr("data-lf-emoji", emoji)
              .attr("aria-pressed", `${pressed}`)
              .on("click", picked(emoji))
              .children(h.span.class("lf-react-glyph").children(emoji)),
          ),
        ),
    );

/** The strip's trigger, among its message's head controls. Its `aria-expanded` is the
 * layer stack's to keep as the list opens and closes (dom/keyboard/layer-stack.js), so
 * the view writes it once, as the trigger arrives. */
export const reactionTrigger = <Msg>(h: Html.H<Msg>, reactions: StripReading) =>
  actionPress(h, "symbol", "lf-msg-control lf-react-trigger", undefined, {
    action: "react",
  })
    .key("react")
    .attr("aria-expanded", "false")
    .attr("aria-controls", reactions.id);
