/* Where the user is, as the keyboard reads it (key-reading.ts, `KeyLocation`): the key
   scopes the document holds around the focused element, the native layers between them,
   and the keys the focused control answers itself.

   It is read once for the page, from the one reader of where the user is
   (dom/focus.ts, `focused`), by climbing from the focused element. An element says it is
   a scope by carrying `data-lf-key-scope`, so a focus move costs the climb and tells no
   scope anything, and a thread drawn in the margin, the panel or a widget stands where
   the document puts it rather than where its view was declared. What the scope is about,
   such as which thread a view shows, is the report's `of`. Each scope has
   one owner, since Effect UI promises no order among the reports a provider collects: an
   element two owners give commands carries both names, the nearer first.

   A page's own controls carry no name, so what a focused one keeps for itself, and
   whether it is a disclosure standing open, is read off the element (text-entry.ts), as
   the platform gives it. Between focus moves, only a change to what the climb read can
   move the reading, so while it stands it watches those elements' attributes and no
   others, the <details> a focused summary opens among them. */
import { Atom, Equal, UiAtom } from "/vendor/effect-ui.js";
import { focused } from "../focus.js";
import { takesLetters, controlNavigationKeys } from "../focus-targets.js";
import { nativeModes } from "../layer-stack.js";
import { renderedParent } from "../../lib/shadow-tree.js";
import type { AtomRead } from "../../base/state-atom.js";
import { KeyLocation } from "./key-reading.js";
import { disclosureOpen, nativeActivationKeys, typesAhead } from "./text-entry.js";

export const KEY_SCOPE = "data-lf-key-scope";
/** The scope of the document itself, around a user who is on something in it. */
export const DOCUMENT = "document";

// The elements the old register's declarations stand on carry no name of their own
// (unported-keys.ts), so it gives them one here until they move.
// A name ending in `ALIASES` is a scope's answers forwarded to where the user is, such as a
// question's digits, which come after what a control there keeps for itself.
const ALIASES = ".aliases";
type Names = (get: AtomRead, on: Element | null) => ReadonlyMap<Element, string[]>;
let unportedNames: Names = () => new Map();
export const nameKeyScopes = (names: Names) => {
  unportedNames = names;
};

const controlOf = (control: Element | null): KeyLocation["control"] => ({
  types: takesLetters(control),
  names: typesAhead(control),
  steps: controlNavigationKeys(control),
  presses: nativeActivationKeys(control),
  expanded: disclosureOpen(control),
  rtl: Boolean(control?.matches(":dir(rtl)")),
});

/** Where the user is now, moving only as one of its facts does. */
export const keyLocation: Atom.Atom<KeyLocation> = Atom.make((get): KeyLocation => {
  const on = focused(get);
  const watching = new MutationObserver(() => get.refreshSelf());
  get.addFinalizer(() => watching.disconnect());
  const unported = unportedNames(get, on);
  const scopesOn = (element: Element) => [
    ...(element.getAttribute(KEY_SCOPE)?.split(" ") ?? []),
    ...(unported.get(element) ?? []),
  ];
  const here = on ? scopesOn(on) : [];
  // A summary's <details> holds whether it stands open.
  const details = on?.matches("details > summary") ? on.parentElement : null;
  const layers = new Map(
    nativeModes(get).map(({ root, kind }) => [root as Element, kind]),
  );
  const around: KeyLocation["around"][number][] = [];
  for (let at = on; at; at = renderedParent(at)) {
    watching.observe(
      at,
      at === on
        ? { attributes: true }
        : { attributeFilter: at === details ? [KEY_SCOPE, "open"] : [KEY_SCOPE] },
    );
    if (at !== on) around.push(...scopesOn(at).map((scope) => ({ scope })));
    const layer = layers.get(at);
    if (!layer) continue;
    around.push({ layer: layer === "modal" ? "modal" : "popover" });
    layers.delete(at);
  }
  // The document is the last thing around a user who is on something in it.
  if (on && on !== on.ownerDocument.body) around.push({ scope: DOCUMENT });
  // A layer the user is not in, such as a menu a page's script opened, stands over
  // everything around them.
  const apart = [...layers.values()].map((layer) => ({
    layer: layer === "modal" ? ("modal" as const) : ("popover" as const),
  }));
  return {
    on: here.filter((scope) => !scope.endsWith(ALIASES)),
    control: controlOf(on),
    around: [
      ...apart,
      ...here.filter((scope) => scope.endsWith(ALIASES)).map((scope) => ({ scope })),
      ...around,
    ],
  };
}).pipe(Atom.withEquality(Equal.equals));

export const KeyLocationShare = UiAtom.share(keyLocation, {
  name: "KeyLocation",
  schema: KeyLocation,
});

// Whether the user is in a scope: one member for each, so a move tells only the scopes
// entered and left.
const inScope = Atom.family((scope: string) =>
  Atom.make((get): boolean => {
    const { on, around } = get(keyLocation);
    return (
      on.includes(scope) || around.some((at) => "scope" in at && at.scope === scope)
    );
  }),
);
/** Whether the user is in the scope `select` names, for a component that reports its
 *  commands only while they are (keyboard.ts, `KeyScopeHere`). */
export const InKeyScope = UiAtom.family(inScope, { name: "InKeyScope" });
