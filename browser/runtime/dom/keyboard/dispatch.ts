/* The dispatcher: which scope answers a press, what it owes the platform, and the one
   unwind step Escape takes.

   Scopes nest by focus. `scopesFor` produces the active stack and element scopes are
   spliced where their elements stand. The dispatcher walks innermost first. A scope owns
   every ordinary binding it declares while the user is in that scope, whether or
   not the command is currently live. A live command runs and prevents the platform
   default; an unavailable command suppresses outer Leaf meanings but leaves any browser
   default intact. Escape instead continues to the next live semantic unwind. A `native`
   row runs and stops the scope walk but leaves that default intact. Undeclared keys
   continue outward through ancestor scopes to the page.

   Leaf must not block standard platform or browser shortcuts. A handler prevents a
   default only after a Leaf command owns the complete modified press; secondary clicks
   and the native context menu remain the browser's too.

   `claims` lists platform keys a scope consumes even when no registered row answers them.
   A text entry scope uses `takesLetters` and claims character keys plus the keys that
   edit that specific control: Enter, deletion, caret movement, Home/End, and page
   movement. The claim follows the base key through modifiers, so Shift+Arrow selection,
   Alt character composition, and Mod editing commands remain native. It does not blanket
   checkbox, Escape, or unrelated function keys merely because they are form-related.
   Radio and slider navigation has its own narrow claim at the focused control, so
   an arrow changes that control without also moving its containing widget. A widget
   whose ARIA pattern types ahead, such as a menu, a tree or a list of options, claims
   at the widget and at each item the letters and digits a name starts with, and
   leaves the item's other keys to the list's scope (`text-entry.js`). Native
   activation, such as Enter on a link or Space on a button, is the narrowest claim: it
   withholds its press from every outer row that would run something else and leaves
   the rows that only name the press (`nativeActivationAt`). An exact element scope
   stands before these native claims, so a wired text field keeps its own Escape or
   submit binding; the claims then stand before ancestor widget scopes.

   One box inside another scope states only what it does differently. The find box
   registers Enter on the exact input to enter the first search result. Its Escape uses
   the ordinary text-entry row to return to the panel, keeping the query. Exact input
   rows stand before the general text-entry claim, which stands before ancestor widgets.

   A surface that names a key beside a result asks whether pressing the key now would
   make that result. The answer is the press itself, resolved with no key behind it
   (`invocationNow`): `activeCommandBinding` reads it for a command's keys
   (control-keys.js, `commandKeysNow`), which the destination composition box's
   placeholder and a notice's press name, and `pressRuns` for each key an announcement
   names (control-keys.js, `saying`). Each box's `aria-label` remains its shortcut-free
   accessible name.

   Escape is an ordinary binding in each row and a semantic ordering in the dispatcher.
   It unwinds the state standing in front of the user rather than a history of how they
   reached it, so nothing here records a press. An active mode and the focused control's
   specific inner step stand first; then the surface holding focus with whatever stands
   inside it, and last the steps rooted outside that surface, in the register's order.
   The innermost live row owns exactly one unwind step. A query clear, box return, panel
   dismissal, decision release, and return to the page cannot cascade from one keypress.
   A scope does not need a private `keydown` listener or hand-written `preventDefault` to
   protect that contract.

   Auto popovers and modal dialogs are the platform's modes, as is a manual popover
   while focus is inside it, and the layer stack holds them in the order they opened
   (`nativeModes`). A manual popover the user is not in, such as a hover card, is no
   mode: the browser never closes it on Escape, so tiering under it would leave Escape
   nothing to take. The dispatcher tiers the scopes over that stack from the
   top down: each layer takes the scopes rooted inside it, the topmost layer also takes
   the focused element's scopes and explicitly inner modes, and a boundary follows each
   layer. A modal is a floor, so every scope below the newest one is dropped and the inert
   document cannot answer. A popover is nonmodal, so the scopes it did not take stay
   reachable for keys its boundary does not claim, while its Escape cannot fall through
   into the covered page. An inner Leaf row can therefore unwind a step in that layer,
   while an unhandled Escape reaches the browser and cannot fall through. The universal
   reference is the boundary's one route through to another layer.

   A popover hands focus back to whatever had it when the popover showed — not to its
   invoker, and not to `showPopover({source})`, which buys the anchor and the nesting of
   popovers and nothing about focus. So a key that opens a layer runs the press from
   the control itself rather than opening it from the page, and every door leaves the same
   way out. Where Leaf has to hand focus back itself, scope that to the door that needs it
   rather than to focus landing on the body: a light dismissal restores nothing on
   purpose, and a user who pressed away into the page is not asking to be moved to the
   control they pressed away from. Nor does a `source` spare its own press from light
   dismissal; only a declared invoker (`popovertarget`, `commandfor`) is spared, so a
   control whose second press puts its layer away declares itself the invoker.

   A declared native button owns its click and disabled/`aria-disabled` state; a
   keyboard route naming it as `control` (with no `run`/`runKey`) invokes its native
   click. Native inputs and links retain their platform activation. Arrival may focus or
   reveal a control before activation. Modality checks belong only to gesture guards
   before activation, such as refusing the mouseup that ends a text-selection drag. */
