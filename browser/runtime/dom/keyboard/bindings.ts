/* One reading of every binding and row in the register: how a binding is spelled and
   parsed, what a row's fields mean, and the checks a declaration passes on its way in.

   Binding spelling is canonical: modifiers are ordered `Mod`, `Alt`, `Shift`, and
   single-letter keys are lowercase. A produced punctuation glyph carries no Shift prefix
   because the keyboard layout owns that modifier. Validate that form when a scope enters
   the register and compare canonical identities when checking ownership; modifier order
   and letter case do not make distinct presses in the dispatcher.

   A row has these meanings:
   - `ready` says when the command's input has arrived, overriding its scope's
     reading. Commands otherwise use the shown document immediately. Saved-reading
     consumers declare their input; Decision commands always await saved state.
     A false reading keeps a startup key queued; `when` describes ordinary availability.

   - `id` is its stable dotted identity. Words and keys may change without changing the
     route the command reference and the other projections use.
   - `keys` is a binding or computed list of bindings: "a", "Escape", "Mod+Enter",
     "Shift+a", "d"; a function where the set is the page's (an option group's 1–N).
   - `routes` are optional stable subcommands when those bindings mean different things.
     The command reference presents each route separately. A
     route may override `title`, `description` and `label` for the case where a nearer scope shadows only
     its sibling binding. A route without a description of its own lists under the
     row's, so a row's description repeats under every route.
   - `title` is the command's required concise name, or a function when state changes
     it. The obligation, menu rows, reference, and announcements read these same words.
   - `description` is the row's tooltip in the reference, its meta line when the row
     is selected, and a line under its title on a touch screen and on an On Me card that
     answers a Decision command. Most rows need none. Write one only for something the title and
     section heading leave out and a short title can't hold, such as "Keeps what is
     typed" or the action Undo would take back. If the missing words fit in the title,
     put them there ("discard" rather than "stop editing").
   - `label` overrides the compact keycap, independently of the action name. A keyless
     command remains named by its title in the reference.
   - `contextKeys` are explicit aliases that work inside the widget and may be forwarded
     to its question and visible representatives. They always follow native editing,
     including on an exact editor scope. A route declares its own aliases when one row
     owns several results. No caller allocates or renumbers another widget's bindings.
   - `control` is the visible element activating the command (gating availability when
     disconnected or disabled, and delegating clicks). `target` is a visible element the
     command acts on or enters without gating availability when absent or claiming click
     activation (such as `comment.create`'s current reply box); a row or route declares
     at most one of `control` and `target`, and `target` requires `run` or `runKey`.
     `decision: true` marks a
     command that starts, advances, answers, or revises an obligation; the role does not assign
     bindings. `recommended: true` marks the answer the page advises, so a surface that
     answers the obligation away from its widget, as On Me does, can say so, and
     `commits: true` the press that commits the answer the user has composed, such as a
     group's Done, which wears the commit face there as on its widget. `bindingBadge` independently requests an inline hint: an Element lends
     the widget's seat, null requests a corner badge, absence or a cell returning
     undefined requests none. A route
     inherits its row's seat only when its own field is undefined.
   - `when` says whether the capability exists. An owned native button derives its
     disabled state from this reading; a route may declare its own `when` for a sibling
     control. Associated controls retain platform and ARIA constraints; owned buttons
     retain their fieldset constraint and expose availability as ARIA output. When a destination surface is available
     independently of its members, its row stays live and opens the surface even when the
     collection is empty. Member-dependent rows use the collection as their capability.
   - `at`, expressed by the current `userIn` predicate, says whether this press can act
     at the user's current position.
   - `run` performs one result. A run-less row names a press it does not make: the
     platform's own on a link, or one another scope's row already runs.
   - `lands(from)` says where the user stands once the register has run the row for a
     key, a reference pick or a click on its `control` (a margin entry's activation
     keeps its own focus handling): `from` is the element the press came from (where
     the user was for a key or a pick, the button for a click), and an element it
     returns is put under the user as a move (`focusDestination(to, "move")`); null leaves them where
     they are. It is called synchronously after the run, so it reads the state the
     run left. A row that carries the user somewhere declares it rather than moving
     focus in its own `run`.
   - `keep` is the step a close request, such as Android's back gesture, takes in
     place of `run`, on a row whose `run` throws away words the user wrote and hasn't
     sent, such as an editor's Discard: it closes the same way without losing them,
     saving them or keeping them where reopening finds them (close-requests.js).
   - `touch` is the words of the menu row that stands in for a page command's press
     under a finger, or a function when state chooses them, and `false` where a finger
     reaches the result directly (dom/keyboard/AGENTS.md, "Touch routes"). Every page
     command answers it, and so, with `false`, does every page-scope row with a `run`
     that is not its stance's `exit`: a scope row takes no words. `touchValue` is a
     terse reading that row shows at its end, past words the row may cut, such as how
     long ago the gesture Undo would take back was made; the row's hover reads words it
     cuts whole (annotations/preview.js), and never its description.
   - `travels: true` says the command takes the user somewhere, as a walk, a scroll or
     a Go-to destination does, so its result may move what they pressed it on. Every
     other command leaves the control it was pressed on where it stood on screen
     (browser/AGENTS.md, "The page holds still under the user's aim"). The gesture
     that runs it says so, by key, from the reference or by a click on the row's
     control (scopes.js, `invoke`), where the suite's shift watch reads it.
   - `opens`, on a row of the page's scopes, is the scope a press of the command
     enters, as `g` enters the Go-to sequence's and `g V` Versions'; the scope's `at`
     says whether that scope stands already. A row in that scope shows the command's
     steps before its own (control-keys.js, `commandSteps`), and the command's keys
     before its own wherever its own key doesn't reach it (`pressNow`), so Open latest
     says `g V l` wherever Versions isn't open.
   - A command that enters a layer declares no way back out of it. The layer's own
     owner declares that step, against the open layer rather than against the press
     that opened it, so one state has one way out however the user reached it.
   - `runKey(binding)` owns a result that depends on the selected key; `run()` owns
     a parameterless result. A keyless entry can invoke only `run` or its native control.
   - `native: true` performs `run` or `runKey` without preventing the platform default. Use it when
     Leaf must change state before the browser completes the same press, not to leave an
     otherwise owned press half-handled. Off by default: a row normally owns the press it
     answers. It still follows the ordinary `repeat` policy; declare `repeat: true` when
     repeated keydowns must also run — off by default, because a held `]` was a page
     navigation per repeat and a held pick a `choose` per repeat, and it applies to native
     rows too, independently of whether their platform default repeats.
   - `waits` marks what Leaf does with a key only once nothing else has taken it, as
     Escape lets go of a control in the page; a function where the row's step varies.
     Every other row is read ahead of the page's listeners on the document and the
     window. This one is read after them, and not at all where one of them prevented
     the key (panel/page-keys/controller.js).

   `live` answers the declared liveness once for every projection. Do not repeat a guard
   inside `run` if the guard changes whether the key should be shown. When the command reference
   needs to describe a page capability while a hint needs to promise an immediate press,
   keep `pageHas` and `userIn` separate.

   `checked` validates declarations when they enter the register. `activeRows` also
   refuses two live meanings for one binding in the same scope; rows may reuse a binding
   only when their `when` predicates make the states exclusive. `parsed` and `answers`
   share the supported modifiers `Mod`, `Alt`, and `Shift`. Unknown modifier names are
   errors rather than bindings that accidentally fire on a bare key. `spell` is the one
   platform-aware display of a binding. `PRESS` (lib/keys.js) states the native key
   behavior of controls, and `DISCLOSE` reads the whole set a disclosure answers off the
   element it is asked about; links retain their platform distinction from buttons.

   A label names this press, not the broad feature. Prefer "Resume writing" or "Hide
   comments" to "Comment" or "Toggle". Compute the word through `word` when visible state
   chooses the sentence, reading that state through the `get` the cell is given.

   A run-less row may still project a native press when that meaning is worth naming in
   help. An explicit control delegates the keyboard route to that platform activation;
   it never reimplements the press.

   `aria-keyshortcuts` is another projection of the register. Element scopes expose their
   currently available rows, including the scope's capability gate. A control a row or
   route names also lists the keys that reach it from where the user is now, the
   dispatcher's reachable routes, contextual aliases and nearer key reservations included
   (control-keys.js), which its preview's key chips draw too. `Mod` expands to both Meta
   and Control because the dispatcher accepts both. The attribute cannot express a
   sequential sequence: spaces separate alternatives. A sequence's destination is reached
   only once its first key is pressed, so the complete route stays in the keyboard command
   reference. A predicate or cell reads its state through `get`, so this projection and
   the visible surfaces follow it together; a press and a frame ask it as it stands
   (`holds`). One that reads the page as presented reads the presentation through `get`
   as well (state/semantic-state.js, `documentChangesAtom`); one that reads other state
   of the document is followed at the next press or frame, and its writer can ask for
   that frame at once by calling `paintKeys` or `paintKeysWithin`, or saying
   `lf-commands` (scopes.js). */
