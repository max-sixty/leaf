/* Where a keyboard walk stands, what Leaf's panel says of it, and the walk over a flat
   list of focusable rows (`rowWalk`). Walk owners keep their list and motion. Native
   focus traversal and gestures that rearrange state are not walks through a named list.

   The owner says facts, and the panel decides what to show: what one stop is (`noun`),
   where the walk stands, the stops that bound a list on screen (`list`), for a list of
   Leaf's own the fact where the user stands whose list it walks (`about`), as a
   comparison's changes are the comparison's, and, where its stops have a standing, as
   the thread walk's threads and drafts and On Me's items do, each stop's mark (`marks`,
   `StopMark`), which the panel draws as a pip per stop. Leaf's panel then says only
   what the screen doesn't, each surface by the words it already shows (`walkWords`),
   and a listener hears the whole position, which the owner announces, since a listener
   sees no list. The user asked for this over each owner choosing what the panel shows,
   which no owner could choose right where the panel's own words already named the list.
   A position names its list wherever it says one, a list on screen's included, "Tab 2
   of 14": the panel stands apart from the list, beside words of the page's own such as
   "1 of 31 pages real", so a bare "2 of 14" doesn't say what it counts.

   A walk of Leaf's own gives a reader of its live position (`beginWalk`), which stays
   authoritative as its list changes, and a different current target retires it. So
   the walk stands where it landed after its step's moment, as On Me's ring and the
   place before an open thread's Reply show.

   Every walk draws its stops as pips at the start of the panel's fields for as long as
   it stands (`walkStops`; panel/field-controller.ts, `fieldReading` and `turnLead`), in
   place of its position's words, which name the pips for a listener: each stop marked
   by its standing where the walk's stops have one, as the thread walk's and On Me's do,
   and plain where they don't, as a comparison's changes, a search's matches and a
   widget's stops are. The user asked that every walk show its place this one way.
   After them the field says what it would without the walk, so the pips lead the
   field, still, while the user steps, and leave it to the status once the user leaves
   the stop. The folded leaf's peek still says the position for its step's moment. The
   user chose this for
   the thread walk, in a playground of where the pips stand, how long, and whether `t`
   enters a mode, over pips after the list's name, which move with the words before
   them; pips beside the walk's press, which keep the status in view; standing for the
   step's moment, which swaps the pips for the status four seconds after each step; and
   a Threads mode, which would stop writing in the field and end at each reply
   (dom/page-modes.js).

   A package widget's walk says each step's place by applying the walk-stop part
   (`WalkStop`) to the stop the step landed on, with the place as its args, so a widget
   calls nothing of Leaf's. The widget keeps the place current as its list changes,
   but the place still stands for its step's moment alone (transport/notifications.js,
   `answerStep`), which is as long as the page's field says any step. So a widget's
   place before an open thread's Reply goes with the moment, where a walk of Leaf's own
   stands. Within the moment, the place ends as soon as the user is no longer at it:

   - when the user steps again;
   - when its stop leaves the page, as when a redraw replaces it, which closes the
     part's scope;
   - when focus leaves the stop, once the stop or something inside it has held focus,
     as a tab holds it, and a diff's hunk;
   - when the widget says the user has left the stop without stepping, by no longer
     applying the part. A chart's points take no focus, so only the chart knows that
     its pointer has taken the reader to another point.

   Each of these ends the place sooner, and none keeps it past the moment. Rejected:
   the place standing while focus stays on the stop. A chart keeps focus while its
   reading moves, so such a place could stand wrong for as long as the user stayed.
   The moment bounds it. */
