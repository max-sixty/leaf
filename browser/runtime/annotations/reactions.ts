/* The comment box's reaction row and the reactions `e` raises in the margin.

   An open anchored comment box owns its general response disclosure: reactions only
   contribute declared actions to it, and `e` opens that local group focused on its
   first reaction. With no anchored comment box open, `e` raises the reactions on the
   target the user has named in that target's existing margin cluster. In a thread, `e`
   is the thread's: it opens the reactions of the agent's latest reply there
   (records/thread/reaction-strips.ts). The box draws its chips from the reactions in
   force on its target (composing/anchored-comment-box.js, `boxChoices`) on a page that
   can post them, which the reactions are made with (`commands`), and a press of one
   reacts there (`reactOnBox`).

   The reactions in the margin are state the reactions alone write
   (composing/anchored-comment-box.js, `marginReactions`), and everything else follows
   from whether they stand (`standingReactions`). While they stand, the margin shows
   their choices in place of the cluster's, unfolding the cluster where it stands, in
   the rail or as a pin, and claiming no rail width; the box stands aside; and this
   module holds their contribution (`marginReactionsLayer`). The contribution follows
   the reactions' own state, never the margin's reading, since that reading includes
   the contribution. Readings in force and unrelated actions remain in Page Map.
   Comment keeps its own `c` route, so the choices are the declared reactions, and the
   digit register and the visible choices name the same set. A reaction stands on the
   first rendered block a selection resolves to, where replay later seats it. The Page
   Map dialog remains part of their target's context but owns its native keyboard walk
   and Escape while open.

   Their keys stand over whatever the user is in while they stand (`MarginReactions`):
   arrows, Tab and Shift-Tab wrap through the visible choices, Enter or Space presses the
   focused choice, digits are reaction accelerators in declaration order, and Escape
   or a printed key no row binds puts them away and keeps no other meaning. Focus
   entering a box that takes letters puts them away, as Go-to's does
   (go-to-sequence.ts, `layer`). A control with an Escape step of its own
   leaves them standing: they stand over it, so Escape cancels them first and takes the
   control's step next (dom/keyboard/key-reading.ts, `PLACES`). The view's Commands act
   through what the application supplies of the reactions (`MarginReactionsHost`), which
   they require where the document's root provides them (`marginReactionCommands`), so a
   page whose application leaves it out fails to type-check.

   Putting them away (`putAway`) marks them closing. The draw that follows takes their
   choices out of the cluster and shows the cluster's own choices, its fold as the user
   left it, and the box. A choice pressed, Escape, a printed key, a press away and the
   other surfaces that stand them down then hand the user back once, but only a user
   who was in the reactions, in the box or nowhere; a user who has gone elsewhere stays
   there. A user who stood on a control the reactions covered goes back to it as the
   cluster draws it again (margin-projection.js, `returnToCovered`). Any other goes back
   to the box's field or to the control `e` was pressed on, whichever is drawn, once
   the reactions' view has seen that draw commit (records/dialog-opening.js, `handOn`).
   A newer gesture on the cluster's options, the box standing for another target, and
   their target leaving the page each put them away with no way back.

   Putting a reaction on or taking it back ends the response gesture synchronously,
   after admission to the local ledger. Its durable answer never closes a newer anchored
   comment box or returns focus: those belong to the gesture that has already ended. */

import { kindWord } from "../readings/addressable-names.js";
import { registerContribution } from "../features/contributions.js";
import { runtime } from "../state/context.js";
import { reactionEmoji } from "../state/registry.js";
import { commentBox } from "./composing/selection.js";
import {
  boxChoices,
  anchoredCommentBoxOpen,
  MARGIN_REACTIONS,
  marginReactions,
  reactionCommands,
  standingReactions,
  type MarginReactions as Raised,
} from "./composing/anchored-comment-box.js";
import { pageSelection, selectsPageWords } from "./composing/capture.js";

