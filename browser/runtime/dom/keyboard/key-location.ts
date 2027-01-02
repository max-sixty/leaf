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

   After a press on a control the browser gave no focus, as Safari, and Firefox on a Mac,
   give a button none, the climb begins at that control (dom/focus.ts, `pressedAt`). So a
   widget's keys work after a click on its button, while the keys a control keeps for
   itself are still the focused one's.

   A page's own controls carry no name, so what a focused one keeps for itself, and
   whether it is a disclosure standing open, is read off the element (text-entry.ts), as
   the platform gives it. Between focus moves,
   only a change to what the climb read can move the reading, so while it stands it
   watches those elements' attributes and no others, the <details> a focused summary
   opens among them.

   A native layer the climb passes through, a popover or a modal dialog the user is in,
   is around them where it stands, as the browser holds it, whoever opened it. One they
   aren't in stands over everything around them where it keeps keys from the page: a
   modal, or a popover the browser closes on Escape (`auto`); a manual one, such as a
   hover card, is no layer of theirs, and neither is one beneath a layer they are in, as
   a dialog is beneath a modal opened over it. Those are the layers the roots Leaf hears
   report (../layer-stack.ts, `nativeLayers`), and the reading moves as they open and
   close.

   A modal makes everything outside it inert, so a surface standing over the user, such
   as a tooltip or a list of reactions, stands over a user inside the modal only where the
   surface stands within the modal, as a tooltip over one of its controls does. Such a
   surface's layer carries its place's name (`KEY_SCOPE`), and a modal names the places
   standing within it (`within`); any other stands beneath it (key-reading.ts).

   Not ideal, but useful (maintainer-approved): when focus sits on or inside a selected tab
   (`[role="tab"][aria-selected="true"]`) whose controlled panel sits in the same native
   layer (`nativeLayerHolding`), `keyLocation` also includes the single-question scope
   returned by `declareContainerScope` (wired in `application.ts` so `dom/keyboard/` stays
   below `records/`). Requiring the same native layer keeps a tab inside an open popover
   drawer from activating shortcuts for a panel behind it. The scope stands right after
   the tab's enclosing `[role="tablist"]` (or the tab itself when none encloses it), so the
   tab list's own navigation and activation keys take precedence.

   The same holds on any other control of a widget that shows one of several views
   (`views`) and stands outside them, such as a deck's Next or the bar a tab list folds
   into on a phone: the view in sight is what it controls, and the scope stands right after
   the widget. A tab always speaks for its own panel, so one that isn't selected adds
   nothing. */
import { Atom, Equal, UiAtom } from "/vendor/effect-ui.js";
import { invalidate, invalidation, type AtomRead } from "../../base/state-atom.js";
import { focused, keyControl, pressedAt } from "../focus.js";
import { takesLetters, controlNavigationKeys } from "../focus-targets.js";
import { isHint, nativeLayers } from "../layer-stack.js";
import { selectedPanel } from "../../shared/controls.js";
import {
  nativeLayerHolding,
  nativeLayerKind,
  renderedParent,
  renderedUnder,
} from "../../shared/shadow-tree.js";
import type { KeyLocation } from "./key-reading.js";
import { disclosureOpen, nativeActivationKeys, typesAhead } from "./text-entry.js";

/** The attribute an element lists the scopes it stands for in, nearer first, separated by
 *  spaces, so each scope's name is one word. */
export const KEY_SCOPE = "data-lf-key-scope";
/** The scope of the document itself, around a user who is on something in it. */
export const DOCUMENT = "document";

type ContainerScope = (get: AtomRead, container: Element) => string | null;
let readContainerScope: ContainerScope = () => null;
const containerScopeChanged = invalidation();

/** Register the reader that maps the panel of a selected tab, or the view in sight, to the
 *  scope of its sole widget question, or null when it holds none or several. */
export function declareContainerScope(read: ContainerScope) {
  readContainerScope = read;
  invalidate(containerScopeChanged);
}

/** The scopes the elements on and around `element` name, where a scope that works only
 *  in the element carrying its name reaches it. */
export const scopesAround = (element: Element) => {
  const names = new Set<string>();
  for (let at: Element | null = element; at; at = renderedParent(at))
    for (const name of at.getAttribute(KEY_SCOPE)?.split(" ") ?? []) names.add(name);
  return names;
};

const controlOf = (control: Element | null): KeyLocation["control"] => ({
  types: takesLetters(control),
  names: typesAhead(control),
  steps: controlNavigationKeys(control),
  presses: nativeActivationKeys(control),
  expanded: disclosureOpen(control),
  rtl: Boolean(control?.matches(":dir(rtl)")),
});

