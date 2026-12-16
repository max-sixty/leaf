/* Compiled from walk-cursor.ts by build/typescript.mjs; edit that file. */ /* Pure state machine for the two walk states DOM focus cannot represent: `stepping`
   (while an arrival is still in flight) and `parked` (after letting go of a stop). In
   `idle`, DOM focus and selection are the sole source of truth. The origin and
   retirement rules live in `records/current-target.js`. */
import { ListNavigation } from "/vendor/effect-ui.js";



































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
    nextToken,
    trackLeft = () => false,
  }











   ,
)



  {
  if (!stops.length || (target !== undefined && !stops.includes(target))) {
    return {
      state:
        state.tag === "stepping" && state.chaining
          ? { ...state, chaining: false }
          : state,
      outcome: { kind: "empty" },
      wrapped: false,
    };
  }
  const at = state.tag === "stepping" ? stops.indexOf(state.target) : -1;
  if (state.tag === "stepping" && state.chaining && state.walk === walk && at >= 0) {
    const nextIndex =
      target !== undefined
        ? stops.indexOf(target)
        : ListNavigation.step(at, stops.length - 1, dir);
    const next = stops[nextIndex] ;
    const wrapped = target === undefined && at + dir !== nextIndex;
    if (next === state.target) {
      return {
        state,
        outcome: { kind: "reuse", token: state.token, target: next },
        wrapped,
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
        chaining: true,
        leftStops,
        fallback: state.fallback,
      },
      outcome: { kind: "arrive", token, target: next },
      wrapped,
    };
  }
  const fallback =
    state.tag === "parked"
      ? state.parked
      : state.tag === "stepping" && !state.chaining
        ? state.fallback
        : null;
  const settled = resolveSettled();
  const { current, stay = true } = settled;
  const next = target !== undefined ? target : settled.next;
  if (next === null) {
    return {
      state:
        state.tag === "stepping" && state.chaining
          ? { ...state, chaining: false }
          : state,
      outcome: { kind: "empty" },
      wrapped: false,
    };
  }
  const from = current !== null ? stops.indexOf(current) : -1;
  const to = stops.indexOf(next);
  const wrapped = target === undefined && from >= 0 && to >= 0 && from + dir !== to;
  if (current !== null && next === current && stay) {
    return { state: IDLE, outcome: { kind: "stay", target: next }, wrapped };
  }
  const priorLeft =
    state.tag === "stepping" && state.walk === walk ? state.leftStops : [];
  const leftStops =
    current !== null && trackLeft(current) && !priorLeft.includes(current)
      ? [...priorLeft, current]
      : priorLeft;
  const token = nextToken();
  return {
    state: {
      tag: "stepping",
      token,
      walk,
      target: next,
      chaining: true,
      leftStops,
      fallback,
    },
    outcome: { kind: "arrive", token, target: next },
    wrapped,
  };
}

export function settleStep                     (
  state                                 ,
  token        ,
  arrived         ,
)



  {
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
