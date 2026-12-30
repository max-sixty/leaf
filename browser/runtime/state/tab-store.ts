/* What a widget keeps for the page until the tab closes, in the tab's store
   (state/storage.js, `tabValue`), which says what belongs there rather than in the page's
   other stores.

   A widget keeps its choices here under its own identity (`widgetKey` / `Kept`): `Kept`
   is a `UiAtom.family` over the tab's entries, so `WidgetHost` reads declared kept keys into
   `props.kept` and widgets update them via `$.run(Kept.set({ id, name }, value))`, both
   by the widget's id and scope. A kept value is JSON. */
import { Atom, UiAtom } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";
import { drawnFrom } from "../base/ui-marks.js";
import { PAGE_OUTPUT_SCOPE } from "./page-source.js";
import { tabValue } from "./storage.js";
import { scopeKeyOf } from "./widget-output.js";

// The tab's key for what the widget at `id` keeps under `names`: its scope where that
// is a message's, its id and the names, as a JSON array, so a name need be unique only
// within its widget and no id or name can stand for another's. A page's ids are unique,
// so the id names the widget. Leaf keeps a drawn disclosure's fold under `"fold"` and
// its name, and a kept member under `"kept"` and its name. An element with no id gets
// no key and keeps nothing, since nothing tells it apart from another of its tag.
const keyFor = (id: string, scope: string, ...names: string[]) => {
  if (!id) return null;
  return scope !== "page"
    ? JSON.stringify([scope, id, ...names])
    : JSON.stringify([id, ...names]);
};

/** The tab's key for what the widget `element` keeps under `names` (`keyFor`), in the
 *  scope of the Source its `<tag>` was drawn from, as its `Kept` members are. */
export const widgetKey = (element: Element, ...names: string[]) =>
  keyFor(
    element.id,
    scopeKeyOf(drawnFrom(element)?.scope ?? PAGE_OUTPUT_SCOPE),
    ...names,
  );

export type KeptArg = Readonly<{
  id: string;
  name: string;
  scope?: string | undefined;
}>;

// What a widget with no id keeps.
const NOTHING: Atom.Writable<undefined, unknown> = Atom.writable(
  () => undefined,
  () => {},
);

// The tab's entry for a kept member, with the page's scope where the caller names none.
const keptAtom = ({ id, name, scope }: KeptArg): Atom.Writable<unknown, unknown> => {
  const key = keyFor(id, scope || "page", "kept", name);
  return key === null ? NOTHING : tabValue(key);
};

/** Tab-scoped kept widget state (`UiAtom.family`), updated via
 *  `$.run(Kept.set({ id, name, scope }, value))`. */
export const Kept = UiAtom.family(keptAtom, { name: "leaf/Kept" });

/** Read all declared kept keys for the widget at `(id, scope)` through `get`. */
export const readKeptMembers = (
  get: AtomRead,
  id: string,
  names: readonly string[],
  scope = "page",
): Readonly<Record<string, unknown>> => {
  const held: Record<string, unknown> = {};
  for (const name of names) {
    const value = get(keptAtom({ id, name, scope }));
    if (value !== undefined) held[name] = value;
  }
  return Object.freeze(held);
};