import {
  answers,
  bindings,
  characterBindingOf,
  commandRun,
  parsed,
  bindingEnabledFor,
  quickShortcutsAtom,
  declaredBindings,
  allBindings,
  titleOf,
  commandEntries,
  commandRoutes,
  commandReady,
  declaredCommandAvailable,
  scopeAvailable,
  routedCommand,
  referencedCommandEntry,
  word,
} from "./bindings.js";
import {
  ELEMENTS,
  pageScopes,
  stances,
  textEntryScopes,
  universalCommandReference,
} from "./register.js";
import { EVERYTHING, nativeActivationAt, nativeClaimAt } from "./text-entry.js";
import { takesLetters } from "../focus-targets.js";
import { focused, recoveredLabelFocus } from "../focus.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import { invoke, scopesAt, scopesFor, scopeIdentity, settleKeys } from "./scopes.js";
import { nativeModes } from "../layer-stack.js";
import {
  composedParentNode,
  renderedUnder,
  excludedByInert,
} from "../../lib/shadow-tree.js";
import type { Command, CommandEntry, CommandReference } from "./bindings.js";

type Scope = import("./bindings.js").Scope & {
  escapeBoundary?: boolean;
  activation?: ((binding: string) => boolean) | null;
};
// `binding` is the key that resolved the invocation, where one did. A press of that key
// passes it to `run` as the key the record names (scopes.js, `invoke`); the run keeps
// the binding its result takes, as a route's own does.
type Invocation = {
  id: string;
  row: Command;
  declaredRow: Command;
  entry: CommandEntry;
  binding: string | undefined;
  run: (key?: string) => unknown;
  native: boolean;
};
type Nearer = ReturnType<typeof shadow>;
type MatchedCommand = {
  row: Command;
  binding: string | undefined;
  entry: CommandEntry;
  // The element the row's scope stands on, or the scope where it stands on none.
  attachment: object;
};

// The two questions a scope answers: whether the page *has* it, and whether the user is
// in it. Spelled `!x || x()` in three places before, which is a rule written three
// times and named nowhere.
const pageHas = scopeAvailable;
type Rooted = { at?: Scope["at"]; root?: Scope["root"]; el?: Element };
// Each scope's root read once by one walk, since a root may be a thunk over the whole
// ladder (register.js, `RUNGS`).
type Roots = (scope: Rooted) => ReturnType<typeof scopeRoot>;
const rootsOf = (get: AtomRead): Roots => {
  const read = new Map<Rooted, ReturnType<typeof scopeRoot>>();
  return (scope) => {
    if (!read.has(scope)) read.set(scope, scopeRoot(get, scope));
    return read.get(scope) ?? null;
  };
};
export const userIn = (
  get: AtomRead,
  scope: Rooted,
  rootOf: Roots = (each) => scopeRoot(get, each),
) =>
  (!scope.at || scope.at(get)) &&
  // Native modality excludes everything below its layer floor. An explicitly inert
  // subtree can also stand inside that floor,
  // and none of its latent scopes may answer a key or advertise a live command.
  !excludedByInert(rootOf(scope));
// Where the user is first, and what the page has second: both are pure and the and is
// the same either way round, but `at` is a class check and a `when` may be the whole event
// log folded — so the walk asks the cheap question of every scope and the dear one only of
// the scopes containing the current location. That is the rule the dispatcher's row loop already
// keeps and the control scope's own comment already claims ("`at` is asked first and answers
// false wherever this could be in doubt, so a paint never reaches it"), and the scope walk
// was the one place it was not true. The sequence is what made it bite: its `when` reaches the
// decisions fold and then every link on the page, once per keydown, from the first keystroke of
// the first comment.
const currentLocation = (get: AtomRead, scope: Scope, rootOf?: Roots) =>
  userIn(get, scope, rootOf) && pageHas(get, scope);
/** The stance the user is in, innermost, with its way out, or null. */
export const innermostStance = (get: AtomRead) =>
  stances(get).find(({ scope }) => currentLocation(get, scope)) ?? null;
const nativeBoundary = (claims: (binding: string) => boolean): Scope => ({
  get rows() {
    const reference = universalCommandReference();
    return reference ? [reference] : [];
  },
  claims,
  escapeBoundary: true,
});
const MODAL_BOUNDARY = nativeBoundary(EVERYTHING);
const POPOVER_BOUNDARY = nativeBoundary((binding: string) => binding === "Escape");
const scopeRoot = (get: AtomRead, scope: { root?: Scope["root"]; el?: Element }) =>
  word(get, scope.root ?? scope.el ?? document);
const innerEscape = (scope: Scope, active: Element | null) =>
  scope.escape === "inner" || scope.el === active;
