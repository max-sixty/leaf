/* This module owns typed authored initial values and anchor parentage. It decodes the
 * authored initial condition once from validated source markup, before content modules
 * upgrade or render it. Those values are inputs to the complete widget projection; no
 * cloned DOM, inverse action, or restoration statement is retained. */
import { recordedWidgetSelector, stateSpecs } from "../../state/registry.js";
import { NATIVE_MEMBERS } from "../../state/kernel-facts.js";
import { elementsIn } from "../../base/elements-in.js";
import { elementReading } from "../../readings/passages.js";
import { readPart } from "../../state/semantic-state.js";
import { dataBody } from "../../lib/data-body.js";
import { authoredRank } from "../../lib/rank.js";
import type { ActionSpec, AuthoredWidget, StateRecord } from "../../../types/domain.js";

/* `rememberAuthoredParents` records parent identities before imports for anchor
   ownership. `stageAuthoredStates` decodes source elements while their validated
   attributes, member order, and data bodies are intact. The complete staged document
   enters the application publisher before its content modules render. Page revisions
   and thread markup use the same boundary, so presentation never becomes a
   semantic input.

   `authoredStates` holds the one typed initial condition per owner. Provenance
   origins compare those same typed values through `state/projection/model.js`; a body's
   Markdown source is never reconstructed from its rendered words.

   The complete initial value, by record kind:

   - `attribute`: the sorted ids of the members carrying the declared attribute
     (`setMembers`);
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
export const authoredStates = readPart((root) => root.document.authored);
export const authoredParents = new WeakMap();

const recordedOwner = (member: Element, record: StateRecord) => {
  const selector = recordedWidgetSelector(record);
  return selector ? (member.parentElement?.closest(selector) ?? null) : null;
};

/** The members of the set `record` keeps on `widget`, in document order, or with
 * `marked` those the markup marks as in it: each element with an id whose nearest
 * ancestor recording the same attribute is `widget`, as the server's index reads them
 * (`projection.record_members`). A Leaf element is a member, and so is a native
 * element HTML marks with the record's attribute, as `checked` marks a checkbox
 * (`$native-members`). Any other native element is the author's own control: an
 * `<option selected>` inside an option's card is no pick. */
export const setMembers = (
  widget: Element,
  record: Extract<StateRecord, { kind: "attribute" }>,
  marked = false,
): Element[] => {
  const native = NATIVE_MEMBERS[record.attr];
  return [...widget.querySelectorAll(marked ? `[${record.attr}]` : "[id]")].filter(
    (member) =>
      member.id &&
      (member.localName.startsWith("lf-") ||
        (member.localName === native?.tag &&
          native.type.includes((member.getAttribute("type") ?? "").toLowerCase()))) &&
      recordedOwner(member, record) === widget,
  );
};

const markedIds = (
  widget: Element,
  record: Extract<StateRecord, { kind: "attribute" }>,
) =>
  setMembers(widget, record, true)
    .map((member) => member.id)
    .sort();

export function domValue(el: Element, record: StateRecord) {
  if (record.kind === "attribute") return markedIds(el, record);
  if (record.kind === "value") return el.getAttribute(record.attr);
  if (record.kind === "position") return el.closest(record.within)?.id ?? null;
  return elementReading(el);
}

// `parent` states where a root that is not yet in the document will stand, so the
// readings that ask about its place are right before insertion; a root already in the
// document answers for itself.
export function rememberAuthoredParents(
  root: Document | Element | DocumentFragment = document,
  parent: Element | null = root.parentElement,
  original: (node: Element) => Element = (node) => node,
) {
  const remember = (element: Element) => {
    const live = original(element);
    if (authoredParents.has(live)) return;
    authoredParents.set(
      live,
      element.parentElement
        ? original(element.parentElement)
        : (parent ?? live.parentElement),
    );
  };
  if (root.nodeType === Node.ELEMENT_NODE) remember(root as Element);
  for (const element of root.querySelectorAll("*")) remember(element);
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
  if (record?.kind === "attribute") value = markedIds(widget, record);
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