const VIEWS = "[data-lf-views], [data-lf-view-members]";
// The widget whose views `from` stands outside of, as in its bar, and those views.
function viewsAround(from: Element | null) {
  const holder = from?.closest(`${VIEWS}, [data-lf-view]`);
  if (!holder?.matches(VIEWS)) return null;
  const views = [
    ...holder.querySelectorAll(
      ":scope > [data-lf-view], :scope > [data-lf-authored] > [data-lf-view]",
    ),
  ];
  return { holder, views };
}

// Where the user would be with focus on `control`, moving only as one of its facts does.
// `from` is where the climb begins: the control they pressed, where that is inside it.
function locationAt(
  get: Atom.AtomContext,
  control: Element | null,
  from: Element | null = control,
): KeyLocation {
  const watching = new MutationObserver(() => get.refreshSelf());
  get.addFinalizer(() => watching.disconnect());
  const scopesOn = (element: Element) =>
    element.getAttribute(KEY_SCOPE)?.split(" ") ?? [];
  const here = from ? scopesOn(from) : [];
  // A summary's <details> holds whether it stands open.
  const details = control?.matches("details > summary") ? control.parentElement : null;
  const tab = from?.closest('[role="tab"]') ?? null;
  const reported = nativeLayers(get);
  const switcher = tab ? null : viewsAround(from);
  for (const view of switcher?.views ?? [])
    watching.observe(view, { attributeFilter: ["hidden"] });
  const panel = switcher
    ? (switcher.views.find((view) => !view.hasAttribute("hidden")) ?? null)
    : selectedPanel(from);
  let controlled: string | null = null;
  // The element right after which the scope of what `from` controls stands.
  let controller: Element | null = null;
  if (from && panel && nativeLayerHolding(from) === nativeLayerHolding(panel)) {
    get(containerScopeChanged);
    controlled = readContainerScope(get, panel);
    controller = switcher?.holder ?? tab?.closest('[role="tablist"]') ?? tab;
  }
  // A modal names the places whose surfaces stand within it (see the header).
  const layerOf = (root: Element, layer: "modal" | "popover") =>
    layer === "modal"
      ? {
          layer,
          within: reported
            .filter((held) => held.root !== root && renderedUnder(held.root, root))
            .flatMap(
              ({ root: held }) => held.getAttribute(KEY_SCOPE)?.split(" ") ?? [],
            ),
        }
      : { layer };
  const around: KeyLocation["around"][number][] = [];
  const climbed = new Set<Element>();
  for (let at = from; at; at = renderedParent(at)) {
    watching.observe(at, {
      // A revision may bring the widget another view.
      childList: at === switcher?.holder,
      ...(at === control
        ? { attributes: true }
        : {
            attributeFilter: [
              KEY_SCOPE,
              ...(at === details ? ["open"] : []),
              ...(at === tab ? ["aria-selected", "aria-controls"] : []),
            ],
          }),
    });
    if (at !== from) around.push(...scopesOn(at).map((scope) => ({ scope })));
    if (at === controller && controlled) around.push({ scope: controlled });
    const layer = nativeLayerKind(at);
    if (!layer || isHint(at)) continue;
    around.push(layerOf(at, layer));
    climbed.add(at);
  }
  // The document is the last thing around a user who is on something in it.
  if (control && control !== control.ownerDocument.body)
    around.push({ scope: DOCUMENT });
  // A layer the user is not in, such as a menu a page's script opened, stands over
  // everything around them, unless it stands beneath a layer they are in.
  const top = reported.findLastIndex(({ root }) => climbed.has(root));
  const apart = reported
    .slice(top + 1)
    .filter(({ root, kind }) => kind === "modal" || root.popover !== "manual")
    .map(({ root, kind }) => layerOf(root, kind));
  return {
    on: here,
    control: controlOf(keyControl(get)),
    around: [...apart, ...around],
  };
}

/** Where the user is now. */
export const keyLocation: Atom.Atom<KeyLocation> = Atom.make((get) =>
  locationAt(get, focused(get), get(pressedAt) ?? undefined),
).pipe(Atom.withEquality(Equal.equals));

/** Whether a user at a location is in the element carrying the scope's name. */
export const locatedIn = ({ on, around }: KeyLocation, scope: string) =>
  on.includes(scope) || around.some((at) => "scope" in at && at.scope === scope);
// Whether the user is in a scope: one member for each, so a move tells only the scopes
// entered and left.
const inScope = Atom.family((scope: string) =>
  Atom.make((get) => locatedIn(get(keyLocation), scope)),
);
/** Whether the user is in the scope `select` names, for a component that reports its
 *  commands only while they are (records/thread/thread-keys.ts, `ThreadKeys`). */
export const InKeyScope = UiAtom.family(inScope, { name: "InKeyScope" });
