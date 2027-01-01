/* A delayed completion may move the user only while the gesture that started it
   remains their latest intent. Runtime-owned repaint and focus changes do not supersede
   that intent, including a repaint dropping focus on a container of the surface that
   began the work; a later user input, leaving the window, or focus moving anywhere else
   does.

   Intent is captured at the gesture and handed to what the work later does: `reveal`
   takes it as a required argument, so no delayed caller can take a fresh one after its
   wait. Which inputs supersede it is the root's input count (user-inputs.js,
   `inputCount`), the one reading of the user's inputs. */
import { Cause, Effect } from "/vendor/effect-ui.js";
import { carriedFrom } from "./focus-holds.js";
import { focused, userAt } from "./focus.js";
import { readAtom } from "../base/state-atom.js";
import { inputCount } from "./user-inputs.js";
import { renderedUnder } from "../shared/shadow-tree.js";

// Focus a repaint took from the source and dropped on a container holding it, as a
// list takes it from a card that folds, including where that container passed it on
// before any newer input, as the Threads list passes its focus to the thread it shows
// open. Focus that went anywhere else went somewhere in particular, as a widget handing
// it on does. The body holds every source, one that has left the document included: focus
// passed on from there was nowhere, as focus still on the body is.
const passed: WeakMap<Element, { container: Element; intent: number }> = new WeakMap();
export const passOn = (container: Element, target: Element) =>
  passed.set(target, { container, intent: inputCount() });
// So is focus a hold carried from the source, or from inside it, to the node a render put
// in its place, before any newer input.
const displaced = (source: Node | undefined, at: Element) => {
  if (!(source instanceof Node)) return false;
  const via = passed.get(at);
  const carry = carriedFrom(at);
  return (
    renderedUnder(source, at) ||
    (via?.intent === inputCount() &&
      (via.container === document.body || renderedUnder(source, via.container))) ||
    (carry?.inputs === inputCount() &&
      (carry.from === source || renderedUnder(carry.from, source)))
  );
};

// Read afresh, since the work may come back in the script that took the node they were on.
const here = () => userAt() ?? document.body;

export type UserIntent = {
  (): boolean;
  available: () => boolean;
  handoff: (move: () => unknown) => boolean;
};

// Capture before the first asynchronous step. Pass this same predicate into nested
// reveals; capturing again after a wait gives stale work a newer gesture's authority.
// Document arrival names count zero: its work began before any module loaded,
// so a reader already using that document owns it even before this call runs. A
// return to an entry's record counts the user's inputs within the entry alone
// (`count`; user-inputs.js, `entryInputCount`), so neither a step Back or Forward nor
// leaving the window supersedes it (records/history.js, `beginRestoration`).
// The source is held weakly: an intent can be kept long after its gesture, as a reading
// place keeps one, and a source the document has since dropped can neither hold focus
// nor be what focus was carried from, so it answers nothing a held node would.
export function retainUserIntent({
  source = focused(readAtom),
  available = () => true,
  fallback = () => null,
  count = inputCount,
  since = count(),
}: {
  source?: unknown;
  available?: () => boolean;
  fallback?: () => Element | null;
  count?: () => number;
  since?: number;
} = {}): UserIntent {
  const retained = since;
  let held = source instanceof Node ? new WeakRef(source) : null;
  const current = () => {
    const at = here();
    const from = held?.deref();
    // Containment reads across shadow trees, as a thread a widget draws in its own
    // shadow root stands inside the page that holds the widget.
    const withinSource =
      from === document.body ? at === document.body : renderedUnder(at, from);
    return Boolean(
      available() &&
      retained === count() &&
      (at === document.body ||
        at === fallback() ||
        withinSource ||
        displaced(from, at)),
    );
  };
  // The surface the work belongs to still stands, whoever holds focus.
  current.available = available;
  // Synchronous work may already have transferred focus, as a connected widget can
  // during replacement. Keep that destination instead of running the old focus move,
  // and adopt it for subsequent continuity without renewing the input generation.
  // A delayed caller must check current() before beginning its synchronous handoff.
  current.handoff = (move: () => unknown) => {
    if (!available() || retained !== count()) return false;
    const moved = current();
    if (moved) move();
    const at = here();
    held = new WeakRef(at);
    return moved && current();
  };
  return current;
}

// A nested destination may stop being available while the original gesture waits. Restrict
// that same capability; taking a new intent would authorize stale work with newer input.
// Refine a retained gesture's availability without recapturing its generation. The
// same admission guards readiness and the actual focus/scroll handoff.
export function restrictUserIntent(
  retained: UserIntent,
  available: () => boolean,
): UserIntent {
  const current = () => available() && retained();
  current.available = () => available() && retained.available();
  current.handoff = (move: () => unknown) => available() && retained.handoff(move);
  return current;
}

/** Ends a route after a wait unless `mayGoOn`, its gesture's intent or a narrowing of
 *  it, still holds: `yield* work.pipe(endUnless(intent))`. The route interrupts itself
 *  there, as a newer navigation interrupts it, so nothing after the wait runs but the
 *  route's exits. */
export const endUnless = (mayGoOn: () => boolean) =>
  Effect.tap(() => (mayGoOn() ? Effect.void : Effect.interrupt));

/** Has a route that `endUnless` ended answer `answer`, so what follows the route still
 *  runs. Nothing follows one interrupted from outside, as by a newer navigation. */
export const endedAs =
  <B>(answer: B) =>
  <A, E, R>(route: Effect.Effect<A, E, R>) =>
    Effect.catchCauseIf(route, Cause.hasInterruptsOnly, () => Effect.succeed(answer));
