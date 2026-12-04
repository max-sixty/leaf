/* Compiled from command-declaration.ts by build/typescript.mjs; edit that file. */ /* What a scope of keys and each of its commands declare, as a module hands them to
   the keyboard (dom/keyboard/bindings.js's header says what each field does): a
   command's fields, a scope's, the options and rows an element declares as its
   `lfCommands`, and the capability a declared scope gives. A module below the keyboard,
   such as the contribution normalizer, is handed these, so they stand here. The
   keyboard's own `Command` and `Scope` extend them with the routes a command offers and
   the scope it opens, which name the keyboard's register.
*/
import { Effect, Exit, Option, Renderer, Schema } from "/vendor/effect-ui.js";


import { createStateAtom,               } from "./state-atom.js";

// A field that may follow the page: a value, or a function of the page read through the
// `get` it is given, so whatever reads the field reads it again as what it read moves.

/** Fields a widget command row may declare (`effect-widget.ts`, `DrawnRow`). Chrome-only
 *  fields stay on `CommandFields` below rather than leaking into the widget contract. */








































































/** Any Effect UI element `Renderer.Ref` (`Renderer.Ref` is invariant in its node type). */


/** Whether `value` is an Effect UI element `Renderer.Ref`. */
export const isElementRef = Schema.is(Renderer.Ref)

                        ;

const isPlainObject = (value        ) => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Whether two drawn key or contribution values are equal: data by value, `Renderer.Ref`
 *  by `.key` (so `Row.at(id)` stays equal across renders), and functions or DOM nodes by
 *  identity. */
export function sameDrawn(a         , b         )          {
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
  const x = a                           ;
  const y = b                           ;
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length &&
    keys.every((key) => Object.hasOwn(y, key) && sameDrawn(x[key], y[key]))
  );
}

/** Mount-arg equivalence for drawn scopes: matches `sameDrawn`, except a scope holding an
 *  `Html.Ref` or function-valued `routes` always wakes the Mount on re-render so swapped
 *  refs between existing DOM nodes re-resolve without re-declaring the scope. */
export function sameDrawnArgs(a         , b         )          {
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
  const x = a                           ;
  const y = b                           ;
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








































// The controls and badges a drawn scope's rows name by selector or Effect UI `Html.Ref`,
// read through `get`. Any draw may replace or insert an earlier matching sibling, so a
// MutationObserver beneath `node` re-queries tracked selectors, and `refreshRefs`
// re-resolves tracked refs when the component re-renders without mutating the DOM. Both
// move `drawn` and notify `onMove` only when a binding's target element actually changes.
export const drawnControls = (
  node         ,
  refs                ,
  onMove             ,
) => {
  const named = new Map                        ();
  const refNodes = new Map


   ();
  const staticSelectors = new Set        ();
  const staticRefs = new Set        ();
  const slots = new Map                                                       ();
  const drawn = createStateAtom(0);
  const notifyMoved = () => {
    drawn.set(drawn.peek() + 1);
    onMove?.();
  };
  const queryFirst = (selector        ) =>
    node.matches(selector) ? node : node.querySelector(selector);
  const lookupRef = (target                       )                 => {
    if (!refs) return null;
    let resolved                            ;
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
  const selectorUsed = (selector        ) => {
    if (staticSelectors.has(selector)) return true;
    for (const held of slots.values()) if (held.selectors.has(selector)) return true;
    return false;
  };
  const refUsed = (key        ) => {
    if (staticRefs.has(key)) return true;
    for (const held of slots.values()) if (held.refs.has(key)) return true;
    return false;
  };
  const readSelector = (selector        ) => (get          ) => {
    get(drawn.atom);
    const found = named.get(selector);
    if (found?.isConnected && found.matches(selector) && node.contains(found))
      return found;
    const next = queryFirst(selector);
    named.set(selector, next);
    return next;
  };
  const readRef = (target                       ) => (get          ) => {
    get(drawn.atom);
    return lookupRef(target);
  };
  return {
    at: (selector        ) => {
      staticSelectors.add(selector);
      return readSelector(selector);
    },
    ref: (target                       ) => {
      staticRefs.add(target.key);
      if (refs) lookupRef(target);
      return readRef(target);
    },
    scoped:    (slot        , run                                    )    => {
      const prev = slots.get(slot);
      const next = { selectors: new Set        (), refs: new Set        () };
      const handle                      = {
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

const bindWhen = (when           )                                           =>
  typeof when === "boolean" ? () => when : when;

const bindControlTarget = (
  target                    ,
  node         ,
  controls                           ,
)                                   => {
  if (typeof target === "string") {
    node.matches(target);
    return controls().at(target);
  }
  if (isElementRef(target)) return controls().ref(target);
  return target;
};

const bindBadgeTarget = (
  target                  ,
  node         ,
  controls                           ,
)                                               => {
  if (typeof target === "string") {
    node.matches(target);
    return controls().at(target);
  }
  if (isElementRef(target)) return controls().ref(target);
  return target;
};

const usesDynamicTarget = (route                 ) =>
  typeof route.control === "string" ||
  isElementRef(route.control) ||
  typeof route.bindingBadge === "string" ||
  isElementRef(route.bindingBadge);

const bindRoute = (
  route                 ,
  node         ,
  controls                           ,
  validateRoute                           ,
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
export function bindDrawnScope     (
  scope                      ,
  node         ,
  controls                                        ,
  send                        ,
  validateRoute                           ,
)



  {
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
      let boundRoutes          = routes;
      if (Array.isArray(routes)) {
        boundRoutes = routes.map((route) =>
          bindRoute(route, node, controls, validateRoute),
        );
      } else if (typeof routes === "function") {
        const slot = Symbol();
        let tracked = false;
        boundRoutes = (get          ) => {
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
      const bound                          = {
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
      return bound                   ;
    }),
  };
}
export {};
