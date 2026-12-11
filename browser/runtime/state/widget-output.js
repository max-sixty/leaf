/* Compiled from widget-output.ts by build/typescript.mjs; edit that file. */ /* Producer-scoped widget output atoms (`Output`), widget descriptor metadata
   (`answerWords`, `answered`, `kept`), and canonical `Source` index by id.

   Every widget producer `Seat` mounts its own `Output` atom for its lifetime and
   unmounts/clears it on departure, so late consumers see live outputs and departing
   producers leave no stale output. Consumers resolve references message-first, then
   page-second, matching `readings/references.ts`. */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";

import {
  PAGE_OUTPUT_SCOPE,
  pageSourceIndexAtom,


} from "./page-source.js";


/** Scoped identity of a widget instance: its authored id, declared tag, output scope
 *  (distinguishing page, message, and per-drawing copies of the same id), and optional
 *  Seat `key` (`SourceElement.key`, surviving keyed revisions for un-id'd widgets). */







export const scopeKeyOf = (scope             )         =>
  scope.kind === "page" ? "page" : `msg:${scope.thread}:${scope.message}`;

const scopedOutputKey = (scope             , id        )         =>
  scope.kind === "message" && scope.drawing
    ? `${scopeKeyOf(scope)}#${scope.drawing}:${id}`
    : `${scopeKeyOf(scope)}:${id}`;









const outputAtom = Atom.family((_key        ) =>
  Atom.make                        (null),
);
const outputObservers = new Set                                      ();

/** Observe every `WidgetOutput` publication (used by render checks installed before
 *  entry execution to validate declared output contracts across page and samples). */
export function observePublishedOutputs(
  listener                                      ,
)             {
  outputObservers.add(listener);
  return () => {
    outputObservers.delete(listener);
  };
}

/** Mount one producer's `Output` atom for its `Seat` lifetime. */
export function mountOutputProducer(
  scope             ,
  id        ,
  tag        ,
  host          ,
) {
  const key = scopedOutputKey(scope, id);
  const atom = outputAtom(key);
  const token = Symbol(key);
  const unmount = documentRuntime.registry.mount(atom);
  let released = false;
  return {
    publish(outputs                                          ) {
      if (released) return;
      const next = outputs
        ? Object.freeze({ widget: id, tag, outputs, token, ...(host ? { host } : {}) })
        : null;
      documentRuntime.registry.set(atom, next);
      if (next) {
        for (const listener of outputObservers) listener(next);
      }
    },
    release() {
      if (released) return;
      released = true;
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
 *  obligation wording and completion checks over `(source, state)`, kept names, and
 *  the place in each input's value an element reads (`select`, by input name, from the
 *  element's authored attributes; the whole value where it names none). */









/** The place in its `input`'s value an element with `attrs` reads under `meta`: field
 *  names from the value's root, `[]` for the whole value. */
export const selectedPath = (
  meta                        ,
  input        ,
  attrs                                  ,
)                    => meta?.select?.[input]?.(attrs) ?? [];

const widgetMetaAtoms = Atom.family((_tag        ) =>
  Atom.make                        (undefined).pipe(Atom.keepAlive),
);

export const widgetMetaAtom = (tag        )                                    =>
  widgetMetaAtoms(tag);

export const registerWidgetMeta = (tag        , meta            )       => {
  documentRuntime.registry.set(widgetMetaAtoms(tag), Object.freeze({ ...meta }));
};

// Canonical SourceElement index per scope: `"page"` derives directly from
// `pageSourceAtom` (`state/page-source.ts`), while each active thread message owns its
// `Atom.family` entry (`setSourceIndex`/`dropSourceIndex`). Ownership tokens prevent stale
// retirement from clearing a newer adopted message index under the same scope.
const EMPTY_INDEX                               = new Map();
const scopeIndexAtom = Atom.family((_key        ) =>
  Atom.make                              (EMPTY_INDEX),
);
const scopeMounts = new Map                                                ();
const activeMessageScopesAtom = Atom.make                   ([]).pipe(Atom.keepAlive);

const readScopeIndex = (get          , key        )                               =>
  key === "page" ? get(pageSourceIndexAtom) : get(scopeIndexAtom(key));

/** Read the active page `SourceElement` index map through `get`. */
export const readPageSourceIndex = (get          )                               =>
  get(pageSourceIndexAtom);

/** Read the active `SourceElement` index map for `scope` through `get`. */
export const readSourceIndex = (
  get          ,
  scope             ,
)                               => readScopeIndex(get, scopeKeyOf(scope));

export const setSourceIndex = (
  scope                    ,
  byId                              ,
  token         = Symbol(scopeKeyOf(scope)),
)         => {
  const key = scopeKeyOf(scope);
  const atom = scopeIndexAtom(key);
  const existing = scopeMounts.get(key);
  const unmount = existing?.unmount ?? documentRuntime.registry.mount(atom);
  scopeMounts.set(key, { unmount, token });
  documentRuntime.registry.set(atom, byId);
  const active = documentRuntime.registry.get(activeMessageScopesAtom);
  if (!active.includes(key))
    documentRuntime.registry.set(activeMessageScopesAtom, [...active, key]);
  return token;
};

export const dropSourceIndex = (scope                    , token         )       => {
  const key = scopeKeyOf(scope);
  const entry = scopeMounts.get(key);
  if (!entry) return;
  if (token !== undefined && entry.token !== token) return;
  documentRuntime.registry.set(scopeIndexAtom(key), EMPTY_INDEX);
  entry.unmount();
  scopeMounts.delete(key);
  const active = documentRuntime.registry.get(activeMessageScopesAtom);
  if (active.includes(key))
    documentRuntime.registry.set(
      activeMessageScopesAtom,
      active.filter((item) => item !== key),
    );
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