import {
  Atom,
  Component,
  Effect,
  ListNavigation,
  Mount,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { capitalized } from "../lib/words.js";
import { alreadyShown, scrollIntoView } from "../readings/landing-scroll.js";
import { keyReading } from "../dom/keyboard/shown-keys.js";
import type { KeyRow } from "../dom/keyboard/key-reading.js";
import {
  answeringStepAtom,
  Notifications,
  type FieldPress,
} from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import { repaint } from "../dom/repaint.js";
import {
  currentLocationIn,
  focusDestination,
  focused,
  onCurrentLocation,
} from "../dom/focus.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { renderedUnder } from "../lib/shadow-tree.js";

/** One stop of a walk as its pip marks it, in Leaf's marks (tokens.css, "Leaf's own
 *  marks"): what it is (`mark`), one waiting on the user, an open thread whose move is
 *  the agent's or no one's, a draft the user hasn't sent, a settled thread a draft
 *  keeps on the walk, or a stop with no standing, as a search's match has (`plain`);
 *  whether it holds news the user hasn't read; and whether the agent works on it now. */
export type StopMark = {
  readonly mark: "user" | "thread" | "draft" | "settled" | "plain";
  readonly unread: boolean;
  readonly working: boolean;
};
/** A walk's stops as a pip each, in the list's order, the one the user is at (`at`,
 *  from 0), and the walk's words for a reader who can't see them (`label`). */
export type WalkStops = {
  readonly stops: readonly StopMark[];
  readonly at: number;
  readonly label: string;
};

export type WalkPosition = {
  target: unknown;
  position: number;
  total: number;
  qualifier: string;
  /** each stop's mark, in the list's order, where its stops have a standing */
  marks?: readonly StopMark[] | undefined;
};
type WalkEnds = readonly (Element | null | undefined)[];
type WalkFacts = {
  list?: (() => WalkEnds) | null;
  about?: string | null;
  press?: FieldPress | null;
};
type Walking = {
  key: string;
  noun: string | null;
  read: () => WalkPosition | null;
  target: unknown;
  about: string | null;
  press: FieldPress | null;
  // The way out of the stance the walk began in, which names it.
  stance: string | null;
};
let walking: Walking | null = null;
// The key of a walk a widget said, by applying `WalkStop`.
const SAID = "said";

// "Thread 2 of 5"; for a walk over several kinds, which names its list in the
// qualifier, "2 of 5 waiting on me".
export function walkPositionLabel(
  noun: string | null,
  position: number,
  total: number,
  qualifier: string = "",
) {
  return [noun, `${position} of ${total}`, qualifier].filter(Boolean).join(" ");
}

// The common reading for a DOM or model list. `identity` is the owner's stable key;
// the current item may be a fresh projection of the same destination on a later paint.
export function listWalkPosition<T>(
  items: readonly T[],
  current: T | null | undefined,
  {
    identity = (item) => item,
    qualifier = "",
  }: { identity?: (item: T) => unknown; qualifier?: string } = {},
): WalkPosition | null {
  if (!current) return null;
  const target = identity(current);
  const index = items.findIndex((item) => identity(item) === target);
  if (index < 0) return null;
  return { target, position: index + 1, total: items.length, qualifier };
}

const PLAIN: StopMark = Object.freeze({ mark: "plain", unread: false, working: false });
/** The walk's stops as pips, each marked by its standing where the walk's stops have
 *  one, else plain (header). */
export const walkStops = (walk: {
  readonly marks: readonly StopMark[] | null;
  readonly position: number;
  readonly total: number;
  readonly text: string;
}): WalkStops =>
  Object.freeze({
    stops: walk.marks ?? Array.from({ length: walk.total }, () => PLAIN),
    at: walk.position - 1,
    label: walk.text,
  });

export function walkPosition() {
  if (!walking) return null;
  const position = walking.read();
  if (!position || position.target !== walking.target) {
    walking = null;
    return null;
  }
  return {
    kind: walking.key,
    target: position.target,
    position: position.position,
    total: position.total,
    text: walkPositionLabel(
      walking.noun,
      position.position,
      position.total,
      position.qualifier,
    ),
    place: walkPositionLabel(null, position.position, position.total),
    marks: position.marks ?? null,
    about: walking.about,
    press: walking.press,
    stance: walking.stance,
  };
}

// Have the panel stop saying `walk`, where it still does.
function endWalk(walk: Walking) {
  if (walking !== walk) return;
  walking = null;
  repaint();
}

// A step's walk takes the panel's seat for a notice's moment (transport/notifications.js,
// `answerStep`), and the panel's leaf answers the step, one landing where the last did
// included. Reading the same walk on an ordinary repaint does neither again. A step
// within a list standing whole in view (`ends`, its first and last stops) is declined:
// the ring shows its place among stops the user sees, so the seat would only repeat it,
// and the walk the user came by, such as On Me's, goes on standing. A place a widget
// said doesn't: it was the last step's, which this step has left. Whole is measured
// at the step, before a landing that scrolls, so a list running past the window's edge
// says its place even where the landing brings the rest into view, and by each end's
// own box, since whether the user sees it doesn't hang on the room its ring would take.
function stepTo(walk: Walking, ends: WalkEnds | null | undefined) {
  if (walking?.key === SAID) endWalk(walking);
  if (ends?.length && ends.every((end) => end && alreadyShown(end, { ringed: false })))
    return;
  walking = walk;
  const notifications = getService(Notifications);
  notifications.answerStep();
  notifications.gesture("walk");
  repaint();
}

// A keyboard walk of Leaf's own has arrived. The caller still owns and announces the
// motion; this records the owner's live reading so every such walk says its position
// the same way, and returns the whole position for the owner's announcement, "Change 2
// of 5 since v2". `noun` names one stop, or is null for a list of several kinds, which
// the reading's qualifier names, as "2 of 5 waiting on me" does; such a walk never
// names the kind of the stop the user stands on, which is in front of them. A walk
// within a list on screen, such as a list's rows, gives `list`, its first and last
// stops, so a step within a list standing whole in view is declined (`stepTo`); a list
// whose stops all stand in view whenever it can be walked, as Go-to's hints do,
// declares no walk. `about` names the fact where the user stands whose list the walk
// is over (panel/field-controller.ts, `standing`), as "comparison" does for its changes.
// `press` names the action and keyboard route that steps the walk forward, which the
// floating panel's field offers at its end while the walk stays live over more than one
// stop, recording the active stance so a walk begun before a mode yields to Close
// (panel/field-readings.ts).
export function beginWalk(
  key: string,
  noun: string | null,
  read: () => WalkPosition | null,
  { list = null, about = null, press = null }: WalkFacts = {},
) {
  const position = read();
  if (!position) {
    walking = null;
    return null;
  }
  stepTo(
    {
      key,
      noun,
      read,
      about,
      press,
      stance: keyReading(readAtom)?.reading.stance?.exit.command ?? null,
      target: position.target,
    },
    list?.(),
  );
  return walkPositionLabel(noun, position.position, position.total, position.qualifier);
}

/** A place a widget's walk stands at (`WalkStop`): what one stop is (`noun`), "Point",
 *  its place among `total`, the step that landed there (`step`, a count the widget moves
 *  at each step, so a step that lands where the last did is a step of its own), and,
 *  for a list on screen, the ids of its first and last stops (`list`), which a step
 *  within a list standing whole in view is declined by (`stepTo`). */
type WalkPlace = typeof WalkPlace.Type;
const WalkPlace = Schema.Struct({
  noun: Schema.String,
  position: Schema.Number,
  total: Schema.Number,
  step: Schema.Number,
  list: Schema.optional(Schema.Tuple([Schema.String, Schema.String])),
});

// The place a widget's walk stands at, for as long as the widget applies the part,
// whether or not the panel says it, and past the step's moment. A reading of what a
// widget names on its focused element follows it, as the comment target follows a
// chart's keys (annotations/composing/current-target.ts).
const standingPlace = Atom.make<WalkPlace | null>(null).pipe(Atom.keepAlive);
/** The place a widget's walk stands at now, or null where none does. */
export const widgetPlace = (get: AtomRead) => get(standingPlace);

// The stops `list` names, found in the tree the stop stands in.
const endsOf = (stop: Element, list: WalkPlace["list"]) => {
  const tree = stop.getRootNode();
  if (!list || !(tree instanceof Document || tree instanceof ShadowRoot)) return null;
  return list.map((id) => tree.getElementById(id));
};

/** The walk-stop part: a widget applies it to the stop its walk's step landed on, with
 *  the place as its args, for as long as the reader stands there (the header), and
 *  moves `step` at each step. A view applies it with `onMount`, and a Mount that hosts
 *  a tree another library draws runs it on a node there with `Mount.run`. It needs no
 *  service, so it starts as the stop is drawn (`beforeCommit`), before a Command the
 *  same update issued lands on the stop and scrolls: whether the list stands whole in
 *  view is measured before that landing. */
export const WalkStop = Mount.make(
  "leaf/WalkStop",
  { args: WalkPlace.fields, beforeCommit: true },
  (node: Element, _initial, changes) => {
    const { registry } = documentRuntime;
    // The place the args name now, which `widgetPlace` reads while the part stands,
    // and the step it came with. The place that step said stands, with the walk the
    // panel says it by and whether the user's focus has been on the stop or inside it
    // since, until the header's list ends it. Args that move the place without a new
    // step, as a list that changed under it, follow a place that stands and say nothing
    // once it has ended.
    let named: WalkPlace | null = null;
    let said: { walk: Walking; held: boolean } | null = null;
    const end = () => {
      const ended = said;
      if (!ended) return;
      said = null;
      endWalk(ended.walk);
    };
    const reading = () =>
      said &&
      named && {
        target: node,
        position: named.position,
        total: named.total,
        qualifier: "",
      };
    const stand = (place: WalkPlace) => {
      const stepped = named?.step === place.step;
      named = place;
      registry.set(standingPlace, place);
      if (stepped) {
        if (said && walking === said.walk) repaint();
        return;
      }
      end();
      const walk: Walking = {
        key: SAID,
        noun: place.noun,
        read: reading,
        about: null,
        press: null,
        stance: null,
        target: node,
      };
      said = { walk, held: currentLocationIn(readAtom, node) };
      stepTo(walk, endsOf(node, place.list));
    };
    // Focus leaving a stop that has held it is the user leaving the place said there.
    // A widget may apply the part before it moves focus to the stop, so the stop counts
    // as holding focus from whenever focus reaches it. A stop that never holds focus, as
    // a chart's drawing never does, is its widget's to end. A drop is a change taking
    // the focused node away, not the user leaving it, so it ends nothing here.
    const left = (at: Element | null, cause: string) => {
      if (!said || cause === "drop") return;
      if (at && renderedUnder(at, node)) said.held = true;
      else if (said.held) end();
    };
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        const unfocus = onCurrentLocation(left);
        const unmoment = registry.subscribe(answeringStepAtom, (active) => {
          if (!active) end();
        });
        return () => {
          unfocus();
          unmoment();
        };
      }),
      () => Stream.runForEach(changes, (place) => Effect.sync(() => stand(place))),
      (unwatch) =>
        Effect.sync(() => {
          unwatch();
          end();
          if (named && registry.get(standingPlace) === named)
            registry.set(standingPlace, null);
        }),
    ).pipe(Effect.as(Component.noop));
  },
);

