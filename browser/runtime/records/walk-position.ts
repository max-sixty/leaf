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

   A walk of Leaf's own gives a reactive reader of its live position (`beginWalk`), which
   stays authoritative as its list changes and follows the user across any stop of the
   same walk. A settled focus move onto nothing in the walk (`onWalkLocation`, driven by
   `records/current-target.ts`'s `onCurrentLocation`) retires it, except when a chrome
   stop that just left the list closes onto the page (such as resolving a sole-thread card
   or a panel thread) or when the walk stays standing at rest (Comparison mode). While
   standing off any stop after resolving a thread or answering an obligation, clicking,
   wheeling, touching, or scrolling the page retires the walk (`onWalkLeavingInput`).

   Every walk draws its stops as pips at the start of the panel's fields — both the page
   field and an open thread's reply field — for as long as it stands (`walkStops`;
   panel/field-controller.ts, `fieldReading`), in place of its position's words, which
   name the pips for a listener: each stop marked by its standing where the walk's stops
   have one, as the thread walk's and On Me's do, and plain where they don't, as a
   comparison's changes, a search's matches and a widget's stops are. The user asked that
   every walk show its place this one way. After them the field says what it would without
   the walk, so the pips lead the field, still, while the user steps and while notices
   pass, and leave it to the status once the user leaves the walk. They lead only a field
   at rest: a field the user writes in says where the words go, and the pips leave it
   meanwhile (records/comment-field.js), though the walk goes on standing at the stop the
   user came to the panel from. The folded leaf's peek still says the position for its
   step's moment. The user chose this for the thread walk, in a playground of where the
   pips stand, how long, and whether `t` enters a mode, over pips after the list's name,
   which move with the words before them; pips beside the walk's press, which keep the
   status in view; standing for the step's moment, which swaps the pips for the status
   four seconds after each step; and a Threads mode, which would stop writing in the field
   and end at each reply (dom/page-modes.js).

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
  Equal,
  Html,
  ListNavigation,
  Mount,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { selectableAttributes } from "../lib/controls.js";
import { drawInline, InlineSchema, inlineText, joinInline } from "../lib/inline.js";
import { tooltip } from "../lib/tooltip.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { capitalized, counted } from "../lib/words.js";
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
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { inChrome } from "../base/ui-marks.js";
import { renderedUnder } from "../lib/shadow-tree.js";

/** One stop of a walk as its pip marks it, in Leaf's marks (tokens.css, "Leaf's own
 *  marks"): what it is (`mark`), one waiting on the user, an open thread whose move is
 *  the agent's or no one's, a draft the user hasn't sent, a settled thread a draft
 *  keeps on the walk, or a stop with no standing, as a search's match has (`plain`);
 *  whether it holds news the user hasn't read; and whether the agent works on it now. */
const StopMarkSchema = Schema.Struct({
  mark: Schema.Literals(["user", "thread", "draft", "settled", "plain"]),
  unread: Schema.Boolean,
  working: Schema.Boolean,
  label: Schema.optional(InlineSchema),
});
export type StopMark = typeof StopMarkSchema.Type;
/** A walk's stops as a pip each, in the list's order, the one the user is at (`at`,
 *  from 0, or -1 when standing before stepping), the walk's words for a reader who can't
 *  see them (`label`), and whether clicking a pip jumps directly to its stop. */
export const WalkStopsSchema = Schema.Struct({
  stops: Schema.Array(StopMarkSchema),
  at: Schema.Number,
  label: Schema.String,
  interactive: Schema.optional(Schema.Boolean),
});
export type WalkStops = typeof WalkStopsSchema.Type;

export type WalkPosition = {
  target: unknown;
  position: number;
  total: number;
  qualifier: string;
  /** What one stop is called ("Thread", "Change", "Match"), or null for a mixed list. */
  noun?: string | null | undefined;
  /** each stop's mark, in the list's order, where its stops have a standing */
  marks?: readonly StopMark[] | undefined;
  /** Whether `target` is still a stop of this walk's list. */
  has?: ((target: unknown) => boolean) | undefined;
};
export type WalkReader = (get: AtomRead) => WalkPosition | null;
type WalkEnds = readonly (Element | null | undefined)[];
type WalkFacts = {
  list?: (() => WalkEnds) | null;
  about?: string | null;
  press?: FieldPress | null;
  jump?: ((index: number) => unknown) | null;
  /** Keep the walk standing at rest off any stop (such as Comparison mode). */
  atRest?: boolean | undefined;
};
type WalkSession = {
  readonly key: string;
  readonly read: WalkReader;
  readonly about: string | null;
  readonly press: FieldPress | null;
  readonly jump: ((index: number) => unknown) | null;
  // The way out of the stance the walk began in, which names it.
  readonly stance: string | null;
  readonly atRest: boolean;
};
export type WalkReading = Readonly<{
  kind: string;
  target: unknown;
  position: number;
  total: number;
  text: string;
  place: string;
  marks: readonly StopMark[] | null;
  about: string | null;
  press: FieldPress | null;
  jump: ((index: number) => unknown) | null;
  stance: string | null;
}>;
// The key of a walk a widget said, by applying `WalkStop`.
const SAID = "said";
const activeSession = createStateAtom<WalkSession | null>(null);
// The stop the active walk last stood on, read only by `onWalkLocation` (nothing derives
// from it, so keeping it outside the atom keeps `WalkSession` immutable).
let stoodStop: unknown = null;
// Tick for non-reactive walk readers (native selection, dialog closures).
const walkCheck = createStateAtom(0);

