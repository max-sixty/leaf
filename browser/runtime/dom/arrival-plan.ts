/* What a route hands anchor travel to put the user somewhere (features/anchor-travel.js,
   `arrive`). An arrival names where the user lands, the focus, caret and selection they
   get there, and how each scroller moves to show it; a navigation step is the history
   entry a route takes once it lands. Routes below anchor travel build them too
   (records/thread/destination.js, records/obligations/view.js), so they are named here,
   beneath both. */

import type { UserIntent } from "./user-intent.js";
import type { FocusDestination } from "./focus-targets.js";
import type { Caret } from "../base/held-place.js";
export type Destination = Element | Range;
// A keyed landing keeps the widget that the URL names alongside the actual part it draws.
type FragmentPlace = { element: Element; place: Element | null };
export type LandingTarget = Destination | FragmentPlace;
const isAddress = (target: LandingTarget): target is FragmentPlace =>
  !("getBoundingClientRect" in target);
export const landingNode = (target: LandingTarget) =>
  isAddress(target) ? (target.place ?? target.element) : target;
export const partOwner = (target: LandingTarget) =>
  isAddress(target) && target.place && target.place !== target.element
    ? target.element
    : null;
export type ScrollPlacement = {
  at: LandingTarget;
  align?: Destination;
  block?: ScrollLogicalPosition | "fragment";
  behavior?: ScrollBehavior;
  when?: () => boolean;
};
export type Arrival = {
  where: LandingTarget;
  focus?: FocusDestination | null | false;
  focusVisible?: boolean;
  caret?: Caret | null;
  selection?: { range: Range; backward: boolean } | null;
  reveal?: readonly Element[];
  scroll: readonly ScrollPlacement[];
};
export type NavigationStep = {
  plan: (
    where: LandingTarget | null | undefined,
    options?: { there?: (readable: (where: LandingTarget) => boolean) => boolean },
  ) => boolean;
  commit: () => void;
};
export type ArrivalOptions = {
  intent: UserIntent;
  /** Runs after disclosures reveal; returning or resolving `false` ends the arrival before its final placement. */
  present?: (() => unknown) | null;
  departure?: NavigationStep | null;
};
export type Arrive = (
  resolve: () => Arrival | null | undefined,
  options: ArrivalOptions,
) => Promise<boolean>;
export {};