// Every scope the user is in, innermost first. The whole list: what a nearer
// scope takes out of reach is the walk's own business, and both walkers say it the same
// way — a binding some nearer row has already named, or one a nearer scope claims. Cutting
// the list here instead was the same statement made where only one of the two shadowings
// could be seen.
//
// How far a node sits above the user, or -1 where it is not above them at all. The
// document is above every user, at the top of the walk.
const above = (node: Node | null | undefined, active: Element | null) => {
  let depth = 0;
  let up: Node | null = active;
  for (; up; up = composedParentNode(up)) {
    if (up === node) return depth;
    depth += 1;
  }
  return -1;
};
// Containment before kind, the same rule the ladder reads over its own steps. The
// register's order says which of two steps is the inner one; it cannot say which of them
// the user is inside, and a composer left open out on the page is older than the panel
// they are reading a thread in however the register ranks the two. So the surface holding
// focus answers first, with every step rooted inside it, innermost root first — the reply
// box in a margin card is inside the card, so leaving the box comes before dismissing it
// — and the steps rooted outside that surface keep the register's order behind them.
//
// One reading of each root, because a root may be a thunk over the whole ladder.
const escapeOrder = (scopes: Scope[], active: Element | null, rootOf: Roots) => {
  const boundaryAt = scopes.findIndex((scope) => scope.escapeBoundary);
  const end = boundaryAt < 0 ? scopes.length : boundaryAt;
  const layer = scopes.slice(0, end);
  const inner = layer.filter((scope) => innerEscape(scope, active));
  const outer = layer
    .filter((scope) => !inner.includes(scope))
    .map((scope) => {
      const root = rootOf(scope);
      return { scope, root, depth: above(root, active) };
    });
  // Keep each root with the scope whose thunk produced it.
  let surface: Node | null = null;
  for (const { root, depth } of outer) {
    if (depth < 1 || root === document) continue;
    if (!surface || renderedUnder(root, surface)) surface = root;
  }
  const within = surface
    ? outer.filter(({ root }) => renderedUnder(root, surface))
    : [];
  within.sort((a, b) => a.depth - b.depth);
  const rest = outer.filter((scope) => !within.includes(scope));
  return [
    ...inner,
    ...within.map(({ scope }) => scope),
    ...rest.map(({ scope }) => scope),
    ...scopes.slice(end),
  ];
};

// The scopes the user is in, innermost first: as `STACK` places them for a press
// (`press`, evaluated lazily so keys matched before outer scopes like `RUNGS` never read
// them), and ordered for Escape's unwind (`escape`, ordered when first asked).
// Assembled where it is read, since the walk reads the document around where the user
// is, the native layers standing and the claims of the focused control, which no atom
// holds; each scope's `at` and `when` are read through `get` from their answers
// (bindings.js, `holds`), so a reading made through an atom's `get` follows them.
type Stacks = { press: Iterable<Scope>; escape: () => Scope[] };
function stacks(get: AtomRead): Stacks {
  const active = focused(get);
  const rootOf = rootsOf(get);
  const elementStack = scopesFor(get, active);
  const typing = takesLetters(active);
  const TYPING = textEntryScopes();
  const nativeClaims = nativeClaimAt(active);
  const activation = nativeActivationAt(active);
  const controlScope =
    (nativeClaims || activation) && !typing
      ? {
          root: active,
          rows: [],
          claims: nativeClaims,
          activation,
        }
      : null;
  const expanded = pageScopes(get).flatMap((scope) => {
    if (scope === ELEMENTS) {
      if (!typing && !controlScope) return elementStack;
      const own = elementStack.filter(
        ({ el, contextual }) => el === active && !contextual,
      );
      const ancestors = elementStack.filter(
        ({ el, contextual }) => el !== active || contextual,
      );
      return [
        ...own,
        ...(typing ? TYPING : controlScope ? [controlScope] : []),
        ...ancestors,
      ];
    }
    if (typing && TYPING.includes(scope)) return [];
    return scope;
  });
  // One tier per layer the browser holds, newest first. Everything below the newest modal
  // is inert, so those layers are the only ones a scope can still be active in.
  const layers = nativeModes(get);
  const modal = layers.findLast((layer) => layer.kind === "modal");
  const visible = modal ? layers.slice(layers.indexOf(modal)) : layers;
  // The newest native modal is the one boundary the browser makes inert behind it.
  const floor = modal?.root ?? null;
  const aboveFloor = (scope: Scope) => !floor || renderedUnder(rootOf(scope), floor);
  const top = visible.at(-1) ?? null;
  // The topmost layer also holds the focused control and explicitly inner modes: they
  // stand above the browser's light-dismiss boundary whatever their own root is.
  const foreground = (scope: Scope) =>
    elementStack.includes(scope) ||
    rootOf(scope) === active ||
    innerEscape(scope, active);
  const parts: Scope[] = [];
  let pool = expanded;
  const take = (keep: (scope: Scope) => boolean) => {
    const rest: Scope[] = [];
    for (const scope of pool) (keep(scope) ? parts : rest).push(scope);
    pool = rest;
  };
  for (const layer of visible.toReversed()) {
    take(
      (scope) =>
        renderedUnder(rootOf(scope), layer.root) ||
        (layer === top && foreground(scope) && aboveFloor(scope)),
    );
    parts.push(layer.kind === "modal" ? MODAL_BOUNDARY : POPOVER_BOUNDARY);
  }
  if (!modal) parts.push(...pool);
  const kept: Scope[] = [];
  let next = 0;
  const pull = () => {
    while (next < parts.length) {
      const scope = parts[next++]!;
      if (currentLocation(get, scope, rootOf)) {
        kept.push(scope);
        return scope;
      }
    }
    return null;
  };
  const press: Iterable<Scope> = {
    *[Symbol.iterator]() {
      for (let i = 0; ; i++) {
        if (i < kept.length) yield kept[i]!;
        else {
          const scope = pull();
          if (!scope) return;
          yield scope;
        }
      }
    },
  };
  let escape: Scope[] | null = null;
  return {
    press,
    escape: () => (escape ??= escapeOrder([...press], active, rootOf)),
  };
}
const stackFor = (all: Stacks, binding: string | null): Iterable<Scope> =>
  binding === "Escape" ? all.escape() : all.press;