// "Thread 2 of 5"; for a walk over several kinds, which names its list in the
// qualifier, "2 of 5 waiting on me"; before stepping (`position <= 0`), "2 changes since v1".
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

const PLAIN: StopMark = Object.freeze({ mark: "plain", unread: false, working: false });
// The most stops the strip draws as a pip each: past it a stop's share of the strip's
// 180px (floating-panel.css, `.lf-stops`) falls under 4px, too narrow to tell one from
// the next.
const PIPS_AT_MOST = 45;
// The most stops drawn as clickable pip buttons in `slot="start"` before falling back
// to the read-only track + count so narrow strips stay hit-testable.
export const CLICKABLE_PIPS_AT_MOST = 15;

// The track's fill: a band of colour per run of stops that share a mark, in the ink the
// mark's pips take (floating-panel.css, `--lf-stop-ink-*`), each as wide as its stops'
// share of the track, in the walk's order from the line's start (floating-panel.css
// turns it for a right-to-left page).
const trackFill = (stops: WalkStops["stops"]) => {
  const bands: string[] = [];
  let from = 0;
  stops.forEach((stop, index) => {
    if (stops[index + 1]?.mark === stop.mark) return;
    const pct = (at: number) => `${((at / stops.length) * 100).toFixed(3)}%`;
    bands.push(`var(--lf-stop-ink-${stop.mark}) ${pct(from)} ${pct(index + 1)}`);
    from = index + 1;
  });
  return `linear-gradient(to right, ${bands.join(", ")})`;
};

const stopBar = <Msg>(h: Html.H<Msg>, stop: StopMark, current: boolean) =>
  h.span
    .class("lf-stop")
    .attr("data-lf-stop", stop.mark)
    .attr("data-lf-current", current ? "" : undefined)
    .attr("data-lf-working", stop.working ? "" : undefined)
    .children(
      stop.unread
        ? h.span
            .class("lf-unread-dot")
            .attr("data-lf-turn", stop.mark === "user" ? "user" : undefined)
        : null,
    );

/** A walk's stops as pips (`WalkStops`), drawn in `slot="start"` ahead of the field's
 *  placeholder words, each marked for the theme to colour (floating-panel.css), the one
 *  the user is at among them, with news's one dot on a stop holding unread news. The pips
 *  stand in for the walk's position in words, so a reader who can't see them hears those
 *  words as the strip's name. When `interactive` and `onPress` are supplied and the walk
 *  has at most `CLICKABLE_PIPS_AT_MOST` stops, each pip sits inside a transparent button
 *  wrapper with Leaf's tooltip so clicking jumps straight to that stop without focusing
 *  the editor. A walk of more stops than the strip can draw a pip each for (`PIPS_AT_MOST`,
 *  or `CLICKABLE_PIPS_AT_MOST` when interactive) draws a track instead, coloured by its
 *  stops' marks, with the stop the user is at on it and the place in figures after it,
 *  "37 of 240", since a step moves that stop by less than a pixel. It keeps in view where
 *  the stops of each standing lie across the whole walk, which a window of the pips around
 *  the user's place would hide past its ends, and shows a long walk the way a short one
 *  shows, where words past some count would show a walk two ways. */
