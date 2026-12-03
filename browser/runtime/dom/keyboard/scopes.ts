/* Scopes: where a group of rows applies, registered against an element and gathered by
   title for the surfaces that project them.

   Current location inside a surface is determined by focus, not merely that the surface is open. A view's
   own button lives in the floating panel, so opening by pointer leaves the user
   outside it, and a key, a Tab or a click on its contents is what puts them in. Inside a
   text box the letter is a character, Shift+Enter writes a newline in a composer, and arrows move the caret.
   The typing scope claims those text-editing keys, so a user reaches a surface's
   letters and walks from its list rather than from its composer.

   Core registers scopes through internal `keys(el, title, rows)`, or declares them in
   an Effect UI view it draws with `DeclareKeys`; a package widget declares the same
   scope as data on its element, `lfCommands`, which this module reads
   when the element says it changed (`lf-commands`, lib/widget-events.js). A module
   loaded on a page with no instance must contribute no scope or reference section. Runtime
   scopes live in `SCOPES`; the command reference gathers their section presentations.
   A scope may declare `ready` for incomplete inputs shared by its rows; a row or
   route may override that reading. Decision commands queue until the first saved read
   answers; their owning actions supply availability, including after a failed read.
   Normal element and page command declarations share native button activation. A
   sequence's `control` is a travel destination and arrival seat, not an activation
   declaration; native editing scopes may likewise name only the input's key route.
   An executable command owns its button's availability through its predicates;
   disabled attributes are outputs. ARIA refusal retains current keyboard location while
   activation checks the current command. Withdrawal returns both original attributes.
   Preserve the order of that list because the dispatcher and hints walk inward to
   outward while the full reference groups the same scopes for reading.

   Scopes stand wherever their element does, but this module follows only the trees
   dom/arrivals.js observes: the document, open shadow trees, and stages (`shadow`,
   `shadowStage`). In a closed tree that isn't a stage, a scope still answers its keys,
   but `commandsWithin` doesn't find it, and once the tree's host leaves the page a
   button outside it that the scope names keeps showing that command's availability
   until `paintKeys()` reaches it; a press no longer runs it. Nothing in
   Leaf declares scopes in such a tree.

   A press finds a button's commands from what each source named when it was last read,
   whether or not it stood then, and counts those standing now. A source that comes to
   name another button while out of the page, with no write reported, and is put back
   and pressed in one task, is found by the frame after its arrival, not by that press:
   the gap a getter that queries the document has wherever its writer reports nothing. */