/** The scopes a press of `binding` walks from where the user is, innermost first. */
export const stack = (get: AtomRead, binding: string | null = null): Scope[] => [
  ...stackFor(stacks(get), binding),
];
// The ownership of every scope nearer the user than this one, accumulated as either
// walk steps outward. An element scope owns both its broad native claims and every exact
// binding for which it implements a Leaf invocation: a `run`, a routed command, or a
// `control` it or one of its routes names, which Leaf presses with `click()`.
// Presentation-only rows have neither a `run` nor a control: they name a native press or
// reword an outer core handler, so they do not shadow that handler. Add ownership after examining the scope itself: declarations in one scope may
// be mutually exclusive, while every implemented ordinary binding keeps the same outer
// meaning from appearing or firing when its local command is temporarily unavailable.
// Escape is the semantic unwind, so a dead declaration cannot reserve it and strand the
// next live return. Static page scopes are ordered contributors at one outer level rather
// than DOM ancestors, so their rows retain the existing live-command resolution instead
// of shadowing siblings.
//
// Native activation at the focused control is narrower. It takes its press from every
// row beyond the control that would run something else, whether its own `run`, a routed
// command, or a click on another `control`, and leaves the rows that only name the press.
// A scope rooted at the focused control speaks for that control, as its exact element
// scope does: a disclosure's toggle or a thread title's reply keeps its press. A page
// scope rooted at focus that stands over a whole surface, as the thread scope does,
// therefore keeps its Enter and Space rows dead anywhere but on its own subject. A
// contextual alias follows native activation as it follows native editing. So `takes`
// asks about the row and its scope where it has them, and an ancestor's implemented
// binding that activation took owns nothing further out: a link's Follow still names the
// press under a container's Enter.
const ownsLeafInvocation = (get: AtomRead, row: Command) =>
  Boolean(row.run || row.runKey) ||
  [row, ...commandRoutes(get, row)].some(
    (part) => part.control != null || Boolean(part.run),
  ) ||
  commandRoutes(get, row).some((route) => routedCommand(route));
const runsElsewhere = (
  get: AtomRead,
  row: Command,
  scope: Scope,
  control: Element | Document | null,
) => {
  if (!scope.contextual && scopeRoot(get, scope) === control) return false;
  const controls = [row, ...commandRoutes(get, row)].map((part) =>
    word(get, part.control),
  );
  if (controls.some((each) => each === control)) return false;
  return ownsLeafInvocation(get, row) || controls.some((each) => each != null);
};
const shadow = (get: AtomRead, quick: boolean = get(quickShortcutsAtom)) => {
  const claims: ((binding: string, get: AtomRead) => boolean)[] = [];
  let activation: {
    claims: (binding: string) => boolean;
    control: Element | Document | null;
  } | null = null;
  return {
    takes: (
      ...request: [binding: string] | [binding: string, row: Command, scope: Scope]
    ) => {
      const binding = request[0];
      return (
        claims.some((claim) => claim(binding, get)) ||
        (request.length === 3 &&
          activation !== null &&
          activation.claims(binding) &&
          runsElsewhere(get, request[1], request[2], activation.control))
      );
    },
    past: (scope: Scope) => {
      if (scope.claims) claims.push(scope.claims);
      if (scope.activation)
        activation = { claims: scope.activation, control: scopeRoot(get, scope) };
      const owned = scope.el
        ? scope.rows
            .filter((row) => ownsLeafInvocation(get, row))
            .flatMap((row) =>
              declaredBindings(get, row).filter((binding) =>
                bindingEnabledFor(binding, quick),
              ),
            )
            .filter((binding) => binding !== "Escape" && !activation?.claims(binding))
        : [];
      if (owned.length) claims.push((binding) => owned.includes(binding));
    },
  };
};