export const StopPips = <Msg>(
  h: Html.H<Msg>,
  { stops, at, label, interactive }: WalkStops,
  onPress?: (index: number) => Msg,
) => {
  const clickable = Boolean(
    interactive && onPress && stops.length <= CLICKABLE_PIPS_AT_MOST,
  );
  const limit = interactive ? CLICKABLE_PIPS_AT_MOST : PIPS_AT_MOST;
  if (!clickable && stops.length > limit) {
    const here = at >= 0 ? stops[at] : null;
    return h.span
      .key("pips")
      .class("lf-stops")
      .attr("slot", "start")
      .attr("role", "img")
      .attr("aria-label", label)
      .attr("data-lf-track", "")
      .children([
        h.span
          .class("lf-stops-track")
          .attr("style", `--lf-track-fill: ${trackFill(stops)}`)
          .children(
            here
              ? h.span
                  .class("lf-stop")
                  .attr("data-lf-stop", here.mark)
                  .attr("data-lf-current", "")
                  .attr(
                    "style",
                    `--lf-stop-at: ${((at + 0.5) / stops.length).toFixed(4)}`,
                  )
              : null,
          ),
        h.span
          .class("lf-stops-place")
          .children(
            at >= 0 ? walkPositionLabel(null, at + 1, stops.length) : `${stops.length}`,
          ),
      ]);
  }
  if (clickable && onPress) {
    return h.span
      .key("pips")
      .class("lf-stops")
      .attr("slot", "start")
      .attr("data-lf-interactive", "")
      .attr("role", "group")
      .attr("aria-label", label)
      .attr("style", `--lf-stops: ${stops.length}`)
      .children(
        stops.map((stop, index) => {
          const prefix = `${index + 1} of ${stops.length}`;
          const title = stop.label ? joinInline([prefix, stop.label], " · ") : prefix;
          return tooltip(
            h,
            h.button
              .attrs(selectableAttributes("button", "lf-stop-press", "inline"))
              .attr("type", "button")
              .attr("data-lf-pip", "")
              .attr("tabindex", "-1")
              .attr("aria-label", inlineText(title))
              .attr("aria-current", index === at ? "true" : undefined)
              .on("mousedown", () => undefined, { preventDefault: "always" })
              .on("click", onPress(index))
              .children(stopBar(h, stop, index === at)),
            { key: `pip:${index}`, name: drawInline(h, title) },
          );
        }),
      );
  }
  return h.span
    .key("pips")
    .class("lf-stops")
    .attr("slot", "start")
    .attr("role", "img")
    .attr("aria-label", label)
    .attr("style", `--lf-stops: ${stops.length}`)
    .children(stops.map((stop, index) => stopBar(h, stop, index === at)));
};

/** The walk's stops as pips, each marked by its standing where the walk's stops have
 *  one, else plain (header). */
export const walkStops = (walk: {
  readonly marks: readonly StopMark[] | null;
  readonly position: number;
  readonly total: number;
  readonly text: string;
  readonly jump?: ((index: number) => unknown) | null;
}): WalkStops =>
  Object.freeze({
    stops: walk.marks ?? Array.from({ length: walk.total }, () => PLAIN),
    at: walk.position - 1,
    label: walk.text,
    ...(walk.jump ? { interactive: true } : {}),
  });

/** Value equality for walk readings, so unchanged refreshes and repaints trigger no
 *  downstream recomputation. */
export const sameWalk = (a: WalkReading | null, b: WalkReading | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.kind === b.kind &&
    a.target === b.target &&
    a.position === b.position &&
    a.total === b.total &&
    a.text === b.text &&
    a.place === b.place &&
    a.about === b.about &&
    Equal.equals(a.marks, b.marks) &&
    a.press === b.press &&
    a.jump === b.jump &&
    a.stance === b.stance);

/** Reactive reading of the active walk's live position, or null when no walk stands. */
export const walkPositionAtom: Atom.Atom<WalkReading | null> = Atom.make((get) => {
  get(walkCheck.atom);
  const session = get(activeSession.atom);
  if (!session) return null;
  const position = session.read(get);
  if (!position || position.total <= 0) return null;
  return Object.freeze({
    kind: session.key,
    target: position.target,
    position: position.position,
    total: position.total,
    text: walkPositionLabel(
      position.noun ?? null,
      position.position,
      position.total,
      position.qualifier,
    ),
    place: walkPositionLabel(null, position.position, position.total),
    marks: position.marks ?? null,
    about: session.about,
    press: session.press,
    jump: session.jump,
    stance: session.stance,
  });
}).pipe(Atom.withEquality(sameWalk));

/** Current snapshot of the active walk reading. */
export const walkPosition = (): WalkReading | null => readAtom(walkPositionAtom);

/** Retire whichever walk currently stands, if any. */
export function retireWalk() {
  stoodStop = null;
  activeSession.set(null);
}

/** Reconcile the active walk after a settled focus move (`onCurrentLocation` with
 *  `cause !== "drop"` while no walk step is in flight). */