import { onCurrentLocation } from "../focus.js";
import {
  Atom,
  Effect,
  Exit,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { createStateAtom, readAtom, type AtomRead } from "../../base/state-atom.js";
import {
  ariaShortcuts,
  availabilityOwners,
  bindings,
  checked,
  commandAvailable,
  commandBinding,
  commandRun,
  controlAvailabilityOutput,
  declaredCommandAvailable,
  contextualRoute,
  contextBindings,
  commandRoutes,
  declaredBindings,
  titleOf,
  descriptionOf,
  live,
  pressedButton,
  validateRows,
  word,
} from "./bindings.js";
import { nativeActivationAt, nativeClaimAt } from "./text-entry.js";
import {
  eachRenderedElement,
  isElement,
  renderedParent,
} from "../../lib/shadow-tree.js";
import { repaint, repaintPass } from "../repaint.js";
import { keeps } from "../../lib/keeps.js";
import { stageOf, watchOwner } from "../arrivals.js";
import { COMMANDS } from "../../lib/widget-events.js";
import { reportFailure } from "../../lib/failure.js";
import { strictRef } from "../../lib/effect-helpers.js";

import type { ScopeOptions, Cell } from "../../base/command-declaration.js";
import type { Command, CommandRoute, Scope } from "./bindings.js";

// `stated` is the `lfCommands` object the scope was read from, where it was.
type AttachedScope = Scope & {
  el: Element;
  validated: boolean;
  stated?: object | undefined;
};
type Declaration = { source: Element; scope: Scope; rows?: readonly Command[] };
type ButtonCommand = {
  source: Element;
  scope: Scope;
  row: Command;
  entry: CommandRoute;
};
type RunnableCommand = ButtonCommand & { run: () => unknown };
export type CommandCapability = { scope: Scope };

// The scopes still owed a first paint. A declaration joins here and `reflectFirstScopes`
// takes it out again, so one reading is owed per declaration whether that reading stands
// or refuses it. Transient by construction: `attachScope` schedules the frame that drains
// the set in the same breath as it adds to it.
const unpainted = new Map<Element, AttachedScope>();
// Native button activation belongs to the same row as its keyed invocation. Resolve
// getters and attachments again at the press: a retained listener must not retain a
// replaced command or invoke a control its owner no longer declares. The weak set
// prevents duplicate listeners when one capability is attached in several places.
const wiredButtons = new WeakSet();
const BUTTON_AVAILABILITY = Symbol("native command availability");
const commandAvailabilityReaders: Set<() => void> = new Set();
export function watchCommandAvailability(read: () => void) {
  commandAvailabilityReaders.add(read);
  availabilityDirty = true;
  return () => commandAvailabilityReaders.delete(read);
}
const reflectCommandAvailability = () => {
  for (const read of commandAvailabilityReaders) read();
};
const commandScopeReaders: Set<(get: AtomRead) => Iterable<Scope>> = new Set();
export function watchCommandScopes(read: (get: AtomRead) => Iterable<Scope>) {
  commandScopeReaders.add(read);
  return () => commandScopeReaders.delete(read);
}
// Each source's reading: the buttons its commands name and, for an element, the keys it
// says and any refusal of its rows, all read through `get`, in one atom per source
// (`reflectionOf`). While an element stands with a scope on it, one subscription applies
// its reading (`reflect`, `apply`), so a change to what a predicate or a cell reads
// through `get` reads that element again, once, and nothing else. A mechanical change
// marks its source instead (`mark`): a declaration attached, withdrawn, projected or
// said changed, its arrival or departure, and `paintKeys()` for every source. The frame
// reads each marked source again, which refreshes its atom, and applies what moved; a
// press asks each predicate it reads as it stands (bindings.js). The reading keeps membership both
// ways (`nameButtons`), and each button reads only its slice (`commandsAt`). Membership
// is a record of what each source last named, whether or not it stood, held weakly; a
// source counts only while it stands, which is read when it is asked, so a press reads
// established state and runs no lifecycle callback. An element that declares or carries
// a projection is tied to its lifetime (`watchOwner`) when it does: its departure ends
// its subscription, and its placement, the first or a return, marks it. The page's own
// scopes stand under `PAGE_SOURCE`, whose naming each pass that reads buttons reads
// again (`reflectButtonsTracked`), since its getters may read anywhere; `paintKeys()`
// marks it.
const PAGE_SOURCE = Object.freeze({ page: true });
type ButtonSource = Element | typeof PAGE_SOURCE;
type Names = Map<HTMLButtonElement, ButtonCommand[]>;
const named: WeakMap<ButtonSource, Names> = new WeakMap();
const namers = new WeakMap<HTMLButtonElement, Set<WeakRef<ButtonSource>>>();
const sourceRefs = new WeakMap<ButtonSource, WeakRef<ButtonSource>>();
const refOf = (source: ButtonSource) => {
  let ref = sourceRefs.get(source);
  if (!ref) sourceRefs.set(source, (ref = new WeakRef(source)));
  return ref;
};
const lifetimes = new WeakSet<Element>();
// Contribution controls have a native activation adapter that retains the projected
// surface and gesture intent. Its registration is also the row's semantic callback, so a
// scope projected onto its own control adds no second activation.
const projectedOnto = (control: Element, scope: Scope) =>
  [...(projectedScopes.get(control)?.values() ?? [])].some(
    (projected) => scopeIdentity(projected) === scopeIdentity(scope),
  );
// Each row with a handler, under each button it or its routes name.
function buttonNames(get: AtomRead, source: ButtonSource) {
  const [element, scopes] =
    source instanceof Element
      ? [
          source,
          [
            ...[elementScopes.get(source) ?? []].flat(),
            ...(projectedScopes.get(source)?.values() ?? []),
          ],
        ]
      : [
          document.documentElement,
          [...commandScopeReaders].flatMap((read) => [...read(get)]),
        ];
  const names: Names = new Map();
  for (const scope of scopes) {
    if (scope.contextual || scope.sequence) continue;
    for (const row of scope.rows) {
      if (!row.run && !row.runKey) continue;
      const routes = commandRoutes(get, row);
      for (const entry of routes.length ? routes : [row]) {
        const control = word(get, entry.control ?? row.control);
        if (!(control instanceof HTMLButtonElement)) continue;
        names.set(control, [
          ...(names.get(control) ?? []),
          { source: element, scope, row, entry },
        ]);
      }
    }
  }
  return names;
}
const sameNames = (before: Names, after: Names) =>
  before.size === after.size &&
  [...after].every(([control, now]) => {
    const was = before.get(control) ?? [];
    return (
      was.length === now.length &&
      now.every(
        ({ scope, row, entry }, index) =>
          was[index]?.scope === scope &&
          was[index].row === row &&
          was[index].entry === entry,
      )
    );
  });
// What a source's reading holds: the buttons it names, the keys an element says, the
// first scope on it whose live rows give one key two meanings, with that refusal, and
// whether the element's own scope was read and stood.
type Reading = {
  readonly names: Names;
  readonly shortcuts: string;
  readonly refused: { readonly scope: Scope; readonly error: unknown } | null;
  readonly ownValid: boolean;
};
// The same reading as before keeps the atom's value, so the buttons that read its
// names, and its subscription, hear only what moved.
const sameReading = (a: Reading, b: Reading) =>
  sameNames(a.names, b.names) &&
  a.shortcuts === b.shortcuts &&
  a.refused?.scope === b.refused?.scope &&
  a.ownValid === b.ownValid;
const readingOf = (get: AtomRead, source: ButtonSource): Reading => {
  const names = buttonNames(get, source);
  return source instanceof Element
    ? { names, ...elementShortcuts(get, source) }
    : { names, shortcuts: "", refused: null, ownValid: false };
};
// The engine's one record of a source: its reading's atom and, while it stands with a
// scope on it, the subscription that applies the reading.
type Reflection = { readonly atom: Atom.Atom<Reading>; stop: (() => void) | null };
const reflections = new WeakMap<ButtonSource, Reflection>();
function reflectionOf(source: ButtonSource) {
  let reflection = reflections.get(source);
  if (!reflection) {
    reflection = {
      atom: Atom.make((get) => readingOf(get, source)).pipe(
        Atom.withEquality(sameReading),
      ),
      stop: null,
    };
    reflections.set(source, reflection);
  }
  return reflection;
}
const registry = documentRuntime.registry;
// A mechanical change to `source`: it, the buttons it names and, where it is a button
// Leaf runs, its own availability are read again, each asking its predicates as they
// stand. A mark asks for no frame, since a painter's is read at the tail of the frame
// it paints in; a change outside the frame asks for one where it is reported.
function mark(source: ButtonSource) {
  dirtySources.add(source);
  if (source instanceof Element && claimed.has(source)) dirtyButtons.add(source);
  for (const control of named.get(source)?.keys() ?? []) dirtyButtons.add(control);
}
// Leaving the page or arriving in it marks the source. Registering reads the arrivals
// already made, whose owners' callbacks no reading may subscribe to.
function stand(source: Element) {
  if (lifetimes.has(source)) return;
  lifetimes.add(source);
  let registered = false;
  watchOwner(source, {
    connect() {
      if (registered) reread(source);
    },
    disconnect: () => reread(source),
  });
  registered = true;
}
function reread(source: ButtonSource) {
  mark(source);
  repaint();
}
// Take the marks a full paint owes.
function takeChanges() {
  if (keysDirty) {
    keysDirty = false;
    pruneScopedElements();
    mark(PAGE_SOURCE);
    for (const ref of scopeRefs) {
      const scoped = ref.deref();
      if (scoped) mark(scoped);
    }
  }
}
/** Take what was marked since the last pass, as a press or a reading of the register
 * about to act on it does, so it reads the document as it stands. */
export const settleKeys = takeChanges;
// Keep membership to the source's reading, and mark the buttons it names or stops naming.
function nameButtons(source: ButtonSource, now: Names) {
  const before = named.get(source);
  if (before && sameNames(before, now)) return;
  named.set(source, now);
  const ref = refOf(source);
  for (const control of before?.keys() ?? [])
    if (!now.has(control)) {
      namers.get(control)?.delete(ref);
      dirtyButtons.add(control);
    }
  for (const control of now.keys()) {
    namers.set(control, (namers.get(control) ?? new Set()).add(ref));
    dirtyButtons.add(control);
  }
}
// Whether a scope stands on `element`, its own or one projected onto it.
const scoped = (element: Element) =>
  elementScopes.has(element) || projectedScopes.has(element);
// Read `source` again and apply its reading, once. While it stands with a scope on it,
// one subscription hears each reading that moves between reads and asks for the frame,
// which applies the last of them, so a reading that moves and moves back within a task
// writes nothing; this refreshes the atom, which reads again what the mark moved.
// Whether it stands is read once its reading is applied, since a first reading that
// refuses the element's own declaration withdraws it. One out of the page, or with no
// scope left, is read and heard by no listener, so it can be collected, and it keeps
// the record of what it names; one that never stood is read with no atom at all. A
// reading read here is applied by the pass that asked.
let reflecting = false;
// The source `reflect` is reading, whose subscription leaves the reading to it.
let reflected: ButtonSource | null = null;
const stands = (source: ButtonSource) =>
  !(source instanceof Element) || (source.isConnected && scoped(source));
function reflect(source: ButtonSource, readAgain = true) {
  dirtySources.delete(source);
  movedSources.delete(source);
  const reflection =
    reflections.get(source) ?? (stands(source) ? reflectionOf(source) : null);
  const was = { reflecting, reflected };
  reflecting = true;
  reflected = source;
  try {
    if (!reflection) return apply(source, readingOf(readAtom, source));
    if (readAgain) registry.refresh(reflection.atom);
    apply(source, registry.get(reflection.atom));
  } finally {
    ({ reflecting, reflected } = was);
    // Heard while it stands, and let go once it doesn't, even where its reading threw.
    if (reflection) follow(source, reflection);
  }
}
function follow(source: ButtonSource, reflection: Reflection) {
  if (stands(source)) {
    reflection.stop ??= registry.subscribe(reflection.atom, (reading) => {
      if (reflected === source) return;
      if (reflecting) return apply(source, reading);
      movedSources.add(source);
      if (!keyPass) repaint();
    });
  } else if (reflection.stop) {
    reflection.stop();
    reflection.stop = null;
  }
}
// Write a source's reading out: the buttons it names, and an element's keys. A refusal
// is reported, and a first reading that refuses the element's own declaration, which is
// published before that reading, retracts it alone: a projected capability on the same
// element remains independently valid and enumerable.
function apply(source: ButtonSource, { names, shortcuts, refused, ownValid }: Reading) {
  if (!(source instanceof Element)) return nameButtons(source, names);
  const own = elementScopes.get(source);
  if (refused) {
    reportError(refused.error);
    if (own && refused.scope === own && !own.validated) {
      detachScope(source, own);
      return;
    }
  }
  if (own && ownValid) own.validated = true;
  nameButtons(source, names);
  keeps(source, "aria-keyshortcuts", shortcuts || null);
}
// The commands `control` can run now: its slice of the reading of each naming source
// that stands, in the order the sources came to name it.
function commandsAt(get: AtomRead, control: HTMLButtonElement): RunnableCommand[] {
  const found: RunnableCommand[] = [];
  const refs = namers.get(control);
  for (const ref of refs ?? []) {
    const source = ref.deref();
    if (!source) refs?.delete(ref);
    if (!source || (source instanceof Element && !source.isConnected)) continue;
    for (const candidate of get(reflectionOf(source).atom).names.get(control) ?? []) {
      const { scope, row, entry } = candidate;
      if (
        projectedOnto(control, scope) ||
        found.some((prior) => prior.row === row && prior.entry.id === entry.id)
      )
        continue;
      const run = commandRun(
        row,
        commandBinding(get, row, entry === row ? null : entry),
        null,
      );
      if (run) found.push({ ...candidate, run });
    }
  }
  return found;
}
// The one command a button answers now: the available declaration, or the first where
// none is. Two available at once is an ambiguous button. A row that only adds a key to
// press the button names it with no `run`, and claims nothing (control-keys.js).
function chosenCommand<T extends ButtonCommand>(
  get: AtomRead,
  candidates: [T, ...T[]],
): T {
  const available = candidates.filter(
    ({ scope, row, entry }) =>
      (!scope.when || scope.when(get)) &&
      declaredCommandAvailable(get, row, entry === row ? null : entry),
  );
  const [first, second] = available;
  if (first && second)
    throw new TypeError(
      `leaf: ${second.entry.id} shares a button with ${first.entry.id}; ` +
        `a key that presses ${first.entry.id}'s button names it as \`control\` with no \`run\``,
    );
  return first ?? candidates[0];
}
// The engine's one record of a button whose command Leaf runs: its own fields as they
// were before Leaf claimed them; its availability, an atom over its slice of its
// sources' readings and its command's predicates, read through `get`; and, while it
// stands, the subscription that paints what moves. Its departure from the page stops
// that subscription, and its return reads it again.
type Availability = "unnamed" | "available" | "unavailable";
type Claim = {
  readonly baseline: { disabled: boolean; ariaDisabled: string | null };
  readonly atom: Atom.Atom<Availability>;
  stop: (() => void) | null;
  readonly unwatch: () => void;
};
const claimed: WeakMap<Element, Claim> = new WeakMap();
// A button no declaration names any more gets its own attributes back.
function releaseButton(control: Element) {
  const claim = claimed.get(control);
  if (!(control instanceof HTMLButtonElement) || !claim) return;
  claim.stop?.();
  claim.unwatch();
  claimed.delete(control);
  const { disabled, ariaDisabled } = claim.baseline;
  if (control.disabled !== disabled) control.disabled = disabled;
  keeps(control, "aria-disabled", ariaDisabled);
  controlAvailabilityOutput(control, BUTTON_AVAILABILITY);
  reflectElementShortcuts(control);
  forgetScopedElement(control);
}
// A button nothing can run is let go by the pass this marks.
function paintAvailability(control: HTMLButtonElement, availability: Availability) {
  if (availability === "unnamed") return reread(control);
  keeps(control, "aria-disabled", availability === "available" ? null : "true");
}
// The button a pass is reading, whose own subscription leaves the paint to the pass.
let reflectedButton: Element | null = null;
function reflectButton(control: HTMLButtonElement, readAgain = true) {
  const claim = claimed.get(control);
  if (!claim) return;
  if (!control.isConnected && claim.stop) {
    claim.stop();
    claim.stop = null;
  }
  // What a mark moved, as a button's own `disabled`, is read again.
  reflectedButton = control;
  try {
    if (readAgain) registry.refresh(claim.atom);
  } finally {
    reflectedButton = null;
  }
  if (control.isConnected && !claim.stop)
    claim.stop = registry.subscribe(claim.atom, () => {
      if (reflectedButton === control) return;
      movedButtons.add(control);
      if (!keyPass) repaint();
    });
  paintAvailability(control, registry.get(claim.atom));
}
function claimButton(control: HTMLButtonElement) {
  if (!claimed.has(control)) {
    let registered = false;
    const atom = Atom.make((get): Availability => {
      const command = pressedCommand(get, control);
      return command === undefined ? "unnamed" : command ? "available" : "unavailable";
    });
    const unwatch = watchOwner(control, {
      connect() {
        if (registered) reread(control);
      },
      disconnect() {
        const claim = claimed.get(control);
        claim?.stop?.();
        if (claim) claim.stop = null;
      },
    });
    claimed.set(control, {
      baseline: {
        disabled: control.disabled,
        ariaDisabled: control.getAttribute("aria-disabled"),
      },
      atom,
      stop: null,
      unwatch,
    });
    registered = true;
  }
  controlAvailabilityOutput(control, BUTTON_AVAILABILITY, {
    disabled: true,
    ariaDisabled: true,
  });
  // Its `disabled` now says what `aria-disabled` will, which the frame this asks paints.
  if (control.disabled) {
    control.disabled = false;
    repaint();
  }
  rememberScopedElement(control);
}
type Said = { id: string; title: string; description: string };
// The gesture a run belongs to, while it runs: the key it was made with, whether any
// step travels, and the command it will say it ran, if any yet.
let gesture: { key: string | undefined; travels: boolean; said: Said | null } | null =
  null;
const saidOf = (
  invocation: { id: string; row: Command; entry: { route: CommandRoute | null } },
  title: string | null = null,
): Said => {
  const { row, entry } = invocation;
  const route = entry.route;
  return {
    id: invocation.id,
    title: title ?? titleOf(readAtom, route?.title === undefined ? row : route),
    description: descriptionOf(
      readAtom,
      route?.description === undefined ? row : route,
    ),
  };
};
// Run a command for the user, by its key, from the command reference or a menu, or by
// a press of a button whose command Leaf runs, given the element the press came from,
// and say once its run has ended which command the gesture ran (`lf-command-invoked`), as the
// interaction log records it, and whether it takes the user somewhere (`travels`), as
// the suite's shift watch reads it. A command run while another runs, as the button a
// key presses or the command the reference lists, is that gesture's: the gesture says
// the innermost ran, under the key the user pressed (`key`, none for a press of a
// control or a pick from a list), and that it travelled if any step did. A run that
// only presses a button (bindings.js, `pressedButton`), as a key on a row with no
// result of its own makes, says the row ran only where the button's own view hears
// the press and the button is drawn available (`disabled` or `aria-disabled`, on the
// button itself); where Leaf runs the button's press (`wireButton`, a contribution's
// control), the press says what it made, and a press nothing takes says nothing. A
// pointer press a view hears is read in capture phase before the view acts (so a toggle
// records its pre-press title) and reported once the click bubbles, unless an `invoke`
// already recorded the gesture or a capture guard stopped it. A key on a button whose
// view declines the press while drawing it available still says its row ran. Each
// command's words are read as it starts, since its run changes them. `title` names a
// step the row takes in place of its `run`, as a close request's `keep`. A command that
// ran may have moved what any key reads, the document and a package's own state
// included, so it asks for the frame, which reads every key again (bindings.js, `holds`).
type PendingClick = { event: Event; said: Said; travels: boolean; invoked: boolean };
let viewedClick: PendingClick | null = null;
export function invoke(
  invocation: { id: string; row: Command; entry: { route: CommandRoute | null } },
  run: () => unknown,
  { key, title = null }: { key?: string | undefined; title?: string | null } = {},
) {
  if (viewedClick) viewedClick.invoked = true;
  const { row } = invocation;
  const outer = gesture;
  const button = pressedButton(run);
  const own =
    !button ||
    (!leafPresses(button) && button.matches(":not(:disabled, [aria-disabled='true'])"));
  const mine = (gesture = {
    key: outer ? outer.key : key,
    travels: Boolean(outer?.travels || row.travels),
    said: own ? saidOf(invocation, title) : null,
  });
  try {
    run();
  } finally {
    gesture = outer;
    if (outer) {
      outer.travels = mine.travels;
      outer.said = mine.said ?? outer.said;
    } else {
      repaint();
      if (mine.said)
        document.dispatchEvent(
          new window.CustomEvent("lf-command-invoked", {
            detail: { ...mine.said, binding: mine.key, travels: mine.travels },
          }),
        );
    }
  }
}
// Whether Leaf runs a press of `control`: a row names it with a result, or a
// contribution that owns a command holds it, the one owner besides a wired button's
// command to paint its availability (bindings.js, `availabilityOwners`). The wired
// painter's claim lasts until the next paint, so only `commandsAt` answers for it.
function leafPresses(control: HTMLButtonElement) {
  readPressNames();
  return (
    commandsAt(readAtom, control).length > 0 ||
    availabilityOwners(control).some((owner) => owner !== BUTTON_AVAILABILITY)
  );
}
// The live view-handled command naming `control` along `path` or among page scopes.
// Only runs on an enabled primary click outside `invoke`, so idle renders pay nothing.
function viewedCommand(
  control: HTMLButtonElement,
  path: readonly EventTarget[],
): { id: string; row: Command; entry: { route: CommandRoute | null } } | null {
  const seen = new Set<Scope>();
  const scopes: Scope[] = [];
  for (const node of path) {
    if (!(node instanceof Element)) continue;
    for (const scope of scopesAt(node)) {
      if (seen.has(scope)) continue;
      seen.add(scope);
      scopes.push(scope);
    }
  }
  for (const read of commandScopeReaders) {
    for (const scope of read(readAtom)) {
      if (seen.has(scope)) continue;
      seen.add(scope);
      scopes.push(scope);
    }
  }
  for (const scope of scopes) {
    if (scope.contextual || scope.sequence || projectedOnto(control, scope)) continue;
    if (scope.when && !scope.when(readAtom)) continue;
    for (const row of scope.rows) {
      if (row.run || row.runKey) continue;
      const routes = commandRoutes(readAtom, row);
      for (const entry of routes.length ? routes : [row]) {
        if (word(readAtom, entry.control ?? row.control) !== control) continue;
        const route = entry === row ? null : entry;
        if (commandAvailable(readAtom, row, route))
          return { id: entry.id, row, entry: { route } };
      }
    }
  }
  return null;
}
function captureViewedClick(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0 || gesture) return;
  const path = event.composedPath();
  const control = path.find(
    (node): node is HTMLButtonElement => node instanceof HTMLButtonElement,
  );
  if (
    !control ||
    !control.isConnected ||
    control.disabled ||
    control.getAttribute("aria-disabled") === "true" ||
    leafPresses(control)
  )
    return;
  const match = viewedCommand(control, path);
  if (!match) return;
  viewedClick = {
    event,
    said: saidOf(match),
    travels: Boolean(match.row.travels),
    invoked: false,
  };
}
function finishViewedClick(event: MouseEvent) {
  if (!viewedClick || viewedClick.event !== event) return;
  const pending = viewedClick;
  viewedClick = null;
  if (pending.invoked) return;
  document.dispatchEvent(
    new window.CustomEvent("lf-command-invoked", {
      detail: { ...pending.said, binding: undefined, travels: pending.travels },
    }),
  );
}
document.addEventListener("click", captureViewedClick, { capture: true });
document.addEventListener("click", finishViewedClick);
// The command a press of `control` runs now: undefined where no row runs its press, and
// null where the one that does is unavailable. A row that only presses the button asks
// the same (`claimButton`).
function pressedCommand(get: AtomRead, control: HTMLButtonElement) {
  const [first, ...rest] = commandsAt(get, control);
  if (!first) return undefined;
  const command = chosenCommand(get, [first, ...rest]);
  const { scope, row, entry } = command;
  return (!scope.when || scope.when(get)) &&
    commandAvailable(get, row, entry === row ? null : entry)
    ? command
    : null;
}
// The membership this task changed, read before a press reads a button's names: the
// marks, and every source owed a reading, in the page or not.
function readPressNames() {
  takeChanges();
  reflectOwed();
  reflectReported(PAGE_SOURCE);
}
// A press of a button whose command Leaf runs is run and said here, as the click
// reaches the button, so a listener of the button's own can refuse it first. The press
// reads with `readAtom`, so it asks the predicates of the rows that may run it as it
// lands, as a key press does (bindings.js, `holds`).
function wireButton(control: HTMLButtonElement) {
  claimButton(control);
  if (wiredButtons.has(control)) return;
  wiredButtons.add(control);
  control.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || !control.isConnected) return;
    readPressNames();
    const command = pressedCommand(readAtom, control);
    if (command === undefined) return;
    event.preventDefault();
    if (!command) return;
    const { row, entry, run } = command;
    const route = entry === row ? null : entry;
    invoke({ id: entry.id, row, entry: { route } }, run);
  });
}
// A button is pressed as soon as it can be reached, which can be before the frame that
// paints its declaration: a key run in the same task that focused a new thread card
// clicked a Resolve the paint had not yet wired, and nothing happened. So a declaration
// wires the buttons it names as elements when it is made; the press reads its command
// from the declaration's reading. A control a getter names is wired too where it
// already stands; one that doesn't yet is wired at the element's reading. The buttons
// are all read before any is wired (`declaredButtons`), since a getter can throw.
function declaredButtons(scope: Scope) {
  const found: HTMLButtonElement[] = [];
  if (scope.contextual || scope.sequence) return found;
  for (const row of scope.rows) {
    if ((!row.run && !row.runKey) || typeof row.routes === "function") continue;
    for (const entry of row.routes?.length ? row.routes : [row]) {
      const control = word(readAtom, entry.control ?? row.control);
      if (control instanceof HTMLButtonElement && !projectedOnto(control, scope))
        found.push(control);
    }
  }
  return found;
}
function wireButtons(buttons: readonly HTMLButtonElement[]) {
  for (const control of buttons) {
    wireButton(control);
    // The pass reads whether the declaration names it after all.
    dirtyButtons.add(control);
  }
}

