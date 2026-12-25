/* The transient keyboard hint session, and the code and placement policy under it.

   Two vocabularies stand on this one interaction: the Go-to sequence's map of visible
   targets, and Select mode's map of addressable elements. Arming reads a
   scene, gives each member an opaque prefix-free code, and paints a chip on it. Typed
   letters narrow the map, Tab walks it aloud, Enter takes the one just heard, and
   Escape gives a letter back. A letter that names nothing is spoken, shown as a
   transient panel notice paired with the Leaf icon's shake until the next valid step or
   exit, and leaves the current map alone, because a mistyped route should not cost the
   user the letters they had right. A scroll holds the map as it stands, each chip
   riding with what it names, and the map is read and seated again once the scroll
   settles, so a target arriving mid-scroll is named at rest rather than on the frame it
   appears.
   A candidate is revalidated against a fresh reading before it is taken, so a target
   that left the scene cannot be worked by a stale label. Taking a visible chip leaves a
   brief pressed-state afterimage at its viewport seat while the action runs immediately
   (the user chose this zero-delay fade over a pre-action beat, a target flash, or a
   panel chord echo, keeping input unblocked and finishing the pressed-keycap grammar
   multi-letter codes already begin); a command with no visible chip on screen leaves no
   afterimage, so confirmation highlights appear only where a hint already stood.
   Disabled character routes remove their chips and spoken codes; the target inventory
   and Tab/Enter walk remain.

   What the members are, what taking one does, and where chrome stands belong to the
   caller, which also names the class and marks of its chips (`ChipFace`) and declares
   the map's state once at its top level (`hintState`). Everything above is here once,
   and so is how a chip draws: the session measures the scene in the frame's pass,
   each member's chip is read from that scene, its code, the letters typed and where
   the walk stands (`hintState`, `chips`), and the layer the caller's view draws
   (`hintChips`) draws each in its seat and the afterimage a taken chip leaves, and
   seats them (chip-seats.js).

   A hint code is generated from a caller-owned alphabet. Replacing one leaf with all of
   its children keeps the result prefix-free while leaving most targets on one letter;
   only the tail branches when a scene contains more targets than the alphabet. The
   placement pass spreads colliding chips apart, but only to seats where each still
   reads as its own target's (`seatHints`): a chip standing beside another target names
   that one, and its press would act on the wrong thing. A chip with no such seat is
   withheld, and shows only while the walk stands on it. Its code still takes its member,
   as every member's does. Rejected: showing every chip, moved up or down as far as a
   free seat lies, which slides a crowded column's chips rows past their targets. Where
   each member stands belongs to its caller; where the
   chrome stands, every map reads alike (dom/geometry.js, `coverBoxes`). */
