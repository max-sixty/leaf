/* The comment box's reaction row and the reactions `e` raises in the margin.

   An open anchored comment box owns its general response disclosure: reactions only
   contribute declared actions to it, and `e` opens that local group focused on its
   first reaction. With no anchored comment box open, `e` raises the reactions on the
   target the user has named in that target's existing margin cluster. In a thread, `e`
   is the thread's: it opens the reactions of the agent's latest reply there
   (records/thread/reaction-strips.ts). The box draws its chips from the reactions in
   force on its target (composing/box-view.js, `boxChoices`) on a live page,
   and a press of one reacts there (`reactOnBox`).

   The reactions in the margin are state the reactions alone write
   (margin-reactions.js), and everything else follows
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
   control's step next (dom/keyboard/key-reading.ts, `PLACES`).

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

import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  type Context,
  Effect,
  Equal,
  Html,
  Layer,
  Schema,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { sameAnchor } from "../base/anchor-coordinate.js";
import { getService } from "../base/document-context.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { focused, onCurrentLocation, pressLed } from "../dom/focus.js";
import { handBack } from "../dom/focus-layers.js";
import { drawn, takesLetters } from "../dom/focus-targets.js";
import {
  nativePress,
  savedReadingSettled,
  stepFocus,
} from "../dom/keyboard/bindings.js";
import type { KeyRow, KeyScope } from "../dom/keyboard/key-reading.js";
import { KeyScopeRows, sayRan } from "../dom/keyboard/key-scopes.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";
import { sayKeys } from "../dom/keyboard/shown-keys.js";
import { pageModeStands } from "../dom/page-modes.js";
import { onPressAway } from "../dom/press.js";
import { registerContribution } from "../features/contributions.js";
import { contents, listenEvents, registered } from "../lib/effect-helpers.js";
import { PRESS } from "../lib/keys.js";
import { kindWord } from "../readings/addressable-names.js";
import {
  anchoringIsReady,
  resolveAnchor,
  visualPartLabel,
} from "../readings/anchor-resolution.js";
import { elementById } from "../readings/passages.js";
import { spellingOf } from "../readings/quote-search.js";
import { sameSegments, targetSegments } from "../readings/resolved-target.js";
import { handOn } from "../records/dialog-opening.js";
import { reactionAvailable, ThreadActions } from "../records/thread/actions.js";
type Threads = Context.Service.Shape<typeof ThreadActions>["threadActions"];
import type { Thread } from "../records/thread/placement.js";
import { threadList, threadStateAtom } from "../records/thread/state.js";
import { offlineInteractive, runtime } from "../state/context.js";
import { reactionEmoji } from "../state/registry.js";
import { emojiChoices, reactionsAt } from "../state/thread/model.js";
import { Errors } from "../transport/errors.js";
import { Notifications } from "../transport/notifications.js";
import type { Anchor } from "../../types/domain.js";
import { boxAnchor, draftNow, openOptions } from "./composing/box.js";
import {
  closeReactions,
  endReactions,
  MARGIN_REACTIONS,
  marginReactions,
  type Raised,
  raiseReactions,
  standingReactions,
} from "./margin-reactions.js";
import { putAwayBox, targetAt } from "./composing/box-acts.js";
import { pageSelection, selectsPageWords } from "./composing/capture.js";
import { commentTarget } from "./composing/comment-target.js";
import {
  commentOnWords,
  holdsSelectedWords,
  raiseSelection,
} from "./composing/page-selection.js";
import { margin as marginNow } from "./overlay.js";

// Whether a thread stands on `anchor`, both read from the page as it stands. A quote
// stands only on the words it resolves to, so an edit beside them, which changes the
// context its anchor recorded, leaves its emoji pressed there, and a quote that resolves
// nowhere stands nowhere. Any other target stands by its anchor's record.
const wordsOf = (anchor: Anchor) => targetSegments(resolveAnchor(anchor));
const standsOn = (anchor: Anchor) => {
  if (!anchor.quote) return ({ anchor: its }: Thread) => sameAnchor(its, anchor);
  const words = wordsOf(anchor);
  const spelling = spellingOf(anchor.quote);
  // Only a reaction whose quote is spelled alike can stand on the same words, which
  // spares resolving the rest.
  return ({ anchor: its }: Thread) =>
    its?.quote !== undefined &&
    spellingOf(its.quote) === spelling &&
    words.length > 0 &&
    sameSegments(words, wordsOf(its));
};
/** The reactions the page offers on `anchor`, read through `get`, each in force where it
 *  stands on the target, as a reply's strip wears them. */