import { coarsePointer } from "../../base/pointer.js";
import { documentHoldsKeysAtom, readsAtKey } from "../focus-targets.js";
import { runtimeAtoms } from "../../state/context.js";
import {
  createStateAtom,
  readAtom,
  readsNow,
  type AtomRead,
} from "../../base/state-atom.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { Atom } from "/vendor/effect-ui.js";

import type {
  Cell,
  DeclaredCommand,
  DeclaredScope,
} from "../../base/command-declaration.js";
export type Command = DeclaredCommand & {
  target?: Cell<Element | null> | undefined;
  routes?: Cell<readonly CommandRoute[]>;
  opens?: () => Scope | null;
};
export type CommandRoute = Command & {
  binding?: string;
  [ROUTED_COMMAND]?: CommandReference;
};
export type Scope = Omit<DeclaredScope, "rows"> & {
  rows: readonly Command[];
  /** Handles an unclaimed character binding when no command matched or is pending
   * (`dispatchKey`, only when `!waiting && quickShortcuts()`). Respects `scope.claims`,
   * and consumes repeated keydowns for matching claims. */
  onMiss?: ((binding: string) => boolean) | undefined;
};
export type CommandReference = {
  source: Element;
  scope: Scope;
  row: Command;
  id: string;
  binding: string | null;
};
export type CommandEntry = {
  id: string;
  binding: string | undefined;
  route: CommandRoute | null;
};

// Which platform's spelling, and which modifier is the sequence's. Up here rather than beside
// the text inputs because the spelling table below is the first thing that needs it.
export const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// How a key is spelled, in one column. The line said "esc" where the overlay said "Esc"
// for the same binding, and lf-options declared one pair of arrows twice, as "↑ / ↓" and
// "↑ ↓" — which is what a spelling kept per surface costs.
const GLYPH: Readonly<Record<string, string>> = {
  Enter: "⏎",
  " ": "space",
  Escape: "esc",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Home: "home",
  End: "end",
  Tab: "⇥",
  // Mod is the platform's own modifier, and the matcher takes either it or Ctrl
  // (below): a chip says ⌘⏎ on a Mac and Ctrl+⏎ answers there too. A key that works
  // beyond what a surface promises is not a surface promising what does not work, which
  // is the rule this layer keeps.
  Mod: MAC ? "⌘" : "Ctrl",
  Shift: MAC ? "⇧" : "Shift",
  Alt: MAC ? "⌥" : "Alt",
};
// The modifiers the matcher implements, which is the whole of what a binding may carry.
// Read off `answers` rather than chosen here, so the list cannot claim more than the
// dispatcher does — a fourth name would have to be taught to both.
const MODIFIERS = ["Mod", "Alt", "Shift"];
// One reading of a binding's syntax, for the three questions asked of it: how it is
// spelled, whether a press answers it, and whether a text box's letters cover it. Three
// hand-agreed splits is one representation too few — the moment one of them had to state
// the modifier set, the other two were free to disagree about what a modifier is.
export const parsed = (binding: string) => {
  const separator = binding.length > 1 ? binding.lastIndexOf("+") : -1;
  return {
    key: binding.slice(separator + 1),
    mods: separator < 0 ? [] : binding.slice(0, separator).split("+"),
  };
};
// A modifier joins its key with nothing between them where its glyph is a symbol and with
// a + where it is a word, so "⌘⏎" and "Ctrl+⏎" are each their own platform's spelling.
// Shift on a letter is the letter's own uppercase, which is how a keyboard draws it and
// how this page's command reference always has: the binding says Shift+a because that is what the
// dispatcher must ask for, and the chip says A because that is what the user presses.
export const spell = (binding: string) => {
  const { key, mods } = parsed(binding);
  if (mods.length === 1 && mods[0] === "Shift" && /^[a-z]$/.test(key))
    return key.toUpperCase();
  return mods.reduceRight((rest, mod) => {
    const glyph = GLYPH[mod] ?? mod;
    return /^\w/.test(glyph) ? `${glyph}+${rest}` : `${glyph}${rest}`;
  }, GLYPH[key] ?? key);
};
// A soft keyboard has no Shift key with which to make a newline. A coarse pointer
// is the available signal for that surface: leave its Return native, while a
// fine-pointer keyboard can submit with Return and edit with Shift+Return.
const softKeyboard = () => coarsePointer.matches;
export const submitBindings = () =>
  softKeyboard() ? ["Mod+Enter"] : ["Enter", "Mod+Enter"];
