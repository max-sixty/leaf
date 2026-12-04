/* What a scope of keys and each of its commands declare, as a module hands them to
   the keyboard (dom/keyboard/bindings.js's header says what each field does): a
   command's fields, a scope's, the options and rows an element declares as its
   `lfCommands`, and the capability a declared scope gives. A module below the keyboard,
   such as the contribution normalizer, is handed these, so they stand here. The
   keyboard's own `Command` and `Scope` extend them with the routes a command offers and
   the scope it opens, which name the keyboard's register.
*/
import { Effect, Exit, Option, Renderer, Schema } from "/vendor/effect-ui.js";
import type { PageControlGroup } from "./page-controls.js";
import type { ACTIONS } from "../lib/icon-paths.js";
import { createStateAtom, type AtomRead } from "./state-atom.js";

// A field that may follow the page: a value, or a function of the page read through the
// `get` it is given, so whatever reads the field reads it again as what it read moves.
export type Cell<T> = T | ((get: AtomRead) => T);
/** Fields a widget command row may declare (`effect-widget.ts`, `DrawnRow`). Chrome-only
 *  fields stay on `CommandFields` below rather than leaking into the widget contract. */
export type WidgetCommandFields = {
  id: string;
  title: Cell<string>;
  keys?: Cell<readonly string[]>;
  contextKeys?: Cell<readonly string[]>;
  description?: Cell<string | null | undefined>;
  reach?: Cell<string>;
  label?: Cell<string | null>;
  control?: Cell<Element | null> | undefined;
  bindingBadge?: Cell<Element | null | undefined> | undefined;
  ready?: ((get: AtomRead) => boolean) | undefined;
  when?: ((get: AtomRead) => boolean) | undefined;
  keep?: () => unknown;
  decision?: boolean;
  commits?: boolean;
  recommended?: boolean;
  travels?: boolean;
  native?: boolean;
  repeat?: boolean;
  runFromCommandReference?: boolean;
};
type CommandFields = WidgetCommandFields & {
  at?: (get: AtomRead) => boolean;
  touch?: Cell<string> | false;
  touchValue?: Cell<string>;
  waits?: Cell<boolean>;
  exit?: boolean;
  retainCurrentLocation?: boolean;
  sequenceSteps?: Cell<readonly string[]>;
  completeSequenceSteps?: Cell<readonly string[]>;
  intrinsicBindings?: readonly string[];
  sequenceControl?: boolean;
  commandReferenceWhen?: () => boolean;
  menu?: PageControlGroup;
  action?: keyof typeof ACTIONS;
};
export type DeclaredCommand = CommandFields &
  (
    | { run?: (() => unknown) | undefined; runKey?: never }
    | { run?: never; runKey: (binding: string) => unknown }
  );
export type DeclaredScope = {
  title?: string | null | undefined;
  reach?: Cell<string>;
  rows: readonly DeclaredCommand[];
  when?: ((get: AtomRead) => boolean) | undefined;
  ready?: ((get: AtomRead) => boolean) | undefined;
  root?: Cell<Element | Document | null>;
  shadow?: (binding: string) => boolean;
  sequence?: Cell<readonly string[]>;
  contextual?: boolean;
  identity?: object;
  el?: Element;
  says?: Cell<string>;
  at?: (get: AtomRead) => boolean;
  claims?: ((binding: string) => boolean) | null | undefined;
  escape?: "inner" | "outer" | undefined;
  liveInCommandReference?: boolean | undefined;
  validated?: boolean;
};
export type ScopeOptions = {
  when?: (get: AtomRead) => boolean;
  ready?: (get: AtomRead) => boolean;
  escape?: "inner";
  claims?: (binding: string) => boolean;
};
export type ScopeDeclaration = ScopeOptions & {
  title: string | null;
  rows: readonly DeclaredCommand[];
};
export type ScopeCapability = { scope: DeclaredScope };

/** Any Effect UI element `Renderer.Ref` (`Renderer.Ref` is invariant in its node type). */
export type ElementRef = Renderer.Ref<any>;