// The scopes declared against an element — a WeakMap, so a scope leaves with the element
// that owns it — and, for the command reference dialog, their rows gathered under each title. A section is
const elementScopes = new WeakMap<Element, AttachedScope>();
// The scopes other owners project onto an element, keyed by the owner, so one control can
// carry several: a margin entry holds its widget's scope and an obligation's digit route at once.
const projectedScopes = new WeakMap<Element, Map<object | symbol, Scope>>();
const commandScopeCapabilities = new WeakSet();
export const scopeIdentity = (scope: Scope) => scope.identity ?? scope;
const isCommandScope = (capability: object): capability is CommandCapability =>
  commandScopeCapabilities.has(capability);
// Context aliases are their own scope so native text entry always precedes them,
// even when the original declaration is attached to the exact editor. They remain
// references to that attachment, not copied handlers or a second command inventory.
const localContexts = new WeakMap<Element, WeakMap<Scope, Scope>>();
function localContext(source: Element, scope: Scope): Scope {
  let contexts = localContexts.get(source);
  if (!contexts) localContexts.set(source, (contexts = new WeakMap()));
  let contextual = contexts.get(scope);
  if (!contextual) {
    contextual = {
      identity: Object.freeze({}),
      title: scope.title,
      contextual: true,
      el: source,
      when: scope.when,
      ready: scope.ready,
      get rows() {
        return contextRows([{ source, scope }]);
      },
    };
    contexts.set(scope, contextual);
  }
  return contextual;
}
export const scopesAt = (element: Element): Scope[] => {
  const original = [
    elementScopes.get(element),
    ...(projectedScopes.get(element)?.values() ?? []),
  ].filter((scope) => scope !== undefined);
  return original.flatMap((scope) =>
    scope.contextual ? [scope] : [scope, localContext(element, scope)],
  );
};