// What a surface of the panel says of a walk's step, which the walk's owner declared
// (`beginWalk`): its place alone where the surface's own words say the fact the list
// is about (`says`), as the page field's "5 changes since v2 · 1 of 5" does, and else
// the whole position, "Thread 2 of 5", "Tab 2 of 14", since the panel stands apart from
// the list it counts.
export const walkWords = (
  walk: NonNullable<ReturnType<typeof walkPosition>>,
  says: ReadonlySet<string>,
) => (walk.about !== null && says.has(walk.about) ? walk.place : walk.text);

const STEPS = [
  ["ArrowUp", "previous"],
  ["ArrowDown", "next"],
  ["Home", "first"],
  ["End", "last"],
] as const;
// The row a key of `walkKeys` lands on from `current`, staying put at the ends
// (`ListNavigation.target`). Every list with these keys starts at its first row, so from
// none of the rows ArrowUp enters there rather than at ListNavigation's last.
export const walkTarget = <T>(
  rows: readonly T[],
  current: unknown,
  binding: string,
) => {
  const at = rows.indexOf(current as T);
  if (at < 0 && binding === "ArrowUp") return rows[0];
  const last = rows.length - 1;
  return rows[ListNavigation.target(binding, { at, last, loop: "none" }) ?? -1];
};