export const boxChoices = (get: AtomRead, anchor: Anchor | null) =>
  emojiChoices(
    reactionEmoji(),
    anchor && reactionAvailable(get)
      ? reactionsAt(threadList(get), standsOn(anchor))
      : [],
  );
// The choices on one anchor now: none where the page takes no reactions.
const anchorChoices = (anchor: Anchor | null) =>
  reactionAvailable(readAtom) ? boxChoices(readAtom, anchor) : [];
// The key a choice stands under in the reactions' contribution, in declaration order.
const choiceKey = (emoji: string, ordinal: number) =>
  `reaction:${String(ordinal).padStart(4, "0")}:${emoji}`;

// ---------------------------------------------------------------------------
// The reactions standing in the margin
// ---------------------------------------------------------------------------

// Their contribution, which `marginReactionsLayer` alone holds while they stand.
let offered: ReturnType<typeof registerContribution> | null = null;

/** Holds the reactions' contribution for as long as they stand (`standingReactions`):
 *  their choices on their target, each pressed where a reaction stands there now, as a
 *  reaction put on or taken back in this tab or another changes the threads; a press of
 *  one reacts on their anchor. */
export const marginReactionsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const { threadActions } = yield* ThreadActions;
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
          activate: (emoji) => void reactHere(emoji, raised.anchor, threadActions),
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
  }),
);
// The choices the margin shows for the reactions, in the order Tab walks them.
const shownChoices = () => {
  const raised = readAtom(standingReactions);
  return raised ? (marginNow.peek()?.marginEntryChoices(raised.target) ?? []) : [];
};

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
const Press = Command.make(
  "MarginReactions.press",
  { args: { command: Schema.String, binding: Schema.NullOr(Schema.String) } },
  ({ command, binding }) =>
    Effect.sync(() => {
      // The list stands whole around the ring, so the step says no position.
      if (command === "reaction.move") stepFocus(shownChoices(), binding ?? "Tab");
      else if (command === "reaction.cancel") putAwayReactions(true);
      else if (command === "response.activate") {
        // The choice focus is on, where it is one of the list's.
        const at = focused(readAtom);
        if (shownChoices().some((choice) => choice === at)) nativePress(at)?.();
      } else if (command === "reaction.choose" && binding !== null) {
        const ordinal = +binding - 1;
        const emoji = reactionEmoji()[ordinal];
        if (emoji)
          offered?.activate(choiceKey(emoji, ordinal), { origin: focused(readAtom) });
      }
      return Component.noop;
    }),
);

