/* Compiled from view-reveals.ts by build/typescript.mjs; edit that file. */ /* Holder-scoped view helpers shared between Leaf startup (`effect-widget.js`) and
   mounted Leaf (`records/views.js`): one reveal bus, one shadow-root `beforematch`
   bridge, and one token-guarded exit cleanup so startup and mounted Leaf never
   duplicate listeners, exit logic, or reveal handling. */

const viewRevealListeners = new WeakMap                                         ();
const observedShadowRoots = new WeakSet            ();
const activeViewExit = new WeakMap                 ();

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

// Ensure `window.lfViews.reveal` is wired (bridging prepaint during startup before
// `records/views.js` replaces it) and forward non-composed `beforematch` reveals once
// per `ShadowRoot` through that same `window.lfViews.reveal` hook.
export const ensurePrepaintReveal = (holder         ) => {
  if (!window.lfViews.reveal) {
    window.lfViews.reveal = (targetHolder, member) => {
      activeViewExit.delete(targetHolder);
      window.lfViews.keep(targetHolder, member, null);
      emitViewReveal(targetHolder, member);
    };
  }
  const root = holder.getRootNode();
  if (!(root instanceof ShadowRoot) || observedShadowRoots.has(root)) return;
  observedShadowRoots.add(root);
  root.addEventListener(
    "beforematch",
    (event) => {
      const member = event.target;
      if (
        member instanceof HTMLElement &&
        member.parentElement &&
        member.hasAttribute("data-lf-view")
      )
        window.lfViews.reveal?.(member.parentElement, member);
    },
    true,
  );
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
  selector         ,
)                 => {
  const current = window.lfViews.members(holder, selector);
  const next =
    member && !current.includes(member)
      ? (window.lfViews.opening(holder, undefined, selector) ?? null)
      : member;
  window.lfViews.keep(holder, next, null);
  return next;
};