// Whether a surface advertises keys: a key drawn where the user has no keyboard, or
// while keyboard focus is outside this document (another window, another pane, or an
// embedded frame), names a press they cannot make, and on a touch screen costs room on
// the smallest window there is. Every runtime surface that paints a key it was not asked
// for — a field's send key, the contextual key that enters it, a control's binding
// badge, a menu's shortcut, a preview's chip — asks this rather than the pointer. A map
// the user armed from a keyboard (Go-to, the target picker) is an answer, not an advert,
// and draws whenever this document holds keyboard focus.
export const advertisesKeys = (get: AtomRead) =>
  !coarsePointer.matches && get(documentHoldsKeysAtom);
// Speech keeps every declared modifier explicit. A compact keycap may show Shift+t as T,
// which is the keyboard's face, while a listener needs the physical press because many
// speech configurations do not distinguish letter case. The maintainer chose to keep that
// face rather than draw Shift on the keycap (⇧T), which would let the keycap's own text
// be its spoken name and remove this function.
export const spokenBinding = (binding: string) => {
  const { key, mods } = parsed(binding);
  const spokenModifier = (mod: string) => {
    if (mod === "Mod") return MAC ? "Command" : "Control";
    return mod;
  };
  const spokenKey = key === " " ? "Space" : key;
  return [...mods.map(spokenModifier), spokenKey].join("+");
};
// A cell is read where it is painted, never where it is written, so it may be a function
// of the page, read through the `get` its reader is given. That is what lets a key whose
// meaning moves say the meaning it has: the surfaces render this press rather than the
// set of presses the key could be, and a reading that follows its rows follows the cell.
export const word = <
  T extends
    | string
    | number
    | boolean
    | null
    | undefined
    | Element
    | Document
    | readonly unknown[],
>(
  get: AtomRead,
  cell: Cell<T>,
): T => (typeof cell === "function" ? cell(get) : cell);
// A predicate a declaration writes, a scope's `at`, `when` or `ready` or a row's or
// route's `when` or `ready`, is asked in two ways (`holds`). A reading made now, as a
// press, a frame's paint, the reference or Go-to make with `readAtom`, asks the predicate
// itself, so it answers from what stands at that moment, the document and a package's
// own state included. A reading through an atom's `get`, as an element's reflection
// (scopes.js), reads the predicate's answer, an atom of its own: it moves only as
// something the predicate read through `get` moves, so a caret or focus move that changes
// no answer reads no reflection again. An answer can lag what the predicate reads outside
// `get`; a reading made now puts what it found into the answer, so the reflections
// reading it follow at that press or frame, and a writer's mark reads the answers of the
// scopes it names again (scopes.js, `paintKeys`, `paintKeysWithin`, `lf-commands`). A
// key's own reading, which sees the caret as the key went down (focus-targets.js,
// `readingKey`), as message editing's ↑ does, answers for that moment and leaves the
// answer be. A reading made now makes no answer, and an answer goes once no reading
// through `get` holds it, so a declaration that leaves takes its answers with it. Keyed
// by the predicate, so declarations that share one, as a widget's scope and its
// contextual aliases do, share its answer.
type Predicate = (get: AtomRead) => boolean;
const answerAtomOf: WeakMap<Predicate, Atom.Atom<boolean>> = new WeakMap();
const answerAtoms: WeakSet<Atom.Atom<boolean>> = new WeakSet();
function answerOf(predicate: Predicate) {
  let answer = answerAtomOf.get(predicate);
  if (!answer) {
    answer = Atom.make((get) => Boolean(predicate(get)));
    answerAtomOf.set(predicate, answer);
    answerAtoms.add(answer);
  }
  return answer;
}
/** What `predicate` answers: asked now by a reading made now (`readAtom`), and read
 * from its answer's atom through any other `get`. */
export const holds = (get: AtomRead, predicate: Predicate) => {
  if (!readsNow(get)) return get(answerOf(predicate));
  const answer = answerAtomOf.get(predicate);
  const { registry } = documentRuntime;
  if (!answer || !registry.getNodes().has(answer) || readsAtKey())
    return Boolean(predicate(readAtom));
  registry.refresh(answer);
  return registry.get(answer);
};
// Read again the answers of `predicates` that a reading holds; one nothing has read is
// left unmade.
function reread(predicates: Iterable<Predicate | undefined>) {
  const { registry } = documentRuntime;
  const nodes = registry.getNodes();
  for (const predicate of predicates) {
    const answer = predicate && answerAtomOf.get(predicate);
    if (answer && nodes.has(answer)) registry.refresh(answer);
  }
}
const rowPredicates = (row: Command) => [
  row.when,
  row.ready,
  scopeReadiness.get(row),
  ...commandRoutes(readAtom, row).flatMap((route) => [route.when, route.ready]),
];
/** Read again the answers of the predicates `scopes` and their rows declare, as a mark
 * on the element they stand on asks (scopes.js, `mark`). */