// Compile only the explicitly declared aliases. Availability is kept on the referenced
// owner, so a disabled action keeps its keys reserved; removing/replacing an attachment
// withdraws its old commands at invocation and at the next reading. Both a local widget
// and a question representative use this same compiler.
const contextRowsBySource: WeakMap<
  Element,
  WeakMap<Scope, WeakMap<Command, Command>>
> = new WeakMap();
function contextRows(declarations: readonly Declaration[]): Command[] {
  return declarations.flatMap(({ source, scope, rows = scope.rows }) => {
    let scopes = contextRowsBySource.get(source);
    if (!scopes) contextRowsBySource.set(source, (scopes = new WeakMap()));
    let rowsBySource = scopes.get(scope);
    if (!rowsBySource) scopes.set(scope, (rowsBySource = new WeakMap()));
    return rows.flatMap((row) => {
      const contributions = (get: AtomRead): readonly CommandRoute[] =>
        commandRoutes(get, row).length ? commandRoutes(get, row) : [row];
      // Which rows have an alias is read as the rows are written.
      if (
        !contributions(readAtom).some(
          (contribution) => contextBindings(readAtom, contribution).length,
        )
      )
        return [];
      const routes = (get: AtomRead) =>
        contributions(get).flatMap((contribution) => {
          const aliases = contextBindings(get, contribution);
          const reference = Object.freeze({
            id: contribution.id,
            source,
            scope,
            row,
            binding:
              commandBinding(get, row, contribution === row ? null : contribution) ??
              null,
          });
          return aliases.map((binding) =>
            contextualRoute(
              {
                id: contribution.id,
                binding,
                title: (get) => titleOf(get, contribution),
                description: (get) => descriptionOf(get, contribution),
                control: contribution.control ?? row.control,
                target: contribution.target ?? row.target,
                bindingBadge:
                  contribution.bindingBadge !== undefined
                    ? contribution.bindingBadge
                    : row.bindingBadge,
                intrinsicBindings:
                  contribution === row
                    ? declaredBindings(get, row)
                    : contribution.binding
                      ? [contribution.binding]
                      : [],
              },
              reference,
            ),
          );
        });
      let contextual = rowsBySource.get(row);
      if (!contextual) {
        contextual = {
          id: row.id,
          title: (get) => titleOf(get, row),
          description: (get) => descriptionOf(get, row),
          keys: (get) =>
            routes(get).flatMap(({ binding }) =>
              binding === undefined ? [] : [binding],
            ),
          // No `when`: each route's reference reads, where it is read, whether the
          // command it routes to still stands and is available (bindings.js,
          // `referencedCommandEntry`).
          routes,
        };
        rowsBySource.set(row, contextual);
      }
      return [contextual];
    });
  });
}

// A contextual owner relates the current focus to an original command region.
// Resolve that relation as part of the scope reading, never as a paint effect:
// restoring focus and invoking a command in the same turn sees the same routes.
const contextScopeReaders: Set<
  (get: AtomRead, origin: Element | null) => Scope | null
> = new Set();
export function contextScopes(
  title: string,
  resolve: (
    get: AtomRead,
    origin: Element | null,
  ) => { root: Element; declarations: Cell<readonly Declaration[]> } | null,
) {
  const identity = Object.freeze({});
  // The reading stands for one walk of the scopes, which reads its rows many times, so
  // they are read with it, through the same `get`.
  const read = (get: AtomRead, origin: Element | null) => {
    const projection = resolve(get, origin);
    if (!projection) return null;
    return {
      identity,
      title,
      contextual: true,
      el: projection.root,
      rows: contextRows(word(get, projection.declarations)),
    };
  };
  contextScopeReaders.add(read);
  return () => contextScopeReaders.delete(read);
}

