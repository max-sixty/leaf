/* Compiled from page-modes.ts by build/typescript.mjs; edit that file. */ /* Coordination between the four kinds of surface a user works in, each yielding to
 * the next as this module says:
 *
 * 1. View state (annotations hidden, pinned version, panel folded) persists across
 *    transitions and does not register here.
 * 2. Page modes (persistent: Draw, Design, Comparison mode, which the user sees as
 *    Changes and this module knows as `comparison`; one-shot: Target picker, Page
 *    search, Area capture) share one active slot: entering a mode exits any incompatible active mode
 *    first and asks open views and floating comment boxes to yield (`onPageModeEnter`), keeping
 *    every draft and stroke intact. Targeting modes (`target-picker`, `region-capture`)
 *    may nest inside Design mode (`nestIn`) so they keep Design mode's target set and
 *    design intent. Page search sets `keepsView` so searching from an open panel thread
 *    or margin card keeps that view and its reply editor intact.
 * 3. Reading and writing surfaces (panel views, Comment field, Resume writing, First
 *    unread) call `leavePageModes()`, which exits active page modes and stands down
 *    floating comment boxes and their reaction strip (`onPageModesLeave`), keeping drafts and
 *    ink intact.
 * 4. Interrupts (Command reference, Page Map, Preview, Reactions, Response options,
 *    and the leaf's launcher menu) stack above whatever is open and restore it on Escape.
 *
 * This module keeps its own active slot rather than running each mode's way out (its
 * `mode`'s `exit`, dom/keyboard/key-reading.ts): silent mode replacement passes `{ spoken: false }` so
 * announcements do not collide, target picker's user-facing exit steps back from search
 * to hints with focus restoration rather than closing the picker outright, and area
 * capture claims exclusivity before its lazy-loaded selector mounts a keyboard scope.
 */

















const active              = [];
const modeYields = new Set                                    ();
const leaveYields = new Set            ();

/** Register a surface that yields when a page mode starts (closing an open panel view,
 * margin thread card, or floating comment box). */
export function onPageModeEnter(fn                                    )             {
  modeYields.add(fn);
  return () => {
    modeYields.delete(fn);
  };
}

/** Register a surface that yields when leaving page modes for a reading or writing
 * surface (standing down a floating comment box and its reaction strip so it cannot steal
 * Escape). */
export function onPageModesLeave(fn            )             {
  leaveYields.add(fn);
  return () => {
    leaveYields.delete(fn);
  };
}

/** Claim the page-mode slot for `id`, exiting any incompatible active modes first
 * (innermost first), standing the mode (`stand`), and then notifying surfaces that
 * yield to page modes. Passing `nestIn` keeps that parent mode standing underneath
 * `id`. */
export function enterPageMode(
  id        ,
  exit            ,
  options                  = {},
)       {
  const { nestIn, stand } = options;
  const top = active.at(-1);
  if (top?.id === id) {
    top.exit = exit;
    stand?.();
    return;
  }
  // Pop before calling `exit` so a re-entrant `leavePageMode` is a no-op.
  for (;;) {
    const index = active.findLastIndex(
      (entry) => entry.id !== nestIn && entry.id !== id,
    );
    if (index < 0) break;
    const [entry] = active.splice(index, 1);
    entry?.exit();
  }
  stand?.();
  for (const yieldSurface of [...modeYields]) yieldSurface(options);
  const kept = active.find((entry) => entry.id === id);
  if (kept) kept.exit = exit;
  else active.push({ id, exit });
}

/** Release `id` from the page-mode slot when it exits on its own. */
export function leavePageMode(id        )       {
  for (let i = active.length - 1; i >= 0; i -= 1) {
    if (active[i]?.id === id) active.splice(i, 1);
  }
}

/** Exit any active page modes and stand down floating comment boxes when entering a reading or
 * writing surface (a panel view, Comment field, Resume writing, or First unread),
 * keeping every draft and stroke intact. */
export function leavePageModes()       {
  while (active.length) {
    const entry = active.pop();
    entry?.exit();
  }
  for (const yieldSurface of [...leaveYields]) yieldSurface();
}
