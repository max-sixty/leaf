/* Compiled from view-reveals.ts by build/typescript.mjs; edit that file. */ /* Holder-scoped view state shared across startup (before `mountApplication`),
   mounted Leaf (`records/views.js`), and plain-page fallback (`effect-widget.js`) so
   subscriptions, shadow-root reveal capture, and exit tokens stay on one owner across
   startup without re-attaching or duplicating listeners. */

const viewRevealListeners = new WeakMap                                         ();
const observedShadowRoots = new WeakSet            ();

export const activeViewExit = new WeakMap                 ();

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

// `beforematch` is non-composed, so `document`'s capture listener in `prepaint.js` never
// sees reveals inside a shadow root. Forward them once per shadow root through
// `window.lfViews.reveal` (or `keep` + `emitViewReveal` before `records/views.js` loads).
export const ensureShadowViewReveal = (holder         ) => {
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
        member.hasAttribute("data-lf-view") &&
        typeof window.lfViews === "object" &&
        window.lfViews !== null
      ) {
        if (window.lfViews.reveal) {
          window.lfViews.reveal(member.parentElement, member);
        } else {
          activeViewExit.delete(member.parentElement);
          window.lfViews.keep(member.parentElement, member, null);
          emitViewReveal(member.parentElement, member);
        }
      }
    },
    true,
  );
};