// The weak map is the dispatcher's lookup. The reference also has to enumerate every
// connected contributor, so keep weak references beside it. A live-version replacement
// can then be collected, while an element temporarily moved out of the document keeps
// its declaration when it reconnects. Holding the elements or merged closures here
// retained an entire prior version.
export const scopeRefs = new Set<WeakRef<Element>>();
const scopeRefFor = new WeakMap<Element, WeakRef<Element>>();
// Each element's place in `scopeRefs`, which orders declarations wherever they are merged.
const scopeOrder = new WeakMap<Element, number>();
let remembered = 0;
export const pruneScopedElements = () => {
  for (const ref of scopeRefs) if (!ref.deref()) scopeRefs.delete(ref);
};
function rememberScopedElement(el: Element) {
  if (scopeRefFor.has(el)) return;
  const ref = new WeakRef(el);
  scopeRefFor.set(el, ref);
  scopeRefs.add(ref);
  scopeOrder.set(el, (remembered += 1));
}
// The reference stops enumerating an element once nothing stands on it: no local
// declaration, no projected one, and no native button ownership still owed a handback.
function forgetScopedElement(el: Element) {
  if (scoped(el) || claimed.has(el)) return;
  const ref = scopeRefFor.get(el);
  if (ref) scopeRefs.delete(ref);
  scopeRefFor.delete(el);
}
/** Declare a scope's keys where the code implementing them is.
 *
 * `where` is the element focus must be inside, `title` names the scope in the command reference dialog
 * (null for one the reference has no room to name), `rows` are its bindings, and the
 * optional configuration carries `when` (whether the page has this scope at all),
 * `ready` (whether its shared input is complete), and `escape: "inner"` when this scope owns a cancellation step ahead of every step the
 * ladder offers. A function in the fourth position is shorthand for `{when: function}`.
 * A link, button or other native control inside `where` keeps its own activation
 * press (`nativeActivationAt`).
 *
 * A scope's `when` and a row's `when` are different questions, and keeping them apart is
 * what lets one declaration feed both surfaces. The scope's is the capability — does this
 * machine have neighbours to walk, does this page have a second version — and it gates the
 * reference. The row's is whether this press would move now — is a card held, has this
 * thread a box to reply into — and it gates the press, and the reference's rows where the
 * user is in the scope and can see the answer. So the reference names Enter
 * wherever the page has threads, and Enter answers only on a focused thread with a reply
 * or reopen action.
 * One `when` answering both left Enter live over the whole page, where the press no-opped.
 *
 * A control whose keys change with its state declares every state's rows at once, each
 * gated by its own row `when`, and holds that state in an atom its rows read through
 * `get`, or states its rows again on the draw that changes them, as a view's `Contribute`
 * does — a grab is Enter on an already-focused grip, so no focus event would repaint its
 * keys.
 *
 * Registering at upgrade rather than at module load is what keeps the reference honest:
 * a module stays loaded after the last element it upgraded leaves — a version activation
 * replaces the page's content, a panel body is rebuilt — so a scope declared at the top level would go
 * on as reference content for a widget the page no longer has. The dispatch scope leaves through the weak map; the
 * enumerable reference prunes its element when it disconnects. A connected control that
 * stops answering a key says so in the row's `when`, where every surface can read it.
 *
 * Declaring is not reading. `checked` reads the rows as written — ids, shapes, canonical
 * spellings — and refuses a malformed declaration here, where the caller wrote it. What
 * those rows mean right now waits for the scope's first paint: the scene is the scope's
 * `when` and each row's own, callbacks over their owner's state, and a scope declared
 * while modules are still evaluating would run them against an owner that has not
 * evaluated yet. The frame is after every module body, so the ambiguous scene and the
 * `aria-keyshortcuts` projection are both settled there; a first paint that refuses a
 * scope retracts it from both indexes. That first paint reads this element alone: a
 * declaration changes no other element's shortcuts, so attaching one asks for no
 * page-wide reflection. One a painter attaches mid-frame is read at the head of the
 * frame its repaint schedules.
 *
 * Passing a `commandScope()` capability in place of `title` attaches that one
 * declaration to retained widget DOM as well as its generated projections. Returns the
 * rows, so a widget that says its own keys out loud — a grip announcing what a grabbed
 * card answers — reads them back off the declaration rather than restating them.
 */
// Stand a declaration on `where` in place of whatever stood there, owed its first
// reading. A scope is never changed once it stands: its contextual aliases are built
// from it once (`localContext`), so a new reading is a new scope.
function attachScope(where: Element, declaration: Scope, stated?: object) {
  const scope = { ...declaration, el: where, validated: false, stated };
  // Read before anything changes, since a getter can throw, which leaves the scope
  // standing as it was, or say a newer declaration on the element, which then stands.
  const buttons = declaredButtons(scope);
  if (stated !== undefined && where.lfCommands !== stated)
    return elementScopes.get(where) ?? scope;
  unpainted.delete(where);
  elementScopes.set(where, scope);
  unpainted.set(where, scope);
  wireButtons(buttons);
  rememberScopedElement(where);
  stand(where);
  reread(where);
  return scope;
}

// Withdraw an element's own declaration if `scope` is still the one standing there,
// and read the element again from what remains: projected scopes on it stand, and one
// with none left is heard no longer, and is never read again once the reference forgets
// it. Returns whether anything was withdrawn.
function detachScope(element: Element, scope: Scope | null | undefined) {
  if (elementScopes.get(element) !== scope) return false;
  unpainted.delete(element);
  elementScopes.delete(element);
  forgetScopedElement(element);
  mark(element);
  reflectReported(element);
  return true;
}

// Both element-bound keys and a reusable command capability declare the same scope.
// Attachment decides when its scene is validated, not what a declaration may contain.
function declaredScope(
  title: string | null,
  rows: readonly Command[],
  options: ScopeOptions | ((get: AtomRead) => boolean) | undefined,
) {
  const { when, escape, ready, claims } =
    typeof options === "function" ? { when: options } : (options ?? {});
  if (escape !== undefined && escape !== "inner")
    throw new TypeError(
      `A command scope's Escape ownership must be "inner", got ${String(escape)}`,
    );
  // `claims` takes the bindings it answers true for from every scope further out
  // while the user is in this one, as a view of the floating panel does.
  return {
    title,
    rows: checked(rows, title ?? "a scope", ready),
    when,
    escape,
    ready,
    claims,
  };
}

export function keys(where: Element, title: CommandCapability): readonly Command[];
export function keys(
  where: Element,
  title: string | null,
  rows: readonly Command[],
  options?: ScopeOptions | ((get: AtomRead) => boolean),
): readonly Command[];
export function keys(
  where: Element,
  ...declaration:
    | [capability: CommandCapability, rows?: undefined, options?: undefined]
    | [
        title: string | null,
        rows: readonly Command[],
        options?: ScopeOptions | ((get: AtomRead) => boolean) | undefined,
      ]
) {
  if (declaration[1] === undefined)
    return attachScope(where, declaration[0].scope).rows;
  const [title, rows, options] = declaration;
  return attachScope(where, declaredScope(title, rows, options)).rows;
}

/** Any Effect UI element `Renderer.Ref` (`Renderer.Ref` is invariant in its node type). */
export type ElementRef = Renderer.Ref<any>;

/** Whether `value` is an Effect UI element `Renderer.Ref`. */
export const isElementRef = (value: unknown): value is ElementRef =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { name?: unknown }).name === "string" &&
  typeof (value as { key?: unknown }).key === "string" &&
  typeof (value as { at?: unknown }).at === "function";

const isPlainObject = (value: object) => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Whether two drawn key or contribution values are equal: data by value, `Renderer.Ref`
 *  by `.key` (so `Row.at(id)` stays equal across renders), and functions or DOM nodes by
 *  identity. */
export function sameDrawn(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (isElementRef(a) && isElementRef(b)) return a.key === b.key;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object")
    return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameDrawn(item, b[index]))
    );
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length &&
    keys.every((key) => Object.hasOwn(y, key) && sameDrawn(x[key], y[key]))
  );
}

export type DrawnControlTarget = Cell<Element | null> | string | ElementRef | undefined;
export type DrawnBadgeTarget =
  | Cell<Element | null | undefined>
  | string
  | ElementRef
  | undefined;
export type DrawnWhen = boolean | ((get: AtomRead) => boolean) | undefined;

export type DrawnCommandRoute = Omit<
  CommandRoute,
  "control" | "bindingBadge" | "when" | "run" | "runKey"
> & {
  control?: DrawnControlTarget;
  bindingBadge?: DrawnBadgeTarget;
  when?: DrawnWhen;
} & (
    | { run?: (() => unknown) | undefined; runKey?: never }
    | { run?: never; runKey: (binding: string) => unknown }
  );

export type DrawnCommandRow<Msg = never> = Omit<
  Command,
  "control" | "bindingBadge" | "when" | "run" | "runKey" | "routes"
> & {
  control?: DrawnControlTarget;
  bindingBadge?: DrawnBadgeTarget;
  when?: DrawnWhen;
  routes?: Cell<readonly DrawnCommandRoute[]>;
} & (
    | { message: Msg; run?: never; runKey?: never }
    | { message?: never; run: () => unknown; runKey?: never }
    | { message?: never; run?: never; runKey: (binding: string) => unknown }
    | { message?: never; run?: never; runKey?: never }
  );

export type DrawnScope<Msg = never> = Omit<ScopeOptions, "when"> & {
  at?: Element;
  title: string | null;
  when?: DrawnWhen;
  rows: readonly DrawnCommandRow<Msg>[];
};