import { elementById } from "../readings/passages.js";
import { anchoringIsReady, visualPartLabel } from "../readings/anchor-resolution.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";
import { KeyScopeRows, sayRan } from "../dom/keyboard/key-scopes.js";
import { sayKeys } from "../dom/keyboard/shown-keys.js";
import type { KeyRow, KeyScope } from "../dom/keyboard/key-reading.js";
import { handBack } from "../dom/focus-layers.js";
import { focused, onCurrentLocation, pressLed } from "../dom/focus.js";
import { sameAnchor } from "../base/anchor-coordinate.js";
import {
  Atom,
  AtomRegistry,
  Command,
  Context,
  Effect,
  Equal,
  Html,
  Layer,
  Schema,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { drawn, takesLetters } from "../dom/focus-targets.js";
import { contents, listenEvents, registered } from "../lib/effect-helpers.js";
import { handOn } from "../records/dialog-opening.js";

import {
  nativePress,
  savedReadingSettled,
  stepFocus,
} from "../dom/keyboard/bindings.js";
import { reactionAvailable, sendReaction } from "../records/thread/actions.js";
import { threadStateAtom } from "../records/thread/state.js";
import { Errors } from "../transport/errors.js";
import { PRESS } from "../lib/keys.js";
import type { Anchor } from "../../types/domain.js";
import type { createResponseSurface } from "./composing/surface.js";
import type { createMarginProjection } from "./annotation-overlay/margin-projection.js";
import type { createCommandDispatch } from "../records/pending/dispatch.js";
import type { createUndo } from "../records/undo.js";
import { commentTarget } from "./composing/comment-target.js";

type ResponseSurface = ReturnType<typeof createResponseSurface>;
type Margin = ReturnType<typeof createMarginProjection>;
type Post = ReturnType<typeof createCommandDispatch>["post"];
export type ReactionCommands = {
  withdrawReaction: ReturnType<typeof createUndo>["withdraw"];
  postReaction: Post;
};

// The choices on one anchor, from the threads' current reading: none where the page
// takes no reactions now.
const anchorChoices = (anchor: Anchor | null) =>
  reactionAvailable(readAtom) ? boxChoices(readAtom, anchor) : [];
// The key a choice stands under in the reactions' contribution, in declaration order.
const choiceKey = (emoji: string, ordinal: number) =>
  `reaction:${String(ordinal).padStart(4, "0")}:${emoji}`;

// ---------------------------------------------------------------------------
// The reactions standing in the margin
// ---------------------------------------------------------------------------

/** What the reactions' view asks of the reactions (`createReactionController`): putting
 *  them away, handing the user back where a close owes them that (`putAway`), and the
 *  choices the margin shows for them, in the order Tab walks them. The application
 *  supplies it, and the view's Commands take it from there (`marginReactionCommands`). */
export class MarginReactionsHost extends Context.Service<
  MarginReactionsHost,
  Readonly<{
    putAway: (back: boolean) => void;
    choices: () => readonly Element[];
  }>
>()("leaf/MarginReactionsHost") {}

// Their contribution, which `marginReactionsLayer` alone holds while they stand.
let offered: ReturnType<typeof registerContribution> | null = null;

/** The reactions, as the application makes them with the chrome's other controllers,
 *  which the Layers that reach them require. */
export class Reactions extends Context.Service<
  Reactions,
  ReturnType<typeof createReactionController>
>()("leaf/Reactions") {}

/** Holds the reactions' contribution for as long as they stand (`standingReactions`):
 *  their choices on their target, each pressed where a reaction stands there now, as a
 *  reaction put on or taken back in this tab or another changes the threads; a press of
 *  one reacts on their anchor. Supplies `MarginReactionsHost` from the reactions
 *  (`Reactions`). */
export const marginReactionsLayer = Layer.effect(
  MarginReactionsHost,
  Effect.gen(function* () {
    const reactions = yield* Reactions;
    const react = reactions.reactInMargin;
    const registry = yield* AtomRegistry.AtomRegistry;
    const stand = (raised: Raised | null) => {
      offered?.unregister();
      offered =
        raised &&
        registerContribution({
          key: MARGIN_REACTIONS,
          target: raised.target,
          read: () => ({
            side: "after",
            entries: anchorChoices(raised.anchor).map((choice, ordinal) => ({
              key: choiceKey(choice.emoji, ordinal),
              activation: choice.emoji,
              glyph: choice.emoji,
              label: choice.emoji,
              rank: "secondary",
              pressed: Boolean(choice.inForce),
            })),
            readings: [],
          }),
          activate: (emoji) => react(emoji, raised.anchor),
        });
    };
    const stops = [
      registry.subscribe(standingReactions, stand, { immediate: true }),
      registry.subscribe(threadStateAtom, () => offered?.update()),
    ];
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const stop of stops) stop();
        stand(null);
      }),
    );
    return MarginReactionsHost.of({
      putAway: reactions.putAway,
      choices: reactions.choices,
    });
  }),
);

