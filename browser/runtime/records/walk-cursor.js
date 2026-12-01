/* Compiled from walk-cursor.ts by build/typescript.mjs; edit that file. */ /* Pure state machine for the two walk states DOM focus cannot represent: `stepping`
   (while an arrival is still in flight) and `parked` (after letting go of a stop). In
   `idle`, DOM focus and selection are the sole source of truth. The origin and
   retirement rules live in `records/current-target.js`. */
import { cycledRow } from "../dom/keyboard/bindings.js";


































export const IDLE                                  = Object.freeze({ tag: "idle" });




















export function beginStep                     (
  state                                 ,
  {
    walk,
    dir,
    stops,
    resolveSettled,
    nextToken,
    trackLeft = () => false,
  }










   ,
)                                                                         {
  if (!stops.length) {
    return {
      state: state.tag === "stepping" ? IDLE : state,
      outcome: { kind: "empty" },
    };
  }
  if (state.tag === "stepping" && state.walk === walk && stops.includes(state.target)) {
    const next = cycledRow(stops, state.target, dir) ;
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

export function onLetGoEvent                     (
  state                                 ,
  input                           ,
)                                  {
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

export function onLocationEvent                     (
  state                                 ,
  hasTarget         ,
)                                  {
  if (hasTarget && state.tag === "parked") return IDLE;
  return state;
}

export function onInputEvent                     (
  state                                 ,
  input                 ,
)                                  {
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

export function readParked                     (
  state                                 ,
  {
    isPlaceVisible,
    currentScrollChoice,
  }


   ,
)                                     {
  if (state.tag !== "parked") return null;
  const { parked } = state;
  if (parked.kind === "placed") {
    return isPlaceVisible(parked.place) ? parked : null;
  }
  return parked.scrollChoice === currentScrollChoice ? parked : null;
}