import { counted } from "../../lib/words.js";
import {
  QuickShortcuts,
  bindingEnabled,
  bindingEnabledFor,
  quickShortcutsAtom,
  spell,
} from "../../dom/keyboard/bindings.js";
import type { KeyRow } from "../../dom/keyboard/key-reading.js";
import { sayKeys } from "../../dom/keyboard/shown-keys.js";
import {
  Atom,
  Command,
  Component,
  type Context,
  Effect,
  Html,
  ListNavigation,
  Mount,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { contents, registered } from "../../lib/effect-helpers.js";
import { createStateAtom, readAtom, type AtomRead } from "../../base/state-atom.js";
import { keyWords, leafSays, wordsText, type WordPart } from "../../base/voice.js";
import {
  KeySequence,
  keySequenceModel,
  progressSteps,
} from "../../dom/keyboard/key-sequence.js";
import { clamp, overlaps, overlapsAcross } from "../../lib/rect.js";
import { chipBox, chipItem, chipSeats, homed } from "./chip-seats.js";
import { paintHomes } from "../target-paint-geometry.js";
import { coverBoxes, layoutWindow, watchCovers } from "../../dom/geometry.js";
import { watchLayerChanges } from "../../dom/layer-stack.js";
import { scrollDrawn, scrolling, watchScrollEnds } from "../../dom/arrivals.js";
import { cancelRender, nextFrame, nextRender } from "../../lib/frame-pass.js";
import { layoutPx } from "../../lib/keeps.js";
import { motionTime } from "../../lib/motion-timing.js";
import { motionPlays, playMotion } from "../../dom/motion.js";
import { documentHoldsKeys } from "../../dom/focus.js";
import type { NotificationsService } from "../../transport/notifications.js";
import type { Box } from "../../base/box.js";
import type { Step } from "../../dom/keyboard/bindings.js";

type HintBox = Box & { width: number; height: number };
type Corner = { left: number; top: number };
type HintPlacement = "corner" | "before" | "above";
type HintFace = {
  start: HintBox;
  target: HintBox;
  placement?: HintPlacement;
  barriers?: Box[];
};

export const HINT_KEYS = [..."asdfghjklqwertyuiopzxcvbnm"];

/** The code each member has shown since the map was armed, whether or not it is still in
 *  view. A code stands for no other member, since the user may be about to press it. */
export type HeldCodes = ReadonlyMap<Element, string>;

/** Every run of keys that one of these codes begins with, short of the code itself. */
export const beginnings = (codes: Iterable<string>) =>
  new Set([...codes].flatMap((code) => [...code].map((_, at) => code.slice(0, at))));

/** Associate every member with its prefix-free address. One that has a `held` address
 * keeps it, and the rest take the free ones, shortest first. Expansion replaces the last
 * shortest leaf, so earlier short addresses remain stable as the map grows. */
export function codedHints<T extends object>(
  members: readonly T[],
  element: (member: T) => Element,
  held: HeldCodes,
  alphabet: string = HINT_KEYS.join(""),
) {
  const keys = [...alphabet];
  // An address that has grown begins others, and is no member's.
  const begun = beginnings(held.values());
  const taken = new Set([...held.values()].filter((code) => !begun.has(code)));
  const mapped = [...taken].filter((code) =>
    [...code].every((key) => keys.includes(key)),
  );
  const typeable = new Set(mapped);
  const codes = members.map((member) => {
    const code = held.get(element(member));
    return code && typeable.has(code) ? code : null;
  });
  const freeUnder = (prefix: string): string[] =>
    keys.flatMap((key) => {
      const code = prefix + key;
      if (taken.has(code)) return [];
      return begun.has(code) ? freeUnder(code) : [code];
    });
  const free = freeUnder("").sort((a, b) => a.length - b.length);
  const lastShortest = (from: readonly string[]) => {
    const shortest = Math.min(...from.map(({ length }) => length));
    return from.findLast(({ length }) => length === shortest)!;
  };
  const unnamed = () => codes.filter((code) => code === null).length;
  const grown = (code: string) => keys.map((key) => code + key);
  // With no address free, one that is taken grows, so its own keys now take nothing: one
  // of a member out of the map where there is one, so a letter on show stays.
  if (unnamed() && !free.length) {
    const shown = new Set(codes);
    const away = mapped.filter((code) => !shown.has(code));
    const grows = lastShortest(away.length ? away : mapped);
    if (codes.includes(grows)) codes[codes.indexOf(grows)] = null;
    free.push(...grown(grows));
  }
  while (free.length < unnamed()) {
    const grows = lastShortest(free);
    free.splice(free.indexOf(grows), 1, ...grown(grows));
  }
  let next = 0;
  return members.map((member, index) => ({
    ...member,
    code: codes[index] ?? free[next++]!,
  }));
}

const upTo = (count: number) =>
  Array.from({ length: Math.max(0, count) }, (_, at) => at + 1);

const movedTo = (box: HintBox, left: number, top: number): HintBox => ({
  left,
  right: left + box.width,
  top,
  bottom: top + box.height,
  width: box.width,
  height: box.height,
});

const sameBox = (one: Box, other: Box) =>
  one.left === other.left &&
  one.top === other.top &&
  one.right === other.right &&
  one.bottom === other.bottom;
const sameBoxes = (some: readonly Box[], others: readonly Box[]) =>
  some.length === others.length &&
  some.every((box, index) => {
    const other = others[index];
    return other !== undefined && sameBox(box, other);
  });

// Whether `outer` encloses `inner` and is larger across or down: an equal box is the same
// place rather than a box around it.
const encloses = (outer: Box, inner: Box) =>
  outer.left <= inner.left &&
  outer.top <= inner.top &&
  outer.right >= inner.right &&
  outer.bottom >= inner.bottom &&
  !sameBox(outer, inner);

/** Where each chip stands, in the order of `faces`: each is measured at `start`, names
 *  `target` and keeps clear of `barriers`. Each takes the first of the few seats its
 *  `placement` offers that is free and reads as its own target's. Where none is it is
 *  `withheld`, at the first seat only other chips take, for a walk to show it. A target's
 *  chip is seated after those of the targets it holds, so a group's stands further out
 *  than its first member's, or over it where the window leaves one column. */
export function seatHints<T extends HintFace>(
  faces: readonly T[],
  { band, viewport }: { band: number; viewport: Box },
) {
  const targets = faces.map(({ target }) => target);
  const depths = targets.map(
    (target) => targets.filter((other) => encloses(other, target)).length,
  );
  // Any chip can wear the walk's band, so each keeps it clear of the window's edge.
  const clear = Math.max(2, band);
  // Well clear of the 1px between one code's own keycaps, so `na` beside `ng` doesn't
  // read as `n a n g`.
  const apart = 6;
  const widest = Math.max(0, ...faces.map(({ start }) => start.width));
  const inWindow = ({ start }: T, { left, top }: Corner) => {
    const { left: minX, top: minY, right, bottom } = viewport;
    return movedTo(
      start,
      clamp(left, minX + band, Math.max(minX + band, right - band - start.width)),
      clamp(top, minY + band, Math.max(minY + band, bottom - band - start.height)),
    );
  };
  // A chip reads as another target's where that target stands between the chip's middle
  // and its own target, or has rows nearer the chip's middle in the chip's column or its
  // own target's, or where the chip stands further off than one more chip would fill. A
  // target around its own competes in none of these.
  const readsAs = (own: HintBox) => {
    const rivals = targets.filter(
      (target) => !sameBox(target, own) && !encloses(target, own),
    );
    return (seat: HintBox) => {
      if (Math.max(own.top - seat.bottom, seat.top - own.bottom) > seat.height + clear)
        return false;
      const x = (seat.left + seat.right) / 2;
      const y = (seat.top + seat.bottom) / 2;
      const off = (rows: Box) => Math.max(rows.top - y, y - rows.bottom, 0);
      const near = {
        x: clamp(x, own.left, own.right),
        y: clamp(y, own.top, own.bottom),
      };
      const between = (box: Box) =>
        box.left < Math.max(x, near.x) &&
        box.right > Math.min(x, near.x) &&
        box.top < Math.max(y, near.y) &&
        box.bottom > Math.min(y, near.y);
      const onOwn = near.x === x && near.y === y;
      return rivals.every(
        (target) =>
          (onOwn || !between(target)) &&
          (!(overlapsAcross(target, own) || overlapsAcross(target, seat)) ||
            off(target) >= off(own)),
      );
    };
  };
  // One of a run of targets side by side, each narrower than a key and less than a key
  // apart, as adjacent footnote markers are: no seat says which of the run it names.
  const bunched = ({ start, target }: T) =>
    target.width < start.height &&
    targets.some(
      (other) =>
        other.width < start.height &&
        !sameBox(other, target) &&
        !encloses(other, target) &&
        !encloses(target, other) &&
        other.top < target.bottom &&
        target.top < other.bottom &&
        Math.max(other.left - target.right, target.left - other.right) < start.height,
    );
  // One of a column of rows closer together than a chip is tall.
  const listed = ({ start, target }: T) =>
    targets.some(
      (other) =>
        overlapsAcross(other, target) &&
        (other.bottom <= target.top || target.bottom <= other.top) &&
        Math.abs(other.left - target.left) < start.width &&
        Math.abs(other.top - target.top) < start.height,
    );
  const seated: Box[] = [];
  const seatsOf = (face: T): Corner[] => {
    const { start, target, placement = "corner" } = face;
    // Level with the target's first line, as a row's chip is with its row.
    const level =
      target.top + (Math.min(target.height, 2 * start.height) - start.height) / 2;
    const out = ({ left, top }: Corner, columns: number) => ({
      left: left - columns * (widest + apart),
      top,
    });
    if (placement === "corner" && listed(face)) {
      const row = { left: start.left + (start.width - widest) / 2, top: level };
      return [row, out(row, 1), out(row, 2)];
    }
    const { left, top } = start;
    const step = start.height + clear;
    const corner = [
      { left, top },
      { left, top: level + clear },
      { left, top: top + step },
      { left, top: top - step },
    ];
    if (placement === "corner") return corner;
    const before = { left: target.left - start.width - clear, top: level };
    const above = { left: target.left, top: target.top - step };
    // The targets of a nest can all want the seat before one line, so it has as many
    // seats as the nest has levels.
    const levels = Math.max(
      ...targets.map((other, at) =>
        sameBox(other, target) || encloses(target, other) ? depths[at]! : 0,
      ),
    );
    const room = Math.ceil((before.left - viewport.left - band) / (widest + apart));
    const columns = upTo(Math.min(room, Math.max(1, levels))).map((at) =>
      out(before, at),
    );
    const holds = targets.some((other) => encloses(target, other));
    const beneath = (holds ? seated : [])
      .map(({ bottom }) => ({ ...before, top: bottom + clear }))
      .filter(({ top }) => top > level && top <= level + (levels + 1) * step)
      .toSorted((one, other) => one.top - other.top);
    const outside =
      placement === "before"
        ? [before, ...columns, above, ...beneath]
        : [above, before, ...columns];
    return [
      ...outside.filter((at) => !overlaps(inWindow(face, at), target)),
      ...corner,
      ...beneath,
    ];
  };
  const boxes = new Map<T, { box: HintBox; withheld: boolean }>();
  const innermostFirst = faces
    .map((face, at) => ({ face, depth: depths[at]! }))
    .toSorted((one, other) => other.depth - one.depth);
  for (const { face } of innermostFirst) {
    const seats = seatsOf(face).map((at) => inWindow(face, at));
    const reads = readsAs(face.target);
    const barriers = face.barriers ?? [];
    const clearOf = (taken: readonly Box[]) =>
      seats.find(
        (seat) => !taken.some((other) => overlaps(other, seat)) && reads(seat),
      );
    const box = bunched(face) ? undefined : clearOf([...barriers, ...seated]);
    boxes.set(face, { box: box ?? clearOf(barriers) ?? seats[0]!, withheld: !box });
    if (box) seated.push({ ...box, left: box.left - apart, right: box.right + apart });
  }
  // A nest with no room side by side stands in one column, the outermost at its head.
  const canTake = ({ start, target, barriers = [] }: T, seat: HintBox) =>
    start.width === seat.width &&
    !barriers.some((other) => overlaps(other, seat)) &&
    readsAs(target)(seat);
  for (const { face: outer } of innermostFirst.toReversed())
    for (const { face: inner } of innermostFirst) {
      const [over, under] = [boxes.get(outer)!, boxes.get(inner)!];
      if (
        !over.withheld &&
        !under.withheld &&
        over.box.top > under.box.top &&
        overlapsAcross(over.box, under.box) &&
        encloses(outer.target, inner.target) &&
        canTake(outer, under.box) &&
        canTake(inner, over.box)
      ) {
        boxes.set(outer, under);
        boxes.set(inner, over);
      }
    }
  return faces.map((face) => ({ face, ...boxes.get(face)! }));
}

// Whether the scene arming paints is still arriving. Chrome may be on its way to its
// rest, as the floating panel's box is while it takes the size of a view the user opened
// as they pressed, revealing the view's rows only as its edges reach them, so a row
// below the edge reads as covered. A motion on the document's timeline may not yet have
// drawn a frame past its start, as a fade that began at the press stands at opacity 0
// until then, which a busy host can put off past the frame arming paints. Only a motion
// that moves forward on the document's timeline ever passes its start: a scroll-driven
// one whose scroller can't scroll stays pending until it can, and one held at a rate of
// zero stands at its start for good.
const arriving = () =>
  !sameBoxes(coverBoxes(), coverBoxes(null, { rest: true })) ||
  document
    .getAnimations()
    .some(
      (played) =>
        played.timeline === document.timeline &&
        played.playState === "running" &&
        played.playbackRate > 0 &&
        (played.pending || Number(played.currentTime ?? 0) <= 0),
    );

const frame = () => new Promise((drawn) => nextFrame(() => drawn(undefined)));
// Looks again each frame while the scene is arriving and `wanted` still holds, so a map
// disarmed meanwhile stops looking.
const arrived = (wanted: () => boolean): Promise<unknown> | undefined =>
  wanted() && arriving() ? frame().then(() => arrived(wanted)) : undefined;
// Settles once the scene arming paints has been drawn (`arm`), the frame a scroll just
// written draws (dom/arrivals.js, `scrollDrawn`) or else two frames, and has arrived.
const armingDrawn = (wanted: () => boolean) =>
  Promise.resolve(scrollDrawn() ?? frame().then(frame)).then(() => arrived(wanted));

// What a chip says, the same way in every map (`HintChip`): its member's code, as keys
// with those the user has typed so far marked, whether the walk stands on it, and what
// its caller marks it with. Where the character routes are off it names the key that
// takes it, Enter, and shows only while the walk stands on it (`shows`): every such
// chip is drawn and seated with that face, and only the one the walk stands on wears
// its marks. `inside` hangs it inside its target's top edge, for a target that starts
// above the window. A chip that doesn't show keeps its seat and its box, hidden, so a
// walk or a letter that shows it finds it seated.
const HintChipFace = Schema.Struct({
  key: Schema.String,
  code: Schema.String,
  typed: Schema.String,
  current: Schema.Boolean,
  native: Schema.Boolean,
  className: Schema.String,
  inside: Schema.Boolean,
  marks: Schema.Record(Schema.String, Schema.String),
  shows: Schema.Boolean,
});
type HintChipProps = typeof HintChipFace.Type;
const ENTER = { text: spell("Enter"), keys: [spell("Enter")], spoken: "Enter" };
const TAKE = keySequenceModel([{ ...ENTER, state: "neutral" }]);
const TAKEN = keySequenceModel([{ ...ENTER, state: "pressed" }]);
const hintChip = (h: Html.H<never>, face: HintChipProps) => {
  const { code, typed, current, native, className, inside, marks, shows } = face;
  const chip = native
    ? h.span
        .class("lf-key-hint", current && "lf-current", inside && "lf-in")
        .attr("data-lf-hint-native", current ? "Enter" : undefined)
    : h.span
        .class(
          "lf-key-badge lf-key-hint",
          className,
          current && "lf-current",
          inside && "lf-in",
        )
        .attr("data-lf-hint-code", code)
        .attrs(marks);
  return chip
    .style({ visibility: shows ? undefined : "hidden" })
    .children(
      KeySequence(
        h,
        native ? TAKE : keySequenceModel(progressSteps([...code], [...typed])),
      ),
    );
};

// What a caller says of each member's chip: the key that keeps its seat from one
// paint to the next, the class its layer's rules name its chips by, whether it hangs
// inside its target (`inside`), and the caller's own data marks.
export type ChipFace = {
  key: string | number;
  className: string;
  inside?: boolean;
  marks?: Readonly<Record<string, string>>;
};

/** Notice words for an unavailable or unmatched shortcut sequence, drawn with standard
 *  keycaps (`KeySequence`). "Here" keeps them true of a shortcut that exists but has
 *  nothing to reach now, as `g b` with no earlier thread. */
const noShortcutWords = (steps: readonly string[]): readonly WordPart[] => [
  leafSays("No "),
  keyWords(steps),
  leafSays(" shortcut here"),
];

export type HintSessionOptions<C extends { code: string }> = {
  read: (held: HeldCodes) => C[];
  identity: (candidate: C) => Element;
  kept?: (candidate: C) => boolean;
  layout: (candidates: C[]) => {
    candidate: C;
    face: ChipFace;
    left: number;
    top: number;
    target: HintBox;
    placement: HintPlacement;
  }[];
  take: (candidate: C) => unknown;
  /** Called with the typed key when it matches no hint, in place of keeping the map
   * open with a default miss notice (e.g. Go-to bounces out of the sequence). */
  onMiss?: (key: string, say: Say) => void;
  words: { describe: (candidate: C) => string; all: string };
};
/** The commands of a map's walk (`hintWalkRows`), each named under `id`, and the words of
 *  the one that takes the member the walk stands on. */
type HintWalk = { id: string; choose: { title: string; description?: string } };
/** The live region and notices, which a vocabulary's Command hands each step it runs. */
type Say = NotificationsService;

/** A member's chip as its map reads now: what it says (`HintChipProps`), the seat it
 *  keeps from one paint to the next (`key`), the target it names and where it asks to
 *  stand (`at`, `target`, `placement`), and whether it shows: the narrowing keeps it and
 *  the character routes show it, or the walk stands on it. */
type HintChip = HintChipProps & {
  element: Element;
  at: { left: number; top: number };
  target: HintBox;
  placement: HintPlacement;
};
// What a chip's view draws of it (`hintChip`).
const faceOf = ({
  key,
  code,
  typed,
  current,
  native,
  className,
  inside,
  marks,
  shows,
}: HintChip): HintChipProps => ({
  key,
  code,
  typed,
  current,
  native,
  className,
  inside,
  marks,
  shows,
});
/** The chip taken as a map ended, by its code, and where its keys stood in the window,
 *  where its afterimage stands. */
type Taken = { code: string; native: boolean; left: number; top: number };
/** What a map's layer seats (`hintChips`): every member's chip in map order, whether the
 *  page is moving, the boxes the chrome covered when the scene was measured at rest, and
 *  the chip taken as the map ended (`Taken`). */
type HintChips = {
  chips: readonly HintChip[];
  moving: boolean;
  barriers: readonly Box[];
  taken: Taken | null;
};

/** A member as the scene was measured: where its chip asks to stand and what its caller
 *  marks it with (`ChipFace`). */
type HintPlan<C> = {
  candidate: C;
  face: ChipFace;
  element: Element;
  at: { left: number; top: number };
  target: HintBox;
  placement: HintPlacement;
};
/** The scene a map stands on, which its session measures at the browser's edge (`paint`):
 *  the members read, their plans, whether the page is moving, and the chrome's covers
 *  as they stood at rest. */
type HintScene<C> = {
  members: readonly C[];
  plans: readonly HintPlan<C>[];
  moving: boolean;
  barriers: readonly Box[];
};

/** What a map's layer asks of its session (`createHintSession`, `measure`), which the
 *  vocabulary's module provides from the session the chrome makes: to measure the
 *  scene again once a draw of the document's tree has committed, since a draw can bring
 *  chrome over a member or take one away (`drawn`), and to read it again once a scroll
 *  settles or the window resizes, which moves the members (`moved`). Each measures in
 *  the next frame's pass, or in the running one, while the map is armed. */
export type HintMeasure = Readonly<{ drawn: () => void; moved: () => void }>;

/* The placement of one map's chips in the layer its view draws (`hintChips`), for as
   long as the layer stands. It takes the chips its map reads as args, once the draw that
   shows them has committed, and keeps only the geometry: where each seat stands. It also
   asks its session to measure the scene (`HintMeasure`) as the tree draws, the page
   settles from a scroll or the window resizes, and as the map's state asks to be read
   again (`stale`), as the character routes turning on or off do.

   A paint at rest seats every member's chip, whatever narrowing or character routes
   leave showing, so a walk or a letter that shows another chip finds it seated. It
   seats them again only where the seats no longer stand for the map: a new reading of
   the scene, chrome covering other boxes than the seats were measured against, or a
   chip that shows with no home. Otherwise, and through a scroll, each chip stays in the
   seat it stands in, and the view draws what it says. */
const placeHints = <I>(
  name: string,
  { homes, stale }: Pick<HintState<{ code: string }>, "homes" | "stale">,
  measure: Context.Key<I, HintMeasure>,
) =>
  Mount.make(
    `${name}.seat`,
    { args: { chips: Schema.declare((u: unknown): u is HintChips => u !== null) } },
    (layer: HTMLElement, _args, changes) =>
      Effect.gen(function* () {
        const scene = yield* measure;
        yield* Renderer.onFlush({ after: scene.drawn });
        const stopScrolls = watchScrollEnds(scene.moved);
        window.addEventListener("resize", scene.moved, { passive: true });
        yield* registered(() => watchCovers(scene.moved));
        yield* registered(() => watchLayerChanges(scene.moved));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            stopScrolls();
            window.removeEventListener("resize", scene.moved);
          }),
        );
        yield* Stream.runForEach(Atom.toStream(stale.atom), (again) =>
          Effect.sync(() => {
            if (again) scene.drawn();
          }),
        ).pipe(Effect.forkScoped);
        // What the seats were measured against: each chip's code and target, and the
        // chrome's covers.
        let seated: {
          chips: readonly HintChip[];
          barriers: readonly Box[];
        } | null = null;
        yield* Effect.addFinalizer(() => Effect.sync(() => homes.place(layer, [])));
        const draw = ({ chips, barriers }: HintChips) => {
          // What each member keeps clear of is read before any chip is measured, so the
          // reads share the layout the paint began with.
          const kept = chips.map((chip) => coverBoxes(chip.element));
          const drawn = chips.flatMap((chip, index) => {
            const seat = homes.node(chip.key);
            return seat instanceof HTMLElement
              ? [
                  {
                    chip,
                    start: chipBox(seat, chip.at),
                    target: chip.target,
                    placement: chip.placement,
                    barriers: kept[index] ?? [],
                  },
                ]
              : [];
          });
          const band =
            parseFloat(
              getComputedStyle(document.documentElement).getPropertyValue(
                "--lf-focus-ring-w",
              ),
            ) || 0;
          const placed = seatHints(drawn, { band, viewport: layoutWindow() });
          seated = { chips, barriers };
          homes.place(
            layer,
            placed.map(({ face: { chip, start }, box, withheld }) =>
              chipItem({
                key: chip.key,
                target: chip.element,
                at: chip.at,
                start,
                box,
                withheld,
              }),
            ),
          );
        };
        // Whether the seats still stand for `chips`: the same members with the same codes
        // over the same boxes, as a scene read again where nothing moved leaves them.
        const standing = ({ chips, barriers }: HintChips) => {
          const was = seated?.chips;
          if (
            !seated ||
            !was ||
            was.length !== chips.length ||
            chips.some(
              ({ key, code, target }, at) =>
                was[at]?.key !== key ||
                was[at]?.code !== code ||
                !sameBox(was[at]!.target, target),
            )
          )
            return false;
          return (
            chips.every(({ key, shows }) => !shows || homed(homes.node(key))) &&
            sameBoxes(barriers, seated.barriers)
          );
        };
        yield* Stream.runForEach(changes, ({ chips: read }) =>
          Effect.sync(() => {
            if (!read.chips.length) {
              seated = null;
              homes.place(layer, []);
            } else if (!read.moving && !standing(read)) draw(read);
          }),
        ).pipe(Effect.forkScoped);
        return Component.noop;
      }),
  );