// The controls and badges a drawn scope's rows name by selector or Effect UI `Html.Ref`,
// read through `get`. Any draw may replace or insert an earlier matching sibling, so a
// MutationObserver beneath `node` re-queries tracked selectors and re-resolves tracked
// refs and moves `drawn` only when a binding's target element actually changes.
export const drawnControls = (node: Element, refs?: Renderer.Refs) => {
  const named = new Map<string, Element | null>();
  const refNodes = new Map<
    string,
    { ref: Renderer.Ref<Element>; el: Element | null }
  >();
  const drawn = createStateAtom(0);
  const queryFirst = (selector: string) =>
    node.matches(selector) ? node : node.querySelector(selector);
  const lookupRef = (target: Renderer.Ref<Element>): Element | null => {
    if (!refs) return null;
    let resolved: Element | null | undefined;
    let synchronous = true;
    Effect.runCallback(refs.lookup(target), {
      onExit: (exit) => {
        const found = Exit.isSuccess(exit) ? Option.getOrNull(exit.value) : null;
        const el = found instanceof Element ? found : null;
        if (synchronous) {
          resolved = el;
          return;
        }
        const entry = refNodes.get(target.key);
        if (entry && entry.el !== el) {
          entry.el = el;
          drawn.set(drawn.peek() + 1);
        }
      },
    });
    synchronous = false;
    if (resolved !== undefined) {
      refNodes.set(target.key, { ref: target, el: resolved });
      return resolved;
    }
    const prior = refNodes.get(target.key)?.el ?? null;
    refNodes.set(target.key, { ref: target, el: prior });
    return prior;
  };
  const refreshRefs = () => {
    let moved = false;
    for (const [, entry] of refNodes) {
      const was = entry.el;
      const now = lookupRef(entry.ref);
      if (now !== was) moved = true;
    }
    if (moved) drawn.set(drawn.peek() + 1);
  };
  const refresh = () => {
    let moved = false;
    for (const [selector, was] of named) {
      const now = queryFirst(selector);
      if (now === was) continue;
      named.set(selector, now);
      moved = true;
    }
    for (const [, entry] of refNodes) {
      const was = entry.el;
      const now = lookupRef(entry.ref);
      if (now !== was) moved = true;
    }
    if (moved) drawn.set(drawn.peek() + 1);
  };
  const changed = new MutationObserver(refresh);
  changed.observe(node, { childList: true, subtree: true, attributes: true });
  return {
    at: (selector: string) => (get: AtomRead) => {
      get(drawn.atom);
      const found = named.get(selector);
      if (found?.isConnected && found.matches(selector) && node.contains(found))
        return found;
      const next = queryFirst(selector);
      named.set(selector, next);
      return next;
    },
    ref: (target: Renderer.Ref<Element>) => (get: AtomRead) => {
      get(drawn.atom);
      const entry = refNodes.get(target.key);
      if (entry?.el?.isConnected) return entry.el;
      return lookupRef(target);
    },
    refreshRefs,
    stop: () => {
      changed.disconnect();
      drawn.dispose();
    },
  };
};

const bindWhen = (when: DrawnWhen): ((get: AtomRead) => boolean) | undefined =>
  typeof when === "boolean" ? () => when : when;

const bindControlTarget = (
  target: DrawnControlTarget,
  node: Element,
  controls: () => ReturnType<typeof drawnControls>,
): Command["control"] => {
  if (typeof target === "string") {
    node.matches(target);
    return controls().at(target);
  }
  if (isElementRef(target)) return controls().ref(target);
  return target;
};

const bindBadgeTarget = (
  target: DrawnBadgeTarget,
  node: Element,
  controls: () => ReturnType<typeof drawnControls>,
): Command["bindingBadge"] => {
  if (typeof target === "string") {
    node.matches(target);
    return controls().at(target);
  }
  if (isElementRef(target)) return controls().ref(target);
  return target;
};

/** Bind a data-first drawn scope (`Contribute` or `DeclareKeys`) to `node`, translating
 *  boolean `when`, `message`, CSS selector strings, and `Html.Ref` targets on the scope,
 *  rows, and static `routes`. */
export function bindDrawnScope<Msg>(
  scope: DrawnScope<Msg>,
  node: Element,
  controls: () => ReturnType<typeof drawnControls>,
  send: (message: Msg) => void,
): ScopeOptions & { at?: Element; title: string | null; rows: readonly Command[] } {
  const { when: scopeWhen, rows, ...rest } = scope;
  const boundScopeWhen = bindWhen(scopeWhen);
  return {
    ...rest,
    ...(boundScopeWhen !== undefined && { when: boundScopeWhen }),
    rows: rows.map((written) => {
      const { message, control, bindingBadge, when, routes, ...row } = written;
      if ([message !== undefined, row.run, row.runKey].filter(Boolean).length > 1)
        throw new TypeError(
          `leaf: ${row.id} names more than one of message, run and runKey`,
        );
      const boundRowWhen = bindWhen(when);
      const boundRoutes = Array.isArray(routes)
        ? routes.map((route) => {
            const {
              control: routeControl,
              bindingBadge: routeBadge,
              when: routeWhen,
              ...routeRest
            } = route;
            const boundRouteWhen = bindWhen(routeWhen);
            return {
              ...routeRest,
              ...(boundRouteWhen !== undefined && { when: boundRouteWhen }),
              ...(routeControl !== undefined && {
                control: bindControlTarget(routeControl, node, controls),
              }),
              ...(routeBadge !== undefined && {
                bindingBadge: bindBadgeTarget(routeBadge, node, controls),
              }),
            };
          })
        : routes;
      return {
        ...row,
        ...(message !== undefined && { run: () => send(message) }),
        ...(boundRowWhen !== undefined && { when: boundRowWhen }),
        ...(control !== undefined && {
          control: bindControlTarget(control, node, controls),
        }),
        ...(bindingBadge !== undefined && {
          bindingBadge: bindBadgeTarget(bindingBadge, node, controls),
        }),
        ...(boundRoutes !== undefined && { routes: boundRoutes }),
      } as Command;
    }),
  };
}

/** The keys an Effect UI view declares on a node it draws, given that node and a way to
 *  send the view its own messages: where the scope stands, its title and rows, and the
 *  options `keys` takes. A row whose press is the view's to decide sends it a message
 *  (`send`) and decides nothing else. */
export type DeclaredKeys<Msg = never> = (
  node: HTMLElement,
  send: (message: Msg) => void,
) => ScopeOptions & {
  at: Element;
  title: string | null;
  rows: readonly Command[];
};
// A function compares as itself, so an owner that makes its declaration once declares
// it once for each node drawn for it, and a view that makes it as it draws declares it
// again on each draw.
export const DeclaredKeysSchema = strictRef(
  (value): value is DeclaredKeys<any> => typeof value === "function",
);
const DrawnScopeSchema = Schema.optional(
  Schema.Any.annotate({ toEquivalence: () => sameDrawn }),
);

/** Stand the scope `declared` gives for `node`, and return what withdraws it. A Mount
 *  that does other work on its node stands its keys this way, since a node takes one
 *  Mount; any other view stands them with `DeclareKeys`. */
export function standKeys<Msg>(
  node: HTMLElement,
  declared: DeclaredKeys<Msg>,
  send: (message: Msg) => void,
) {
  const { at, title, rows, ...options } = declared(node, send);
  const scope = attachScope(at, declaredScope(title, rows, options));
  return () => {
    if (detachScope(at, scope)) repaint();
  };
}

type DeclareKeysArgs = {
  readonly declared?: DeclaredKeys<any> | undefined;
  readonly keys?: DrawnScope<any> | undefined;
};

// A scope an Effect UI view declares: accepts either data-first `keys` (supporting
// `message`, boolean `when`, CSS selectors, and `Html.Ref`) or a `declared` closure for
// chrome surfaces that anchor the scope onto a separate element. Withdraws when removed.
const DeclareKeysMount = Mount.makeStream(
  "DeclareKeys",
  { args: { declared: Schema.optional(DeclaredKeysSchema), keys: DrawnScopeSchema } },
  (
    node: HTMLElement,
    _args: DeclareKeysArgs,
    changes: Stream.Stream<DeclareKeysArgs>,
  ): Stream.Stream<unknown, never, Renderer.Refs> =>
    Stream.callback<unknown, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const send = (message: unknown) => void Queue.offerUnsafe(queue, message);
        let watched: ReturnType<typeof drawnControls> | null = null;
        const controls = () => (watched ??= drawnControls(node, refs));
        let withdraw = () => {};
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            withdraw();
            watched?.stop();
            watched = null;
          }),
        );
        yield* Stream.runForEach(changes, ({ declared, keys }) =>
          Effect.sync(() => {
            withdraw();
            if (keys) {
              const {
                at = node,
                title,
                rows,
                ...options
              } = bindDrawnScope(keys, node, controls, send);
              const scope = attachScope(at, declaredScope(title, rows, options));
              withdraw = () => {
                if (detachScope(at, scope)) repaint();
              };
              watched?.refreshRefs();
            } else if (declared) {
              withdraw = standKeys(node, declared, send);
            } else {
              withdraw = () => {};
            }
          }),
        );
      }),
    ),
);
export const DeclareKeys = DeclareKeysMount as unknown as <Msg = never>(
  args:
    | { readonly declared: DeclaredKeys<Msg>; readonly keys?: never }
    | { readonly keys: DrawnScope<Msg>; readonly declared?: never },
) => Mount.Issued<Msg, never, HTMLElement>;

