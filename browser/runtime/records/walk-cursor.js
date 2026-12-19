/* Compiled from walk-cursor.ts by build/typescript.mjs; edit that file. */ /* Pure state machine for the two walk states DOM focus cannot represent: `stepping`
   (while an arrival is still in flight) and `parked` (after letting go of a stop). In
   `idle`, DOM focus and selection are the sole source of truth. The origin and
   retirement rules live in `records/current-target.js`. */
import { ListNavigation } from "/vendor/effect-ui.js";





















// A repeat takes its origin from the pending arrival, but even a repeat to the
// same stop needs its own arrival. The keydown supersedes the old focus intent.


















export const IDLE                                  = Object.freeze({ tag: "idle" });



















function retireParked               (
  parked                                    ,
  input                 ,
)                                     {
  if (!parked) return null;
  if (input.leavingPage) return null;
  if (parked.kind === "placeless" && input.scrollKey) return null;
  return parked;
}

export function beginStep                     (
  state                                 ,
  {
    walk,
    dir,
    target,
    stops,
    resolveSettled,
    keys,
    trackLeft = () => false,
  }











   ,
)                                                                         {
  const empty = () => ({
    state:
      state.tag === "stepping" && state.chaining
        ? { ...state, chaining: false }
        : state,
    outcome: { kind: "empty" }         ,
  });
  if (!stops.length || (target !== undefined && !stops.includes(target)))
    return empty();
  const pending = state.tag === "stepping" && state.walk === walk ? state : null;
  const at = pending?.chaining ? stops.indexOf(pending.arrival.target) : -1;
  const {
    current,
    next: neighbour,
    stay = true,
  } = at >= 0
    ? {
        current: stops[at] ,
        next: stops[ListNavigation.step(at, stops.length - 1, dir)] ,
        stay: false,
      }
    : resolveSettled();
  const next = target !== undefined ? target : neighbour;
  if (next === null) return empty();
  if (current !== null && next === current && stay) {
    return { state: IDLE, outcome: { kind: "stay", target: next } };
  }
  const fallback =
    state.tag === "parked"
      ? state.parked
      : state.tag === "stepping" && (at >= 0 || !state.chaining)
        ? state.fallback
        : null;
  const priorLeft = pending?.leftStops ?? [];
  const leftStops =
    current !== null &&
    current !== next &&
    trackLeft(current) &&
    !priorLeft.includes(current)
      ? [...priorLeft, current]
      : priorLeft;
  const arrival                = { kind: "arrive", target: next };
  return {
    state: {
      tag: "stepping",
      arrival,
      walk,
      keys,
      chaining: true,
      leftStops,
      fallback,
    },
    outcome: arrival,
  };
}

export function settleStep                     (
  state                                 ,
  arrival               ,
  arrived         ,
)



  {
  if (state.tag !== "stepping" || state.arrival !== arrival) {
    return { state, active: false, closeLeft: [] };
  }
  if (!arrived) {
    return {
      state: state.fallback ? { tag: "parked", parked: state.fallback } : IDLE,
      active: false,
      closeLeft: [],
    };
  }
  const closeLeft = state.leftStops.filter((stop) => stop !== arrival.target);
  return { state: IDLE, active: true, closeLeft };
}

// A step in flight has already left its stop, so a let-go then is the step's own
// departure, as the card the user stood in closes while the arrival opens a comment's
// box: the step goes on, its arrival's intent deciding whether it lands, and the place
// let go of is where the walk resumes if it doesn't (`fallback`, `settleStep`).
export function onLetGoEvent                     (
  state                                 ,
  input                           ,
)                                  {
  if (state.tag === "stepping" && input.kind !== "chrome")
    return { ...state, fallback: input.kind === "clear" ? null : input };
  switch (input.kind) {
    case "placed":
    case "placeless":
      return { tag: "parked", parked: input };
    case "chrome":
      if (state.tag === "parked") return state;
      if (state.tag === "stepping") {
        return state.chaining ? { ...state, chaining: false } : state;
      }
      return IDLE;
    case "clear":
      return IDLE;
  }
}

export function onLocationEvent                     (
  state                                 ,
  hasTarget         ,
)                                  {
  if (!hasTarget) return state;
  if (state.tag === "parked") return IDLE;
  if (state.tag === "stepping" && !state.chaining && state.fallback) {
    return { ...state, fallback: null };
  }
  return state;
}

export function onInputEvent                     (
  state                                 ,
  input                 ,
)                                  {
  if (state.tag === "stepping") {
    if (state.chaining && (input.modifier || input.keepsWalk === state.walk)) {
      return state;
    }
    const fallback = retireParked(state.fallback, input);
    if (!state.chaining && fallback === state.fallback) return state;
    return { ...state, chaining: false, fallback };
  }
  if (state.tag === "parked") {
    return retireParked(state.parked, input) ? state : IDLE;
  }
  return state;
}

export function readParked                     (
  state                                 ,
  {
    isPlaceVisible,
    currentScrollChoice,
  }


   ,
)                                     {
  const parked =
    state.tag === "parked"
      ? state.parked
      : state.tag === "stepping" && !state.chaining
        ? state.fallback
        : null;
  if (!parked) return null;
  if (parked.kind === "placed") {
    return isPlaceVisible(parked.place) ? parked : null;
  }
  return parked.scrollChoice === currentScrollChoice ? parked : null;
}