// The reactions' keys while they stand: digits choose, arrows and Tab move, Enter or
// Space press the choice focus is on, and Escape and any key no row binds put them away.
const listKeys = Atom.make((get): KeyScope | null => {
  if (!get(standingReactions)) return null;
  const settled = savedReadingSettled(get);
  const live = (available: boolean) =>
    !settled
      ? ("pending" as const)
      : available
        ? ("runs" as const)
        : ("unavailable" as const);
  const choices = Math.min(reactionEmoji().length, 9);
  // Whether focus is on one of the choices, whose Enter and Space are the list's; on
  // anything else they are that control's own. Read again as focus moves.
  focused(get);
  const onChoice = Boolean(offered?.hasCurrentLocation());
  const rows: KeyRow[] = [
    {
      command: "reaction.choose",
      listed: "keys",
      keys: reactionEmoji()
        .slice(0, 9)
        .map((_, i) => String(i + 1)),
      label: choices > 1 ? `1–${choices}` : "1",
      description: reactionEmoji()
        .slice(0, 9)
        .map((emoji, i) => `${i + 1} ${emoji}`)
        .join(", "),
      title: "react",
      does: live(reactionAvailable(get)),
    },
    {
      command: "reaction.move",
      listed: "keys",
      keys: ["Tab", "Shift+Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"],
      title: "move",
      repeat: true,
      does: live(true),
    },
    // Leaf's own press, since a printed key the list doesn't take puts it away, Space
    // among them (`reaction.cancel`).
    {
      command: "response.activate",
      listed: "keys",
      keys: PRESS,
      title: "choose",
      does: live(onChoice),
    },
    // A key no row binds puts the list away too, and a printed one runs nothing else,
    // as in Go-to and a reply's reactions.
    {
      command: "reaction.cancel",
      keys: ["Escape"],
      title: "cancel",
      does: live(true),
      misses: true,
    },
  ];
  return {
    scope: "reactions",
    title: "With reactions open",
    stands: "over",
    claims: "all",
    rows,
  };
}).pipe(Atom.withEquality(Equal.equals));
const ListKeys = UiAtom.share(listKeys, { name: "MarginReactions.keys" });

/** The reactions in the margin as the chrome draws them (`MarginReactions`): their key,
 *  and whether they are on their way out, closing or no longer standing. */
export const RaisedReactions = UiAtom.share(
  Atom.make((get) => {
    const raised = get(marginReactions.atom);
    return raised ? { key: raised.key, leaving: !get(standingReactions) } : null;
  }).pipe(Atom.withEquality(Equal.equals)),
  { name: "MarginReactions.raised" },
);

// A press of one of the reactions' keys, as their scope names it.
class Press extends Command.Service<Press>()("MarginReactions.press", {
  args: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
}) {}

// End the reactions keyed `key`, which the draw that took them away has committed:
// handing back a user their close owes a way back, then letting them go.
class Leave extends Command.Service<Leave>()("MarginReactions.leave", {
  args: { key: Schema.Number },
}) {}

/** The Commands of the reactions' view, which act through `MarginReactionsHost`. The
 *  document's root provides them (document-root.js, `mountDocument`). */
