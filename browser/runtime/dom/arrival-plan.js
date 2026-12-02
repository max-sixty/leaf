/* Compiled from arrival-plan.ts by build/typescript.mjs; edit that file. */ /* What a route hands anchor travel to put the user somewhere (features/anchor-travel.js,
   `arrive`). An arrival names where the user lands, the focus, caret and selection they
   get there, and how each scroller moves to show it; a navigation step is the history
   entry a route takes once it lands. Routes below anchor travel build them too
   (records/thread/destination.js, records/obligations/view.js), so they are named here,
   beneath both. */





// A keyed landing keeps the widget that the URL names alongside the actual part it draws.


const isAddress = (target               )                          =>
  !(target instanceof Element || target instanceof Range);
export const landingNode = (target               ) =>
  isAddress(target) ? (target.place ?? target.element) : target;
export const partOwner = (target               ) =>
  isAddress(target) && target.place && target.place !== target.element
    ? target.element
    : null;































export {};