// Put the user on `row`, a landing of the walk `id`, and say where it stands among the
// rows `position` reads, as `rowWalk` describes.
export function landOn(
  row: HTMLElement,
  {
    id,
    noun,
    position,
    list,
    landed,
    scroll = true,
  }: {
    id: string;
    noun: string;
    position: () => ReturnType<typeof listWalkPosition>;
    list: () => WalkEnds;
    landed?: ((row: HTMLElement) => void) | undefined;
    scroll?: boolean;
  },
) {
  const was = focused(readAtom);
  focusDestination(row, "move");
  if (scroll) scrollIntoView(row, { block: "nearest" });
  beginWalk(id, noun, position, { list });
  if (row !== was) landed?.(row);
}

/** The rows of such a walk, for its owner's scope (dom/keyboard/key-reading.ts,
 *  `KeyRow`): `<id>.previous`, `.next`, `.first` and `.last` on ArrowUp, ArrowDown, Home
 *  and End, each titled as a step of `noun`. A list that keeps its rows as nodes answers
 *  a press with `rowWalk`, and a view that draws them sends itself the step and lands
 *  with `walkTarget` and `landOn`. */
export const walkKeys = ({ id, noun }: { id: string; noun: string }): KeyRow[] =>
  STEPS.map(([binding, step]) => ({
    command: `${id}.${step}`,
    title: `${capitalized(step)} ${noun.toLowerCase()}`,
    keys: [binding],
    does: "runs" as const,
    ...(binding.startsWith("Arrow") && { repeat: true }),
    travels: true,
  }));

