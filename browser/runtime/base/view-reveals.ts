/* Holder-scoped view helpers shared between travel (`dom/widget-elements.js`),
   mounted Leaf (`records/views.js`), and widgets (`effect-widget.js`): one reveal bus,
   one reveal dispatch hook, and one token-guarded exit cleanup. */

const viewRevealListeners = new WeakMap<Element, Set<(member: Element) => void>>();
const activeViewExit = new WeakMap<Element, symbol>();

let revealHandler: ((holder: Element, member: Element) => void) | null = null;

/** Register the view owner's handler for travel-driven view reveals (`records/views.js`). */
export const registerViewReveal = (
  handler: (holder: Element, member: Element) => void,
) => {
  revealHandler = handler;
};

/** Ask the registered view owner to reveal `member` inside `holder` (`dom/widget-elements.js`). */
export const revealView = (holder: Element, member: Element) => {
  revealHandler?.(holder, member);
};

export const subscribeViewReveal = (
  holder: Element,
  listener: (member: Element) => void,
): (() => void) => {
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

export const emitViewReveal = (holder: Element, member: Element) => {
  const listeners = viewRevealListeners.get(holder);
  if (!listeners) return;
  for (const listener of [...listeners]) listener(member);
};

// Claim or clear the holder's active exit transition. The returned cleanup runs
// `onFinish` only if no later `show` or reveal superseded this transition.
export const claimViewExit = (
  holder: Element,
  leaving: Element | null,
  member: Element | null,
  onFinish: () => void,
): (() => void) => {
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
  holder: Element,
  member: Element | null,
  ops: {
    members: (holder: Element) => Element[];
    opening: (holder: Element) => Element | null;
    keep: (holder: Element, member: Element | null, leaving: Element | null) => void;
  },
): Element | null => {
  const current = ops.members(holder);
  const next = member && !current.includes(member) ? ops.opening(holder) : member;
  ops.keep(holder, next, null);
  return next;
};

const committedOf = new WeakMap<Element, () => Promise<void>>();
export const registerCommitted = (host: Element, wait: () => Promise<void>) =>
  committedOf.set(host, wait);
export const unregisterCommitted = (host: Element) => committedOf.delete(host);
export const committedFor = (host: Element) => committedOf.get(host);
