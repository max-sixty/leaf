/* The comment box's reaction row and the reactions in force a strip or circle wears.

   An open anchored comment box owns its general response disclosure: reactions only
   contribute declared actions to it, and `e` opens that local group focused on its
   first reaction. With no anchored comment box open, `e` contributes the reaction margin entries to the
   selected element's existing margin cluster. While that explicit mode stands, its
   contribution owns all six margin entries; readings in force and unrelated actions remain
   in Page Map and return when the mode closes. Those temporary margin entries unfold the
   cluster where it stands, in the rail or as a pin, and claim no permanent rail width. In
   a thread, `e` is the thread's: it opens the reactions of the agent's latest reply there
   (records/thread/reaction-strips.ts). The mode's scope claims the keyboard only for the
   margin's list; the anchored comment box's response scope owns its local list. Arrow keys wrap
   through the visible margin entries in the active list.
   Tab and Shift-Tab follow that same order. The Page Map dialog remains part of the
   response's target context but owns its native keyboard walk and Escape while open.
   Closing it restores its exact opener; selecting overflow invokes the declared margin entry
   before its temporary target is released. Enter or Space presses the focused choice,
   digits remain optional reaction accelerators in declaration order, and a stray key
   closes the list before keeping its ordinary meaning.

   The margin form shows the declared reaction margin entries together within the six-item
   budget. Comment retains its separate `c` route. The digit register and visible
   choices therefore name the same complete set. The choices do not widen the rail or
   open a separate palette below the target. The compact comment box's disclosure controller
   owns its state, focus return, and geometry independently.
   Thread reactions remain in their thread-owned strip. The event still
   carries its durable authored anchor, while
   the temporary addressable resolves selected text to the first rendered block, matching the
   target where replay later seats its reaction in force.

   Putting a reaction on or taking it back ends the response gesture synchronously,
   after admission to the local ledger. Its durable answer never closes a newer anchored comment box
   or returns focus: those belong to the gesture that has already ended.

   The bar draws its chips from the reactions in force on its target
   (composing/anchored-comment-box.js, `barChoices`) once boot offers them (`buildReactBar`), and a press of one
   reacts there (`reactOnBar`). Boot constructs the reaction controller with
   auxiliary-surface and anchored comment box capabilities. mount installs the mode teardown
   listeners after composition. */

import { kindWord } from "../readings/addressable-names.js";
import { registerContribution } from "../features/contributions.js";
import { runtime } from "../state/context.js";
import { reactionEmoji } from "../state/registry.js";
import { commentBox } from "./composing/selection.js";
import {
  barChoices,
  anchoredCommentBoxOpen,
  marginRaise,
  reactionCommands,
} from "./composing/anchored-comment-box.js";
import { pageSelection, selectsPageWords } from "./composing/capture.js";

import { elementById } from "../readings/passages.js";
import { anchoringIsReady, visualPartLabel } from "../readings/anchor-resolution.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";
import { sayRan } from "../dom/keyboard/key-scopes.js";
import { sayKeys } from "../dom/keyboard/shown-keys.js";
import type { KeyRow, KeyScope } from "../dom/keyboard/key-reading.js";
import { handBack, closeLayer, openerOf, openLayer } from "../dom/focus-layers.js";
import { focused, onCurrentLocation } from "../dom/focus.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import { drawn, takesLetters } from "../dom/focus-targets.js";
import { repaint } from "../dom/repaint.js";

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
import type { createCommentTarget } from "./composing/comment-target.js";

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
  reactionAvailable(readAtom) ? barChoices(readAtom, anchor) : [];

type ReactionResponseSurface = Pick<
  ResponseSurface,
  | "hideAnchoredCommentBox"
  | "syncResponseOptions"
  | "fabAnchorAt"
  | "fabReturnPlaces"
  | "fabTargetAt"
  | "hasPageSelectionTarget"
  | "showFab"
  | "showFabOptions"
  | "updateFab"
>;