export function rereadPredicates(scopes: Iterable<Scope>) {
  for (const scope of scopes)
    reread([scope.at, scope.when, scope.ready, ...scope.rows.flatMap(rowPredicates)]);
}
/** Read again every answer held now, as `paintKeys()` asks of the whole page. */
export function rereadEveryPredicate() {
  const { registry } = documentRuntime;
  for (const atom of [...registry.getNodes().keys()])
    if (typeof atom !== "string" && answerAtoms.has(atom)) registry.refresh(atom);
}
export const declaredBindings = (get: AtomRead, row: Command) =>
  word(get, row.keys) ?? [];
export const contextBindings = (get: AtomRead, row: Command) =>
  word(get, row.contextKeys) ?? [];
export const titleOf = (get: AtomRead, row: { title: Cell<string>; id?: string }) => {
  const title = word(get, row.title);
  if (typeof title !== "string" || !title.trim())
    throw new TypeError(
      `leaf: ${row.id} has no command title; expected non-empty text`,
    );
  return title;
};
export const descriptionOf = (get: AtomRead, row: Pick<Command, "description">) =>
  word(get, row.description) ?? "";
export const allBindings = (get: AtomRead, row: Command) => [
  ...new Set([
    ...declaredBindings(get, row),
    ...contextBindings(get, row),
    ...commandRoutes(get, row).flatMap((route) => contextBindings(get, route)),
  ]),
];
export const commandRoutes = (get: AtomRead, row: Command) =>
  word(get, row.routes) ?? [];
/** The visible element a command row or route names: its gating `control` or non-gating `target`. */
export const commandElement = (
  get: AtomRead,
  row: Command,
  route: CommandRoute | null = null,
) => word(get, route?.control ?? route?.target ?? row.control ?? row.target);
export const commandBinding = (
  get: AtomRead,
  row: Command,
  route: CommandRoute | null = null,
) =>
  route
    ? (route.binding ?? contextBindings(get, route)[0])
    : (declaredBindings(get, row)[0] ?? contextBindings(get, row)[0]);
// A contextual route may invoke a command declared in another scope. Brand that private
// edge with a Symbol so an unrelated package route field cannot accidentally become an
// executable cross-scope reference. The dispatcher still validates the reference at use.
const ROUTED_COMMAND = Symbol("a routed command reference");
export const contextualRoute = (route: CommandRoute, command: CommandReference) => ({
  ...route,
  [ROUTED_COMMAND]: command,
});
export const routedCommand = (route: CommandRoute | null | undefined) =>
  route?.[ROUTED_COMMAND] ?? null;
// A preference removes character-only routes, including Shift variants, without
// withdrawing their commands or native activation. Declaration checks stay unfiltered.
// The preference as a fact a reading follows through `get`: it moves as the page says
// the preference changed (`lf-keyboard-preference`).
const quick = createStateAtom(window.lfKeyboard.quick);
document.addEventListener("lf-keyboard-preference", () =>
  quick.set(window.lfKeyboard.quick),
);
export const quickShortcuts = (get: AtomRead = readAtom) => get(quick.atom);
export const setQuickShortcuts = (on: boolean) => window.lfKeyboard.setQuick(on);
export const isCharacterBinding = (binding: string) => {
  const { key, mods } = parsed(binding);
  return key.length === 1 && key !== " " && mods.every((mod) => mod === "Shift");
};
export const bindingEnabledFor = (binding: string, quick: boolean) =>
  quick || !isCharacterBinding(binding);
/** The canonical binding a character keypress spells (matching `answers`), or null for
 * modified platform shortcuts and non-character keys. Letters normalize through
 * `ev.shiftKey` rather than `ev.key`'s case so CapsLock agrees with `answers`. */
export function characterBindingOf(ev: KeyboardEvent): string | null {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return null;
  if (ev.key.length !== 1 || ev.key === " ") return null;
  const lower = ev.key.toLowerCase();
  if (lower !== ev.key.toUpperCase()) return ev.shiftKey ? `Shift+${lower}` : lower;
  return ev.key;
}
export const bindingEnabled = (binding: string) =>
  bindingEnabledFor(binding, quickShortcuts());
export const bindings = (get: AtomRead, row: Command) => {
  const quick = quickShortcuts(get);
  return declaredBindings(get, row).filter((binding) =>
    bindingEnabledFor(binding, quick),
  );
};
// The command identities under one row. Equivalent bindings keep the row's identity
// and share its implementation; distinct results are routes and expose only those exact
// identities. Dispatch and every command-facing projection consume this split.
export const commandEntries = (
  get: AtomRead,
  row: Command,
  active: readonly string[] = bindings(get, row),
  { includeUnavailable = false }: { includeUnavailable?: boolean } = {},
): CommandEntry[] => {
  const routes = commandRoutes(get, row);
  if (!routes.length)
    return includeUnavailable || commandAvailable(get, row)
      ? [{ id: row.id, binding: active[0], route: null }]
      : [];
  return routes
    .filter(
      (route) =>
        (includeUnavailable || commandAvailable(get, row, route)) &&
        ((route.binding !== undefined && active.includes(route.binding)) ||
          contextBindings(get, route).some((binding) => active.includes(binding))),
    )
    .map((route) => ({
      id: route.id,
      binding:
        route.binding ??
        active.find((binding) => contextBindings(get, route).includes(binding)),
      route,
    }));
};
// The command identities a visual presentation gives one row. Rows whose bindings are
// distinct commands expand into routes; a compact row and one deliberately unavailable
// from the command reference keep their own identity. The command reference and hints
// both consume this projection so route additions cannot reach one surface without the
// other.
export const commandPresentations = (
  get: AtomRead,
  row: Command,
  active: readonly string[] = bindings(get, row),
  options: { includeUnavailable?: boolean } = {},
) => {
  if (row.runFromCommandReference === false) return [{ id: row.id, route: null }];
  return commandEntries(get, row, active, options);
};
// A row's rendering is made of its own bindings, so it cannot advertise a key it does not
// answer. Three rows existed only to carry a partner key — `u`, `k` and `]`, each
// invisible on both surfaces and reachable only through a sibling's hand-typed spelling —
// and folded into the rows that name them when this replaced those labels.
export const labelOf = (get: AtomRead, row: Command) => {
  const label = word(get, row.label);
  if (label !== undefined && label !== null) return label;
  return bindings(get, row).map(spell).join(" / ");
};
// Whether a row is live right now, asked through one predicate by the dispatcher and
// every surface that names a press, so none can promise a press the dispatcher refuses.
// A guard inside `run` instead is a liveness no surface can see. A declared visible control's
// native or ARIA disabled state constrains associated controls; an executable command
// owns its button's disabled fields as output rather than reading them back.
// Native and contribution painters identify their derived fields here. Availability
// never reads its own previous paint as an input; source ARIA and disabled fieldsets
// remain platform constraints. Each owner removes its claim when handing a node back.
const controlOutputs: WeakMap<
  Element,
  Map<symbol, { disabled: boolean; ariaDisabled: boolean }>
