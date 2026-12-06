/* Compiled from widget-descriptors.ts by build/typescript.mjs; edit that file. */ /* Revision-bound widget identity captured before a content module upgrades the DOM.

   A controller receives no caller-supplied declaration or scope. Leaf records the
   authored owner, its declared ancestors, and exhibit fence while the revision's
   markup is still intact. Later physical reparenting is layout;
   semantic commands keep using this captured document coordinate. A data renderer may
   replace a widget node while preserving its authored id; that replacement takes the
   descriptor the adopted reading holds under the id.

   Each id's descriptor has one home, the application state's `document.descriptors`,
   which a reading changes only as the page adopts it, so one the page refuses leaves
   no descriptor behind. What this module keeps is each captured element's own
   descriptor, beside the element and gone with it. A message's markup is bound when
   each wording is prepared, before the thread mounts it, so a module connecting
   there finds its widget at once. */
import { runtime } from "../state/context.js";
import { declaredElements, exhibits } from "../state/registry.js";
import { isElementName } from "../state/registry-contract.js";
import { authoredParents } from "./projection/authored.js";
import { selectPart } from "../state/semantic-state.js";
import { readAtom } from "../base/state-atom.js";


const byElement = new WeakMap                           ();
const adoptedDescriptors = selectPart((root) => root.document.descriptors).atom;

const parentOf = (element         )                 =>
  authoredParents.has(element) ? authoredParents.get(element) : element.parentElement;

const declaredAncestors = (element         ) => {
  const ancestors = [];
  for (let parent = parentOf(element); parent; parent = parentOf(parent))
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
// The exhibit itself is no mention, as the server reads it (`structure.quoted_in`);
// `tests/exhibit_cases.json` holds both runtimes to one set of cases. Asked of
// authored parents, so a widget layout has moved still answers for where it was
// written.
const quotedBy = (element         ) => {
  for (let node = parentOf(element); node; node = parentOf(node))
    if (exhibits(node, runtime.registry[node.localName])) return true;
  return false;
};

export function stageWidgetDescriptors(
  root                                        = document,
  documentContext                               = {
    kind: "page",
    revision: runtime.currentRevision,
  },
) {
  const captured = new Map                          ();
  const bindings                                                       = [];
  for (const element of declaredElements(root)) {
    if (!element.id) continue;
    const existing = byElement.get(element);
    if (
      existing &&
      existing.document.kind === documentContext.kind &&
      (documentContext.kind === "thread" ||
        (existing.document.kind === "page" &&
          existing.document.revision === documentContext.revision))
    ) {
      captured.set(element.id, existing);
      continue;
    }
    const declaration = structuredClone(runtime.registry[element.localName]);
    const ancestors = declaredAncestors(element);
    const descriptor = {
      id: element.id,
      tag: element.localName,
      document: structuredClone(documentContext),
      declaration,
      parent: ancestors[0] ?? null,
      ancestors,
      quoted: quotedBy(element),
    };
    bindings.push({ element, descriptor });
    captured.set(element.id, descriptor);
  }
  return Object.freeze({
    descriptors: captured,
    bindings: Object.freeze(bindings),
  });
}

// Each staged descriptor on the element it stands for, before insertion can connect
// the element's custom element.
export function bindWidgetDescriptors(
  bindings                                                       ,
) {
  for (const { element, descriptor } of bindings) byElement.set(element, descriptor);
}

// The descriptors of the revision the page's tree drew last, by id, which an element it
// drew takes as it first asks (records/leaf-root.js).
let drawn                                        = new Map();

/** Give each element the page's tree draws from now on the descriptor its revision's
 *  source captured under its id, unless it was bound one before. */
export const drawDescriptors = (descriptors                                       ) =>
  void (drawn = descriptors);

export function widgetDescriptor(owner         ) {
  const captured = byElement.get(owner);
  if (captured) return captured;
  const staged = drawn.get(owner.id);
  if (
    staged &&
    descriptorStillMatches(owner, staged) &&
    document.body.contains(owner)
  ) {
    byElement.set(owner, staged);
    return staged;
  }
  // An element's descriptor is bound for its life, so the adopted descriptors are read
  // once, and no reader follows them through this read.
  const replacement = readAtom(adoptedDescriptors).get(owner.id);
  if (!replacement || !descriptorStillMatches(owner, replacement)) return null;
  byElement.set(owner, replacement);
  return replacement;
}

/** The descriptor of the source the page's tree drew `owner` from last, which a
 *  revision that keeps the element moves on, where the one bound to it for its life
 *  (`widgetDescriptor`), which its state follows, stays; that bound one where no page
 *  tree draws the element. */
export function drawnDescriptor(owner         ) {
  const staged = drawn.get(owner.id);
  return staged &&
    descriptorStillMatches(owner, staged) &&
    document.body.contains(owner)
    ? staged
    : widgetDescriptor(owner);
}

// Mention, not use: a widget inside one the registry marks `exhibit` is quoted
// material, whose change a version comparison doesn't mark (features/version.js).
// `defineWidget` asks the same of the exhibit's `data-lf-exhibit` mark and passes it as
// `widgetProps.exhibit`, so a module checks `h.props.exhibit` before wiring anything
// that would carry input back (a choose path, a drag grip), and an exhibit never takes
// the user's edits. The answer here is the one its controller's actions read, the
// descriptor's, or the same rule for an element with no descriptor.
export const quoted = (element         ) =>
  widgetDescriptor(element)?.quoted ?? quotedBy(element);

export const descriptorStillMatches = (owner         , descriptor                  ) =>
  owner.id === descriptor.id && owner.localName === descriptor.tag;
