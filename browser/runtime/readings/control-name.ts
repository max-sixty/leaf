/* What a control of the page is, apart from the element that draws it: its own id, or the
 * id of the nearest element with one and its key there. That key is the one it declares
 * (`data-lf-carry`), or the one command it presses (`data-lf-command`, dom/keyboard/
 * shown-keys.js), or a text field's own `name`. Each goes with the control's tag, and a
 * key names a control only while no other in its owner bears it, so a name never guesses.
 * A control nothing names is a different one once it is drawn anew. */
import { ADDRESSABLE } from "./anchor-resolution.js";
import { elementById, inPage, pageDocument } from "./passages.js";
import { typesText } from "../dom/focus-targets.js";
import { upFrom } from "../lib/composed-tree.js";
import { builtIn, closestAcross } from "../shared/shadow-tree.js";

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
  const keyed = `[data-lf-carry="${key}"], [data-lf-command="${key}"]:not([data-lf-carry]), [name="${key}"]:not([data-lf-carry], [data-lf-command])`;
  const [found, another] = [owner, owner.shadowRoot]
    .flatMap((tree) => [...(tree?.querySelectorAll(keyed) ?? [])])
    .filter((node) => node.localName === partName && partOwner(node) === owner);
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
    control.getAttribute("data-lf-carry") ??
    control.getAttribute("data-lf-command") ??
    (typesText(control) ? control.getAttribute("name") : null);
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
