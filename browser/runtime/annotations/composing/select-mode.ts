/* Select mode: the user picks one thing on the page to comment on. `s`, or Annotations in
 * the Leaf menu, stands a letter on each target in view, the same targets a held Alt
 * points at. A letter, `Tab` and Enter, or a press on a target chooses it and opens
 * Comment there. In Design mode a choice keeps that mode's intent.
 *
 * The letters are one hint session (readings/key-badges/hints.js), made here, which owns
 * the codes, the typed prefix, the spoken walk and the chips. This module says which
 * targets it holds and where each chip sits. While the letters stand the page is armed
 * (`choosingTarget`), so a press works as it does under Alt, and the aim shows once the
 * pointer moves (aim.js). Page search can stand over the letters and give them back
 * (page-search.js), whose view reports both modes' keys. */
import {
  anchoringIsReady,
  captured,
  type AimTarget,
} from "../../readings/anchor-resolution.js";
import { Context, Effect, Equal, Layer } from "/vendor/effect-ui.js";
import { spell } from "../../dom/keyboard/bindings.js";
import { sayKeys } from "../../dom/keyboard/shown-keys.js";
import type { KeyRow, KeyScope } from "../../dom/keyboard/key-reading.js";
import { hearScrollsAround } from "../../dom/arrivals.js";
import { releaseFocus } from "../../dom/focus-layers.js";
import { PageModes, pageModeStands, type PageMode } from "../../dom/page-modes.js";
import { union } from "../../lib/rect.js";
import { under } from "../../lib/shadow-tree.js";
import { counted } from "../../lib/words.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import type { Box } from "../../base/box.js";
import { pointerAt } from "../../base/pointer.js";
import { objectIds } from "../../base/ids.js";
import { inChrome } from "../../base/ui-marks.js";
import {
  createHintSession,
  HINT_KEYS,
  codedHints,
  type HeldCodes,
  hintChips,
  hintState,
  hintWalkRows,
  type HintMeasure,
} from "../../readings/key-badges/hints.js";
import { targetBoxes } from "../../readings/key-badges/target-boxes.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import { Notifications } from "../../transport/notifications.js";
import { pageTargets } from "../design-mode.js";
import { CommentBox } from "./box.js";

type PlacementReading = ReturnType<typeof targetBoxes>;
type Candidate = AimTarget & {
  code: string;
  rect: Box & { width: number; height: number };
};

const searchStandsOver = (get: AtomRead) => pageModeStands(get, "page-search");
/** Whether the letters stand with nothing over them, which arms the page (aim.js). */
export const choosingTarget = (get: AtomRead) =>
  pageModeStands(get, "select-mode") && !searchStandsOver(get);

const letters = hintState<Candidate>({
  id: "select.mode.hint",
  choose: { title: "choose target" },
});
/** The measuring of the letters' scene, which the hint session does. */
class PickerMeasure extends Context.Service<PickerMeasure, HintMeasure>()(
  "leaf/PickerMeasure",
) {}
// Where the pointer stood as the mode opened.
const openedAt = createStateAtom(pointerAt());
/** Whether the pointer has moved since the mode opened, so the user may be choosing with
 *  it. Until then they may be choosing by letter, with the pointer left over a gap in a
 *  container as large as the window, all of which the aim would fill. The maintainer
 *  kept this, and the fill, over an aim of brackets alone, which could show at once as
 *  Alt's aim does. */
export const pointsAtTarget = (get: AtomRead) =>
  choosingTarget(get) && !Equal.equals(pointerAt(), get(openedAt.atom));
// Whether a finger opened the mode from the menu, which has no key to type a letter with.
// A key that opened it types them, on a phone's own keyboard too.
const openedByFinger = createStateAtom(false);
/** The letters' chips: none where a finger opened the mode, or while page search stands
 *  over them. */
export const PickerHints = hintChips(
  "PickerHints",
  letters,
  "lf-ui lf-key-chips lf-select-mode-hints",
  PickerMeasure,
  (get) => searchStandsOver(get) || get(openedByFinger.atom),
);

