/* This module owns typed authored initial values and anchor parentage. It decodes the
 * authored initial condition once from validated source markup, before content modules
 * upgrade or render it. Those values are inputs to the complete widget projection; no
 * cloned DOM, inverse action, or restoration statement is retained. */
import { Atom, Equal } from "/vendor/effect-ui.js";
import { recordedWidgetSelector, stateSpecs } from "../../state/registry.js";
import { elementsIn } from "../../base/elements-in.js";
import { elementReading } from "../../readings/passages.js";
import { readAtom } from "../../base/state-atom.js";
import { selectPart } from "../../state/semantic-state.js";
import { projectionOrigins } from "../../state/projection/model.js";
import { dataBody } from "../../lib/data-body.js";
import { authoredRank } from "../../lib/rank.js";
import type { ActionSpec, AuthoredWidget, StateRecord } from "../../../types/domain.js";

/* `stageAuthoredStates` decodes source elements while their validated attributes, member
   order, and data bodies are intact. The complete staged document enters the application
   publisher before its content modules render. Page revisions and thread markup use the
   same boundary, so presentation never becomes a semantic input.

   `projectionOriginsAtom` compares the document's typed authored initial conditions
   against the effective projection through `state/projection/model.js`; a body's
   Markdown source is never reconstructed from its rendered words.

   The complete initial value, by record kind:

   - `attribute`: sorted owned ids carrying the declared attribute;
   - `value`: the attribute string, or `null` when absent;
   - `position`: ordered id lists for each container the widget orders, itself
     included where `within` names its own tag, and each listed unit's authored
     rank (lib/rank.js);
   - `body`: the parsed data body's exact text, including indentation and trailing whitespace;
   - no record: `null` for a widget verb, an empty unit map otherwise.

   Ownership of record members stops at the nearest ancestor recording the same
   physical slot: an attribute set's attribute, or a position. A position's
   container belongs to the nearest element at or above it recording positions, so a
   container and its members have one owner (Python's `projection.container_owner`).
   Other attributes and record kinds coexist, including scalar state on a member or
   container. */
export const projectionOriginsAtom = selectPart((root) =>
  projectionOrigins(root.document.authored, root.effective.projection),
).atom;

export type ProjectionOrigin = "restated" | "user" | "reported";

export const EMPTY_UNIT_ORIGINS: ReadonlySet<ProjectionOrigin> = Object.freeze(
  new Set<ProjectionOrigin>(),
);

const answeredAtom = selectPart((root) => root.authoritative !== null).atom;
const phaseAtom = selectPart((root) => root.phase).atom;

// Per-unit origin kinds (`restated`, `user`, `reported`). Until the server's first state
// or offline fallback arrives, and while waiting on the server, widgets draw their
// authored state without origin marks.
const originsByUnitAtom = Atom.make((get) => {
  if (!get(answeredAtom) || get(phaseAtom) === "waiting")
    return new Map<string, ReadonlySet<ProjectionOrigin>>();
  const byUnit = new Map<string, Set<ProjectionOrigin>>();
  for (const { unit, origin } of get(projectionOriginsAtom)) {
    let bucket = byUnit.get(unit);
    if (!bucket) byUnit.set(unit, (bucket = new Set()));
    bucket.add(origin);
  }
  return new Map<string, ReadonlySet<ProjectionOrigin>>(
    [...byUnit].map(([unit, origins]) => [unit, Object.freeze(origins)]),
  );
});

/** Origin kinds for `unitId`, compared structurally so unrelated widgets do not
 *  re-render when another unit's provenance changes. */
export const unitOriginsAtom = Atom.family((id: string) =>
  Atom.make(
    (get): ReadonlySet<ProjectionOrigin> =>
      get(originsByUnitAtom).get(id) ?? EMPTY_UNIT_ORIGINS,
  ).pipe(Atom.withEquality(Equal.equals)),
);

const recordedOwner = (member: Element, record: StateRecord) => {
  const selector = recordedWidgetSelector(record);
  return selector ? (member.parentElement?.closest(selector) ?? null) : null;
};
const ownedRecordMembers = (widget: Element, selector: string, record: StateRecord) =>
  [...widget.querySelectorAll(selector)].filter(
    // Only a Leaf element holds recorded state, as the server's index reads it
    // (structure.py): a native `<option selected>` inside an option's card is the
    // author's own control, not a pick.
    (member) =>
      member.localName.startsWith("lf-") && recordedOwner(member, record) === widget,
  );

export function domValue(el: Element, record: StateRecord) {
  if (record.kind === "attribute")
    return ownedRecordMembers(el, `[${record.attr}]`, record)
      .map((o) => o.id)
      .filter(Boolean)
      .sort();
  if (record.kind === "value") return el.getAttribute(record.attr);
  if (record.kind === "position") return el.closest(record.within)?.id ?? null;
  return elementReading(readAtom, el);
}

function initialState(
  widget: Element,
  spec: ActionSpec,
): AuthoredWidget["state"][string] {
  const record = spec.record;
  if (spec.unit !== "widget") {
    const value: Record<string, string[]> = {};
    if (record?.kind !== "position") return { value, units: {} };
    const ranks: Record<string, string> = {};
    for (const container of elementsIn(widget, record.within))
      if (
        container.id &&
        container.closest(recordedWidgetSelector(record)) === widget
      ) {
        const ids = [...container.children]
          .filter((part) => part.id)
          .map((part) => part.id);
        value[container.id] = ids;
        ids.forEach((id, index) => (ranks[id] = authoredRank(index)));
      }
    return { value, ranks, units: {} };
  }
  let value = null;
  if (record?.kind === "attribute")
    value = ownedRecordMembers(widget, `[${record.attr}]`, record)
      .map((member) => member.id)
      .filter(Boolean)
      .sort();
  else if (record?.kind === "value") value = widget.getAttribute(record.attr);
  // Markup admitted before a layer change gave its tag a body can lack the <pre>.
  // Its body then reads as empty, as the server reads it (structure.py).
  else if (record?.kind === "body")
    value = widget.querySelector(":scope > pre") ? dataBody(widget) : "";
  return { action: null, value, detail: record ? { value } : {} };
}

export function stageAuthoredStates(
  root: Document | Element | DocumentFragment,
): Map<string, AuthoredWidget> {
  const captured = new Map<string, AuthoredWidget>();
  const byTag = new Map<string, Map<string, ActionSpec>>();
  for (const { tag, verb, spec } of stateSpecs()) {
    const specs = byTag.get(tag) ?? new Map();
    specs.set(verb, spec);
    byTag.set(tag, specs);
  }
  for (const [tag, specs] of byTag) {
    for (const widget of elementsIn(root, tag)) {
      if (!widget.id) continue;
      captured.set(widget.id, {
        tag,
        specs,
        state: Object.fromEntries(
          [...specs].map(([verb, spec]) => [verb, initialState(widget, spec)]),
        ),
      });
    }
  }
  return captured;
}