// The pressed afterimage a taken chip leaves where it stood, on a single-phase exit on an
// accelerating curve (tokens.css, "A tint or a fade keeps a curve of its own"): the
// pressed `--lf-ok` state arrives at 0 ms, stays legible across the opening frames
// without a flat hold phase, and clears cleanly with no dim tail. It ends once the
// motion has finished, or at once where none plays, and its going cancels a motion
// still running.
const Fade = Mount.make("Hints.afterimage", {}, (ghost: HTMLElement) => {
  // The layer's time, which the ghost inherits.
  const duration = motionTime("--lf-motion-hint-confirm", ghost.parentElement ?? ghost);
  const motion =
    duration > 0
      ? playMotion(
          ghost,
          [
            { opacity: 1, transform: "scale(1)" },
            { opacity: 0, transform: "scale(0.96)" },
          ],
          { duration, easing: "cubic-bezier(0.4, 0, 1, 1)" },
        )
      : null;
  return motion
    ? Effect.promise(() => motion.finished.then(nothing, nothing)).pipe(
        Effect.onInterrupt(() => Effect.sync(() => motion.cancel())),
      )
    : Effect.void;
});
const nothing = () => undefined;

/** One vocabulary's map as its views and keys read it, which the vocabulary's module
 *  declares once, at its top level, with its walk (`HintWalk`), and its session writes
 *  (`createHintSession`): the letters typed toward a code, where the audible walk
 *  stands in the members the letters leave (-1 where no hint has been heard), whether
 *  an armed map is yet to be read, the members the caller's `kept` keeps, a count of
 *  misses, each of which stands until the next valid step or the map's end, whether the
 *  scene is to be read again, the scene as measured (`HintScene`), and the chip taken as
 *  the map ended. `offered` says whether the map may hold a member: until it is read it
 *  may, so the rows and words that read it stand as they will for a map that holds
 *  members, and change only where the reading finds none. `chips` is what the map's
 *  layer seats, read from all of them, and `homes` where its seats stand. */