// A package widget's keys are data on the element they apply in, `lfCommands`: the
// scope's title, rows and options as `keys` takes them, in one object (`statedScope`).
// The element says when it sets or changes them, or anything its rows read, with an
// `lf-commands` event it dispatches on itself (`COMMANDS`, lib/widget-events.js), so a
// page without Leaf, which hears nothing, binds no key. The element is the one the event
// began at, read off its path, since the window sees a shadow host as the target of an
// event from inside its root; a closed root hides the element, and its host is read in
// its place. The scope standing on an element records the object it was read from
// (`stated`), in the one record of what stands there, which `attachScope` writes before
// it runs anything that can say another declaration on the element meanwhile. A
// declaration other than the one standing stands in its
// place, and none withdraws it; the same one standing means a row's reading moved, so
// the element reads its rows again (`mark`), and so does every reader of the register's
// availability. A malformed declaration is refused as `keys`
// refuses one, and since a listener's exception never reaches the element that
// dispatched, the refusal is reported as that element's failure.
//
// Nothing hears an element that says its keys before it is placed, and they bind
// nothing. Reading the property where it is needed instead would find it for a key,
// along the key's path, but a declaration also acts before any key arrives, wherever
// the user is: it wires the buttons its rows name and shows their availability, and
// writes the element's `aria-keyshortcuts`; and the command reference lists every
// scope in the page. Those need each declaration as it is made, and a property is
// found only by a walk. Reading it as each element arrives would be such a walk on
// every page at every mutation, and would still leave a later change to be said. So
// the element says it, and the render check walks once for one never heard
// (`commandsUnread`).
const heard = new WeakSet<Element>();
/** Whether `element` holds an `lfCommands` this module never read. */
export const commandsUnread = (element: Element) =>
  element.lfCommands != null && !heard.has(element);
addEventListener(COMMANDS, (event) => {
  const [element] = event.composedPath();
  if (element instanceof Element) hearCommands(element);
});
/** Read the keys `element` states (`lfCommands`), as its `lf-commands` says to. A view's
 * `Contribute` (effect-widget.js) calls this itself, since it may withdraw the keys of a
 * node that has already left the page, whose event would reach no one. */
export function hearCommands(element: Element) {
  const declaration = element.lfCommands ?? null;
  if (declaration !== null) heard.add(element);
  const standing = elementScopes.get(element);
  const stated = standing?.stated ? standing : undefined;
  if (declaration === (stated?.stated ?? null)) {
    if (stated) mark(element);
    availabilityDirty = true;
    repaint();
    return;
  }
  if (!declaration) {
    if (detachScope(element, stated)) repaint();
    return;
  }
  try {
    attachScope(element, statedScope(declaration).scope, declaration);
  } catch (error) {
    reportFailure(element, error);
  }
}

// One scope wherever it stands: every attachment and projection of a capability
// shares its identity, so the scopes around a place count its commands once.
function capabilityOf(declaration: Scope): CommandCapability {
  const capability = Object.freeze({
    scope: { ...declaration, identity: Object.freeze({}) },
  });
  commandScopeCapabilities.add(capability);
  return capability;
}

/** Declare a command scope that presentation owners attach to generated controls.
 *
 * The declaration is browser state, not a hidden source element. Margin and Page Map
 * may attach the same capability to independent controls while each active reading is
 * rooted at the visible control in its own native layer.
 */
export function commandScope(
  title: string | null,
  rows: readonly Command[],
  options?: ScopeOptions | ((get: AtomRead) => boolean),
) {
  const capability = capabilityOf(declaredScope(title, rows, options));
  validateRows(readAtom, capability.scope.rows, title ?? "a scope");
  return capability;
}

// A package states a scope as data, an object holding its title, rows and options, and
// gives that object wherever the scope applies: as the `lfCommands` of each element it
// stands on, and as the `scope` of a margin entry Leaf draws for it. The object is the
// scope, so the capability built from it is kept by the object, for good: a draft and
// its editor holding one object share one set of commands, an entry that names the
// object projects the commands its widget declared, and an object withdrawn and given
// again is the scope it was. The rows are checked as written when the object is first
// given. What they mean now is read where each attachment or projection is first
// painted, as for `keys`, and not here as `commandScope` reads it: an element says its
// keys as it upgrades, which can be before the state its rows read is set.
const stated = new WeakMap<object, CommandCapability>();
export function statedScope(
  declaration: NonNullable<Element["lfCommands"]> | CommandCapability,
): CommandCapability {
  if (isCommandScope(declaration)) return declaration;
  let capability = stated.get(declaration);
  if (!capability) {
    capability = capabilityOf(
      declaredScope(declaration.title, declaration.rows, declaration),
    );
    stated.set(declaration, capability);
  }
  return capability;
}

// `projector` is whatever the projecting owner keys its projection by; projecting again
// under the same key replaces that owner's scope and leaves every other owner's scope in place,
// and a null capability withdraws it.
export function projectCommandScope(
  control: Element,
  projector: object | symbol,
  capability: CommandCapability | null = null,
) {
  // Withdrawing from a control that carries no projection changes nothing.
  if (capability == null && !projectedScopes.has(control)) return;
  dirtyButtons.add(control);
  const projections = projectedScopes.get(control) ?? new Map();
  if (capability == null) {
    projections.delete(projector);
    if (!projections.size) {
      projectedScopes.delete(control);
      forgetScopedElement(control);
    }
  } else {
    projections.set(projector, capability.scope);
    projectedScopes.set(control, projections);
    wireButtons(declaredButtons(capability.scope));
    rememberScopedElement(control);
    stand(control);
  }
  // Its shortcuts are read at once, and the buttons it names are painted by the pass
  // running now or by the frame this asks for, so a projector outside the frame needs
  // none of its own.
  mark(control);
  reflectReported(control);
  if (!repaintPass()) repaint();
}