export function createReactionController({
  marginEntryChoices,
  marginEntryContextContains,
  openMarginEntryOptions,
  designModeActive,
  response,
  commentTarget,
}: {
  marginEntryChoices: Margin["marginEntryChoices"] | undefined;
  marginEntryContextContains: Margin["marginEntryContextContains"] | undefined;
  openMarginEntryOptions: Margin["openMarginEntryOptions"] | undefined;
  designModeActive: () => boolean;
  response: ReactionResponseSurface;
  commentTarget: ReturnType<typeof createCommentTarget>;
}) {
  const {
    hideAnchoredCommentBox,
    syncResponseOptions,
    fabAnchorAt,
    fabReturnPlaces,
    fabTargetAt,
    hasPageSelectionTarget,
    showFab,
    showFabOptions,
    updateFab,
  } = response;
  let marginOffer: ReturnType<typeof registerContribution> | null = null;
  let marginTarget: Element | null = null;
  let marginAnchor: Anchor | null = null;
  const marginReactionKey = (emoji: string, ordinal: number) =>
    `reaction:${String(ordinal).padStart(4, "0")}:${emoji}`;
  // The page offers its reactions in the bar once it can post them (composing/anchored-comment-box.js).
  function buildReactBar(commands: ReactionCommands) {
    reactionCommands.set(commands);
    syncResponseOptions();
  }
  // A press of a reaction in the bar, which reacts on the bar's target while the page's
  // reading has settled and reactions can be posted.
  function reactOnBar(emoji: string) {
    const commands = reactionCommands.peek();
    if (commands && savedReadingSettled(readAtom) && reactionAvailable(readAtom))
      void reactHere(emoji, commands);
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
    anchor: Anchor | null = fabAnchorAt(readAtom),
  ) {
    const choice = anchorChoices(anchor).find((choice) => choice.emoji === emoji);
    if (!choice) return;
    const { inForce } = choice;
    // Read before the bar goes, because the reading is about the bar that is open.
    // The bar owns what that answer is. `setReact(false)` runs after the bar goes and the
    // margin's list makes a return of its own, so the user lands once, when everything
    // has settled, rather than once as the bar goes and again after the list.
    const returnTo = fabReturnPlaces();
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
    closeLayer(
      () => {
        hideAnchoredCommentBox();
        showFab(null);
        setReact(false);
      },
      () => handBack(...returnTo),
    );
    getSelection()?.removeAllRanges();
    await sent;
  }

  // `e` raises the reactions on the target the user has named: an already raised bar, a
  // completed native selection, or the addressable element holding focus. This same
  // reading decides whether the page command exists, so dispatch cannot advertise a
  // reaction before its target. Whether the margin's list is raised, which the mode's
  // scope reads through `get`, so its keys follow the list as it opens and closes.
  const reactArmed = createStateAtom(false);
  let reactRaised = false;
  // React mode's opener (dom/focus-layers.js, `openLayer`): the control the user was on as the
  // press armed it, which the close hands them back to.
  const reactLayer = {};
  const reactFrom = () => openerOf(reactLayer);

  // What `e` raises the reactions on from where the user is.
  function reactionTarget(
    get: AtomRead,
  ):
    | { kind: "anchor" | "selection" }
    | { kind: "target"; target: NonNullable<ReturnType<typeof commentTarget>> }
    | null {
    if (fabAnchorAt(get)) return { kind: "anchor" };
    if (hasPageSelectionTarget(get)) return { kind: "selection" };
    const target = commentTarget(get);
    return target ? { kind: "target", target } : null;
  }
  // Whether words stand selected on the page, read again as the selection moves.
  const selectsWords = selectsPageWords;

  function raiseMarginSurface() {
    const anchor = fabAnchorAt(readAtom);
    const target = anchor && fabTargetAt();
    const commands = reactionCommands.peek();
    if (!commands || !target || !openMarginEntryOptions) return false;
    lowerMarginSurface();
    // `e` is an explicit reaction mode. Comment remains on `c`, so this temporary
    // contribution contains reactions alone.
    marginAnchor = structuredClone(anchor);
    marginOffer = registerContribution({
      key: "responses",
      target,
      read: () => ({
        side: "after",
        entries: anchorChoices(marginAnchor).map((choice, ordinal) => ({
          key: marginReactionKey(choice.emoji, ordinal),
          activation: choice.emoji,
          glyph: choice.emoji,
          label: choice.emoji,
          rank: "secondary",
          pressed: Boolean(choice.inForce),
        })),
        readings: [],
      }),
      activate: (emoji) => reactHere(emoji, commands, marginAnchor),
    });
    marginTarget = target;
    const release = openMarginEntryOptions(target, "responses");
    if (release) {
      marginRaise.set(release);
      return true;
    }
    lowerMarginSurface();
    return false;
  }

  function lowerMarginSurface(land: Element | null = null) {
    // Release before removing the choices so the repaint sees the restored fold.
    marginRaise.peek()?.({ land });
    marginRaise.set(null);
    marginOffer?.unregister();
    marginOffer = null;
    marginTarget = null;
    marginAnchor = null;
  }

  // The list lives in the target's shared margin entry options and therefore owns its
  // geometry. Returning true keeps the floating comment box from trying to re-place the
  // same gesture while the margin has it.
  function syncReactLayout() {
    return reactArmed.peek();
  }

  function setReact(on: boolean) {
    if (on && !reactionAvailable(readAtom)) return;
    if (!on && !reactArmed.peek()) {
      if (!marginOffer) return;
      // Off is also the invariant repair path. A projection can retire the target and
      // its option group before the response scope observes the close; remove any
      // contributed surface that outlived that ordering.
      lowerMarginSurface();
      repaint();
      return;
    }
    if (on === reactArmed.peek()) return;
    // Closing takes the choices away synchronously. Capture its focused control first:
    // the margin's goes with its contribution, after which the browser reports where
    // focus went rather than the choice the user was on, the fact the return below reads.
    if (!on) {
      closeReact(focused(readAtom));
      repaint();
      return;
    }
    openLayer(reactLayer);
    const target = reactionTarget(readAtom);
    if (target?.kind !== "anchor" && target?.kind !== "target") {
      openLayer(reactLayer, null);
      return;
    }
    if (target.kind === "target") {
      // The target's margin row may stand where the target itself is off screen. Keep
      // the semantic anchor without asking a floating comment box to find geometry; the shared
      // element is the surface.
      showFab(target.target.anchor, {
        place: false,
      });
      reactRaised = true;
    }
    if (!raiseMarginSurface()) {
      if (reactRaised) showFab(null);
      reactRaised = false;
      openLayer(reactLayer, null);
      getService(Errors).raiseError("That reaction target is no longer available");
      return;
    }
    reactArmed.set(true);
    getService(Notifications).announce((get) =>
      ["React", sayKeys(get, (to) => to.scope === "reactions")]
        .filter(Boolean)
        .join(" — "),
    );
    repaint();
  }

  // Putting the reaction choices away is closing a layer (dom/focus-layers.js, `closeLayer`):
  // a user who was in the choices, the bar or the margin's raise goes back once, to the
  // bar's field or the control the press stood them on, whichever stands as the choices
  // go; one they covered then is no way back, and a later frame showing it again must not
  // pull the user onto it. `handBack` tries again a frame later only where the one it
  // chose is swapped by a repaint in that frame. A press armed from nowhere has only the
  // bar's field. A press armed from a margin entry the raise covered, an option among the
  // cluster's that the reactions stood in place of, goes back to it as the margin draws
  // it again, once the close has let the raise go (margin-projection.js,
  // `openMarginEntryOptions`), while nothing since has put the user anywhere else.
  function closeReact(active: Element | null) {
    const from = reactFrom();
    const bar = commentBox()?.bar;
    const input = commentBox()?.input ?? null;
    const owed =
      Boolean(bar?.contains(from)) ||
      marginOffer?.contains(active) ||
      active === document.body;
    const covered = owed && from?.matches(".lf-margin-entry") && !drawn(from);
    // Which candidates the user may go back to is read before the close, since it ends
    // the reading of where the press came from; which of them stand is read after it,
    // since the close itself may show one, as putting the bar back does its field.
    const candidates = from ? [input, from] : [input];
    closeLayer(
      () => {
        reactArmed.set(false);
        openLayer(reactLayer, null);
        if (reactRaised) showFab(null);
        reactRaised = false;
        lowerMarginSurface(covered ? from : null);
        if (fabAnchorAt(readAtom)) showFab(fabAnchorAt(readAtom));
      },
      owed && !covered && (() => handBack(...candidates.filter(drawn))),
    );
  }

  // While the list stands open, it stands over whatever the user is in, and keeps every
  // key but `?` from the scopes around them: digits choose, arrows and Tab move, Escape
  // cancels, and Enter or Space press the choice focus is on.
  const reactionKeys = Atom.make((get): readonly KeyScope[] => {
    if (!get(reactArmed.atom)) return [];
    const settled = savedReadingSettled(get);
    const live = (available: boolean) =>
      !settled
        ? ("pending" as const)
        : available
          ? ("runs" as const)
          : ("unavailable" as const);
    const choices = Math.min(reactionEmoji().length, 9);
    // Whether focus is on one of the list's choices, whose Enter and Space are the list's;
    // on anything else they are that control's own.
    const at = focused(get);
    const onChoice = Boolean(marginOffer?.contains(at));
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
    return [
      {
        scope: "reactions",
        title: "With reactions open",
        stands: "over",
        claims: "all",
        rows,
      },
    ];
  }).pipe(Atom.withEquality(Equal.equals));
  declareKeys(reactionKeys, (row, _scope, binding) => {
    sayRan(row, binding);
    // The list stands whole around the ring, so the step says no position.
    if (row.command === "reaction.move")
      return stepFocus(marginEntryChoices?.(fabTargetAt()) ?? [], binding ?? "Tab");
    if (row.command === "reaction.cancel") return setReact(false);
    // The choice focus is on, where it is one of the open list's.
    if (row.command === "response.activate") {
      const at = focused(readAtom);
      if ((marginEntryChoices?.(fabTargetAt()) ?? []).some((choice) => choice === at))
        nativePress(at)?.();
      return;
    }
    if (row.command !== "reaction.choose" || binding === null) return;
    const ordinal = +binding - 1;
    const emoji = reactionEmoji()[ordinal];
    if (emoji)
      marginOffer?.activate(marginReactionKey(emoji, ordinal), {
        origin: focused(readAtom),
      });
  });

  const isReactArmed = () => reactArmed.peek();
  const reactionContextContains = (get: AtomRead, node: Element | null) =>
    get(reactArmed.atom) && marginEntryContextContains?.(fabTargetAt(), node);

  function mount() {
    document.addEventListener("lf-margin-entry-options-closed", () => {
      if (reactArmed.peek()) setReact(false);
    });
    // The mode rests as focus enters a box, whose typing its digits would otherwise
    // take, as Go-to does (go-to-sequence.ts, `mountGoToSequence`). A control with an
    // Escape step of its own leaves it standing: the list stands over it, so Escape
    // cancels the list first and takes the control's step next (dom/keyboard/
    // key-reading.ts, `PLACES`).
    onCurrentLocation(() => {
      if (reactArmed.peek() && takesLetters(focused(readAtom))) setReact(false);
    });
    // A reaction put on or taken back, in this tab or another, changes the threads,
    // which say which of the bar's chips and of the margin's offer stand pressed.
    documentRuntime.registry.subscribe(
      threadStateAtom,
      () => {
        if (reactArmed.peek()) marginOffer?.update();
      },
      { immediate: true },
    );
  }
  // `e` opens the list on the target the user has already named: the current selection
  // or item. Digits are optional accelerators in the registry's declared order, and the
  // mode's own scope above owns them once the list is open. A finger opens the same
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
  // control the user scrolled away from moves (panel/page-keys/controller.ts).
  declareKeys(openKeys, (row, _scope, binding) => {
    // Selection capture normally follows the pointer gesture in its queued turn. A fast
    // `e` may arrive before that turn even though the native Selection is already
    // complete. Capture it now so the command cannot advertise reaction digits while
    // opening no corresponding choices.
    if (pageSelection() && !fabAnchorAt(readAtom)) updateFab();
    if (readAtom(anchoredCommentBoxOpen.atom) && fabAnchorAt(readAtom))
      showFabOptions({ reaction: true });
    else setReact(true);
    sayRan(row, binding);
  });

  // Each paint of the margin's entries (application.js) may retire or move the offer's
  // target, which this reads from the margin's nodes. It only takes the offer down: an
  // update to the offer has the margin paint its entries again, which would tell it here.
  function marginPainted() {
    if (
      reactArmed.peek() &&
      (!marginTarget?.isConnected || fabTargetAt() !== marginTarget)
    )
      setReact(false);
  }

  return {
    buildReactBar,
    reactOnBar,
    syncReactLayout,
    setReact,
    isReactArmed,
    reactionContextContains,
    marginPainted,
    mount,
  };
}