// One reading of the room the user has, shared by every member of a pass: the clips
// over their common ancestors are walked once, and admission, exposure, and paint read
// the same boxes.
const room = targetBoxes;
// Chromium retains geometry for descendants suppressed by a closed disclosure. Ask
// visibility before geometry so those descendants cost no box reads. A display: contents
// addressable has no box of its own and stays eligible through a visible child.
const hintElement = (target: AimTarget) => target.controlElement ?? target.element;
// The elements a target shows through, as a control shows through its labels too.
const facesOf = (target: AimTarget) => target.controlFaces ?? [hintElement(target)];
const targetBounds = (target: AimTarget, reading: PlacementReading) =>
  union(
    facesOf(target)
      .map((face) => ({ face, rect: reading.visibleBounds(face) }))
      .flatMap(({ face, rect }) => (rect && reading.exposes(face, rect) ? [rect] : [])),
  );
const targetShown = (target: AimTarget) => {
  const element = hintElement(target);
  return visibleTargetParts(element).length > 0;
};

const sameVisibleBox = (a: Box, b: Box) =>
  Math.abs(a.left - b.left) < 0.5 &&
  Math.abs(a.top - b.top) < 0.5 &&
  Math.abs(a.right - b.right) < 0.5 &&
  Math.abs(a.bottom - b.bottom) < 0.5;

// Every target of the page, as the mode the user is in names them.
const targetsOfPage = () =>
  pageTargets().filter((target) => !inChrome(hintElement(target)));
// Those of `page` the user can see, with the box each shows.
function shownOf(page: readonly AimTarget[]) {
  const reading = room();
  const targets = page
    .filter(targetShown)
    .map((target) => ({
      ...target,
      rect: targetBounds(target, reading),
    }))
    .filter(
      (
        target,
      ): target is AimTarget & {
        rect: NonNullable<ReturnType<typeof targetBounds>>;
      } => target.rect !== null,
    )
    .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
  // Direct aiming chooses the innermost stable addressable under the pointer. When an
  // ancestor and descendant paint the same visible box, naming both would offer two
  // keys for that one choice. Keep distinct nested extents and unrelated overlaps.
  return targets.filter(
    (outer) =>
      !targets.some(
        (inner) =>
          inner !== outer &&
          hintElement(outer) !== hintElement(inner) &&
          hintElement(outer).contains(hintElement(inner)) &&
          sameVisibleBox(outer.rect, inner.rect),
      ),
  );
}
// The targets the letters stand on.
function lettered(held: HeldCodes) {
  const page = targetsOfPage();
  // Every element the test of view reads, so a target out of view is heard too, through a
  // label scrolled apart from its control as well (dom/arrivals.js, `hearScrollsAround`).
  for (const target of page)
    for (const face of facesOf(target)) hearScrollsAround(face);
  return codedHints(shownOf(page), hintElement, held);
}

// How much further than the nearest target one it holds may stand from a point beside
// both and still be the one meant.
const NEAR_ENOUGH = 24;
/** The target on screen nearest a point, which may lie in none. A container is never
 *  further than what it holds, so beside every target, one holding another about as near
 *  gives way to it, and among targets holding the point, the innermost has it. */
export function nearestTarget({ x, y }: { x: number; y: number }) {
  const near = shownOf(targetsOfPage())
    .filter(({ rect }) => rect.width && rect.height)
    .map((target) => ({
      target,
      distance: Math.hypot(
        Math.max(target.rect.left - x, 0, x - target.rect.right),
        Math.max(target.rect.top - y, 0, y - target.rect.bottom),
      ),
    }));
  const nearest = Math.min(...near.map(({ distance }) => distance));
  const close = near.filter(
    ({ distance }) => distance <= (nearest && nearest + NEAR_ENOUGH),
  );
  return (
    close
      .filter(
        ({ target }) =>
          !close.some(
            (other) =>
              hintElement(other.target) !== hintElement(target) &&
              under(hintElement(other.target), hintElement(target)),
          ),
      )
      .sort((a, b) => a.distance - b.distance)[0]?.target ?? null
  );
}

const walkRows = hintWalkRows(letters);
/** The way into Select mode. The user chose a row in the menu's Annotations for every
 *  pointer, since a mouse user who never learns `s` has no other way to comment on a whole
 *  widget or picture; and the name Select mode, beside Draw and Design mode, over Comment
 *  on an element. */
export const selectDoor = (get: AtomRead): KeyRow => ({
  command: "select.mode.open",
  title: "select mode",
  description: "Comment on an element",
  keys: ["s"],
  touch: { words: "Select mode", group: "annotate" },
  does:
    anchoringIsReady(get) && !pageModeStands(get, "select-mode")
      ? "runs"
      : "unavailable",
});
/** The mode's keys while it chooses a target, with page search's way in among them. Escape
 *  takes back a typed letter in a row of its own, so the way out always says what it
 *  ends. */