// Commands whose scope stands in one widget, in declaration order. Preserve the
// declaring scope beside each row: a control presentation may be hoisted elsewhere,
// while Decision ownership still belongs to the source that declared the command.
// This is the shared capability reading: the dispatcher, hints and reference use
// the same rows directly, while projections such as On Me select the role they need.
// A scope may sit on a nested control rather than the widget itself, so the walk goes
// down from `root` as it renders (`eachRendered`). It costs the widget's size, not the
// page's, and returns the scopes in the order they were declared.
function scopesWithin(root: Element, activeOnly: AtomRead | null) {
  const scopedIn: Element[] = [];
  if (root.isConnected)
    eachRendered(root, (node) => {
      if (elementScopes.has(node) || projectedScopes.has(node)) scopedIn.push(node);
    });
  const found: Declaration[] = [];
  const seen = new Set();
  const declared = scopedIn.sort(
    (a, b) => (scopeOrder.get(a) ?? Infinity) - (scopeOrder.get(b) ?? Infinity),
  );
  for (const scoped of declared) {
    for (const scope of scopesAt(scoped)) {
      if (scope.contextual) continue;
      if (activeOnly && scope.when && !scope.when(activeOnly)) continue;
      const identity = scopeIdentity(scope);
      if (seen.has(identity)) continue;
      seen.add(identity);
      found.push({ source: scoped, scope });
    }
  }
  return found;
}
export const commandDeclarationsWithin = (root: Element) => scopesWithin(root, null);
export function commandsWithin(get: AtomRead, root: Element) {
  return scopesWithin(root, get).flatMap(({ source, scope }) =>
    scope.rows.filter((row) => live(get, row)).map((row) => ({ source, scope, row })),
  );
}
// Every declaration on one element is painted as one native shortcut attribute. A local
// declaration and any number of projected ones can coexist, so none may erase another's
// bindings. Each scope's live rows are read and refused on their own; the attribute is
// their union, since two scopes on one control may name one press: an obligation's route names
// the intrinsic key of the command it routes to, which that command's own scope names. The
// union also holds every key that reaches the element as a control from where the user is
// now, which its preview draws as key chips (control-keys.js, `paintCoreControls`, which
// says so here with `projectControlShortcuts`, since it reads this module's readings).
let reaching: (element: Element) => string = () => "";
export function projectControlShortcuts(read: (element: Element) => string) {
  reaching = read;
}
// An element heard while it stands is read again (`reflect`), in the pass that asks, so
// it asks for no frame of its own; any other has its keys read once.
export function reflectElementShortcuts(element: Element) {
  if (reflections.get(element)?.stop) return reflectReported(element);
  try {
    keeps(
      element,
      "aria-keyshortcuts",
      elementShortcuts(readAtom, element).shortcuts || null,
    );
  } catch (error) {
    reportError(error);
  }
}
// The keys `element` declares and that reach it, read through `get`, leaving out each
// available scope whose live rows give one key two meanings, the first of which it names.
function elementShortcuts(get: AtomRead, element: Element) {
  let refused: Reading["refused"] = null;
  let ownValid = false;
  const own = elementScopes.get(element);
  const available = scopesAt(element).filter((scope) => {
    if (scope.when && !scope.when(get)) return false;
    try {
      validateRows(get, scope.rows, scope.title ?? "a scope");
    } catch (error) {
      refused ??= { scope, error };
      return false;
    }
    if (scope === own) ownValid = true;
    return true;
  });
  const nativeClaims = nativeClaimAt(element);
  const activation = nativeActivationAt(element);
  const ownsControl = available.some((scope) =>
    scope.rows.some(
      (row) =>
        word(get, row.control) === element ||
        commandRoutes(get, row).some(
          (route) => word(get, route.control ?? row.control) === element,
        ),
    ),
  );
  const shortcuts = [
    ...new Set([
      ...available.flatMap((scope) =>
        ariaShortcuts(
          scope.rows,
          get,
          scope.title ?? "a scope",
          (binding, entry, row) => {
            if (scope.contextual && (nativeClaims?.(binding) || activation?.(binding)))
              return false;
            const control = word(get, entry.route?.control ?? row.control);
            return !ownsControl || control == null || control === element;
          },
        )
          .split(" ")
          .filter(Boolean),
      ),
      ...reaching(element).split(" ").filter(Boolean),
    ]),
  ].join(" ");
  return { shortcuts, refused, ownValid };
}
// Ahead of the page's content, so an ambiguous declaration is refused under its own title
// rather than under whichever surface reads its rows first.
export function reflectFirstScopes() {
  try {
    takeChanges();
    for (const [element, scope] of unpainted) {
      unpainted.delete(element);
      reflectReported(scope.el);
    }
  } finally {
    reflectButtonsTracked();
  }
}
// Reflect after the page's content has projected all of its scopes in the current
// repaint frame. A focus move and a replacement can each ask for a paint, but the
// shortcut attribute should represent only the final current location in that frame.
// A scope refused here is reported, and the elements after it still paint.
//
// An element's reading reads its rows' liveness, and that reads two kinds of input.
// What a row's `when`, `ready` or `at`, or a cell, reads through the `get` it is given
// is followed: the reading is an atom, which the element's subscription hears while it
// stands, and an atom that moves something it read reads that element alone again, in
// the next frame. Where the user is counts as such an atom for a reading whose rows ask
// `focused(get)` (dom/focus.js), so a move reads again only those, not every element on
// the page. So a module's own state that a row reads is an atom: a plain variable is
// read once, and a change to it reaches the element only when something else marks it.
// What it reads outside `get` is read again only when something marks the element:
// `paintKeys()` marks every element, and an element saying `lf-commands` with its
// declaration standing marks itself. So a row reads what its widget drew through `get`
// too, as a view's row reads the control it names by selector (effect-widget.js,
// `drawnControls`). A change that moves nothing an element read leaves its reading as
// it is.
//
// A package's rows ask the browser where focus is, as a tree's `activeElement`, which
// no atom tracks. So each change in where the user is also marks the scoped elements
// around the node they left and around the one they reached (`markAroundMove`): the
// scopes on those paths, never the page's. The scopes around a node are also kept from
// when the user arrived on it, since a change that takes the node out of the page, as a
// drop does, takes the climb to them with it.
let keysDirty = true;
// Sources a mark owes a reading again (`mark`), and sources whose reading moved through
// `get` since the last pass, which a pass applies as it stands.
const dirtySources = new Set<ButtonSource>();
const movedSources = new Set<ButtonSource>();
function scopesAround(node: Node | null) {
  const found: Element[] = [];
  for (let at = node; at; at = renderedParent(at))
    if (isElement(at) && scopeRefFor.has(at)) found.push(at);
  return found;
}
let aroundArrival: WeakRef<Element>[] = [];
function markAroundMove(node: Element | null, _cause: unknown, left: Element | null) {
  const around = scopesAround(node);
  const marks = [
    ...aroundArrival.map((ref) => ref.deref()),
    ...scopesAround(left),
    ...around,
  ];
  aroundArrival = around.map((scoped) => new WeakRef(scoped));
  for (const scoped of marks) if (scoped) mark(scoped);
  if (marks.length) repaint();
}
onCurrentLocation(markAroundMove);
// Native buttons read the same predicates for their availability. A command may name a
// control outside the element declaring it, so which buttons it names comes from the
// element's reading, not from the buttons. Each button's availability is its own atom
// (`reflectButton`), which its subscription follows when its slice of a reading or an
// atom its predicates read moves, and which a mark reaching it reads again. Every
// button is read again on `paintKeys()`, as is each contribution's availability
// (features/contributions.js), whose readers run on every pass that paints keys.
const dirtyButtons = new Set<Element>();
const movedButtons = new Set<Element>();
let availabilityDirty = true;
function reflectAvailabilityReaders() {
  availabilityDirty = false;
  reflectCommandAvailability();
}
function reflectButtonsTracked() {
  takeChanges();
  if (!dirtyButtons.size && !movedButtons.size && !availabilityDirty) return;
  // Getter-named buttons may arrive after declaration. Claim their output fields before
  // availability readers project commands; otherwise their initial disabled paint is
  // mistaken for an input until the next frame. Readers may materialize more controls,
  // which the page's naming below then claims and presents.
  reflectReported(PAGE_SOURCE);
  for (const control of dirtyButtons)
    if (control instanceof HTMLButtonElement && commandsAt(readAtom, control).length)
      claimButton(control);
  // Contribution projections read command predicates, some over a widget's nodes, so
  // any pass reads them again: a scoped paint is as likely to have moved one as a
  // signal the reader tracks.
  // A reader or button that fails is reported, and every other one still paints.
  const failures = [];
  try {
    reflectAvailabilityReaders();
  } catch (error) {
    failures.push(error);
  }
  // Taken after the readers, whose projections mark the controls they move. A button
  // whose reading moved through `get` is painted as it stands; a marked one is read
  // again first.
  const dirty = [...dirtyButtons];
  const moved = [...movedButtons].filter((control) => !dirtyButtons.has(control));
  dirtyButtons.clear();
  movedButtons.clear();
  for (const [controls, readAgain] of [
    [dirty, true],
    [moved, false],
  ] as const)
    for (const control of controls) {
      if (
        !(control instanceof HTMLButtonElement) ||
        !commandsAt(readAtom, control).length
      ) {
        releaseButton(control);
        continue;
      }
      wireButton(control);
      try {
        reflectButton(control, readAgain);
      } catch (error) {
        failures.push(error);
      }
    }
  for (const failure of failures) reportError(failure);
}
// A source whose reading fails is reported, and every other one is still read.
function reflectReported(source: ButtonSource, readAgain = true) {
  try {
    reflect(source, readAgain);
  } catch (error) {
    reportError(error);
  }
}
// Each marked source, read again, and each whose reading moved through `get`, as it
// stands.
function reflectOwed() {
  for (const source of [...dirtySources]) reflectReported(source);
  for (const source of [...movedSources]) reflectReported(source, false);
}
// Whether a key pass is reading the register: a reading that moves during it is the
// pass's to apply, and one left after its turn asks for the next frame as the pass ends.
let keyPass = false;
export function reflectKeys() {
  const outer = keyPass;
  keyPass = true;
  try {
    takeChanges();
    reflectOwed();
    reflectButtonsTracked();
  } finally {
    keyPass = outer;
  }
  if (!keyPass && (movedSources.size || movedButtons.size)) repaint();
}
export const paintKeys = () => {
  keysDirty = true;
  availabilityDirty = true;
  repaint();
};
// Each element at or under `node` as it renders (`eachRenderedElement`), into a closed
// stage by its host (`stageOf`) too.
function eachRendered(node: Node, visit: (element: Element) => void) {
  if (isElement(node)) visit(node);
  eachRenderedElement(node, (child) => eachRendered(child, visit), stagedRoot);
}
const stagedRoot = (host: Element) => host.shadowRoot ?? stageOf(host);
// The element scopes covering a node, innermost first — the climb crosses a shadow
// boundary the way `closest` climbs inside one, so a widget staging its controls in a
// shadow tree declares them the same way. Generated margin controls own their visible
// position directly; they no longer borrow scopes from hidden source controls.
export function scopesFor(get: AtomRead, node: Element | null) {
  const contexts = [...contextScopeReaders]
    .map((read) => read(get, node))
    .filter((scope) => scope !== null);
  const found: Scope[] = [];
  const seen = new Set();
  const collect = (start: Element | null) => {
    for (let a = start; a; a = renderedParent(a)) {
      for (const scope of [...scopesAt(a), ...contexts.filter(({ el }) => el === a)]) {
        const identity = scopeIdentity(scope);
        if (seen.has(identity)) continue;
        found.push(scope.el ? scope : { ...scope, el: a });
        seen.add(identity);
      }
      if (a.hasAttribute("data-lf-thread-surface")) break;
    }
  };
  collect(node);
  return found;
}
// Whether the focused control has claimed Escape for itself. Asked of the control's own
// scopes and not of the stack, because both callers mean "this press already has an owner
// where the user is ": the sequence refuses to arm there, and focus entering one
// disarms it. Every panel and mode in the runtime carries a rung of some kind, so a
// question asked of the whole stack would answer yes almost everywhere and the sequence would
// never arm at all.
export const claimsEsc = (get: AtomRead, node: Element | null) =>
  scopesFor(get, node).some((scope) =>
    scope.rows.some((row) => bindings(get, row).includes("Escape") && live(get, row)),
  );
