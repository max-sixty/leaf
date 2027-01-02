/* What a control of the page is, apart from the element that draws it: its own id, or the
 * id of the nearest element with one and its key there. That key is the one it declares
 * (`data-lf-carry`), or the one command it presses (`data-lf-command`, dom/keyboard/
 * shown-keys.js). Each goes with the control's tag, and a key names a control only while
 * no other in its owner bears it, so a name never guesses. A control nothing names is a
 * different one once it is drawn anew. */
import { likeSelector, typesText } from "../dom/focus-targets.js";
import { ADDRESSABLE } from "./anchor-resolution.js";
import { elementById, inPage, pageDocument } from "./passages.js";
import { hostIn, upFrom } from "../lib/composed-tree.js";
import { builtIn, closestAcross, renderedUnder } from "../shared/shadow-tree.js";

export type ControlName = {
  id: string;
  name: string;
  part?: string;
  partName?: string;
};

// The named element a control's key is unique within: the nearest above it, out through
// the shadow root a widget draws into, where the page's own tree holds only the host.
const partOwner = (part: Element) => closestAcross(upFrom(part), "[id]");

/** The control `name` names under `owner`, the element with its id, in the owner's own
 *  tree or in its shadow root: the owner itself where the name gives no part. */
export function namedUnder(
  owner: Element | null,
  { name, part, partName }: Partial<ControlName>,
): Element | null {
  if (!owner || (name && owner.localName !== name)) return null;
  if (part === undefined) return owner;
  const key = CSS.escape(part);
  const keyed = `[data-lf-carry="${key}"], [data-lf-command="${key}"]:not([data-lf-carry])`;
  const [found, another] = placesIn(owner, keyed).filter(
    (node) => node.localName === partName && partOwner(node) === owner,
  );
  return another ? null : (found ?? null);
}

/** What names `control`, or null, where `inside` takes the element the name's id is on. */
export function controlName(
  control: Element,
  inside: (owner: Element) => boolean = inPage,
): ControlName | null {
  if (control.matches(ADDRESSABLE) && inside(control))
    return { id: builtIn(control, "id"), name: control.localName };
  const part =
    control.getAttribute("data-lf-carry") ?? control.getAttribute("data-lf-command");
  const owner = part === null ? null : partOwner(control);
  if (part === null || !owner || !inside(owner)) return null;
  const name = {
    id: builtIn(owner, "id"),
    name: owner.localName,
    part,
    partName: control.localName,
  };
  return namedUnder(owner, name) === control ? name : null;
}

/** `control` as the page has it whenever it is asked: itself while the page holds it, or
 *  else the one its name gives. Holds the element weakly. */
export function sameControl(control: Element | null): () => Element | null {
  if (!control) return () => null;
  const drawn = new WeakRef(control);
  const name = controlName(control);
  return () => {
    const was = drawn.deref();
    if (was?.isConnected) return was;
    return name && namedUnder(elementById(name.id, pageDocument()), name);
  };
}

/** What names an element: its name, or its place in the element that name gives, or in
 *  the holder where there is none. */
export type PlaceName = Partial<ControlName> & { at?: [like: string, nth: number] };
// The elements like `like` that `root` holds, its own shadow tree's after its light
// tree's, so a control a named widget draws in its root has a place in the widget.
export const placesIn = (root: Element, like: string): Element[] => [
  ...root.querySelectorAll(like),
  ...(root.shadowRoot?.querySelectorAll(like) ?? []),
];

// How `active` is named inside `holder`, a message or the page: by its name
// (`controlName`), else its place among the elements like it in the nearest
// element with an id inside the holder, its shadow tree included, or the holder.
export function nameIn(holder: Element, active: Element): PlaceName {
  const page = holder === pageDocument();
  const inside = (node: Element | null | undefined): node is Element =>
    Boolean(node && node !== holder && renderedUnder(node, holder)) &&
    (!page || inPage(node as Element));
  const key = controlName(active, inside);
  if (key) return key;
  const found = closestAcross(active, ADDRESSABLE);
  const named = inside(found) ? found : null;
  const root = named ?? holder;
  const standIn =
    (named?.shadowRoot && hostIn(active, named.shadowRoot)) ||
    hostIn(active, root.getRootNode()) ||
    active;
  const like = likeSelector(standIn);
  // A place names no field of the page a key would type into, since a page's own script
  // may have put another field there.
  const nth = page && typesText(active) ? -1 : placesIn(root, like).indexOf(standIn);
  return {
    ...(named && { id: builtIn(named, "id"), name: named.localName }),
    ...(nth >= 0 && { at: [like, nth] as [string, number] }),
  };
}