export function hintState<C extends { code: string }>(walk: HintWalk) {
  const typed = createStateAtom("");
  const walkAt = createStateAtom(-1);
  const unread = createStateAtom(false);
  const mapped = createStateAtom<readonly C[]>([]);
  const scene = createStateAtom<HintScene<C>>({
    members: [],
    plans: [],
    moving: false,
    barriers: [],
  });
  const taken = createStateAtom<Taken | null>(null);
  return {
    walk,
    typed,
    walkAt,
    unread,
    mapped,
    miss: createStateAtom(0),
    offered: Atom.make((get) => get(unread.atom) || get(mapped.atom).length > 0),
    // Whether the scene has moved or changed meaning since it was read, so the next
    // paint at rest reads it again.
    stale: createStateAtom(false),
    scene,
    taken,
    homes: paintHomes(`${walk.id}.chips`),
    // Each member's chip says its code with the letters typed so far marked, and is the
    // walk's where the walk stands on it. Where the character routes are off it names
    // the key that takes it, Enter, and shows only while the walk stands on it.
    chips: Atom.make((get): HintChips => {
      const { plans, moving, barriers } = get(scene.atom);
      const letters = get(typed.atom);
      const hinted = get(mapped.atom).filter(({ code }) => code.startsWith(letters));
      const heard = hinted[get(walkAt.atom)];
      const kept = new Set<C>(hinted);
      const quick = get(quickShortcutsAtom);
      return {
        chips: plans.map(({ candidate, face, element, at, target, placement }) => {
          const current = candidate === heard;
          const native = ![...candidate.code].every((key) =>
            bindingEnabledFor(key, quick),
          );
          return {
            key: String(face.key),
            code: candidate.code,
            // Only a chip the map keeps marks the letters typed, so a letter redraws
            // only those.
            typed: kept.has(candidate) ? letters : "",
            current,
            native,
            className: face.className,
            inside: face.inside ?? false,
            marks: face.marks ?? {},
            element,
            at,
            target,
            placement,
            shows: kept.has(candidate) && (!native || current),
          };
        }),
        moving,
        barriers,
        taken: get(taken.atom),
      };
    }),
  };
}
type HintState<C extends { code: string }> = ReturnType<typeof hintState<C>>;