// A contextual route points back to one command declaration rather than copying its
// callback. Resolve that reference at invocation time so replacement, disconnection,
// scope liveness, row liveness, and dynamic routes have the same meaning as they do for
// an intrinsic key press. The source scope need not be where focus stands: that is the
// point of an ancestor projection such as an obligation.
// An invocation whose run says it ran (`invoke`), the press coming from where the user
// stands as it runs.
const invocation = (fields: Omit<Invocation, "run">, run: () => unknown) => {
  const made: Invocation = {
    ...fields,
    run: (key) => invoke(made, run, { key }),
  };
  return made;
};

function referencedInvocation(
  get: AtomRead,
  reference: CommandReference | null,
  binding: string | undefined,
  declaredRow: Command,
): Invocation | null {
  if (!reference) return null;
  const current = referencedCommandEntry(get, reference);
  if (!current || !scopesAt(reference.source).includes(reference.scope)) return null;
  const control = word(get, current.route?.control ?? reference.row.control);
  const run = commandRun(reference.row, reference.binding, control, current.route);
  return run
    ? invocation(
        {
          id: reference.id,
          row: reference.row,
          declaredRow,
          entry: current,
          binding,
          native: false,
        },
        run,
      )
    : null;
}

// The invocation of `current`, an entry `commandEntries` reads for `row` and `binding`
// now, which it reads only where that entry is available, so the row is live.
function entryInvocation(
  get: AtomRead,
  row: Command,
  binding: string | undefined,
  current: CommandEntry,
  recovered: Element | null = null,
): Invocation | null {
  const reference = routedCommand(current.route);
  if (reference) return referencedInvocation(get, reference, binding, row);
  const nativeControl = recovered ?? word(get, current.route?.control ?? row.control);
  const run = commandRun(
    row,
    current.route?.binding ?? binding,
    nativeControl,
    current.route,
  );
  return run
    ? invocation(
        {
          id: current.id,
          row,
          declaredRow: row,
          entry: current,
          binding,
          native: Boolean(row.native),
        },
        run,
      )
    : null;
}
function invocationFor(
  get: AtomRead,
  row: Command,
  binding: string | undefined,
  command: Pick<CommandEntry, "id">,
): Invocation | null {
  const current = commandEntries(get, row, binding === undefined ? [] : [binding]).find(
    ({ id }) => id === command.id,
  );
  return current ? entryInvocation(get, row, binding, current) : null;
}

function invokeCommand(command: MatchedCommand) {
  const found = invocationFor(readAtom, command.row, command.binding, command.entry);
  if (!found) return false;
  found.run();
  return true;
}

// Reference invocation names a command directly, so another row on the same key does not
// hide it; a nearer claim still does. Resolve Escape claims once through its semantic
// scope order, then let every row in the outer walk read the same result.
function unclaimedScopes(get: AtomRead, scopes: readonly Scope[], binding: string) {
  const unclaimed = new Set<object>();
  const nearer = shadow(get);
  for (const scope of scopes) {
    if (!nearer.takes(binding)) unclaimed.add(scopeIdentity(scope));
    nearer.past(scope);
  }
  return unclaimed;
}

// ---------- the dispatcher ----------
// One resolver decides the invocation, a command still waiting for its input, or
// an ordinary declined key. Every surface reading and real dispatch share the same
// scope, claim, contribution, and native-control check. A press reads with `readAtom`,
// so it asks each predicate it reaches as the key goes down (bindings.js, `holds`).
const INPUT_PENDING = Symbol("command input pending");
function resolveKey(
  get: AtomRead,
  ev: KeyboardEvent,
  all: Stacks = stacks(get),
): Invocation | typeof INPUT_PENDING | null {
  const recovered = recoveredLabelFocus(ev);
  const nearer = shadow(get);
  for (const scope of stackFor(all, answers("Escape", ev) ? "Escape" : null)) {
    let matched = null;
    let pending = false;
    for (const row of scope.rows) {
      // Match the key before reading availability: its predicate may fold the whole
      // event log. A sibling route cannot make this contribution ready or live.
      const binding = bindings(get, row).find((b) => answers(b, ev));
      if (!binding || nearer.takes(binding, row, scope)) continue;
      const entries = commandEntries(get, row, [binding], {
        includeUnavailable: true,
      });
      pending ||= entries.some(({ route }) => !commandReady(get, row, route));
      const entry = commandEntries(get, row, [binding])[0];
      const invocation = entry && entryInvocation(get, row, binding, entry, recovered);
      if (!invocation) continue;
      if (matched)
        throw new Error(
          `leaf: ${scope.title ?? "a scope"} has two live meanings for ${binding}: ` +
            `${titleOf(get, matched.row)}; ${titleOf(get, row)}`,
        );
      matched = invocation;
    }
    if (matched) return matched;
    if (pending) return INPUT_PENDING;
    nearer.past(scope);
  }
  return null;
}
// What a press of `binding` would do now, resolved as the press itself would be with no
// key behind it, or null: the one reading of whether a key works where the user is.
// Escape's is what the platform's close request runs (close-requests.js).
const matchNow = (
  get: AtomRead,
  binding: string,
  all: Stacks = stacks(get),
): Invocation | typeof INPUT_PENDING | null => {
  const { key, mods } = parsed(binding);
  return resolveKey(
    get,
    new window.KeyboardEvent("keydown", {
      key,
      shiftKey: mods.includes("Shift"),
      metaKey: mods.includes("Mod"),
      altKey: mods.includes("Alt"),
    }),
    all,
  );
};
const invocationNow = (
  get: AtomRead,
  binding: string,
  all: Stacks = stacks(get),
): Invocation | null => {
  const matched = matchNow(get, binding, all);
  return matched && matched !== INPUT_PENDING ? matched : null;
};
/** The step Escape would take now, or null: what a surface that names Escape's step
 * reads, as the floating panel's Close says `esc` only while Escape takes the stance
 * off. */
