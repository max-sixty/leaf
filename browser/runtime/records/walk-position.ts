/* Which walk stands, and where the user is in it, as the floating panel's field shows it.

   A step begins a walk (`beginWalk`) with a reader of its position, which the panel
   follows until another walk begins, its owner ends it, or the reader finds none. The
   panel shows the position as of the frame (`walkPublication`), so focus passing through
   nothing within one move ends no walk. The page's own walks (walks.ts) stand between
   steps and after Escape, with no stop selected; the user chose that over a strip that
   comes and goes. An open comparison's walk shows while no other applies (`restWalk`).

   A stop that is finished, as a thread is once resolved and a question once answered,
   leaves the walk, and its pip drops out from where it stood (`left`) as the rest slide
   into its place, so the user sees which one went and which they are on now. The walk's
   last stop drops out too, and the strip closes after it.

   A widget says its walk's position by applying `WalkStop` to the stop it landed on. That
   lasts a step's notice (four seconds) at most, and ends sooner with another step, with
   the part, or as focus leaves a stop that held it.

   A step within a list whose first and last stops both stand in view shows no strip,
   since the user sees where they are in it. */
import {
  Atom,
  AtomRegistry,
  Component,
  Effect,
  Equal,
  FiberHandle,
  Layer,
  ListNavigation,
  Mount,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { counted } from "../lib/text-format.js";
import { alreadyShown, scrollIntoView } from "../readings/landing-scroll.js";
import { keyReading } from "../dom/keyboard/shown-keys.js";
import type { KeyRow } from "../dom/keyboard/key-reading.js";
import {
  answeringStepAtom,
  Notifications,
  type FieldPress,
} from "../transport/notifications.js";
import {
  isLocationWithin,
  focusDestination,
  focused,
  onLocationChange,
} from "../dom/focus.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { motionPlays } from "../dom/motion.js";
import { cancelRender, nextRender } from "../lib/frame-pass.js";
import { walkStepRows } from "../shared/keys.js";
import { motionTime } from "../lib/motion-timing.js";
import { renderedUnder } from "../shared/shadow-tree.js";
import { CLICKABLE_PIPS_AT_MOST, type LeftStop, type StopMark } from "./walk-pips.js";

export type WalkPosition = {
  target: unknown;
  position: number;
  total: number;
  qualifier: string;
  /** What one stop is called ("Thread", "Change", "Match"), or null for a mixed list. */
  noun?: string | null | undefined;
  /** each stop's mark, in the list's order, where its stops have a standing */
  marks?: readonly StopMark[] | undefined;
  /** The stable identity of a stop within this walk, including its scope. */
  destination?: (index: number) => string | number;
};
type WalkEnds = readonly (Element | null | undefined)[];
type WalkFacts = {
  list?: (() => WalkEnds) | null;
  press?: FieldPress | null;
  jump?: ((index: number) => unknown) | null;
  onward?: Onward | null;
};
/** Where the walk standing goes on to from the stop or seat the user is on, for an act
 *  that puts it away to land by. It is read as the act begins, since the act can take the
 *  stop out of the walk, and what that returns is read once the act is made: how the walk
 *  takes them on, and the press that steps it from there. Null where they are on none,
 *  where the act leaves the stop as it was, as resolving a thread about a question still
 *  to answer does, or where no other stop is left (walks.ts, header). */
export type Onward = () => () => {
  go: () => boolean | Promise<boolean>;
  press: FieldPress | null;
} | null;
/** A walk's reader of where it stands, which reads what it counts through `get`. */
export type WalkReader = (get: AtomRead) => WalkPosition | null;
type Walking = {
  key: string;
  read: WalkReader;
  press: FieldPress | null;
  jump: ((index: number) => unknown) | null;
  onward?: Onward | null;
  // The way out of the mode the walk began in, which names it.
  mode: string | null;
};
// The walk standing, which a step begins and its owners or its publication end.
const walking = createStateAtom<Walking | null>(null);
// The key of a walk a widget said, by applying `WalkStop`.
const SAID = "said";

// "Thread 2 of 5"; for a walk over several kinds, which names its list in the
// qualifier, "2 of 5 threads and drafts"; before stepping (`position <= 0`), "2 changes
// since v1".
export function walkPositionLabel(
  noun: string | null,
  position: number,
  total: number,
  qualifier: string = "",
) {
  if (position <= 0)
    return [noun ? counted(total, noun.toLowerCase()) : String(total), qualifier]
      .filter(Boolean)
      .join(" ");
  return [noun, `${position} of ${total}`, qualifier].filter(Boolean).join(" ");
}

// The common reading for a DOM or model list. `identity` is the owner's stable key;
// the current item may be a fresh projection of the same destination on a later paint.
export function listWalkPosition<T>(
  items: readonly T[],
  current: T | null | undefined,
  {
    identity = (item) => item,
    noun = null,
    qualifier = "",
  }: {
    identity?: (item: T) => unknown;
    noun?: string | null;
    qualifier?: string;
  } = {},
): WalkPosition | null {
  if (!current) return null;
  const target = identity(current);
  const index = items.findIndex((item) => identity(item) === target);
  if (index < 0) return null;
  return { target, position: index + 1, total: items.length, noun, qualifier };
}

// Where a walk stands, with no stop left in it included.
function readWalk(get: AtomRead, walk: Walking | null) {
  const position = walk?.read(get);
  if (!walk || !position) return null;
  // A press names what the user saw. The browser cancels a release on a
  // different button. A click before the next draw resolves in the live list.
  // Long walks draw a track, so they need no keys even for a large search.
  const { destination, total } = position;
  const destinations = destination
    ? Array.from(
        { length: total <= CLICKABLE_PIPS_AT_MOST ? total : 0 },
        (_, index) => `${walk.key}:${destination(index)}`,
      )
    : undefined;
  return {
    kind: walk.key,
    target: position.target,
    position: position.position,
    total: position.total,
    text: walkPositionLabel(
      position.noun ?? null,
      position.position,
      position.total,
      position.qualifier,
    ),
    marks: position.marks ?? null,
    destinations,
    press: walk.press,
    jump: walk.jump,
    mode: walk.mode,
  };
}
export type WalkReading = NonNullable<ReturnType<typeof readWalk>>;
/** Read a walk live: the one a step began, unless `walk` names another. */
export function walkPosition(get: AtomRead = readAtom, walk = get(walking.atom)) {
  const reading = readWalk(get, walk);
  return reading?.total ? reading : null;
}

// The walk the field shows while no other applies.
const resting = createStateAtom<Walking | null>(null);
/** Has the field show a walk at rest, until the returned stop. */
export function restWalk(
  key: string,
  read: WalkReader,
  { press = null, jump = null }: Omit<WalkFacts, "list">,
) {
  const walk: Walking = { key, read, press, jump, mode: null };
  resting.set(walk);
  return () => {
    if (resting.peek() === walk) resting.set(null);
  };
}
/** Where the walk at rest stands. */
export const restingWalk = (get: AtomRead) => walkPosition(get, get(resting.atom));

/** `Onward` in the walk standing. */
export const onward = (get: AtomRead): ReturnType<Onward> =>
  get(walking.atom)?.onward?.() ?? (() => null);

/** Retire whichever walk currently stands, if any. */
export function retireWalk() {
  walking.set(null);
}

// Have the panel stop saying `walk`, where it still does.
function endWalk(walk: Walking) {
  if (walking.peek() === walk) retireWalk();
}

// The walk the panel shows, compared by value, so news on a stop, or the agent starting
// or ending its work there, redraws the walk's pips while the user stays at one stop,
// with the stops that have just left it (`left`).
type ShownWalk = WalkReading & { readonly left: readonly LeftStop[] };
const shown = createStateAtom<ShownWalk | null>(null, {
  equals: (a, b) => Equal.equals(a, b),
});
/** The walk the panel shows: where it stood as of the last frame (header). */
export const shownWalk = (get: AtomRead) => get(shown.atom);
// The stops of `was` that `now` has no more, and those still dropping out. A stop with no
// standing is never finished: a search's matches change with its words.
function stopsLeft(was: ShownWalk | null, now: WalkReading): readonly LeftStop[] {
  if (!motionPlays() || was?.kind !== now.kind || !now.destinations) return [];
  const stand = new Set(now.destinations);
  const stops = (was.destinations ?? []).flatMap((key, index, all) => {
    const stop = was.marks?.[index];
    if (!stop || stop.mark === "plain") return [];
    const current = index === was.position - 1;
    return [{ key, stop, current, before: all[index + 1] ?? null }];
  });
  // Of two that stood ahead of the same stop, the one that left first stood nearer to it.
  return [...stops, ...was.left].filter(({ key }) => !stand.has(key));
}
// Where the walk stands now, which its publication follows.
const liveWalk = Atom.make((get) => readWalk(get, get(walking.atom)));

/** The walk's publication, for as long as a live page stands: it follows where the walk
 *  stands (`liveWalk`) and, in the frame's pass after the reading moves, publishes its
 *  value then for the panel (`shownWalk`), retiring a walk whose reading is null then
 *  (header). It reads the walk afresh in that pass, since a reader reads some facts
 *  where they stand, and one can move before the event that invalidates it: a click
 *  puts the caret on a stop a task before `selectionchange` says so. A retirement the
 *  frame makes is published in that same frame.
 *
 *  What it publishes is the reading as the pass's round that runs it finds it. Steps a
 *  gesture takes before the frame show only their end, as a resolve's state and then
 *  the landing its draw issues, or a widget's walk stop let go before the next one
 *  stands, do. The pass can run more than one round in a frame (lib/frame-pass.js), so
 *  a step taken in a later round of it publishes again in that frame, and a null read
 *  in an earlier round retires the walk before that step replaces it. */
export const walkPublication = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const notifications = yield* Notifications;
    const run = yield* FiberHandle.makeRuntime<never>();
    let frame = 0;
    const dropped = () => {
      const walk = registry.get(shown.atom);
      shown.set(walk?.total ? Object.freeze({ ...walk, left: [] }) : null);
    };
    const publish = () => {
      try {
        registry.refresh(liveWalk);
        const walk = registry.get(liveWalk);
        if (!walk?.total) retireWalk();
        const left = walk ? stopsLeft(registry.get(shown.atom), walk) : [];
        // With its last stop finished, it shows only while that one drops out.
        shown.set(
          walk && (walk.total || left.length) ? Object.freeze({ ...walk, left }) : null,
        );
        // Their pips take this long to drop out (floating-panel.css), and a field drawn
        // later would drop them again.
        if (left.length)
          run(
            Effect.sleep(motionTime("--lf-motion-fold")).pipe(
              Effect.andThen(Effect.sync(dropped)),
            ),
          );
      } finally {
        frame = 0;
      }
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const stopWalk = registry.subscribe(
          liveWalk,
          () => {
            frame ||= nextRender(publish);
          },
          { immediate: true },
        );
        const stopStep = registry.subscribe(walking.atom, (walk) => {
          if (!walk) return;
          notifications.answerStep();
          notifications.gesture("walk");
        });
        return () => {
          stopWalk();
          stopStep();
        };
      }),
      (stop) =>
        Effect.sync(() => {
          stop();
          cancelRender(frame);
          shown.set(null);
        }),
    );
  }),
);

