/* Compiled from revealing.ts by build/typescript.mjs; edit that file. */ /* Leaf bringing an element into view as a trip to a comment's anchor or a search match
   does (dom/widget-elements.ts, `reveal`), opening the tab, card or disclosure that
   holds it. */
import { reveal } from "/runtime/check-api.js";
import { retainUserIntent } from "/runtime/widget-api.js";

/** Reveal `target` while the user hasn't moved on since the call, and wait until each
 *  view that opened for it has settled. */
export async function revealHeld(target         )                {
  await reveal(target, retainUserIntent()).ready;
}

// The promise a reveal waits on for each element it opens, read in the task that opens
// it (dom/widget-elements.ts, `reveal`).
const UPDATE = "updateComplete"                        ;

let hold              = null;

/** Hide `element` until a reveal reaches it, and hold that reveal: as it opens the
 *  element, the element's update stays pending until `releaseReveal`. */
export function holdRevealOf(element             )       {
  const { promise, resolve } = Promise.withResolvers      ();
  const held       = { started: false, settled: false, release: resolve };
  hold = held;
  void promise.then(() => {
    held.settled = true;
  });
  element.hidden = "until-found";
  element.addEventListener(
    "beforematch",
    () => {
      held.started = true;
      Object.defineProperty(element, UPDATE, { value: promise, configurable: true });
      queueMicrotask(() => Reflect.deleteProperty(element, UPDATE));
    },
    { once: true },
  );
}

const held = () => {
  if (!hold) throw new Error("no reveal is held");
  return hold;
};

/** Whether the held reveal has begun opening its element. */
export function revealStarted()          {
  return held().started;
}

/** Let the held reveal's update land. */
export function releaseReveal()       {
  held().release();
}

/** Whether the held reveal's update has landed. */
export function revealSettled()          {
  return held().settled;
}