> = new WeakMap();
// The owners painting `control`'s availability here: a wired button's command, and a
// contribution that owns a command, which registers only then
// (features/contribution-controls.js, `contributionOwnsCommand`).
export const availabilityOwners = (control: Element) => [
  ...(controlOutputs.get(control)?.keys() ?? []),
];
export function controlAvailabilityOutput(
  control: Element,
  owner: symbol,
  fields: { disabled: boolean; ariaDisabled: boolean } | null = null,
) {
  let outputs = controlOutputs.get(control);
  if (!fields) {
    outputs?.delete(owner);
    return;
  }
  if (!outputs) controlOutputs.set(control, (outputs = new Map()));
  outputs.set(owner, fields);
}
function disabledByFieldset(control: Element) {
  for (let parent = control.parentElement; parent; parent = parent.parentElement) {
    if (!(parent instanceof HTMLFieldSetElement) || !parent.disabled) continue;
    const legend = [...parent.children].find((child) => child.localName === "legend");
    if (!legend?.contains(control)) return true;
  }
  return false;
}
function controlAvailable(control: Element | null | undefined) {
  if (!control?.isConnected) return false;
  const outputs = [...(controlOutputs.get(control)?.values() ?? [])];
  const disabled = outputs.some((fields) => fields.disabled)
    ? disabledByFieldset(control)
    : control.matches(":disabled");
  const ariaDisabled =
    !outputs.some((fields) => fields.ariaDisabled) &&
    control.getAttribute("aria-disabled") === "true";
  return !disabled && !ariaDisabled;
}
export const declaredCommandAvailable = (
  get: AtomRead,
  row: Command,
  route: CommandRoute | null = null,
) =>
  commandReady(get, row, route) &&
  (!row.when || holds(get, row.when)) &&
  (!route?.when || holds(get, route.when));
// Unlike `when`, readiness says a command's input has not arrived yet, so the
// dispatcher declines the key until that input can be read without letting an outer
// scope's binding take its place.
const scopeReadiness: WeakMap<object, (get: AtomRead) => boolean> = new WeakMap();
// Terminal absence is known input too. Availability still comes from the owner's
// `when` (widget actions require a complete reading); only unfinished input queues.
export const savedReadingSettled = (get: AtomRead) =>
  get(runtimeAtoms.phase) !== "waiting";
// A scope supplies a shared input contract without replacing its rows or their identity.
export function declareCommandReadiness(
  rows: readonly Command[],
  ready: ((get: AtomRead) => boolean) | undefined,
) {
  if (ready !== undefined && typeof ready !== "function")
    throw new TypeError("leaf: scope readiness must be a function");
  if (ready) for (const row of rows) scopeReadiness.set(row, ready);
}
export const commandReady = (
  get: AtomRead,
  row: Pick<Command, "ready" | "when" | "decision">,
  route: CommandRoute | null = null,
): boolean => {
  const saved = savedReadingSettled(get);
  if ((row.decision || route?.decision) && !saved) return false;
  const reference = routedCommand(route);
  if (reference) {
    const entry = referencedCommandEntry(get, reference, { includeUnavailable: true });
    if (entry && !commandReady(get, reference.row, entry.route)) return false;
  }
  const ready = route?.ready ?? row.ready ?? scopeReadiness.get(row);
  return ready ? holds(get, ready) : true;
};
// A pending scope keeps its declarations until its capability input can be read.
export const scopeAvailable = (get: AtomRead, scope: Pick<Scope, "when" | "ready">) =>
  !commandReady(get, scope) || !scope.when || holds(get, scope.when);
export const commandAvailable = (
  get: AtomRead,
  row: Command,
  route: CommandRoute | null = null,
): boolean => {
  const control = route?.control ?? row.control;
  const reference = routedCommand(route);
  return (
    declaredCommandAvailable(get, row, route) &&
    (control === undefined || controlAvailable(word(get, control))) &&
    (!reference || referencedCommandEntry(get, reference) !== null)
  );
};
export function referencedCommandEntry(
  get: AtomRead,
  reference: CommandReference,
  options?: { includeUnavailable?: boolean },
): CommandEntry | null {
  if (
    !reference.source.isConnected ||
    !reference.scope.rows.includes(reference.row) ||
    !scopeAvailable(get, reference.scope)
  )
    return null;
  return (
    commandEntries(get, reference.row, allBindings(get, reference.row), options).find(
      ({ id, binding }) =>
        id === reference.id && (binding ?? null) === reference.binding,
    ) ?? null
  );
}
export const live = (get: AtomRead, row: Command) => {
  const routes = commandRoutes(get, row);
  return routes.length
    ? routes.some((route) => commandAvailable(get, row, route))
    : commandAvailable(get, row);
};
const availableBindings = (get: AtomRead, row: Command, declared: readonly string[]) =>
  declared.filter((binding) => commandEntries(get, row, [binding]).length > 0);