// A step's walk takes the panel's seat for a notice's moment (transport/notifications.js,
// `answerStep`), and the icon answers the step, one landing where the last did
// included. The walk's reading moving as its list or the user's place moves does
// neither again. A step within a list standing whole in view (`ends`, its first and
// last stops) is declined: the ring shows its place among stops the user sees, so the
// seat would only repeat it, and the walk the user came by, such as Questions', goes on
// standing. A place a widget said doesn't: it was the last step's, which this step has
// left. Whole is measured at the step, before a landing that scrolls, so a list running
// past the window's edge says its place even where the landing brings the rest into
// view, and by each end's own box, since whether the user sees it doesn't hang on the
// room its ring would take.
function stepTo(walk: Walking, ends: WalkEnds | null | undefined) {
  const standing = walking.peek();
  if (standing?.key === SAID) endWalk(standing);
  if (ends?.length && ends.every((end) => end && alreadyShown(end, { ringed: false })))
    return;
  walking.set(walk);
}

// A keyboard walk of Leaf's own has arrived. The caller still owns and announces the
// motion; this records the owner's live reading so every such walk says its position
// the same way, and returns the whole position for the owner's announcement, "Change 2
// of 5 since v2". The reading carries its stop `noun` (or null for a list of several
// kinds, which its `qualifier` names, as "2 of 5 threads and drafts" does); such a walk
// never names the kind of the stop the user stands on, which is in front of them. A walk
// within a list on screen, such as a list's rows, gives `list`, its first and last stops,
// so a step within a list standing whole in view is declined (`stepTo`); a list whose
// stops all stand in view whenever it can be walked, as Go-to's hints do, declares no
// walk. `press` names the action and keyboard route that steps the walk forward, which
// the floating panel's field offers at its end while the walk stays live over more than
// one stop, recording the active mode so a walk begun before a mode yields to Close
// (panel/field-readings.ts).
export function beginWalk(
  key: string,
  read: WalkReader,
  { list = null, press = null, jump = null, onward = null }: WalkFacts = {},
) {
  const position = read(readAtom);
  if (!position || position.total <= 0) {
    retireWalk();
    return null;
  }
  stepTo(
    {
      key,
      read,
      press,
      jump,
      onward,
      mode: keyReading(readAtom).reading.mode?.exit.command ?? null,
    },
    list?.(),
  );
  return walkPositionLabel(
    position.noun ?? null,
    position.position,
    position.total,
    position.qualifier,
  );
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
// chart's keys (annotations/composing/comment-target.ts).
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
    // The place the args name now, which `widgetPlace` reads while the part stands, and
    // the walk said here reads, with the step it came with. The place that step said
    // stands, with the walk the panel says it by and whether the user's focus has been
    // on the stop or inside it since, until the header's list ends it. Args that move
    // the place without a new step, as a list that changed under it, move a place that
    // stands and say nothing once it has ended.
    const named = createStateAtom<WalkPlace | null>(null);
    let said: { walk: Walking; held: boolean } | null = null;
    const end = () => {
      const ended = said;
      if (!ended) return;
      said = null;
      endWalk(ended.walk);
    };
    const reading: WalkReader = (get) => {
      const place = get(named.atom);
      return (
        place && {
          target: node,
          position: place.position,
          total: place.total,
          noun: place.noun,
          qualifier: "",
        }
      );
    };
    const stand = (place: WalkPlace) => {
      const stepped = named.peek()?.step === place.step;
      named.set(place);
      registry.set(standingPlace, place);
      if (stepped) return;
      end();
      const walk: Walking = {
        key: SAID,
        read: reading,
        press: null,
        jump: null,
        mode: null,
      };
      said = { walk, held: isLocationWithin(readAtom, node) };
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
        const unfocus = onLocationChange(left);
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
          const place = named.peek();
          if (place && registry.get(standingPlace) === place)
            registry.set(standingPlace, null);
          named.dispose();
        }),
    ).pipe(Effect.as(Component.noop));
  },
);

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
// rows `position` reads, as `rowWalk` describes. A landing whose `position` reads null,
// as a list in the panel's own view does, gives no `list`, which only a position uses.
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
    position: (get: AtomRead) => ReturnType<typeof listWalkPosition>;
    list?: (() => WalkEnds) | undefined;
    landed?: ((row: HTMLElement) => void) | undefined;
    scroll?: boolean;
  },
) {
  const was = focused(readAtom);
  focusDestination(row, "move");
  if (scroll) scrollIntoView(row, { block: "nearest" });
  beginWalk(
    id,
    (get) => {
      const at = position(get);
      return at ? { ...at, noun: at.noun ?? noun } : null;
    },
    { list: list ?? null },
  );
  if (row !== was) landed?.(row);
}