// The walk over a flat list of focusable rows, the same for every list that has one:
// ArrowUp and ArrowDown step and clamp, Home and End land on the ends, and a landing
// reports its position. It returns the step a key makes, which the owner runs as its
// scope's walk rows are pressed (`walkKeys`); `id` is the walk's position key, and
// `noun` names a stop. The rows are a list on screen, which its first and last rows
// bound (`beginWalk`), so a landing shows its position, "Entry 3 of 14", or nothing
// where the whole list stands in view. `position` reads where a landing stands, by
// default its place among the rows. A list passes its own where the items it counts are
// narrower than the stops the walk lands on, as a fold's door between items is a stop
// and not an item, or where another walk over the same items already reports their
// position, so both say the same. A reader returns null for a landing it counts no item
// at, which shows no position and ends any walk standing, as a list in the panel's own
// view does, whose rows name their places to a screen reader themselves.
// `from` reads the row a step counts from, by default the focused one. A list whose
// rows carry a second stop, as a version row carries its Compare, passes the row that
// stop stands in, so the walk answers from either.
// `landed(row)` runs after a press that moved focus to another row. `scroll: false`
// holds the page still for a list read off what is in view, such as the margin's
// visible markers, where scrolling to the landed row would change the list the walk
// is over. A walk that comes round at its ends steps with `ListNavigation.step` and
// `"wrap"`; the page's queue walk steps by document position.
export function rowWalk({
  id,
  noun,
  rows,
  position = () => listWalkPosition(rows(), focused(readAtom)),
  from = () => focused(readAtom),
  landed,
  scroll = true,
}: {
  id: string;
  noun: string;
  rows: () => HTMLElement[];
  position?: () => ReturnType<typeof listWalkPosition>;
  from?: () => Element | null;
  landed?: (row: HTMLElement) => void;
  scroll?: boolean;
}) {
  const ends = () => {
    const all = rows();
    return [all[0], all.at(-1)];
  };
  return (binding: string) => {
    const row = walkTarget(rows(), from(), binding);
    if (row) landOn(row, { id, noun, position, list: ends, landed, scroll });
  };
}