// The press a finger needs a row of the menu for: a page command's, under its `touch`
// words. `id` is the command the press invokes.
export const touchPresses = (row: Command) =>
  row.touch ? [{ id: row.id, row, binding: undefined, words: row.touch }] : [];

// Prose is allowed to change; a command's identity is not. The register uses this name
// to merge repeated widget instances and to route an action chosen in the command reference back
// through the scope that owns it. Dotted, lowercase names keep the namespace visible and
// rule out accidentally using the current sentence as an identifier.
const COMMAND_ID = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9-]*)+$/;

// One canonical spelling for one press. Modifier order and the case of an alphabetic key
// do not change what `answers` accepts, so allowing either to vary would let the same press
// enter the register twice under two Map keys. Declarations are required to use this form;
// the identity remains here too so every defensive conflict check compares meanings rather
// than source spelling.
export const canonicalBinding = (binding: string) => {
  const { key: declaredKey, mods } = parsed(binding);
  // KeyboardEvent names Space with a literal blank. "Space" is ARIA's spelling and a
  // tempting declaration, but `answers` can never match it; turn that known alias into
  // the real key here so the declaration edge can reject it with a useful correction.
  const key = declaredKey === "Space" ? " " : declaredKey;
  const letter = key.length === 1 && key.toLowerCase() !== key.toUpperCase();
  const named = key === " " || key.length > 1;
  const canonicalKey = letter ? key.toLowerCase() : key;
  // Punctuation already names the produced glyph (`?`, not the physical `/` key), and
  // `answers` deliberately leaves its Shift state to the keyboard layout. A Shift prefix
  // on such a glyph is therefore neither portable nor a distinct command.
  const canonicalMods = MODIFIERS.filter(
    (mod) => mods.includes(mod) && (mod !== "Shift" || letter || named),
  );
  return [...canonicalMods, canonicalKey].join("+");
};

function validateActive(
  get: AtomRead,
  active: Command[],
  where: string,
  bindingOf: (row: Command) => readonly string[],
) {
  const owners = new Map();
  for (const row of active)
    for (const binding of bindingOf(row)) {
      const identity = canonicalBinding(binding);
      const prior = owners.get(identity);
      if (prior)
        throw new Error(
          `leaf: ${where} has two live meanings for ${binding}: ` +
            `${titleOf(get, prior)}; ${titleOf(get, row)}`,
        );
      owners.set(identity, row);
    }
  return active;
}

// A scope's own validation, run when its first paint reads the rows, checks the declared
// vocabulary rather than a projection of it. A projection must not conceal an ambiguous
// register and let it fail only after the projection changes.
export const validateRows = (
  get: AtomRead,
  rows: readonly Command[],
  where: string = "a scope",
) => {
  const active = rows.filter((row) => live(get, row));
  validateActive(get, active, where, (row) =>
    availableBindings(get, row, declaredBindings(get, row)),
  );
  return validateActive(get, active, where, (row) =>
    availableBindings(get, row, [
      ...contextBindings(get, row),
      ...commandRoutes(get, row).flatMap((route) => contextBindings(get, route)),
    ]),
  );
};

// A scope may reuse a key across mutually exclusive states, but never in the scene the
// user is in. Resolve liveness before any surface projects the rows, and refuse an
// ambiguous scene instead of letting declaration order choose a meaning silently.
export function activeRows(
  get: AtomRead,
  rows: readonly Command[],
  where: string = "a scope",
) {
  const active = rows.filter((row) => live(get, row) && bindings(get, row).length > 0);
  return validateActive(get, active, where, (row) =>
    availableBindings(get, row, bindings(get, row)),
  );
}

// The controls one ordered command set contributes to an obligation. `decision: true` marks
// its answering role; the command's title supplies its name, its description and
// `recommended` what a surface answering it elsewhere says beside the name, and
// `commits` the face it wears there. The obligation view reads these controls
// for arrival and visibility, while the shared compiler forwards context bindings from
// the original declarations. Routes may name distinct controls when one compact row
// owns a family of parameterized bindings. Each result retains its scoped identity so
// two declarations cannot present different meanings through the same control.
export function decisionControls(
  get: AtomRead,
  commands: Iterable<{ source: Element; scope: Scope; row: Command }>,
  where: string = "an obligation",
) {
  const controls = new Map();
  for (const { source, scope, row } of commands) {
    const routes = commandRoutes(get, row);
    const candidates = [
      ...(row.decision ? [{ row, route: null }] : []),
      ...routes.filter((route) => route.decision).map((route) => ({ row, route })),
    ];
    for (const { route } of candidates) {
      const contribution = route ?? row;
      const control = word(get, contribution.control ?? row.control);
      const label = titleOf(get, contribution);
      const description = descriptionOf(
        get,
        route?.description !== undefined ? route : row,
      );
      const bindingBadge =
        word(
          get,
          contribution.bindingBadge !== undefined
            ? contribution.bindingBadge
            : row.bindingBadge,
        ) ?? null;
      const active = route
        ? [route.binding, ...contextBindings(get, route)].filter(Boolean)
        : allBindings(get, row);
      // A semantic command may temporarily have no presented control: a compact
      // margin cluster can give its seat to another contribution, or the owning
      // widget can replace one state with the next. The obligation projects only controls
      // that exist in this reading; a non-Element value is still a malformed
      // declaration and fails at its owner.
      if (control == null) continue;
      if (!(control instanceof Element))
        throw new TypeError(`leaf: ${contribution.id} in ${where} has no control`);
      if (bindingBadge !== null && !(bindingBadge instanceof Element))
        throw new TypeError(
          `leaf: ${contribution.id} in ${where} has no Element binding badge`,
        );
      const binding = active[0] ?? null;
      const record = {
        id: contribution.id,
        source,
        control,
        label,
        description,
        recommended: Boolean(contribution.recommended ?? row.recommended),
        commits: Boolean(contribution.commits ?? row.commits),
        bindingBadge,
        intrinsicBindings: active,
        command: Object.freeze({
          id: contribution.id,
          source,
          scope,
          row,
          binding,
          control,
        }),
      };
      const prior = controls.get(control);
      if (prior) {
        if (
          prior.id !== record.id ||
          prior.label !== record.label ||
          prior.bindingBadge !== record.bindingBadge ||
          prior.command.source !== record.command.source ||
          prior.command.scope !== record.command.scope ||
          prior.command.row !== record.command.row
        )
          throw new TypeError(
            `leaf: one control has two Decision commands in ${where}: ` +
              `${prior.id} and ${record.id}`,
          );
        continue;
      }
      controls.set(control, record);
    }
  }
  return [...controls.values()];
}

