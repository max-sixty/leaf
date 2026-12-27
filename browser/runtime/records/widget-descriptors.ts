/* Revision-bound widget identity captured before a content module upgrades the DOM.

   A controller receives no caller-supplied declaration or scope. Leaf records the
   authored owner, its declared ancestors, and exhibit fence while the revision's
   markup is still intact. Later physical reparenting is layout; semantic commands
   keep using this captured document coordinate.

   Each id's descriptor has one home, the application state's `document.descriptors`,
   which a reading changes only as the page adopts it, so one the page refuses leaves
   no descriptor behind. A message's markup is bound when each wording is prepared,
   before the thread mounts it, so a module connecting there finds its widget at once. */
import { runtime } from "../state/context.js";
import { declaredElements, exhibits } from "../state/registry.js";
import { isElementName } from "../state/registry-contract.js";
import { inPage } from "../readings/passages.js";
import { selectPart } from "../state/semantic-state.js";
import { readAtom } from "../base/state-atom.js";
import type { WidgetIdentity } from "../state/widget-output.js";
import type { WidgetDescriptor } from "../state/semantic-application.js";

const adoptedDescriptors = selectPart((root) => root.document.descriptors).atom;

const declaredAncestors = (element: Element) => {
  const ancestors = [];
  for (let parent = element.parentElement; parent; parent = parent.parentElement)
    if (
      parent.id &&
      isElementName(parent.localName) &&
      runtime.registry[parent.localName]
    )
      ancestors.push({ id: parent.id, tag: parent.localName });
  return ancestors;
};

// Whether an element stands strictly inside an `exhibit` widget in the authored
// document, so what it holds is quoted material rather than controls (`quoted` below).
// The exhibit itself is no mention, as the server reads it (server/source/html.ts,
// `quotedIn`); `tests/exhibit_cases.json` holds both runtimes to one set of cases.
const quotedBy = (element: Element) => {
  for (let node = element.parentElement; node; node = node.parentElement)
    if (exhibits(node, runtime.registry[node.localName])) return true;
  return false;
};

export function stageWidgetDescriptors(
  root: Document | Element | DocumentFragment = document,
  documentContext: WidgetDescriptor["document"] = {
    kind: "page",
    revision: runtime.currentRevision,
  },
): Map<string, WidgetDescriptor> {
  const captured = new Map<string, WidgetDescriptor>();
  for (const element of declaredElements(root)) {
    if (!element.id) continue;
    const declaration = structuredClone(runtime.registry[element.localName]);
    const ancestors = declaredAncestors(element);
    captured.set(element.id, {
      id: element.id,
      tag: element.localName,
      document: structuredClone(documentContext),
      declaration,
      parent: ancestors[0] ?? null,
      ancestors,
      quoted: quotedBy(element),
    });
  }
  return captured;
}

// The descriptors of the revision the page's tree drew last, by id, which an element it
// drew takes as it first asks (records/leaf-root.js).
let drawn: ReadonlyMap<string, WidgetDescriptor> = new Map();

/** Give each element the page's tree draws from now on the descriptor its revision's
 *  source captured under its id, unless it was bound one before. */
export const drawDescriptors = (descriptors: ReadonlyMap<string, WidgetDescriptor>) =>
  void (drawn = descriptors);

/** The descriptor of the source the page's tree drew `owner` from last, which a
 *  revision that keeps the element moves on, where the adopted one (`widgetDescriptorFor`),
 *  which its state follows, stays; that adopted one where no page tree draws the element. */
export function drawnDescriptor(owner: Element) {
  const staged = owner.id ? drawn.get(owner.id) : undefined;
  return staged && staged.tag === owner.localName && inPage(owner)
    ? staged
    : widgetDescriptorFor({ id: owner.id, tag: owner.localName });
}

// Mention, not use: a widget inside one the registry marks `exhibit` is quoted
// material, whose change a version comparison doesn't mark (features/version.js).
// `defineWidget` asks the same of the exhibit's `data-lf-exhibit` mark and passes it as
// `widgetProps.exhibit`, so a module checks `h.props.exhibit` before wiring anything
// that would carry input back (a choose path, a drag grip), and an exhibit never takes
// the user's edits. The answer here is the one its controller's actions read, the
// descriptor's, or the same rule for an element with no descriptor.
export const quoted = (element: Element) =>
  widgetDescriptorFor({ id: element.id, tag: element.localName })?.quoted ??
  quotedBy(element);

/** Resolve the captured descriptor for `{ id, tag }` without reading any DOM element.
 *  Reads `adoptedDescriptors` directly, which holds every adopted page descriptor
 *  (preserving bound descriptors for elements kept across revisions) and every message
 *  descriptor under server-unique ids. */
export function widgetDescriptorFor(
  identity: Pick<WidgetIdentity, "id" | "tag">,
): WidgetDescriptor | null {
  if (!identity.id) return null;
  const descriptor = readAtom(adoptedDescriptors).get(identity.id);
  return descriptor && descriptor.tag === identity.tag ? descriptor : null;
}