// End the reactions keyed `key`, which the draw that took them away has committed: handing
// back a user their close owes a way back, then letting them go. Reactions that stopped
// standing with no close, as by the box opening or their target leaving the page, owe
// none.
const Leave = Command.make(
  "MarginReactions.leave",
  { args: { key: Schema.Number } },
  ({ key }) =>
    Effect.gen(function* () {
      const raised = marginReactions.peek();
      if (raised?.key !== key) return Component.noop;
      if (raised.closing?.back)
        yield* handOn(readAtom, null, () =>
          handBack(raised.from && drawn(raised.from) ? raised.from : null),
        );
      endReactions();
      return Component.noop;
    }),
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
// The keys and the presses
// ---------------------------------------------------------------------------

/** A press of a reaction in the comment box, which reacts on the box's target while the
 *  page's reading has settled and reactions can be posted. An export posts nothing. */
export function reactOnBox(emoji: string, threadActions: Threads) {
  if (savedReadingSettled(readAtom))
    void reactHere(emoji, draftNow()?.anchor ?? null, threadActions);
}
const anchorWord = (anchor: Anchor) => {
  if (anchor.quote) return "the selection";
  const addressable = elementById(anchor.element);
  if (anchor.part) return visualPartLabel(addressable, anchor.part) ?? anchor.part;
  return kindWord(addressable) || "the element";
};
async function reactHere(emoji: string, anchor: Anchor | null, threadActions: Threads) {
  const choice = anchorChoices(anchor).find((choice) => choice.emoji === emoji);
  const revision = runtime.currentRevision;
  if (!choice || !anchor || revision === null || offlineInteractive) return;
  const sent = choice.inForce
    ? threadActions.withdraw(choice.inForce)
    : threadActions.react(
        {
          kind: "comment",
          revision,
          emoji,
          anchor: structuredClone(anchor),
          ...(pageModeStands(readAtom, "design") && { about: "design" as const }),
        },
        anchorWord(anchor),
      );
  // The box goes as a box put away does, handing a user in it back to its subject; the
  // margin's reactions go as Escape puts them away, handing a user in them back to the
  // control they stood in place of.
  putAwayBox();
  putAwayReactions(true);
  getSelection()?.removeAllRanges();
  await sent;
}

// Raise the reactions in the margin on the target the user has named, from where the user
// stands, which their going may hand the user back to. The target's margin row may stand
// where the target itself is off screen.
function raise() {
  const margin = marginNow.peek();
  if (!reactionAvailable(readAtom) || readAtom(standingReactions)) return;
  const at = focused(readAtom);
  const anchor = commentTarget(readAtom)?.anchor;
  const target = anchor && targetAt(anchor);
  // The card goes first, so the fold they give back is the one the user left.
  margin?.closeCard();
  if (target && margin)
    raiseReactions({ anchor, target, from: at === document.body ? null : at });
  // The margin shows them where their target has a cluster of its own or one their
  // contribution makes.
  if (!margin?.reactionsShown()) {
    endReactions();
    getService(Errors).raiseError("That reaction target is no longer available");
    return;
  }
  getService(Notifications).announce((get) =>
    ["React", sayKeys(get, (to) => to.scope === "reactions")]
      .filter(Boolean)
      .join(" — "),
  );
}
/** Put the reactions away (header): read where the user is before the close ends the
 *  reading of where the press came from, since the choices go with it. A user at nowhere
 *  is owed a way back unless a press put them there. A user owed one who stood on a
 *  control the reactions covered goes back to it as the cluster draws it again; any other
 *  the view hands back once the close has drawn. */
export function putAwayReactions(back: boolean) {
  const raised = marginReactions.peek();
  if (!raised || raised.closing) return;
  const { from } = raised;
  const owed =
    back &&
    (Boolean(offered?.hasCurrentLocation()) ||
      (focused(readAtom) === document.body && !pressLed()));
  const covered = owed && Boolean(from?.matches(".lf-margin-entry")) && !drawn(from);
  closeReactions(owed && !covered);
  if (covered) marginNow.peek()?.returnToCovered(raised.target, from!);
}

// `e` opens the list on the target the user has already named: the open box's, the current
// selection's, whose box the press raises, or the item holding focus. Digits are optional
// accelerators in the registry's declared order, and the reactions' own scope owns them
// once the list is open. A finger opens the same choices through Other responses.
const openKeys = Atom.make((get): readonly KeyScope[] => {
  const named =
    boxAnchor(get) !== null || holdsSelectedWords(get) || commentTarget(get) !== null;
  const does = !savedReadingSettled(get)
    ? ("pending" as const)
    : reactionAvailable(get) &&
        reactionEmoji().length > 0 &&
        named &&
        (anchoringIsReady(get) || !selectsPageWords(get))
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
/** `e`, and the press away that puts the reactions away, for as long as the document's
 *  root stands. The press opens on the target as it stands then, which a key that lets go
 *  of a control the user scrolled away from moves (panel/page-keys/controller.ts). */
export const reactionsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    yield* registered(() =>
      declareKeys(openKeys, (row, _scope, binding) => {
        // A fast `e` may arrive before the queued step that raises a completed
        // selection's box, so capture it now, or the command would advertise reactions
        // while opening none.
        if (pageSelection() && !draftNow()) raiseSelection();
        // Where the selected words are offered to the panel's field rather than raised
        // in a box beside them, as on a page that draws its own annotations, the press
        // opens the box on them.
        if (pageSelection() && !draftNow()) commentOnWords();
        if (draftNow()) openOptions({ focus: "reaction", method: "keyboard" });
        else if (!pageSelection()) raise();
        sayRan(row, binding);
      }),
    );
    yield* registered(() =>
      onPressAway(
        ([node]) => {
          const raised = readAtom(standingReactions);
          return Boolean(
            raised &&
            !marginNow
              .peek()
              ?.marginEntryContextContains(
                raised.target,
                node instanceof Element ? node : null,
              ),
          );
        },
        () => putAwayReactions(true),
      ),
    );
  }),
);