// The register's machine-readable spelling for assistive technology. `Mod` is the one
// visual key the platform chooses, while the dispatcher deliberately accepts either
// Control or Meta; aria-keyshortcuts therefore states both working sequences. Native Space
// uses the named key ARIA expects rather than a literal blank token.
export const ariaBindings = (binding: string) => {
  const { key, mods } = parsed(binding);
  const variants = mods.includes("Mod") ? ["Meta", "Control"] : [null];
  return variants.map((modKey) =>
    [...mods.map((mod) => (mod === "Mod" ? modKey : mod)), key === " " ? "Space" : key]
      .filter(Boolean)
      .join("+"),
  );
};
// `current` is the `get` the rows' liveness is read through, or null for every key
// the rows declare.
export const ariaShortcuts = (
  rows: readonly Command[],
  current: AtomRead | null,
  where?: string,
  includes: (binding: string, entry: CommandEntry, row: Command) => boolean = () =>
    true,
) =>
  [
    ...new Set(
      (current ? activeRows(current, rows, where) : rows).flatMap((row) =>
        bindings(current ?? readAtom, row)
          .filter(
            (binding) =>
              !current ||
              commandEntries(current, row, [binding]).some((entry) =>
                includes(binding, entry, row),
              ),
          )
          .flatMap(ariaBindings),
      ),
    ),
  ].join(" ");

// Does this press answer this binding? Modifiers are matched exactly, so ⌘D is the
// browser's bookmark rather than a page command, and ⌥ stays the aim sequence's alone.
//
// A letter matches on its lowercase with Shift asked for separately, because caps lock
// writes an uppercase key out of an unshifted press and reads an unshifted one out of a
// shifted press. Read off the glyph, `M` would match the shifted On Me walk from a
// bare letter under caps lock, and could no longer be reached with the Shift the chip
// names. Asking
// for the modifier is what makes the chip true in both directions.
export function answers(binding: string, ev: KeyboardEvent) {
  const { key, mods } = parsed(binding);
  if (mods.includes("Mod") !== (ev.metaKey || ev.ctrlKey)) return false;
  if (mods.includes("Alt") !== ev.altKey) return false;
  const shift = mods.includes("Shift");
  if (key.length === 1 && key.toLowerCase() !== key.toUpperCase())
    return ev.key.toLowerCase() === key.toLowerCase() && ev.shiftKey === shift;
  // A punctuation key is reached with Shift on some layouts and without it on others
  // ("?" is Shift+/ here and a key of its own there), so its Shift is the layout's
  // business rather than the binding's. A named key carries no such ambiguity — no layout
  // hides ArrowLeft behind Shift — so there the modifier is asked for exactly, the way it
  // is on a letter. Shift+→ is how a user extends a selection through the words of a
  // <summary> they are on, and the laxity here was closing the section under
  // them and eating the extension.
  return key === " " || key.length > 1
    ? ev.key === key && ev.shiftKey === shift
    : ev.key === key && (!shift || ev.shiftKey);
}