// The scene a vocabulary reads has changed meaning, as the character routes its chips
// may show have: the letters typed and the walk start over, and the scene is read
// again, which the map's layer asks of its session (`placeHints`).
function restale<C extends { code: string }>({
  miss,
  typed,
  walkAt,
  stale,
}: HintState<C>) {
  if (miss.peek()) miss.set(0);
  typed.set("");
  walkAt.set(-1);
  stale.set(true);
}
const HintsMessage = UiSchema.TaggedEnum({ ShortcutsChanged: {}, Faded: {} });
/** A vocabulary's chips, a view the chrome draws (document-root.js) of `state`'s chips
 *  in a layer of `className`, drawing none while `hidden` holds: each chip in its seat
 *  (chip-seats.js), which the layer's Mount places (`placeHints`), asking the session
 *  that `measure` names to measure the scene, and the afterimage of the chip taken as
 *  the map ended, where it stood, until it has faded or the next map arms. Paint chrome,
 *  so it says nothing to a screen reader: the live region and the walk say the same map.
 *  Quick shortcuts decide which characters its chips may show, so the map is read again
 *  as they turn on or off (`restale`). */
export const hintChips = <C extends { code: string }, I>(
  name: string,
  state: HintState<C>,
  className: string,
  measure: Context.Key<I, HintMeasure>,
  hidden: (get: AtomRead) => boolean = () => false,
) => {
  const Chips = UiAtom.share(state.chips, { name: `${name}.chips` });
  const Hidden = UiAtom.share(
    Atom.make((get) => hidden(get)),
    { name: `${name}.hidden` },
  );
  const Restale = Command.make(`${name}.restale`, {}, () =>
    Effect.sync(() => {
      restale(state);
      return Component.noop;
    }),
  );
  const Faded = Command.make(`${name}.faded`, {}, () =>
    Effect.sync(() => {
      state.taken.set(null);
      return Component.noop;
    }),
  );
  const PlaceHints = placeHints(name, state, measure);
  const Seats = chipSeats(name, state.homes, HintChipFace, hintChip);
  return Html.component({
    name,
    model: Schema.Null,
    message: HintsMessage,
    reads: {
      chips: Chips,
      // A layer put away takes its afterimage with it.
      hidden: {
        provider: Hidden,
        onChange: (hidden) => (hidden ? HintsMessage.Faded() : undefined),
      },
      shortcuts: {
        provider: QuickShortcuts,
        onChange: () => HintsMessage.ShortcutsChanged(),
      },
    },
  }).make({
    init: () => null,
    update: {
      ShortcutsChanged: ($) => $.run(Restale.make({})),
      Faded: ($) => $.run(Faded.make({})),
    },
    view: (h) => {
      if (h.reads.hidden) return contents(h, []);
      const { chips, taken } = h.reads.chips;
      return h.div
        .class(className)
        .attr("aria-hidden", "true")
        .onMount(PlaceHints({ chips: h.reads.chips }))
        .children(
          Seats(h, {
            key: "seats",
            props: {
              faces: chips.map(faceOf),
            },
          }),
          taken
            ? h.span
                .key(`taken:${taken.code}`)
                .class("lf-hint-confirm")
                .attr("data-lf-hint-confirm", taken.code)
                .style({ left: layoutPx(taken.left), top: layoutPx(taken.top) })
                .onMount(Fade({}).pipe(Mount.map(() => HintsMessage.Faded())))
                .children(
                  KeySequence(
                    h,
                    taken.native
                      ? TAKEN
                      : keySequenceModel(
                          progressSteps([...taken.code], [...taken.code]),
                        ),
                  ),
                )
            : null,
        );
    },
  });
};

