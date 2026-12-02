/* Pure UI state machine and document-scoped Effect Atom store for the floating panel
   (`floating-panel.ts`, `panel-view.ts`, `queue-controller.ts`, `threads-controller.ts`,
   `menu-controller.ts`, `panel-keyboard-controller.ts`).

   Owns the eight panel UI state fields that both component gestures and external callers
   (Go-to doors, Escape rung, history traversal, thread reveal) read and decide:
   `trail`, `openingId`, `query`, `searching`, `queueTab`, `threadExpanded`,
   `fieldExpanded`, and `unfolded`.

   - `reducePanel(state, action)` is pure and publishes one coherent state per action:
     preserving parent `PanelRoute` object identity (for `places.get(parent)` and On Me
     seating), preserving the empty `trail` reference on no-op closes, allocating a new
     `unfolded` Set on change, and advancing `openingId` iff the top route key changes.
   - `createPanelStore(doc)` holds `PanelUiState` in one state atom (`createStateAtom`)
     inside `documentRuntimeFor(doc).registry` (so `documentRuntime.close()` resets it
     cleanly), exposing `atom`, `trailAtom`, `read()`, `follow()` and `dispatch()`. */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntimeFor } from "../base/effect-runtime.js";
import { createStateAtom } from "../base/state-atom.js";
import {
  panelRouteKey,
  panelRouteOver,
  pathToRoute,
  type PanelRoute,
  type QueueTab,
} from "./panel-routes.js";

export interface PanelUiState {
  readonly trail: readonly PanelRoute[];
  readonly openingId: number;
  readonly query: string;
  readonly searching: boolean;
  readonly queueTab: QueueTab;
  readonly threadExpanded: boolean;
  readonly fieldExpanded: boolean;
  readonly unfolded: ReadonlySet<string>;
}

export type PanelAction =
  | { readonly _tag: "Open"; readonly route: PanelRoute; readonly replace?: boolean }
  | { readonly _tag: "Back" }
  | { readonly _tag: "Close" }
  | { readonly _tag: "ClearRow" }
  | { readonly _tag: "SetRest"; readonly rest: string }
  | { readonly _tag: "ReplaceErrors"; readonly id: number | null }
  | { readonly _tag: "SetQuery"; readonly query: string }
  | { readonly _tag: "OpenThreadsSearch" }
  | { readonly _tag: "CloseThreadsSearch" }
  | { readonly _tag: "SelectQueueTab"; readonly tab: QueueTab }
  | { readonly _tag: "ToggleExpand" }
  | { readonly _tag: "ClearFieldExpanded" }
  | { readonly _tag: "ToggleFoldGroup"; readonly key: string }
  | { readonly _tag: "UnfoldGroup"; readonly key: string };

const EMPTY_TRAIL: readonly PanelRoute[] = Object.freeze([]);
const EMPTY_UNFOLDED: ReadonlySet<string> = new Set();

export const INITIAL_PANEL_STATE: PanelUiState = Object.freeze({
  trail: EMPTY_TRAIL,
  openingId: 1,
  query: "",
  searching: false,
  queueTab: "you",
  threadExpanded: false,
  fieldExpanded: false,
  unfolded: EMPTY_UNFOLDED,
});

function withTrail(
  state: PanelUiState,
  nextTrail: readonly PanelRoute[],
  overrides: Partial<
    Pick<PanelUiState, "searching" | "threadExpanded" | "fieldExpanded" | "unfolded">
  > = {},
): PanelUiState {
  const trail =
    nextTrail.length === 0
      ? state.trail.length === 0
        ? state.trail
        : EMPTY_TRAIL
      : nextTrail;
  const before = state.trail.at(-1);
  const after = trail.at(-1);
  const keyChanged =
    (before ? panelRouteKey(before) : null) !== (after ? panelRouteKey(after) : null);
  const openingId = keyChanged ? state.openingId + 1 : state.openingId;
  // Threads' search lasts while Threads stands in the trail (including a thread opened over it).
  const searching =
    overrides.searching !== undefined
      ? overrides.searching
      : trail.some((level) => level.view === "threads")
        ? state.searching
        : false;
  const threadExpanded =
    overrides.threadExpanded !== undefined
      ? overrides.threadExpanded
      : after
        ? state.threadExpanded
        : false;
  const fieldExpanded = overrides.fieldExpanded ?? state.fieldExpanded;
  const unfolded = overrides.unfolded ?? state.unfolded;

  if (
    trail === state.trail &&
    openingId === state.openingId &&
    searching === state.searching &&
    threadExpanded === state.threadExpanded &&
    fieldExpanded === state.fieldExpanded &&
    unfolded === state.unfolded
  ) {
    return state;
  }
  return {
    ...state,
    trail,
    openingId,
    searching,
    threadExpanded,
    fieldExpanded,
    unfolded,
  };
}

/** Pure transition function for floating-panel UI state. Returns the previous `state`
 *  reference unchanged on no-op actions. */