// Validate the declaration's identities, metadata shapes, route coverage, and
// canonical key spelling at registration. Computed titles and live conflicts are
// validated when read, under the owner's current state. A title is mandatory;
// bar wording defaults to it and additional reference detail is optional.
export function checked<T extends readonly Command[]>(
  rows: T,
  where: string,
  ready?: (get: AtomRead) => boolean,
): T {
  declareCommandReadiness(rows, ready);
  const ids = new Map();
  const named = (command: CommandRoute) => {
    if (typeof command.id !== "string" || !COMMAND_ID.test(command.id))
      throw new Error(
        `leaf: ${where} names ${String(command.id)}, which is not a stable command id: ` +
          "two or more segments joined by dots, as in draft.save, each starting " +
          "with a letter a-z, then any of a-z and 0-9, and of hyphens after the first dot",
      );
    const prior = ids.get(command.id);
    if (
      prior &&
      (!routedCommand(command) || routedCommand(prior) !== routedCommand(command))
    )
      throw new Error(`leaf: ${where} declares ${command.id} twice`);
    ids.set(command.id, command);
    if (
      !(
        typeof command.title === "function" ||
        (typeof command.title === "string" && command.title.trim())
      )
    )
      throw new Error(`leaf: ${command.id} has no command title`);
    if (
      command.description !== undefined &&
      typeof command.description !== "string" &&
      typeof command.description !== "function"
    )
      throw new Error(`leaf: ${command.id} has invalid command description`);
    if (command.ready !== undefined && typeof command.ready !== "function")
      throw new TypeError(`leaf: ${command.id} readiness must be a function`);
    if (command.decision !== undefined && typeof command.decision !== "boolean")
      throw new Error(
        `leaf: ${command.id} has invalid Decision role; expected a boolean`,
      );
  };
  rows.forEach((row, i) => {
    if (!row) throw new TypeError(`${where}: row ${i + 1} is missing`);
    named(row);
    if (row.decision && row.control == null)
      throw new Error(`leaf: ${row.id} is a Decision command with no control`);
    if (row.control !== undefined && row.target !== undefined)
      throw new TypeError(`leaf: ${row.id} cannot declare both control and target`);
    if (row.target !== undefined && !row.run && !row.runKey)
      throw new TypeError(`leaf: ${row.id} names a target without run or runKey`);
    if (row.lands !== undefined && typeof row.lands !== "function")
      throw new TypeError(`leaf: ${row.id} lands must be a function`);
    if (row.native && !row.run && !row.runKey)
      throw new Error(
        `leaf: row ${i} of ${where} leaves the native press to the platform but runs no result`,
      );
    if (row.exit && (!row.run || row.touch || row.routes))
      throw new Error(
        `leaf: ${row.id} is its stance's way out, which the panel's row offers in its own words, so it needs a run and no touch words or routes`,
      );
    if (row.touch && (!row.run || row.routes))
      throw new Error(
        `leaf: ${row.id} stands in for its keys under a finger, so it needs a run and makes one press, with no routes`,
      );
    const routes = commandRoutes(readAtom, row);
    if (routes.length && contextBindings(readAtom, row).length)
      throw new Error(
        `leaf: ${row.id} owns distinct routes; declare contextKeys on each route`,
      );
    const declared = declaredBindings(readAtom, row);
    const routed = new Map<string, CommandRoute>();
    const contextual = new Map<string, CommandRoute>();
    for (const route of routes) {
      named(route);
      if (route.decision && route.control == null && row.control == null)
        throw new Error(
          `leaf: route ${route.id} of ${row.id} is a Decision command with no control`,
        );
      if (
        (route.control !== undefined || row.control !== undefined) &&
        (route.target !== undefined || row.target !== undefined)
      )
        throw new TypeError(
          `leaf: route ${route.id} of ${row.id} cannot declare both control and target`,
        );
      if (
        route.target !== undefined &&
        !route.run &&
        !route.runKey &&
        !row.run &&
        !row.runKey
      )
        throw new TypeError(
          `leaf: route ${route.id} of ${row.id} names a target without run or runKey`,
        );
      if (
        (route.binding === undefined || !declared.includes(route.binding)) &&
        !contextBindings(readAtom, route).length
      )
        throw new Error(
          `leaf: route ${route.id} uses ${String(route.binding)}, which ${row.id} does not bind`,
        );
      const routeBindings: readonly (readonly [
        readonly string[],
        Map<string, CommandRoute>,
      ])[] = [
        [route.binding === undefined ? [] : [route.binding], routed],
        [contextBindings(readAtom, route), contextual],
      ];
      for (const [bindings, owners] of routeBindings) {
        for (const binding of bindings) {
          const prior = owners.get(binding);
          if (prior && prior !== route)
            throw new Error(`leaf: ${row.id} routes ${binding} twice`);
          owners.set(binding, route);
        }
      }
    }
    if (routes.length) {
      const missing = declared.filter((binding) => !routed.has(binding));
      if (missing.length)
        throw new Error(`leaf: ${row.id} has no route for ${missing.join(", ")}`);
    }
    for (const binding of allBindings(readAtom, row)) {
      for (const mod of parsed(binding).mods)
        if (!MODIFIERS.includes(mod))
          throw new Error(
            `leaf: row ${i} of ${where} binds ${binding}, and ${mod} is no modifier this dispatcher answers (${MODIFIERS.join(", ")})`,
          );
      const canonical = canonicalBinding(binding);
      if (binding !== canonical)
        throw new Error(
          `leaf: row ${i} of ${where} binds ${binding}; write the canonical ${canonical.endsWith(" ") ? JSON.stringify(canonical) : canonical}`,
        );
    }
  });
  return rows;
}

// The one-dimensional list policy. Every step inside the list clamps; a caller may name
// the row where its own off-list arrival enters. A walk that comes round at its ends
// steps with `cycledRow` instead.
export function clampedRow<T>(
  rows: readonly [T, ...T[]],
  current: unknown,
  dir: Step,
): T;
export function clampedRow<T>(
  rows: readonly T[],
  current: unknown,
  dir: number,
  entry?: number,
): T | undefined;
export function clampedRow<T>(
  rows: readonly T[],
  current: unknown,
  dir: number,
  entry: number = dir > 0 ? 0 : rows.length - 1,
) {
  if (!rows.length) return undefined;
  const at = rows.findIndex((row) => row === current);
  const next = at < 0 ? entry : at + dir;
  return rows[Math.max(0, Math.min(rows.length - 1, next))];
}

export type Step = -1 | 1;
export const hasRows = <T>(rows: readonly T[]): rows is readonly [T, ...T[]] =>
  rows.length > 0;

// The cyclic list policy, the one step of every walk that comes round at its ends, from
// the page walks (`t`, `m`, `n`) to a tab strip. A step past either end comes round to
// the other. Entry from off the list takes the end the step faces. A walk kept by index
// passes the row at its index, or none, and reads the landing's index back.
export function cycledRow<T>(
  rows: readonly [T, ...T[]],
  current: unknown,
  dir: Step,
): T;
export function cycledRow<T>(
  rows: readonly T[],
  current: unknown,
  dir: Step,
): T | undefined;
export function cycledRow<T>(rows: readonly T[], current: unknown, dir: Step) {
  if (!rows.length) return undefined;
  const at = rows.findIndex((row) => row === current);
  const next = at < 0 ? (dir > 0 ? 0 : rows.length - 1) : at + dir;
  return rows[(next + rows.length) % rows.length];
}

// The presses of a button Leaf makes for a row with no result of its own, by the
// button each presses, which says what the press made where Leaf runs it (scopes.js,
// `invoke`).
const buttonPresses: WeakMap<() => unknown, HTMLButtonElement> = new WeakMap();
export const pressedButton = (run: () => unknown) => buttonPresses.get(run) ?? null;
/** Native activation belongs to an HTML control; explicit command actions can name any Element. */
export function nativePress(control: Element | null | undefined) {
  if (!(control instanceof HTMLElement && control.isConnected)) return null;
  const press = () => control.click();
  if (control instanceof HTMLButtonElement) buttonPresses.set(press, control);
  return press;
}
/** Capture a command's currently executable callback with the binding this entry owns.
 * A binding-dependent action has no keyless invocation. */
export function commandRun(
  row: Command,
  binding: string | null | undefined,
  control: Element | null | undefined = word(readAtom, row.control),
) {
  const keyed = row.runKey;
  const action = row.run;
  if (keyed && binding != null) return () => keyed(binding);
  return action ?? nativePress(control);
}