export const marginReactionCommands = Layer.mergeAll(
  Press.toLayer(
    Effect.gen(function* () {
      const host = yield* MarginReactionsHost;
      return ({ command, binding }) =>
        Effect.sync(() => {
          // The list stands whole around the ring, so the step says no position.
          if (command === "reaction.move") stepFocus(host.choices(), binding ?? "Tab");
          else if (command === "reaction.cancel") host.putAway(true);
          else if (command === "response.activate") {
            // The choice focus is on, where it is one of the list's.
            const at = focused(readAtom);
            if (host.choices().some((choice) => choice === at)) nativePress(at)?.();
          } else if (command === "reaction.choose" && binding !== null) {
            const ordinal = +binding - 1;
            const emoji = reactionEmoji()[ordinal];
            if (emoji)
              offered?.activate(choiceKey(emoji, ordinal), {
                origin: focused(readAtom),
              });
          }
        });
    }),
  ),
  Leave.toLayer(
    Effect.gen(function* () {
      const host = yield* MarginReactionsHost;
      return ({ key }) =>
        Effect.gen(function* () {
          const raised = marginReactions.peek();
          if (raised?.key !== key) return;
          // Reactions the page took out from under them, as by their target leaving
          // it, go as a newer gesture puts them away, their box with them.
          if (!raised.closing) host.putAway(false);
          if (raised.closing?.back) {
            const places = [commentBox()?.input, raised.from].filter(
              (place): place is Element => Boolean(place && drawn(place)),
            );
            yield* handOn(readAtom, null, () => handBack(...places));
          }
          marginReactions.set(null);
        });
    }),
  ),
);

// Focus entering a box that takes letters, whose typing the digits would otherwise take.
const typing = Subscription.make("MarginReactions.typing", null, () =>
  listenEvents<typeof ReactionsMessage.Type>((send) =>
    onCurrentLocation(() => {
      if (takesLetters(focused(readAtom))) send(ReactionsMessage.Typing());
    }),
  ),
);

const ReactionsMessage = UiSchema.TaggedEnum({
  Pressed: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
  Typing: {},
  Left: {},
});

/** The reactions `e` raised in the margin, which the chrome draws while they are raised
 *  (document-root.js): their keys while they stand, and, once they leave, the user
 *  handed back after the draw that took them away. Their choices are the margin's to
 *  draw (margin-projection.js, `openOptions`). */
export const MarginReactions = Html.component({
  name: "leaf/MarginReactions",
  props: Schema.Struct({ key: Schema.Number, leaving: Schema.Boolean }),
  model: Schema.Null,
  message: ReactionsMessage,
  reads: { keys: ListKeys },
}).make({
  init: ($) =>
    $.props.leaving ? $.set(null).run(Leave.make({ key: $.props.key })) : $.set(null),
  onPropsChange: (props, previous) =>
    props.leaving && !previous.leaving ? ReactionsMessage.Left() : undefined,
  update: {
    Pressed: ($, { command, binding }) => $.run(Press.make({ command, binding })),
    // Focus entering a box that takes letters puts them away, as Escape does.
    Typing: ($) => $.run(Press.make({ command: "reaction.cancel", binding: null })),
    Left: ($) => $.run(Leave.make({ key: $.props.key })),
  },
  subscriptions: () => [typing],
  view: (h) =>
    contents(h, [
      h.reads.keys
        ? KeyScopeRows(h, {
            key: "keys",
            props: { scope: h.reads.keys },
            onEmit: {
              Pressed: ({ command, binding }) =>
                ReactionsMessage.Pressed({ command, binding }),
            },
          })
        : null,
    ]),
});

// ---------------------------------------------------------------------------
// The reactions' controller
// ---------------------------------------------------------------------------

type ReactionResponseSurface = Pick<
  ResponseSurface,
  | "putAwayBox"
  | "boxAnchorAt"
  | "boxTargetAt"
  | "hasPageSelectionTarget"
  | "showBox"
  | "showBoxOptions"
  | "updateBox"
>;