export function onWalkLocation(node: Element | null, left: Element | null) {
  const session = activeSession.peek();
  if (!session || session.key === SAID) return;
  const reading = session.read(readAtom);
  if (reading && reading.position > 0) {
    stoodStop = reading.target;
    return;
  }
  if (!reading || reading.total <= 0) {
    retireWalk();
    return;
  }
  if (session.atRest) return;
  // A settled chrome stop closing onto the page (such as `r` resolving a sole-thread card
  // or panel thread) keeps remaining stops standing at rest until the next move or
  // leaving input; leaving a stop still in the list (such as Escape) retires the walk.
  if (
    node === null &&
    left !== null &&
    (inChrome(left) || !left.isConnected) &&
    stoodStop !== null &&
    reading.has &&
    !reading.has(stoodStop)
  ) {
    stoodStop = null;
    return;
  }
  retireWalk();
}

/** Retire a non-`atRest` walk standing off any stop (at rest after resolving a thread or
 *  answering an obligation) when the user clicks, wheels, touches, or scrolls the page. */
export function onWalkLeavingInput() {
  const session = activeSession.peek();
  if (!session || session.key === SAID || session.atRest) return;
  const reading = session.read(readAtom);
  if (!reading || reading.position <= 0) retireWalk();
}

/** Re-evaluate a non-reactive walk reader (native selection, dialog closures) when an
 *  active walk stands, retiring one whose list has emptied or closed. */
export function refreshWalk() {
  const session = activeSession.peek();
  if (!session) return;
  if (session.key !== SAID && !session.read(readAtom)) {
    retireWalk();
    return;
  }
  walkCheck.set(walkCheck.peek() + 1);
}

// Have the panel stop saying `session`, where it still does.
function endWalk(session: WalkSession) {
  if (activeSession.peek() !== session) return;
  retireWalk();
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
function stepTo(
  session: WalkSession,
  initialStop: unknown,
  ends: WalkEnds | null | undefined,
) {
  const current = activeSession.peek();
  if (current?.key === SAID) endWalk(current);
  if (ends?.length && ends.every((end) => end && alreadyShown(end, { ringed: false })))
    return;
  stoodStop = initialStop;
  activeSession.set(session);
  const notifications = getService(Notifications);
  notifications.answerStep();
  notifications.gesture("walk");
  repaint();
}

// A keyboard walk of Leaf's own has arrived. The caller still owns and announces the
// motion; this records the owner's live reading so every such walk says its position
// the same way, and returns the whole position for the owner's announcement, "Change 2
// of 5 since v2". The reading carries its stop `noun` (or null for a list of several
// kinds, which its `qualifier` names, as "2 of 5 waiting on me" does); such a walk never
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
  read: WalkReader,
  {
    list = null,
    about = null,
    press = null,
    jump = null,
    atRest = false,
  }: WalkFacts = {},
) {
  const position = read(readAtom);
  if (!position || position.total <= 0 || (!atRest && position.position <= 0)) {
    retireWalk();
    return null;
  }
  stepTo(
    {
      key,
      read,
      about,
      press,
      jump,
      stance: keyReading(readAtom)?.reading.stance?.exit.command ?? null,
      atRest,
    },
    position.position > 0 ? position.target : null,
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
    let said: { walk: WalkSession; held: boolean } | null = null;
    const end = () => {
      const ended = said;
      if (!ended) return;
      said = null;
      endWalk(ended.walk);
    };
    const reading: WalkReader = (get) => {
      if (!said) return null;
      const place = get(standingPlace);
      if (!place || place !== named) return null;
      return {
        target: node,
        position: place.position,
        total: place.total,
        noun: place.noun,
        qualifier: "",
      };
    };
    const stand = (place: WalkPlace) => {
      const stepped = named?.step === place.step;
      named = place;
      registry.set(standingPlace, place);
      if (stepped) {
        if (said && activeSession.peek() === said.walk) repaint();
        return;
      }
      end();
      const walk: WalkSession = {
        key: SAID,
        read: reading,
        about: null,
        press: null,
        jump: null,
        stance: null,
        atRest: false,
      };
      said = { walk, held: currentLocationIn(readAtom, node) };
      stepTo(walk, node, endsOf(node, place.list));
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
    position: WalkReader;
    list: () => WalkEnds;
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
    { list },
  );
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
  position = (get: AtomRead = readAtom) => listWalkPosition(rows(), focused(get)),
  from = () => focused(readAtom),
  landed,
  scroll = true,
}: {
  id: string;
  noun: string;
  rows: () => HTMLElement[];
  position?: WalkReader;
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
