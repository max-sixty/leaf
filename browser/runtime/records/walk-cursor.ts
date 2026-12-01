/* Pure state machine for the two walk states DOM focus cannot represent: `stepping`
   (while an arrival is still in flight) and `parked` (after letting go of a stop). In
   `idle`, DOM focus and selection are the sole source of truth. The origin and
   retirement rules live in `records/current-target.js`. */
import { cycledRow } from "../dom/keyboard/bindings.js";
import type { Step } from "../dom/keyboard/bindings.js";

export type WalkId = "thread" | "queue" | "change";

export type PlacedPark<TNode, TPlace> = {
  readonly kind: "placed";
  readonly node: TNode;
  readonly place: TPlace;
  readonly thread: string | null;
};

export type PlacelessPark = {
  readonly kind: "placeless";
  readonly thread: string;
  readonly scrollChoice: number;
};

export type ParkedTarget<TNode, TPlace> = PlacedPark<TNode, TPlace> | PlacelessPark;

export type WalkCursor<TKey = unknown, TNode = unknown, TPlace = unknown> =
  | { readonly tag: "idle" }
  | {
      readonly tag: "stepping";
      readonly token: number;
      readonly walk: WalkId;
      readonly target: TKey;
      readonly leftStops: readonly TKey[];
      readonly fallback: ParkedTarget<TNode, TPlace> | null;
    }
  | {
      readonly tag: "parked";
      readonly parked: ParkedTarget<TNode, TPlace>;
    };

export const IDLE: WalkCursor<never, never, never> = Object.freeze({ tag: "idle" });

export type StepOutcome<TKey = unknown> =
  | { readonly kind: "empty" }
  | { readonly kind: "stay"; readonly target: TKey }
  | { readonly kind: "reuse"; readonly token: number; readonly target: TKey }
  | { readonly kind: "arrive"; readonly token: number; readonly target: TKey };

export type LetGoInput<TNode, TPlace> =
  | PlacedPark<TNode, TPlace>
  | PlacelessPark
  | { readonly kind: "chrome" }
  | { readonly kind: "clear" };

export type UserInputUpdate = {
  readonly leavingPage: boolean;
  readonly scrollKey: boolean;
  readonly modifier: boolean;
  readonly keepsWalk: WalkId | null;
};

export function beginStep<TKey, TNode, TPlace>(
  state: WalkCursor<TKey, TNode, TPlace>,
  {
    walk,
    dir,
    stops,
    resolveSettled,
    nextToken,
    trackLeft = () => false,
  }: {
    walk: WalkId;
    dir: Step;
    stops: readonly TKey[];
    resolveSettled: () => {
      current: TKey | null;
      next: TKey | null;
      stay?: boolean;
    };
    nextToken: () => number;
    trackLeft?: (key: TKey) => boolean;
  },
): { state: WalkCursor<TKey, TNode, TPlace>; outcome: StepOutcome<TKey> } {
  if (!stops.length) {
    return {
      state: state.tag === "stepping" ? IDLE : state,
      outcome: { kind: "empty" },
    };
  }
  if (state.tag === "stepping" && state.walk === walk && stops.includes(state.target)) {
    const next = cycledRow(stops, state.target, dir)!;
    if (next === state.target) {
      return {
        state,
        outcome: { kind: "reuse", token: state.token, target: next },
      };
    }
    const leftStops =
      trackLeft(state.target) && !state.leftStops.includes(state.target)
        ? [...state.leftStops, state.target]
        : state.leftStops;
    const token = nextToken();
    return {
      state: {
        tag: "stepping",
        token,
        walk,
        target: next,
        leftStops,
        fallback: state.fallback,
      },
      outcome: { kind: "arrive", token, target: next },
    };
  }
  const fallback = state.tag === "parked" ? state.parked : null;
  const { current, next, stay = true } = resolveSettled();
  if (next === null) {
    return {
      state: state.tag === "stepping" ? IDLE : state,
      outcome: { kind: "empty" },
    };
  }
  if (current !== null && next === current && stay) {
    return { state: IDLE, outcome: { kind: "stay", target: next } };
  }
  const leftStops = current !== null && trackLeft(current) ? [current] : [];
  const token = nextToken();
  return {
    state: { tag: "stepping", token, walk, target: next, leftStops, fallback },
    outcome: { kind: "arrive", token, target: next },
  };
}

export function settleStep<TKey, TNode, TPlace>(
  state: WalkCursor<TKey, TNode, TPlace>,
  token: number,
  arrived: boolean,
): {
  state: WalkCursor<TKey, TNode, TPlace>;
  active: boolean;
  closeLeft: readonly TKey[];
} {
  if (state.tag !== "stepping" || state.token !== token) {
    return { state, active: false, closeLeft: [] };
  }
  if (!arrived) {
    return {
      state: state.fallback ? { tag: "parked", parked: state.fallback } : IDLE,
      active: false,
      closeLeft: [],
    };
  }
  const closeLeft = state.leftStops.filter((stop) => stop !== state.target);
  return { state: IDLE, active: true, closeLeft };
}

export function onLetGoEvent<TKey, TNode, TPlace>(
  state: WalkCursor<TKey, TNode, TPlace>,
  input: LetGoInput<TNode, TPlace>,
): WalkCursor<TKey, TNode, TPlace> {
  switch (input.kind) {
    case "placed":
    case "placeless":
      return { tag: "parked", parked: input };
    case "chrome":
      return state.tag === "parked" ? state : IDLE;
    case "clear":
      return IDLE;
  }
}

export function onLocationEvent<TKey, TNode, TPlace>(
  state: WalkCursor<TKey, TNode, TPlace>,
  hasTarget: boolean,
): WalkCursor<TKey, TNode, TPlace> {
  if (hasTarget && state.tag === "parked") return IDLE;
  return state;
}

export function onInputEvent<TKey, TNode, TPlace>(
  state: WalkCursor<TKey, TNode, TPlace>,
  input: UserInputUpdate,
): WalkCursor<TKey, TNode, TPlace> {
  if (state.tag === "stepping") {
    if (input.modifier || input.keepsWalk === state.walk) return state;
    if (
      state.fallback &&
      !input.leavingPage &&
      !(state.fallback.kind === "placeless" && input.scrollKey)
    )
      return { tag: "parked", parked: state.fallback };
    return IDLE;
  }
  if (state.tag === "parked") {
    if (input.leavingPage) return IDLE;
    if (state.parked.kind === "placeless" && input.scrollKey) return IDLE;
  }
  return state;
}

export function readParked<TKey, TNode, TPlace>(
  state: WalkCursor<TKey, TNode, TPlace>,
  {
    isPlaceVisible,
    currentScrollChoice,
  }: {
    isPlaceVisible: (place: TPlace) => boolean;
    currentScrollChoice: number;
  },
): ParkedTarget<TNode, TPlace> | null {
  if (state.tag !== "parked") return null;
  const { parked } = state;
  if (parked.kind === "placed") {
    return isPlaceVisible(parked.place) ? parked : null;
  }
  return parked.scrollChoice === currentScrollChoice ? parked : null;
}