/** Whether `value` is an Effect UI element `Renderer.Ref`. */
export const isElementRef = Schema.is(Renderer.Ref) as (
  value: unknown,
) => value is ElementRef;

const isPlainObject = (value: object) => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Whether two drawn key or contribution values are equal: data by value, `Renderer.Ref`
 *  by `.key` (so `Row.at(id)` stays equal across renders), and functions or DOM nodes by
 *  identity. */
export function sameDrawn(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (isElementRef(a) && isElementRef(b)) return a.key === b.key;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object")
    return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameDrawn(item, b[index]))
    );
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length &&
    keys.every((key) => Object.hasOwn(y, key) && sameDrawn(x[key], y[key]))
  );
}

/** Mount-arg equivalence for drawn scopes: matches `sameDrawn`, except a scope holding an
 *  `Html.Ref` or function-valued `routes` always wakes the Mount on re-render so swapped
 *  refs between existing DOM nodes re-resolve without re-declaring the scope. */
export function sameDrawnArgs(a: unknown, b: unknown): boolean {
  if (isElementRef(a) || isElementRef(b)) return false;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object")
    return Object.is(a, b);
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameDrawnArgs(item, b[index]))
    );
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return Object.is(a, b);
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length &&
    keys.every(
      (key) =>
        Object.hasOwn(y, key) &&
        !(key === "routes" && typeof x[key] === "function") &&
        sameDrawnArgs(x[key], y[key]),
    )
  );
}

export type DrawnControlTarget = Cell<Element | null> | string | ElementRef | undefined;
export type DrawnBadgeTarget =
  | Cell<Element | null | undefined>
  | string
  | ElementRef
  | undefined;
export type DrawnWhen = boolean | ((get: AtomRead) => boolean) | undefined;

type DrawnRouteInput = {
  control?: DrawnControlTarget;
  bindingBadge?: DrawnBadgeTarget;
  when?: DrawnWhen;
  [key: string]: unknown;
};

type DrawnRowInput<Msg> = {
  id: string;
  message?: Msg | undefined;
  run?: (() => unknown) | undefined;
  runKey?: ((binding: string) => unknown) | undefined;
  control?: DrawnControlTarget;
  bindingBadge?: DrawnBadgeTarget;
  when?: DrawnWhen;
  routes?: Cell<readonly DrawnRouteInput[]> | undefined;
  [key: string]: unknown;
};

type DrawnScopeInput<Msg> = Omit<ScopeOptions, "when"> & {
  at?: Element;
  title: string | null;
  when?: DrawnWhen;
  rows: readonly DrawnRowInput<Msg>[];
};

type DrawnControlsHandle = {
  at: (selector: string) => (get: AtomRead) => Element | null;
  ref: (target: Renderer.Ref<Element>) => (get: AtomRead) => Element | null;
};