/** The walk's own rows over a vocabulary's map, so both vocabularies offer Tab,
 *  Shift+Tab and Enter alike, each in its own scope: Tab and Shift+Tab while the map may
 *  hold a member (`offered`), Enter while the walk stands on one. They read the walk
 *  through `get`, so the keys follow it. The vocabulary's press hands each of them to
 *  its session (`pressWalk`). */
export const hintWalkRows =
  <C extends { code: string }>({
    offered,
    walkAt,
    walk: { id, choose },
  }: HintState<C>) =>
  (get: AtomRead): KeyRow[] => {
    const walks = get(offered) ? "runs" : "unavailable";
    return [
      {
        command: `${id}.next`,
        title: "Step to the next visible target",
        keys: ["Tab"],
        repeat: true,
        does: walks,
      },
      {
        command: `${id}.previous`,
        title: "Step to the previous visible target",
        keys: ["Shift+Tab"],
        repeat: true,
        does: walks,
      },
      {
        command: `${id}.choose`,
        title: choose.title,
        ...(choose.description !== undefined && { description: choose.description }),
        keys: ["Enter"],
        travels: true,
        does: get(walkAt.atom) >= 0 ? "runs" : "unavailable",
      },
    ];
  };

/* One armed map over a caller's scene, written to the vocabulary's `hintState`.

   `read` takes one reading of the scene: which members the map holds, what codes name
   them, and the box each stands in, each member carrying its `code` and its `rect`
   because both are the caller's. A chip's place among its neighbours and its own box
   come from that one reading, since derived from different readings they put the chip
   where neither reading said. The answer is held until the scene moves, so `kept` and a
   typed letter narrow the map without recoding it, and `layout` only turns each member
   into the face it shows and where it asks to stand. `identity` names the element a
   walk and a re-read recognize a member by. `kept` narrows the map to the members a
   caller's filter keeps, as a typed letter narrows it to the codes that begin with it.

   Seats belong to the whole map. A paint that seats chips seats every member's, and
   narrowing the map, by a letter or by `kept`, hides the chips it rules out and moves
   none, so the chips the user is reading stay where they stood. A walk holds the seats
   too, and shows the chip it stands on where that chip was withheld. A paint between
   readings measures nothing, and a chip draws only where what it says changed, so a Tab
   redraws the two chips it moves between and a typed letter those whose codes start
   with it, however many the map holds. The map is read and seated again once a scroll
   settles, on a resize, when the chrome comes to cover other boxes, as a panel view the user
   opens does, when a member leaves the document, and when the caller invalidates it, and
   once more if the scene was still arriving then (`arriving`). A
   member's code stays its own until the map is disarmed, in view or not (`HeldCodes`), so
   neither a new version nor a scroll changes what a key the user has read takes.
   Between readings a chip rides its target by its anchor (chip-seats.js), so a
   page that moves under the map, as a revision or an opening disclosure does, moves
   the chips with what they name and changes no letter the user has read. Rejected:
   measuring every member again on each paint to notice a move, a hit test per chip,
   which made each Tab cost what the map held.

   Each chip keeps clear of the boxes the chrome covers, but for the surface its own
   member stands on (`coverBoxes`), so the chip naming a tab of the floating panel
   stands on the panel; the map is read again when any cover moves.
   A map stands through a scroll once it has stood still long enough to be read: its
   chips ride with the things they name (chip-seats.js), so the codes the user is
   reading stay where they were read and stay pressable, while membership and seats
   wait for the scene to settle. A map armed into a page already in flight has stood
   still for nobody, and shows nothing until it settles rather than putting codes on a
   scene that is leaving. */
