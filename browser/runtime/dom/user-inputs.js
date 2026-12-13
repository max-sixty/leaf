/* Compiled from user-inputs.ts by build/typescript.mjs; edit that file. */ /* The user's inputs on the running page, counted by the root's input Layer
   (`userInputsLayer`), and each reader's own hearing of them (`onUserInput`).

   Delayed work compares the count it began at (dom/user-intent.js), as a hand-back
   waiting a frame for its target does: a key, a press, a wheel, a touch, text entered,
   the window losing focus, as find-in-page takes it, or a step Back or Forward. A
   scroll is none of these: the runtime's own landings fire it, and each of the user's
   ways of scrolling begins with one that is. Some of them take the user away from the
   entry they are on rather than acting in it (`away`): a step Back or Forward, and
   leaving the window, as for another application, after which they come back to the
   same place. Either supersedes a gesture under way, but a return to an entry's record
   yields only to the user's acts within the entry (records/history.js). A search with
   find-in-page leaves the window too, so a return still under way can move the page
   from the match the search reached; the user leaving for another application while a
   slow reload arrives is the commoner case, and counting it would lose their place.

   The root mounts its Layer as it draws the page, so the count starts as the page
   shows: before it, the page shows nothing, and an input acts on nothing. Its window
   listeners go with the root's scope. A listener that reads the count as an input goes
   down, as one retaining an intent at a press would, finds that input counted only
   where it listens after the Layer, as every listener the root's scope starts does; the
   readers modules start as they load read no count.

   The Layer also brings focus into a framed document on a trusted press or key. A
   framed document places focus only while it holds input (dom/focus-targets.js,
   `canPlaceFocus`). Aim cancels native mousedown focus and places its editor after
   layout, so a trusted input enters the browsing context before those handlers run. */
import { Atom, AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { readAtom } from "../base/state-atom.js";

const INPUTS = ["pointerdown", "keydown", "input", "wheel", "touchstart", "blur"];

// Hears each of the user's inputs as it goes down, in the capture phase at the window,
// before any command or drawing handler consumes it, until `signal` aborts. Firefox can
// send an arriving sandboxed window an inaccessible foreign wheel object, which is not
// this realm's Event and reaches no document; and entering a child frame blurs this
// window while its document still holds input through that child, so only leaving the
// document is a blur here.
function hearInputs(read                        , signal             ) {
  const hear = (event       ) => {
    if (
      event instanceof Event &&
      (event.type !== "blur" || (event.target === window && !document.hasFocus()))
    )
      read(event);
  };
  for (const type of INPUTS)
    window.addEventListener(type, hear, { capture: true, passive: true, signal });
}

const userInputsAtom = Atom.make({ count: 0, away: 0 }).pipe(Atom.keepAlive);

/** Counts the user's inputs, and enters a framed document on a trusted press or key,
 *  until the root's scope closes. */
export const userInputsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const signal = yield* Effect.abortSignal;
    const count = (away         ) =>
      registry.update(userInputsAtom, (inputs) => ({
        count: inputs.count + 1,
        away: inputs.away + (away ? 1 : 0),
      }));
    const framed = window !== window.top;
    hearInputs((event) => {
      count(event.type === "blur");
      if (
        framed &&
        event.isTrusted &&
        (event.type === "pointerdown" || event.type === "keydown") &&
        !document.hasFocus()
      )
        window.focus();
    }, signal);
    // Going Back or Forward is the user's word too, though the browser's own buttons send
    // the page no input. Where the Navigation API runs, the step counts as it begins,
    // before Leaf's own handler for it (records/history.js) retains its intent; elsewhere
    // Leaf has no such handler, and the `popstate` that follows the step counts. An
    // opaque frame, as a live sample is, has the API with no entries and fires only
    // `popstate`.
    if (window.navigation?.currentEntry)
      window.navigation.addEventListener(
        "navigate",
        (event) => {
          if (event.navigationType === "traverse") count(true);
        },
        { signal },
      );
    else window.addEventListener("popstate", () => count(true), { signal });
  }),
);

/** A reader that hears every one of the user's inputs for as long as the root's scope
 *  stands, as a Layer the root provides beside `userInputsLayer`. */
export const userInputLayer = (read                        ) =>
  Layer.effectDiscard(
    Effect.map(Effect.abortSignal, (signal) => hearInputs(read, signal)),
  );

const counted = () => readAtom(userInputsAtom);

/** How many inputs the user has made on the page. */
export const inputCount = () => counted().count;

/** The user's inputs within the entry they are on: all but those that take them away
 *  from it. A return to an entry's record (records/history.js) yields to these alone,
 *  counted from where it began, or for the document's arrival from the document's
 *  start. */
export const entryInputCount = () => {
  const { count, away } = counted();
  return count - away;
};

/** Hears each of the user's inputs as it goes down, until the returned stop, for a
 *  reader that hears them while its own work runs. Mechanical owners may stop motion
 *  there. Hearing adds no binding and never claims the event. */
export const onUserInput = (read                        ) => {
  const listening = new AbortController();
  hearInputs(read, listening.signal);
  return () => listening.abort();
};