// The controls and badges a drawn scope's rows name by selector or Effect UI `Html.Ref`,
// read through `get`. Any draw may replace or insert an earlier matching sibling, so a
// MutationObserver beneath `node` re-queries tracked selectors, and `refreshRefs`
// re-resolves tracked refs when the component re-renders without mutating the DOM. Both
// move `drawn` and notify `onMove` only when a binding's target element actually changes.
export const drawnControls = (
  node: Element,
  refs?: Renderer.Refs,
  onMove?: () => void,
) => {
  const named = new Map<string, Element | null>();
  const refNodes = new Map<
    string,
    { ref: Renderer.Ref<Element>; el: Element | null }
  >();
  const staticSelectors = new Set<string>();
  const staticRefs = new Set<string>();
  const slots = new Map<symbol, { selectors: Set<string>; refs: Set<string> }>();
  const drawn = createStateAtom(0);
  const notifyMoved = () => {
    drawn.set(drawn.peek() + 1);
    onMove?.();
  };
  const queryFirst = (selector: string) =>
    node.matches(selector) ? node : node.querySelector(selector);
  const lookupRef = (target: Renderer.Ref<Element>): Element | null => {
    if (!refs) return null;
    let resolved: Element | null | undefined;
    let synchronous = true;
    Effect.runCallback(refs.lookup(target), {
      onExit: (exit) => {
        const found = Exit.isSuccess(exit) ? Option.getOrNull(exit.value) : null;
        const el = found instanceof Element ? found : null;
        if (synchronous) {
          resolved = el;
          return;
        }
        const entry = refNodes.get(target.key);
        if (entry && entry.el !== el) {
          entry.el = el;
          notifyMoved();
        }
      },
    });
    synchronous = false;
    if (resolved !== undefined) {
      refNodes.set(target.key, { ref: target, el: resolved });
      return resolved;
    }
    const prior = refNodes.get(target.key)?.el ?? null;
    refNodes.set(target.key, { ref: target, el: prior });
    return prior;
  };
  const refreshRefs = () => {
    let moved = false;
    for (const [, entry] of refNodes) {
      const was = entry.el;
      const now = lookupRef(entry.ref);
      if (now !== was) moved = true;
    }
    if (moved) notifyMoved();
  };
  const refresh = () => {
    let moved = false;
    for (const [selector, was] of named) {
      const now = queryFirst(selector);
      if (now === was) continue;
      named.set(selector, now);
      moved = true;
    }
    for (const [, entry] of refNodes) {
      const was = entry.el;
      const now = lookupRef(entry.ref);
      if (now !== was) moved = true;
    }
    if (moved) notifyMoved();
  };
  const changed = new MutationObserver(refresh);
  changed.observe(node, { childList: true, subtree: true, attributes: true });
  const selectorUsed = (selector: string) => {
    if (staticSelectors.has(selector)) return true;
    for (const held of slots.values()) if (held.selectors.has(selector)) return true;
    return false;
  };
  const refUsed = (key: string) => {
    if (staticRefs.has(key)) return true;
    for (const held of slots.values()) if (held.refs.has(key)) return true;
    return false;
  };
  const readSelector = (selector: string) => (get: AtomRead) => {
    get(drawn.atom);
    const found = named.get(selector);
    if (found?.isConnected && found.matches(selector) && node.contains(found))
      return found;
    const next = queryFirst(selector);
    named.set(selector, next);
    return next;
  };
  const readRef = (target: Renderer.Ref<Element>) => (get: AtomRead) => {
    get(drawn.atom);
    return lookupRef(target);
  };
  return {
    at: (selector: string) => {
      staticSelectors.add(selector);
      return readSelector(selector);
    },
    ref: (target: Renderer.Ref<Element>) => {
      staticRefs.add(target.key);
      if (refs) lookupRef(target);
      return readRef(target);
    },
    scoped: <T>(slot: symbol, run: (handle: DrawnControlsHandle) => T): T => {
      const prev = slots.get(slot);
      const next = { selectors: new Set<string>(), refs: new Set<string>() };
      const handle: DrawnControlsHandle = {
        at: (selector) => {
          next.selectors.add(selector);
          return readSelector(selector);
        },
        ref: (target) => {
          next.refs.add(target.key);
          if (refs) lookupRef(target);
          return readRef(target);
        },
      };
      const result = run(handle);
      slots.set(slot, next);
      if (prev) {
        for (const selector of prev.selectors)
          if (!next.selectors.has(selector) && !selectorUsed(selector))
            named.delete(selector);
        for (const key of prev.refs)
          if (!next.refs.has(key) && !refUsed(key)) refNodes.delete(key);
      }
      return result;
    },
    refreshRefs,
    stop: () => {
      changed.disconnect();
      named.clear();
      refNodes.clear();
      staticSelectors.clear();
      staticRefs.clear();
      slots.clear();
      drawn.dispose();
    },
  };
};

const bindWhen = (when: DrawnWhen): ((get: AtomRead) => boolean) | undefined =>
  typeof when === "boolean" ? () => when : when;

const bindControlTarget = (
  target: DrawnControlTarget,
  node: Element,
  controls: () => DrawnControlsHandle,
): Cell<Element | null> | undefined => {
  if (typeof target === "string") {
    node.matches(target);
    return controls().at(target);
  }
  if (isElementRef(target)) return controls().ref(target);
  return target;
};

