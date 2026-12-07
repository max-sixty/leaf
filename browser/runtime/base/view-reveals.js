/* Compiled from view-reveals.ts by build/typescript.mjs; edit that file. */ /* Holder-scoped view helpers shared between travel (`dom/widget-elements.js`),
   mounted Leaf (`records/views.js`), and widgets (`effect-widget.js`): one reveal bus,
   one reveal dispatch hook, and one token-guarded exit cleanup. */

const viewRevealListeners = new WeakMap                                         ();
const activeViewExit = new WeakMap                 ();

let revealHandler                                                      = null;

/** Register the view owner's handler for travel-driven view reveals (`records/views.js`). */
export const registerViewReveal = (
  handler                                            ,
) => {
  revealHandler = handler;
};

/** Ask the registered view owner to reveal `member` inside `holder` (`dom/widget-elements.js`). */
export const revealView = (holder         , member         ) => {
  revealHandler?.(holder, member);
};

export const subscribeViewReveal = (
  holder         ,
  listener                           ,
)               => {
  let listeners = viewRevealListeners.get(holder);
  if (!listeners) viewRevealListeners.set(holder, (listeners = new Set()));
  listeners.add(listener);
  return () => {
    const active = viewRevealListeners.get(holder);
    if (!active) return;
    active.delete(listener);
    if (active.size === 0) viewRevealListeners.delete(holder);
  };
};

export const emitViewReveal = (holder         , member         ) => {
  const listeners = viewRevealListeners.get(holder);
  if (!listeners) return;
  for (const listener of [...listeners]) listener(member);
};

// Claim or clear the holder's active exit transition. The returned cleanup runs
// `onFinish` only if no later `show` or reveal superseded this transition.
export const claimViewExit = (
  holder         ,
  leaving                ,
  member                ,
  onFinish            ,
)               => {
  const token = leaving !== null && leaving !== member ? Symbol("view-exit") : null;
  if (token) activeViewExit.set(holder, token);
  else activeViewExit.delete(holder);
  if (!token) return () => {};
  return () => {
    if (activeViewExit.get(holder) !== token) return;
    activeViewExit.delete(holder);
    onFinish();
  };
};

// Finish an active exit without hiding every remaining member if `member` left
// membership while `leaving` animated out.
export const finishViewExit = (
  holder         ,
  member                ,
  ops



   ,
)                 => {
  const current = ops.members(holder);
  const next = member && !current.includes(member) ? ops.opening(holder) : member;
  ops.keep(holder, next, null);
  return next;
};

const committedOf = new WeakMap                              ();
export const registerCommitted = (host         , wait                     ) =>
  committedOf.set(host, wait);
export const unregisterCommitted = (host         ) => committedOf.delete(host);
export const committedFor = (host         ) => committedOf.get(host);