export const escapeInvocation = (get: AtomRead) => invocationNow(get, "Escape");
/** The declared row that Escape would run now, `"pending"` while an inner Escape scope
 *  is waiting on unread input (so nothing behind it runs), or `null` when nothing takes
 *  Escape. */
export const escapeOutcome = (get: AtomRead): Command | "pending" | null => {
  const matched = matchNow(get, "Escape");
  if (matched === INPUT_PENDING) return "pending";
  return matched?.declaredRow ?? null;
};
/** Whether Escape takes a step now, which the platform's close request asks in each
 * frame (close-requests.js). */
export const escapeTakesAStep = (get: AtomRead) => Boolean(escapeInvocation(get));
/** Whether pressing `binding` now would run `row`: what an announcement asks of each key
 * it names (control-keys.js, `saying`). */
export const pressRuns = (get: AtomRead, binding: string, row: Command) =>
  invocationNow(get, binding)?.row === row;
export function answerCloseRequest() {
  settleKeys();
  invocationNow(readAtom, "Escape")?.run();
}

// Scoping is the DOM's, but the resolver's stack, rather than listener order, says
// which command wins. The controller leaves composing input to the IME. It reads a key
// once ahead of the page's document and window listeners, for every row but one that
// `waits`, and once after them with `waiting`, for that row alone (panel/page-keys/controller.js).
// The stack answers with the same row both times, so the read that is not the row's own
// runs nothing, and no row further out takes its place.
export function dispatchKey(ev: KeyboardEvent, waiting: boolean = false) {
  settleKeys();
  const all = stacks(readAtom);
  const matched = resolveKey(readAtom, ev, all);
  if (matched === INPUT_PENDING) return false;
  if (!matched) {
    if (waiting || !readAtom(quickShortcutsAtom)) return false;
    const binding = characterBindingOf(ev);
    if (!binding) return false;
    const nearer = shadow(readAtom);
    for (const scope of all.press) {
      if (
        !nearer.takes(binding) &&
        scope.onMiss &&
        (!scope.claims || scope.claims(binding, readAtom))
      ) {
        if (!ev.repeat) scope.onMiss(binding);
        ev.preventDefault();
        return true;
      }
      nearer.past(scope);
    }
    return false;
  }
  if (Boolean(word(readAtom, matched.row.waits)) !== waiting) return false;
  // Repeats are consumed even for a command that runs once. A native row performs
  // its own half before leaving the browser's half of the same press intact.
  if (!matched.native) ev.preventDefault();
  if (ev.repeat && !matched.row.repeat) return true;
  matched.run(matched.binding);
  return true;
}

// An action chosen from the reference has no keydown to match, but it still belongs to
// exactly one live scope. Resolve it through the same innermost-first stack and the same
// shadowing as a key press.
// A deliberately disabled shortcut leaves its command unbound and executable;
// nearer key claims still constrain every shortcut that remains enabled.
const reachableBindings = (
  get: AtomRead,
  row: Command,
  scope: Scope,
  nearer: Nearer,
  unclaimedEscape: Set<object>,
  commands: boolean,
  quick: boolean = get(quickShortcutsAtom),
) =>
  (commands ? declaredBindings(get, row) : bindings(get, row)).filter((binding) =>
    commands && !bindingEnabledFor(binding, quick)
      ? true
      : binding === "Escape"
        ? unclaimedEscape.has(scopeIdentity(scope))
        : !nearer.takes(binding, row, scope),
  );