export function createHintSession<C extends { code: string }>(
  state: HintState<C>,
  {
    read,
    identity,
    kept = () => true,
    layout,
    take: takeCandidate,
    onMiss,
    words,
  }: HintSessionOptions<C>,
) {
  const { typed, walkAt, unread, mapped, miss, stale, scene } = state;
  const { id } = state.walk;
  let armed = false;
  let candidates: C[] = [];
  const held = new Map<Element, string>();
  // Whether the caller has narrowed the map since it was armed (`narrow`).
  let narrowed = false;
  // The walk's commands (`hintWalkRows`).
  const WALK = {
    next: `${id}.next`,
    previous: `${id}.previous`,
    choose: `${id}.choose`,
  };
  const clearMiss = () => {
    if (miss.peek()) miss.set(0);
  };
  const NO_SCENE: HintScene<C> = {
    members: [],
    plans: [],
    moving: false,
    barriers: [],
  };

  // A taken chip leaves its afterimage where its keys stood as the map ends, if it showed
  // in its home and motion plays (`hintChips`). A chip withheld for want of room, or one
  // the narrowing or the character routes hide, leaves none.
  const flashChip = (candidate: C) => {
    if (!motionPlays()) return;
    const plan = scene.peek().plans.find((one) => one.candidate === candidate);
    const seat = plan ? state.homes.node(String(plan.face.key)) : null;
    const face = seat?.firstElementChild;
    if (
      !homed(seat) ||
      !(face instanceof HTMLElement) ||
      !face.checkVisibility({ visibilityProperty: true })
    )
      return;
    const { left, top } = face.getBoundingClientRect();
    state.taken.set({ code: candidate.code, native: !enabled(candidate), left, top });
  };

  // The chip of `code` is taken by its key, as a page key a target wears is, and the map
  // ends; a map not yet read has none.
  function confirm(code: string) {
    const match = hinted().find((candidate) => candidate.code === code);
    if (match) flashChip(match);
  }

  const hinted = () =>
    mapped.peek().filter(({ code }) => code.startsWith(typed.peek()));
  const readScene = () => {
    const found = read(held);
    for (const one of found) held.set(identity(one), one.code);
    return found;
  };
  // Reads a map armed but not yet read, for a key that needs it before the scene arming
  // paints has been drawn (`arm`).
  // The map is read and held as one change, so what it offers (`offered`) never reads
  // empty between the two.
  const ready = () => {
    if (!unread.peek()) return;
    Atom.batch(() => {
      unread.set(false);
      hold(readScene());
    });
  };
  const enabled = (candidate: C) => [...candidate.code].every(bindingEnabled);

  // Every way the map is replaced whole puts the user back at its head, with no letters
  // typed and nothing heard. Whether the page is moving is a fact about the page rather
  // than about the map (dom/arrivals.js, `scrolling`).
  function hold(found: C[]) {
    typed.set("");
    walkAt.set(-1);
    stale.set(false);
    candidates = found;
    mapped.set(found.filter(kept));
    return found;
  }

  // Read the scene again, keeping the walk on the target it had heard.
  function readAgain() {
    const heard = hinted()[walkAt.peek()];
    hold(readScene());
    walkAt.set(
      heard
        ? hinted().findIndex((candidate) => identity(candidate) === identity(heard))
        : -1,
    );
  }

  // A recent scroll, such as the preceding walk's, leaves an anchored box where
  // it stood until the next rendering update (dom/arrivals.js, `scrollDrawn`), so a map
  // read then would name a margin entry the thread card the walk opened is arriving to
  // cover, and Tab would walk to it. Arming changes the scene too, in the frame it
  // paints: a decision's picks show again once their digits go. A panel view the user
  // opened as they pressed shows all its controls only once its fade has begun and the
  // panel's box has reached its new size (`arriving`). So the map is read once that scene
  // is drawn and has arrived, and shows no chip before then (`paint`). A key typed
  // meanwhile reads it at once (`ready`), and it is read again once the scene has
  // arrived unless a letter typed meanwhile holds it, so no code the user sees changes
  // as the map settles. Until it is read, the map may hold members (`offered`), so a
  // caller's rows and words change once, where the reading finds none, rather than going
  // as `g` is pressed and coming back as the chips show. `then` hears what the map found,
  // unless the user has typed, walked, narrowed or missed meanwhile. Rejected: reading the map as it is
  // armed as well, for a key typed in those frames, which tested every member in view
  // twice on each arming.
  let reading: Promise<unknown> | null = null;
  function arm(then: (found: C[]) => void = () => {}): Promise<void> {
    clearMiss();
    state.taken.set(null);
    scene.set(NO_SCENE);
    armed = true;
    hold([]);
    held.clear();
    unread.set(true);
    narrowed = false;
    const drawn: Promise<unknown> = (reading = armingDrawn(
      () => armed && reading === drawn,
    ));
    return drawn.then(() => {
      if (!armed || reading !== drawn) return;
      reading = null;
      // A letter, a walk, a narrowing or a miss meanwhile has answered in its own words,
      // which the map's would cut off.
      const answered =
        typed.peek() !== "" || walkAt.peek() >= 0 || narrowed || miss.peek() > 0;
      if (unread.peek()) ready();
      else if (!typed.peek()) readAgain();
      if (!answered) then(candidates);
      measure();
    });
  }

  function disarm() {
    armed = false;
    cancelRender(measuring);
    measuring = 0;
    reading = null;
    unread.set(false);
    clearMiss();
    hold([]);
    held.clear();
    scene.set(NO_SCENE);
  }

  // What the caller's `kept` keeps has changed, as a filter comes or goes: the map keeps
  // its reading and its seats, and shows the members `kept` keeps with no letters typed.
  // It answers them, for a caller that speaks their number in this press.
  function narrow() {
    ready();
    clearMiss();
    typed.set("");
    walkAt.set(-1);
    narrowed = true;
    mapped.set(candidates.filter(kept));
    return mapped.peek();
  }

  function take(candidate: C | undefined, say: Say) {
    clearMiss();
    const current = readScene();
    const found =
      candidate && current.find((one) => identity(one) === identity(candidate));
    if (found) {
      flashChip(candidate);
      return takeCandidate(found);
    }
    hold(current);
    say.announce("That target is no longer visible. The hints are reset.");
    measure();
  }

  function reportMiss(steps: readonly string[], say: Say) {
    const stamp = miss.peek() + 1;
    miss.set(stamp);
    const said = noShortcutWords(steps);
    say.announce(armed ? `${wordsText(said)}. The current hints are unchanged.` : said);
    say.notice(said, {
      announce: false,
      stands: (get) => get(miss.atom) === stamp,
    });
    say.gesture("error");
  }

  function type(key: string, say: Say) {
    ready();
    const next = typed.peek() + key;
    if (!mapped.peek().some(({ code }) => code.startsWith(next))) {
      if (onMiss) onMiss(key, say);
      else reportMiss([...typed.peek(), key], say);
      return;
    }
    clearMiss();
    typed.set(next);
    walkAt.set(-1);
    const complete = hinted().find(({ code }) => code === next);
    if (complete) return take(complete, say);
    say.announce(`${counted(hinted().length, "target")} left.`);
  }

  function walk(direction: Step, say: Say) {
    ready();
    const targets = hinted();
    if (!targets.length) return;
    clearMiss();
    // Nothing heard yet, the walk starts at whichever end it walks from. Every hint
    // stands on screen, so the step says no position.
    const at = ListNavigation.step(walkAt.peek(), targets.length - 1, direction);
    walkAt.set(at);
    const target = targets[at]!;
    const said = words.describe(target);
    const stop = /[.!?]$/.test(said) ? "" : ".";
    const heard = `${enabled(target) ? `Hint ${target.code}: ` : ""}${said}${stop}`;
    // The key that takes it, as the keyboard reads it once the walk has moved.
    say.announce(
      (get) => `${heard} ${sayKeys(get, ({ command }) => command === WALK.choose)}`,
    );
  }

  // One letter back, or nothing to give back. The caller's Escape rung continues to its
  // own next step on false.
  function backOneLetter(say: Say) {
    const letters = typed.peek();
    if (!letters) return false;
    clearMiss();
    typed.set(letters.slice(0, -1));
    walkAt.set(-1);
    say.announce(typed.peek() ? `Hint ${typed.peek()}.` : words.all);
    return true;
  }

  // Runs the walk's `command`, answering whether it was one of the walk's.
  function pressWalk(command: string, say: Say) {
    switch (command) {
      case WALK.next:
        walk(1, say);
        return true;
      case WALK.previous:
        walk(-1, say);
        return true;
      case WALK.choose:
        take(hinted()[walkAt.peek()], say);
        return true;
    }
    return false;
  }

  // The measurement at the browser's edge, in the frame's pass: whether the page is
  // moving, the chrome's covers, and the scene read again where it has moved or changed
  // meaning, its members laid out where their chips ask to stand. What each chip says
  // and whether it shows is read from the map's state (`hintState`, `chips`), so a
  // letter or a step of the walk draws without this.
  function paint() {
    if (!armed || !documentHoldsKeys()) {
      if (scene.peek().plans.length) scene.set(NO_SCENE);
      return;
    }
    // A page in flight, or a map whose arming hasn't yet been drawn (`arm`).
    const moving = scrolling() || scrollDrawn() !== null || reading !== null;
    const detached = candidates.some((candidate) => !identity(candidate).isConnected);
    const barriers = coverBoxes();
    const seen = scene.peek();
    // Chrome the user has opened over the page, such as a panel view, covers other boxes
    // than the seats were measured against.
    const covered = seen.plans.length > 0 && !sameBoxes(barriers, seen.barriers);
    // Only at rest and with no letters typed: a partly typed code freezes the map until
    // the user completes or backs out of that prefix.
    if (
      !moving &&
      !typed.peek() &&
      (stale.peek() || covered || detached || !candidates.length)
    ) {
      readAgain();
      arrived(() => armed)?.then(moved);
    }
    // A scroll holds the seats: their covers stay those measured at rest.
    const plans =
      seen.members === candidates
        ? seen.plans
        : layout(candidates).map(
            ({ candidate, face, left, top, target, placement }) => ({
              candidate,
              face,
              element: identity(candidate),
              at: { left, top },
              target,
              placement,
            }),
          );
    if (
      plans !== seen.plans ||
      moving !== seen.moving ||
      (!moving && !sameBoxes(barriers, seen.barriers))
    )
      scene.set({
        members: candidates,
        plans,
        moving,
        barriers: moving ? seen.barriers : barriers,
      });
  }

  // The scene measured in the frame's pass, the asks before it runs taken as one, while
  // the map is armed (`HintMeasure`): a map at rest measures nothing.
  let measuring = 0;
  function measure() {
    if (!armed) return;
    measuring ||= nextRender(() => {
      measuring = 0;
      paint();
    });
  }
  // A page that moves under an armed map makes opaque labels temporarily untrustworthy,
  // so the map is read again once the scroll settles and the browser has drawn where it
  // left the page: the runtime's own scroll ends before the update that moves what is
  // anchored to the page (`arm`). Only while armed: what the page says of a map at rest
  // holds at every scroll position, no list's membership moving with the page.
  function moved() {
    if (!armed) return;
    stale.set(true);
    measure();
    scrollDrawn()?.then(measure);
  }

  return {
    arm,
    backOneLetter,
    confirm,
    disarm,
    invalidate: () => {
      restale(state);
      measure();
    },
    measure: { drawn: measure, moved } satisfies HintMeasure,
    narrow,
    prefix: (get: AtomRead = readAtom) => get(typed.atom),
    pressWalk,
    ready,
    reportMiss,
    type,
  };
}