export function createReactionController({
  marginEntryChoices,
  marginEntryContextContains,
  closeCard,
  reactionsShown,
  returnToCovered,
  designModeActive,
  response,
  commands,
}: {
  marginEntryChoices: Margin["marginEntryChoices"] | undefined;
  marginEntryContextContains: Margin["marginEntryContextContains"] | undefined;
  closeCard: Margin["closeCard"] | undefined;
  reactionsShown: Margin["reactionsShown"] | undefined;
  returnToCovered: Margin["returnToCovered"] | undefined;
  designModeActive: () => boolean;
  response: ReactionResponseSurface;
  // What the page's reactions post and take back by, none on a page that posts nothing.
  commands: ReactionCommands | null;
}) {
  const {
    putAwayBox,
    boxAnchorAt,
    boxTargetAt,
    hasPageSelectionTarget,
    showBox,
    showBoxOptions,
    updateBox,
  } = response;
  // The box offers the page's reactions where it can post them
  // (composing/anchored-comment-box.js).
  reactionCommands.set(commands);
  // A press of a reaction in the box, which reacts on the box's target while the page's
  // reading has settled and reactions can be posted.
  function reactOnBox(emoji: string) {
    const commands = reactionCommands.peek();
    if (commands && savedReadingSettled(readAtom) && reactionAvailable(readAtom))
      void reactHere(emoji, commands);
  }
  // A press of one of the margin's choices, which reacts on the anchor `e` raised them on.
  function reactInMargin(emoji: string, anchor: Anchor) {
    const commands = reactionCommands.peek();
    if (commands) void reactHere(emoji, commands, anchor);
  }

  const anchorWord = (anchor: Anchor | null) => {
    if (!anchor) return "the target";
    if (anchor.quote) return "the selection";
    const addressable = elementById(anchor.element);
    if (anchor.part) return visualPartLabel(addressable, anchor.part) ?? anchor.part;
    return kindWord(addressable) || "the element";
  };

  async function reactHere(
    emoji: string,
    commands: ReactionCommands,
    anchor: Anchor | null = boxAnchorAt(readAtom),
  ) {
    const choice = anchorChoices(anchor).find((choice) => choice.emoji === emoji);
    if (!choice) return;
    const { inForce } = choice;
    const revision = runtime.currentRevision;
    if (!anchor || revision === null) return;
    let sent;
    if (inForce) sent = commands.withdrawReaction(inForce);
    else {
      const event: Extract<Parameters<Post>[0], { kind: "comment" }> = {
        kind: "comment",
        revision,
        emoji,
        anchor: structuredClone(anchor),
      };
      if (designModeActive()) event.about = "design";
      sent = sendReaction(event, anchorWord(anchor), commands.postReaction);
    }
    // The box goes as a box put away does, handing a user in it back to its subject
    // (composing/surface.js, `putAwayBox`); the margin's reactions go as Escape puts
    // them away, handing a user in them back to the control they stood in place of.
    putAwayBox();
    putAway(true);
    getSelection()?.removeAllRanges();
    await sent;
  }

  // What `e` raises the reactions on from where the user is: an already raised box, a
  // completed native selection, or the addressable element holding focus. This same
  // reading decides whether the page command exists, so dispatch cannot advertise a
  // reaction before its target.
  function reactionTarget(
    get: AtomRead,
  ):
    | { kind: "anchor" | "selection" }
    | { kind: "target"; target: NonNullable<ReturnType<typeof commentTarget>> }
    | null {
    if (boxAnchorAt(get)) return { kind: "anchor" };
    if (hasPageSelectionTarget(get)) return { kind: "selection" };
    const target = commentTarget(get);
    return target ? { kind: "target", target } : null;
  }
  // Whether words stand selected on the page, read again as the selection moves.
  const selectsWords = selectsPageWords;

  // Whether the reactions raised the box on a target of their own, which their going
  // takes down again.
  let raisedBox = false;
  let raises = 0;
  const standing = () => readAtom(standingReactions);

  // Raise the reactions in the margin on the target the user has named, from where the
  // user stands, which their going may hand the user back to. The target's margin row
  // may stand where the target itself is off screen: the box keeps the semantic anchor
  // without asking a floating comment box to find geometry; the shared element is the
  // surface.
  function raise() {
    if (!reactionAvailable(readAtom) || standing()) return;
    const at = focused(readAtom);
    const named = reactionTarget(readAtom);
    if (named?.kind !== "anchor" && named?.kind !== "target") return;
    if (named.kind === "target") {
      showBox(named.target.anchor, { place: false });
      raisedBox = true;
    }
    const anchor = boxAnchorAt(readAtom);
    const target = anchor && boxTargetAt();
    // The card goes first, so the fold they give back is the one the user left.
    closeCard?.();
    if (anchor && target && reactionCommands.peek() && reactionsShown)
      marginReactions.set({
        key: ++raises,
        anchor: structuredClone(anchor),
        target,
        from: at === document.body ? null : at,
        closing: null,
      });
    // The margin shows them where their target has a cluster of its own or one their
    // contribution makes.
    if (!reactionsShown?.()) {
      marginReactions.set(null);
      if (anchor) lowerBox(anchor);
      getService(Errors).raiseError("That reaction target is no longer available");
      return;
    }
    getService(Notifications).announce((get) =>
      ["React", sayKeys(get, (to) => to.scope === "reactions")]
        .filter(Boolean)
        .join(" — "),
    );
  }
  // Take down the box the reactions raised on `anchor`, while it still stands there.
  function lowerBox(anchor: Anchor) {
    if (raisedBox && sameAnchor(boxAnchorAt(readAtom), anchor)) showBox(null);
    raisedBox = false;
  }

  // Put the reactions away (header): read where the user is before the close ends the
  // reading of where the press came from, since the choices go with it. A user at
  // nowhere is owed a way back unless a press put them there. A user owed one who stood
  // on a control the reactions covered goes back to it as the cluster draws it again;
  // any other the view hands back once the close has drawn.
  function putAway(back: boolean) {
    const raised = marginReactions.peek();
    if (!raised || raised.closing) return;
    const { from } = raised;
    const active = focused(readAtom);
    const owed =
      back &&
      (Boolean(from && commentBox()?.element?.contains(from)) ||
        Boolean(offered?.hasCurrentLocation()) ||
        (active === document.body && !pressLed()));
    const covered = owed && Boolean(from?.matches(".lf-margin-entry")) && !drawn(from);
    marginReactions.set({ ...raised, closing: { back: owed && !covered } });
    lowerBox(raised.anchor);
    if (covered) returnToCovered?.(raised.target, from!);
    // The box they stood aside for stands again where it was.
    const anchor = boxAnchorAt(readAtom);
    if (anchor) showBox(anchor);
  }

  function setReact(on: boolean) {
    if (on) raise();
    else putAway(true);
  }

  // The list lives in the target's shared margin entry options and therefore owns its
  // geometry. Returning true keeps the floating comment box from trying to re-place the
  // same gesture while the margin has it.
  const isReactArmed = () => Boolean(standing());
  const reactionContextContains = (get: AtomRead, node: Element | null) => {
    const raised = get(standingReactions);
    return Boolean(raised && marginEntryContextContains?.(raised.target, node));
  };
  const choices = () => {
    const raised = standing();
    return raised ? (marginEntryChoices?.(raised.target) ?? []) : [];
  };

  // `e` opens the list on the target the user has already named: the current selection
  // or item. Digits are optional accelerators in the registry's declared order, and the
  // reactions' own scope owns them once the list is open. A finger opens the same
  // choices through Other responses on a selection or item.
  const openKeys = Atom.make((get): readonly KeyScope[] => {
    const target = reactionTarget(get);
    const does = !savedReadingSettled(get)
      ? ("pending" as const)
      : reactionAvailable(get) &&
          reactionEmoji().length > 0 &&
          target &&
          (anchoringIsReady(get) || !selectsWords(get))
        ? ("runs" as const)
        : ("unavailable" as const);
    return [
      {
        scope: "page",
        title: null,
        stands: "page",
        rows: [
          {
            command: "reaction.open",
            keys: ["e"],
            description: "On the selection or the focused item",
            title: "reactions",
            does,
          },
        ],
      },
    ];
  }).pipe(Atom.withEquality(Equal.equals));
  // The press opens on the target as it stands then, which a key that lets go of a
  // control the user scrolled away from moves (panel/page-keys/controller.ts). `e` is
  // offered for as long as the document's root stands.
  const layer = Layer.effectDiscard(
    registered(() =>
      declareKeys(openKeys, (row, _scope, binding) => {
        // Selection capture normally follows the pointer gesture in its queued turn. A
        // fast `e` may arrive before that turn even though the native Selection is
        // already complete. Capture it now so the command cannot advertise reaction
        // digits while opening no corresponding choices.
        if (pageSelection() && !boxAnchorAt(readAtom)) updateBox();
        if (readAtom(anchoredCommentBoxOpen.atom) && boxAnchorAt(readAtom))
          showBoxOptions({ reaction: true });
        else setReact(true);
        sayRan(row, binding);
      }),
    ),
  );

  return {
    layer,
    reactOnBox,
    reactInMargin,
    setReact,
    putAway,
    choices,
    isReactArmed,
    reactionContextContains,
  };
}