// The command the reference runs for `id` (`executeCommand`).
function commandFor(get: AtomRead, id: string): MatchedCommand | null {
  const all = stacks(get);
  const unclaimedEscape = unclaimedScopes(get, all.escape(), "Escape");
  const nearer = shadow(get);
  for (const scope of all.press) {
    for (const row of scope.rows) {
      const reachable = reachableBindings(
        get,
        row,
        scope,
        nearer,
        unclaimedEscape,
        true,
      );
      const entry = commandEntries(get, row, reachable).find(
        (command) =>
          command.id === id && invocationFor(get, row, command.binding, command),
      );
      if (entry && (entry.binding != null || allBindings(get, row).length === 0))
        return {
          row,
          binding: entry.binding,
          entry,
          attachment: attachmentOf(get, scope),
        };
    }
    nearer.past(scope);
  }
  return null;
}
const attachmentOf = (get: AtomRead, scope: Scope): object =>
  scopeRoot(get, scope) ?? scopeIdentity(scope);
// Which key of a capability a press would make now from where the user is, or null:
// a binding of a row in the user's scopes that declares one of `ids`, pressed as
// `pressRuns` presses it. Asked by command id rather than by row, so the asking surface
// holds no reference into another scope's declaration.
export function activeCommandBinding(get: AtomRead, ids: Iterable<string>) {
  const wanted = new Set(ids);
  const all = stacks(get);
  for (const scope of all.press)
    for (const row of scope.rows)
      for (const binding of bindings(get, row))
        if (
          commandEntries(get, row, [binding], { includeUnavailable: true }).some(
            ({ id }) => wanted.has(id),
          ) &&
          invocationNow(get, binding, all)?.row === row
        )
          return binding;
  return null;
}
// Snapshot executable bindings by row while focus is still on the page, each with the
// command entries it runs, so a reader asks no row's predicates again. A widget's
// intrinsic key and an obligation alias can share a command id while only one is shadowed.
// The reference is a modal scope and shadows the page once it opens, so callers take
// this snapshot before opening it. A row is asked whether it is available only for the
// bindings that reach it, so a row whose keys a nearer scope takes, as a field takes
// letters, reads none of its predicates.
export function availableCommandRoutes(
  get: AtomRead,
  {
    commands = false,
    quick = get(quickShortcutsAtom),
  }: { commands?: boolean; quick?: boolean } = {},
) {
  const routes = new Map<Command, Map<string | undefined, CommandEntry[]>>();
  const all = stacks(get);
  const unclaimedEscape = unclaimedScopes(get, all.escape(), "Escape");
  const nearer = shadow(get, quick);
  // Physical Escape runs only the winning row in escape order (`invocationNow`),
  // never an outer scope's live Escape behind it. Command-reference enumeration
  // (`commands: true`) keeps every live Escape command executable by id.
  let escapeWinner: Invocation | null | undefined;
  const winsEscape = (row: Command) => {
    if (escapeWinner === undefined) escapeWinner = invocationNow(get, "Escape", all);
    return escapeWinner?.declaredRow === row;
  };
  for (const scope of all.press) {
    for (const row of scope.rows) {
      const reachable = allBindings(get, row).length
        ? reachableBindings(get, row, scope, nearer, unclaimedEscape, commands, quick)
        : [undefined];
      for (const binding of reachable) {
        if (!commands && binding === "Escape" && !winsEscape(row)) continue;
        for (const entry of commandEntries(
          get,
          row,
          binding === undefined ? [] : [binding],
        )) {
          if (!entryInvocation(get, row, binding, entry)) continue;
          const reached =
            routes.get(row) ?? new Map<string | undefined, CommandEntry[]>();
          reached.set(binding, [...(reached.get(binding) ?? []), entry]);
          routes.set(row, reached);
        }
      }
    }
    nearer.past(scope);
  }
  return routes;
}
// A control standing in for a press (panel/page-keys/touch-controls.js) makes that press itself: the
// binding names which of a routed row's results it is, and a nearer claim on the key is
// about the key, not the command.
export function invokePress({
  id,
  row,
  binding,
}: {
  id: string;
  row: Command;
  binding?: string | undefined;
}) {
  settleKeys();
  const found = invocationFor(readAtom, row, binding, { id });
  if (!found) return false;
  found.run();
  return true;
}
// A control standing in for a page command's key, as the floating panel's field-end
// presses do (panel/field-controller.ts, `pressReading`): the command's row by its id or by one
// of its routes', made as a press of that route's key, so it acts wherever the caret
// stands, as a menu row or a touch control does, where the key would be a letter typed.
export function pressCommand(id: string) {
  for (const scope of pageScopes())
    if (typeof scope !== "symbol")
      for (const row of scope.rows) {
        const route = commandRoutes(readAtom, row).find((route) => route.id === id);
        if (route || row.id === id)
          return invokePress({
            id,
            row,
            binding: route?.binding ?? bindings(readAtom, row)[0],
          });
      }
  return false;
}
/** Run the command `id` names from where the user stands, as its key would. With
 *  `attachment`, only where `id` still reaches a declaration attached there (`pressReading`),
 *  so a command picked from a list read earlier runs on the place it was listed for, or
 *  not at all. */
export function executeCommand(id: string, attachment?: object) {
  settleKeys();
  const command = commandFor(readAtom, id);
  if (!command || (attachment !== undefined && command.attachment !== attachment))
    return false;
  return invokeCommand(command);
}