export const selectKeys = (get: AtomRead, searchDoor: KeyRow): KeyScope => {
  const typed = Boolean(get(letters.typed.atom));
  return {
    scope: "select-mode",
    stands: "over",
    title: "In Select mode",
    claims: "all",
    mode: { says: "Select", exit: "targeting.back" },
    rows: [
      {
        command: "select.mode.hint.type",
        title: "type hint",
        keys: HINT_KEYS,
        label: "a–z",
        travels: true,
        listed: "keys",
        does: get(letters.offered) ? "runs" : "unavailable",
      },
      ...walkRows(get),
      {
        command: "targeting.letter.back",
        title: "back one letter",
        keys: ["Escape"],
        does: typed ? "runs" : "unavailable",
      },
      {
        command: "targeting.back",
        title: "exit Select mode",
        keys: typed ? [] : ["Escape"],
        does: "runs",
      },
      searchDoor,
      {
        command: "select.mode.hint.miss",
        title: "say no hint begins with the key",
        keys: [],
        misses: true,
        listed: "never",
        does: "runs",
      },
    ],
  };
};

type SelectModeService = Readonly<{
  open: (byFinger: boolean) => void;
  /** Gives the user back the letters page search stood over. Search may have moved the
   *  page, so they are read again. */
  resume: () => void;
  back: () => void;
  /** Comments on a target the user chose by its letter or a press. */
  choose: (target: AimTarget) => void;
  /** Runs one of the mode's rows, with the key that pressed it. */
  press: (command: string, binding: string | null) => void;
  measure: HintMeasure;
}>;
export class SelectMode extends Context.Service<SelectMode, SelectModeService>()(
  "leaf/SelectMode",
) {
  static readonly layer = Layer.effect(
    SelectMode,
    Effect.gen(function* () {
      const modes = yield* PageModes;
      const say = yield* Notifications;
      const comment = yield* CommentBox;
      const chipKey = objectIds();
      const keysSaid = (get: AtomRead) =>
        sayKeys(get, ({ scope }) => scope === "select-mode");

      const choose = (candidate: AimTarget) => {
        const target = captured(candidate);
        modes.leave("select-mode");
        releaseFocus();
        comment.commentOn(target);
        say.announce(`Chosen ${target.label}.`);
      };
      const hints = createHintSession(letters, {
        read: lettered,
        identity: hintElement,
        layout: (candidates) =>
          candidates.map((target) => {
            const { rect } = target;
            return {
              candidate: target,
              face: {
                key: chipKey(hintElement(target)),
                className: "lf-select-mode-hint",
                inside: rect.top < 0,
              },
              target: rect,
              // Outside the target's box, so its control and words stay readable.
              placement: target.controlElement ? "above" : "before",
              left: rect.left,
              top: Math.max(0, rect.top),
            };
          }),
        take: choose,
        words: {
          describe: (target) => captured(target).label,
          all: "All target hints.",
        },
      });
      const mode: PageMode = {
        id: "select-mode",
        nestsIn: ["design"],
        ended: hints.disarm,
      };

      return SelectMode.of({
        open: (byFinger) => {
          if (!anchoringIsReady(readAtom)) return;
          openedByFinger.set(byFinger);
          openedAt.set(pointerAt());
          modes.enter(mode);
          void hints.arm((found) =>
            say.announce(
              (get) =>
                `${found.length ? `Select mode, ${counted(found.length, "visible target")}.` : "There is no visible target to choose."} ${keysSaid(get)}`,
            ),
          );
        },
        resume: () => {
          releaseFocus();
          hints.invalidate();
          say.announce((get) => `Select mode. ${keysSaid(get)}`);
        },
        back: () => {
          modes.leave("select-mode", { back: true });
          say.announce("Select mode closed.");
        },
        choose,
        press: (command, binding) => {
          if (command === "select.mode.hint.type") {
            if (binding !== null) hints.type(binding, say);
          } else if (command === "select.mode.hint.miss") {
            if (binding !== null)
              hints.reportMiss([...hints.prefix(), spell(binding)], say);
          } else if (command === "targeting.letter.back") hints.backOneLetter(say);
          else hints.pressWalk(command, say);
        },
        measure: hints.measure,
      });
    }),
  );
}
/** The measuring the letters' chips ask for. */
export const pickerMeasureLayer = Layer.effect(
  PickerMeasure,
  Effect.map(SelectMode, ({ measure }) => measure),
);