/** The rows of such a walk, for its owner's scope (dom/keyboard/key-reading.ts,
 *  `KeyRow`): `<id>.previous`, `.next`, `.first` and `.last` on ArrowUp, ArrowDown, Home
 *  and End, each titled as a step of `noun`. A list that keeps its rows as nodes answers
 *  a press with `rowWalk`, and a view that draws them sends itself the step and lands
 *  with `walkTarget` and `landOn`. */
export const walkKeys = ({ id, noun }: { id: string; noun: string }): KeyRow[] =>
  walkStepRows(id, noun).map(({ id: command, ...row }) => ({
    command,
    ...row,
    does: "runs" as const,
    travels: true,
  }));

// The walk over a flat list of focusable rows, the same for every list that has one:
// ArrowUp and ArrowDown step and clamp, Home and End land on the ends, and a landing
// reports its position. It returns the step a key makes, which the owner runs as its
// scope's walk rows are pressed (`walkKeys`); `id` is the walk's position key, and
// `noun` names a stop. The rows are a list on screen, which its first and last rows
// bound (`beginWalk`), so a landing shows its position, "Entry 3 of 14", or nothing
// where the whole list stands in view. `position` reads where a landing stands through
// `get`, as every walk's reader does (`beginWalk`), by default the focused row's place
// among the rows. A list passes its own where the items it counts are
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
// `"wrap"`, and the page's own walks step in walks.ts.
export function rowWalk({
  id,
  noun,
  rows,
  position = (get) => listWalkPosition(rows(), focused(get)),
  from = () => focused(readAtom),
  landed,
  scroll = true,
}: {
  id: string;
  noun: string;
  rows: () => HTMLElement[];
  position?: (get: AtomRead) => ReturnType<typeof listWalkPosition>;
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