/** What each press does from where the user stands, read through `get` in one walk of
 *  the scopes, which the command reference lists. `scopes` holds each scope the user
 *  stands in, innermost first, and for each of its rows what a press of one of its keys
 *  does (`lands`), as `dispatchKey` resolves it, Escape in its own order: it runs that
 *  row (the invocation), runs another row or none at all (null), or meets no Leaf
 *  command and no nearer scope's claim, so the browser does what the row says
 *  (`"unclaimed"`). `byId` holds, for each command id, the declaration `executeCommand`
 *  runs for it here, with the place that declaration is attached to (`attachment`: the
 *  element its scope stands on, or the scope where it stands on none), which a pick
 *  hands back to run on that place alone. `doors` holds the presses that reach a
 *  command no key of its own reaches here, through a door whose key does, and
 *  `presses` each key's press by the id of the command it runs. */
export function pressReading(get: AtomRead) {
  const all = stacks(get);
  const unclaimedEscape = unclaimedScopes(get, all.escape(), "Escape");
  const nearer = shadow(get);
  const quick = get(quickShortcutsAtom);
  // Each key's press: the invocation it runs, or null where a scope it reaches leaves it
  // pending, so nothing runs; a key absent here reaches no Leaf command, and the browser
  // has it. Escape walks its own order.
  const winners = new Map<string, Invocation | null>();
  const escape = matchNow(get, "Escape", all);
  if (escape) winners.set("Escape", escape === INPUT_PENDING ? null : escape);
  const byId = new Map<string, { row: Command; attachment: object }>();
  const scopes: {
    scope: Scope;
    rows: {
      row: Command;
      lands: (binding: string) => Invocation | "unclaimed" | null;
    }[];
  }[] = [];
  for (const scope of all.press) {
    const attachment = attachmentOf(get, scope);
    // A key this scope leaves pending, waiting for its input, stops the press here.
    const pending = new Set<string>();
    const rows = scope.rows.map((row) => {
      const declared = allBindings(get, row);
      const pressed = bindings(get, row);
      const reachable = reachableBindings(
        get,
        row,
        scope,
        nearer,
        unclaimedEscape,
        true,
        quick,
      );
      for (const entry of commandEntries(get, row, reachable))
        if (
          !byId.has(entry.id) &&
          (entry.binding != null || declared.length === 0) &&
          entryInvocation(get, row, entry.binding, entry)
        )
          byId.set(entry.id, { row, attachment });
      // The keys of this row a nearer scope claims, or, for Escape, takes first.
      const taken = new Set(
        pressed.filter((binding) =>
          binding === "Escape"
            ? !unclaimedEscape.has(scopeIdentity(scope))
            : nearer.takes(binding, row, scope),
        ),
      );
      for (const binding of pressed) {
        if (binding === "Escape" || winners.has(binding) || taken.has(binding))
          continue;
        const [entry] = commandEntries(get, row, [binding]);
        const invocation = entry && entryInvocation(get, row, binding, entry);
        if (invocation) winners.set(binding, invocation);
        else if (
          commandEntries(get, row, [binding], { includeUnavailable: true }).some(
            ({ route }) => !commandReady(get, row, route),
          )
        )
          pending.add(binding);
      }
      // A key of the row's own whose command stands unavailable here does nothing.
      const lands = (binding: string) => {
        const won = winners.get(binding);
        if (won) return won.declaredRow === row ? won : null;
        if (won === null || taken.has(binding)) return null;
        return commandEntries(get, row, [binding]).length
          ? ("unclaimed" as const)
          : null;
      };
      return { row, lands };
    });
    for (const binding of pending)
      if (!winners.has(binding)) winners.set(binding, null);
    scopes.push({ scope, rows });
    nearer.past(scope);
  }
  // The presses that reach a command behind a door from here: a page command that opens
  // a scope (`opens`), such as Go-to's `g`, whose own key runs it here, then the
  // command's key in the scope it opens, and so on through a door in there, as `g V l`
  // reaches Versions' Open latest. A scope already standing is reached by its own keys.
  const doors = new Map<string, string[]>();
  const open = (door: Command, steps: string[]) => {
    const opened = door.opens?.();
    if (!opened || opened.at?.(get)) return;
    for (const row of opened.rows) {
      const [binding] = bindings(get, row);
      if (binding === undefined || doors.has(row.id)) continue;
      if (!declaredCommandAvailable(get, row)) continue;
      doors.set(row.id, [...steps, binding]);
      open(row, [...steps, binding]);
    }
  };
  // Each key whose press runs a command, by the command's id.
  const presses = new Map<string, { binding: string; runs: Invocation }[]>();
  for (const [binding, runs] of winners) {
    if (!runs) continue;
    open(runs.declaredRow, [binding]);
    const group = presses.get(runs.id);
    if (group) group.push({ binding, runs });
    else presses.set(runs.id, [{ binding, runs }]);
  }
  return { scopes, byId, doors, presses };
}