export function reducePanel(state: PanelUiState, action: PanelAction): PanelUiState {
  switch (action._tag) {
    case "Open": {
      const { route, replace = false } = action;
      const before = state.trail.at(-1);
      let nextTrail: readonly PanelRoute[] =
        replace && before
          ? [...state.trail.slice(0, -1), route]
          : before && panelRouteOver(route)?.some((view) => view === before.view)
            ? [before, route]
            : pathToRoute(route);
      if (replace && nextTrail.length === 1) nextTrail = pathToRoute(route);
      return withTrail(state, nextTrail);
    }
    case "Back":
      if (state.trail.length === 0) return state;
      return withTrail(
        state,
        state.trail.length === 1 ? EMPTY_TRAIL : state.trail.slice(0, -1),
      );
    case "Close":
      return withTrail(state, EMPTY_TRAIL, {
        searching: false,
        threadExpanded: false,
        unfolded: state.unfolded.size === 0 ? state.unfolded : EMPTY_UNFOLDED,
      });
    case "ClearRow":
      return withTrail(state, EMPTY_TRAIL, {
        searching: false,
        threadExpanded: false,
      });
    case "SetRest":
      return withTrail(state, EMPTY_TRAIL, {
        searching: false,
        threadExpanded: false,
        fieldExpanded: action.rest === "mark" ? false : state.fieldExpanded,
      });
    case "ReplaceErrors": {
      const top = state.trail.at(-1);
      if (top?.view !== "errors") return state;
      const nextErrors =
        action.id === null ? [] : top.errors.filter((error) => error.id !== action.id);
      const nextTrail = [
        ...state.trail.slice(0, -1),
        { view: "errors" as const, errors: nextErrors },
      ];
      return withTrail(state, nextTrail);
    }
    case "SetQuery":
      return action.query === state.query ? state : { ...state, query: action.query };
    case "OpenThreadsSearch":
      return state.searching ? state : { ...state, searching: true, query: "" };
    case "CloseThreadsSearch":
      return !state.searching && state.query === ""
        ? state
        : { ...state, searching: false, query: "" };
    case "SelectQueueTab":
      return action.tab === state.queueTab ? state : { ...state, queueTab: action.tab };
    case "ToggleExpand": {
      const top = state.trail.at(-1);
      return top?.view === "thread"
        ? { ...state, threadExpanded: !state.threadExpanded }
        : { ...state, fieldExpanded: !state.fieldExpanded };
    }
    case "ClearFieldExpanded":
      return state.fieldExpanded ? { ...state, fieldExpanded: false } : state;
    case "ToggleFoldGroup": {
      const next = new Set(state.unfolded);
      if (next.has(action.key)) next.delete(action.key);
      else next.add(action.key);
      return { ...state, unfolded: next };
    }
    case "UnfoldGroup": {
      if (state.unfolded.has(action.key)) return state;
      const next = new Set(state.unfolded);
      next.add(action.key);
      return { ...state, unfolded: next };
    }
  }
}

/** The panel's nominated primary-reader route identity, or null when the top view
 *  nominates no thread or asked-message outlets. Changes only when outlets may change
 *  (never on query, expand, or fold toggles). */
export function panelNominationKey(state: PanelUiState): string | null {
  const top = state.trail.at(-1);
  if (!top) return null;
  if (top.view === "thread") return `thread:${top.thread}`;
  if (top.view === "queue") return `queue:${state.queueTab}`;
  return null;
}

/** Opening-scoped nomination stamp written to `.lf-fp-view[data-lf-nomination]` so
 *  primary-reader nominations match only the committed DOM of the current opening and
 *  queue tab (and skip outgoing DOM during synchronous superseding). */
export function panelNominationStamp(state: PanelUiState): string | null {
  const key = panelNominationKey(state);
  return key ? `${state.openingId}:${key}` : null;
}

export interface PanelDispatchResult {
  readonly prev: PanelUiState;
  readonly next: PanelUiState;
  readonly changed: boolean;
}

export interface PanelStore {
  readonly atom: Atom.Atom<PanelUiState>;
  readonly trailAtom: Atom.Atom<readonly PanelRoute[]>;
  /** The state, which no reader that follows what it reads follows. */
  read(): PanelUiState;
  /** The state, followed by the reader that reads it, the panel's paint alone, so a
   *  change such as a keystroke in a search repaints the panel and nothing else that
   *  reads the panel's route, such as the threads. */
  follow(): PanelUiState;
  dispatch(action: PanelAction): PanelDispatchResult;
}

/** Creates the floating panel's document-scoped Effect Atom store in `doc`'s shared
 *  `AtomRegistry`. */
export function createPanelStore(doc: Document): PanelStore {
  const state = createStateAtom(INITIAL_PANEL_STATE, {
    registry: documentRuntimeFor(doc).registry,
  });
  const dispatch = (action: PanelAction): PanelDispatchResult => {
    const prev = state.peek();
    const next = reducePanel(prev, action);
    return { prev, next, changed: state.set(next) };
  };
  return {
    atom: state.atom,
    trailAtom: Atom.make((get) => get(state.atom).trail),
    read: state.peek,
    follow: state.read,
    dispatch,
  };
}
