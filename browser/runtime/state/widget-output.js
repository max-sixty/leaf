/* Compiled from widget-output.ts by build/typescript.mjs; edit that file. */ /* Producer-scoped widget output atoms (`Output`), widget descriptor metadata
   (`answerWords`, `answered`, `kept`), and canonical `Source` index by id.

   Every widget producer `Seat` mounts its own `Output` atom for its lifetime and
   unmounts/clears it on departure, so late consumers see live outputs and departing
   producers leave no stale output. Consumers resolve references message-first, then
   page-second, matching `readings/references.ts`. */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";







export const PAGE_OUTPUT_SCOPE              = Object.freeze({ kind: "page" });

export const scopeKeyOf = (scope             )         =>
  scope.kind === "page" ? "page" : `msg:${scope.thread}:${scope.message}`;

const scopedOutputKey = (scope             , id        )         =>
  `${scopeKeyOf(scope)}:${id}`;








const outputAtom = Atom.family((_key        ) =>
  Atom.make                        (null),
);
const activeOutputs = new Map                         ();
const outputObservers = new Set                                      ();

/** Observe every `WidgetOutput` publication (used by render checks to validate
 *  declared output contracts across the page and embedded samples). */
export function observePublishedOutputs(
  listener                                      ,
)             {
  outputObservers.add(listener);
  for (const current of activeOutputs.values()) listener(current);
  return () => {
    outputObservers.delete(listener);
  };
}

/** Mount one producer's `Output` atom for its `Seat` lifetime. */
export function mountOutputProducer(scope             , id        , tag        ) {
  const key = scopedOutputKey(scope, id);
  const atom = outputAtom(key);
  const token = Symbol(key);
  const unmount = documentRuntime.registry.mount(atom);
  let released = false;
  return {
    publish(outputs                                          ) {
      if (released) return;
      const next = outputs ? Object.freeze({ widget: id, tag, outputs, token }) : null;
      if (next) activeOutputs.set(key, next);
      else if (activeOutputs.get(key)?.token === token) activeOutputs.delete(key);
      documentRuntime.registry.set(atom, next);
      if (next) {
        for (const listener of outputObservers) listener(next);
      }
    },
    release() {
      if (released) return;
      released = true;
      if (activeOutputs.get(key)?.token === token) activeOutputs.delete(key);
      const current = documentRuntime.registry.get(atom);
      if (current?.token === token) documentRuntime.registry.set(atom, null);
      unmount();
    },
  };
}

/** Read a producer's published outputs by id: message-local first, then page-level.
 *  When `scope` is a message whose authored `Source` defines `producerId`, wait for
 *  the message-local producer rather than leaking a same-id page producer before it
 *  publishes. */
export function readWidgetOutput(
  get          ,
  scope             ,
  producerId        ,
)                         {
  if (!producerId) return null;
  if (scope.kind === "message") {
    const localIndex = readScopeIndex(get, scopeKeyOf(scope));
    if (localIndex.has(producerId))
      return get(outputAtom(scopedOutputKey(scope, producerId)));
    const local = get(outputAtom(scopedOutputKey(scope, producerId)));
    if (local) return local;
  }
  return get(outputAtom(scopedOutputKey(PAGE_OUTPUT_SCOPE, producerId)));
}

/** Metadata registered by `defineWidget(tag, Component, options)` for Leaf's
 *  obligation wording and completion checks over `(source, state)`. */






const widgetMetaTable = new Map                    ();
const widgetComponentTable = new Map                 ();

export const registerWidgetMeta = (tag        , meta            )       => {
  widgetMetaTable.set(tag, Object.freeze({ ...meta }));
};

export const widgetMeta = (tag        )                         =>
  widgetMetaTable.get(tag);

export const registerWidgetComponent = (tag        , component         )       => {
  widgetComponentTable.set(tag, component);
};

export const widgetComponent = (tag        )                      =>
  widgetComponentTable.get(tag);

// Canonical SourceElement index per scope as reactive Atoms (`page` and each active
// thread message), backed by an explicit Map + registry mount handle so retired message
// scopes are freed cleanly and ownership tokens prevent stale retirement from clearing
// a newer adopted index under the same scope.
const EMPTY_INDEX                               = new Map();





const scopeIndices = new Map                        ();
const scopeIndexSlot = (key        )                 => {
  let slot = scopeIndices.get(key);
  if (!slot) {
    slot = {
      atom: Atom.make                              (EMPTY_INDEX),
      unmount: null,
      token: null,
    };
    scopeIndices.set(key, slot);
  }
  return slot;
};
const activeMessageScopesAtom = Atom.make                   ([]).pipe(Atom.keepAlive);
const scopeIndexVersionAtom = Atom.make(0).pipe(Atom.keepAlive);

const readScopeIndex = (get          , key        )                               => {
  get(scopeIndexVersionAtom);
  const slot = scopeIndices.get(key);
  return slot ? get(slot.atom) : EMPTY_INDEX;
};

export const setSourceIndex = (
  scope             ,
  byId                              ,
  token         = Symbol(scopeKeyOf(scope)),
)         => {
  const key = scopeKeyOf(scope);
  const slot = scopeIndexSlot(key);
  slot.unmount ??= documentRuntime.registry.mount(slot.atom);
  slot.token = token;
  documentRuntime.registry.set(slot.atom, byId);
  if (scope.kind === "message") {
    const active = documentRuntime.registry.get(activeMessageScopesAtom);
    if (!active.includes(key))
      documentRuntime.registry.set(activeMessageScopesAtom, [...active, key]);
  }
  documentRuntime.registry.update(scopeIndexVersionAtom, (n) => n + 1);
  return token;
};

export const dropSourceIndex = (scope             , token         )       => {
  const key = scopeKeyOf(scope);
  const slot = scopeIndices.get(key);
  if (!slot) return;
  if (token !== undefined && slot.token !== token) return;
  documentRuntime.registry.set(slot.atom, EMPTY_INDEX);
  slot.unmount?.();
  slot.unmount = null;
  slot.token = null;
  if (scope.kind === "message") {
    scopeIndices.delete(key);
    const active = documentRuntime.registry.get(activeMessageScopesAtom);
    if (active.includes(key))
      documentRuntime.registry.set(
        activeMessageScopesAtom,
        active.filter((entry) => entry !== key),
      );
  }
  documentRuntime.registry.update(scopeIndexVersionAtom, (n) => n + 1);
};

/** Read a canonical `SourceElement` by id through `get`, message-local first when
 *  `scope` is a message (`OutputScope` or its `scopeKeyOf` string), then page-level.
 *  When `scope` is omitted (e.g. a page-wide obligation reader resolving a widget from a
 *  thread message), checks page first and active message scopes second. */
export const sourceNodeById = (
  get          ,
  id        ,
  scope                       ,
)                      => {
  if (!id) return undefined;
  const scopeKey =
    typeof scope === "string" ? scope : scope ? scopeKeyOf(scope) : undefined;
  if (scopeKey && scopeKey !== "page") {
    const local = readScopeIndex(get, scopeKey).get(id);
    if (local !== undefined) return local;
  }
  const pageNode = readScopeIndex(get, "page").get(id);
  if (pageNode !== undefined) return pageNode;
  if (!scopeKey) {
    for (const key of get(activeMessageScopesAtom)) {
      const found = readScopeIndex(get, key).get(id);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};