const bindBadgeTarget = (
  target: DrawnBadgeTarget,
  node: Element,
  controls: () => DrawnControlsHandle,
): Cell<Element | null | undefined> | undefined => {
  if (typeof target === "string") {
    node.matches(target);
    return controls().at(target);
  }
  if (isElementRef(target)) return controls().ref(target);
  return target;
};

const usesDynamicTarget = (route: DrawnRouteInput) =>
  typeof route.control === "string" ||
  isElementRef(route.control) ||
  typeof route.bindingBadge === "string" ||
  isElementRef(route.bindingBadge);

const bindRoute = (
  route: DrawnRouteInput,
  node: Element,
  controls: () => DrawnControlsHandle,
  validateRoute?: (route: unknown) => void,
) => {
  validateRoute?.(route);
  if ("run" in route || "runKey" in route)
    throw new TypeError(
      `leaf: route ${route.id ?? "(unnamed)"} may not declare run or runKey`,
    );
  const {
    control: routeControl,
    bindingBadge: routeBadge,
    when: routeWhen,
    ...routeRest
  } = route;
  const boundRouteWhen = bindWhen(routeWhen);
  return {
    ...routeRest,
    ...(boundRouteWhen !== undefined && { when: boundRouteWhen }),
    ...(routeControl !== undefined && {
      control: bindControlTarget(routeControl, node, controls),
    }),
    ...(routeBadge !== undefined && {
      bindingBadge: bindBadgeTarget(routeBadge, node, controls),
    }),
  };
};

/** Bind a data-first drawn scope (`Contribute` or `DeclareKeys`) to `node`, translating
 *  boolean `when`, `message`, CSS selector strings, and `Html.Ref` targets on the scope,
 *  rows, and routes (both static arrays and `get => [...]` route cells). */
export function bindDrawnScope<Msg>(
  scope: DrawnScopeInput<Msg>,
  node: Element,
  controls: () => ReturnType<typeof drawnControls>,
  send: (message: Msg) => void,
  validateRoute?: (route: unknown) => void,
): ScopeOptions & {
  at?: Element;
  title: string | null;
  rows: readonly DeclaredCommand[];
} {
  const { when: scopeWhen, rows, ...rest } = scope;
  const boundScopeWhen = bindWhen(scopeWhen);
  return {
    ...rest,
    ...(boundScopeWhen !== undefined && { when: boundScopeWhen }),
    rows: rows.map((written) => {
      const { message, control, bindingBadge, when, routes, ...row } = written;
      if ([message !== undefined, row.run, row.runKey].filter(Boolean).length > 1)
        throw new TypeError(
          `leaf: ${row.id} names more than one of message, run and runKey`,
        );
      const boundRowWhen = bindWhen(when);
      let boundRoutes: unknown = routes;
      if (Array.isArray(routes)) {
        boundRoutes = routes.map((route) =>
          bindRoute(route, node, controls, validateRoute),
        );
      } else if (typeof routes === "function") {
        const slot = Symbol();
        let tracked = false;
        boundRoutes = (get: AtomRead) => {
          const list = routes(get);
          if (!tracked && !list.some(usesDynamicTarget)) {
            return list.map((route) => bindRoute(route, node, controls, validateRoute));
          }
          tracked = true;
          return controls().scoped(slot, (scoped) =>
            list.map((route) => bindRoute(route, node, () => scoped, validateRoute)),
          );
        };
      }
      const bound: Record<string, unknown> = {
        ...row,
        ...(message !== undefined && { run: () => send(message) }),
        ...(boundRowWhen !== undefined && { when: boundRowWhen }),
        ...(control !== undefined && {
          control: bindControlTarget(control, node, controls),
        }),
        ...(bindingBadge !== undefined && {
          bindingBadge: bindBadgeTarget(bindingBadge, node, controls),
        }),
        ...(boundRoutes !== undefined && { routes: boundRoutes }),
      };
      return bound as DeclaredCommand;
    }),
  };
}
export {};
