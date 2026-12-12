/* What a visible control says about the keys that reach it.

   A control the keyboard reaches names its shortcut from the row, never from a sentence
   written beside it: `control` is where a row, or one route of it, says which control it
   duplicates. A key that presses a control names the control with no `run` of its own:
   its press is the control's native activation (`bindings.js`, `commandRun`), while the
   button's own view or owner handles clicks and disabled/`aria-disabled` state.

   A control says the keys that reach it from where the user is now, and no others: the
   bindings the dispatcher would answer here (dispatch.js, `availableCommandRoutes`), each
   under the control its row or route names, a contextual alias's under the control of the
   command it routes to. So a key a nearer scope takes, one a disabled command withdraws,
   and one only another place reaches go unsaid, as an obligation's digit is said only
   while the user is on the obligation, and so does the platform's own press of the
   control the user is on, its Enter and Space (text-entry.js, `nativeActivationAt`),
   which every control of its kind takes. `controlKeys` is that reading as key chips, which
   the preview of a control draws (annotations/preview.js) as it shows, and `paintCoreControls` puts
   the same presses in the control's `aria-keyshortcuts`, since a screen reader announces
   the attribute with no context to say where a key works. A control's attribute also
   names the keys its own scopes take while it has focus (scopes.js,
   `reflectElementShortcuts`), which no chip draws, so every chip's key is in it. Each
   press is one key: a sequence reaches its destination only once its first key is
   pressed, and `aria-keyshortcuts` has no syntax for one; the whole sequence stays in the
   command reference and the page's controls (`commandSteps`).

   What the frame paints is one reading (`painting`), which follows through `get` what
   the rows it reaches read and asks for the frame whenever it moves, since no element's
   reflection follows the page's own rows; it moves only as what it paints does. The
   frame reads it once and hands it to the command hints
   (readings/key-badges/command-hints.js) and to `paintCoreControls`, which reflects each
   control whose keys moved since the last frame. A reading the browser holds, as the
   page selection, moves the reading at the browser's event, a task after the change, so
   the painted keys follow it that late. A press never reads them, but asks each row's
   predicates as they stand (dispatch.js), and so does a read between frames, as a
   preview's keys and Go-to's about to take the keyboard (`reachingNow`). A reflection
   between frames reads the frame's keys, never the dispatcher, which may be reading the
   register as it reflects. The pass runs in the fixed chrome's frame, so
   every attribute it writes goes through `keeps` and says nothing where the control
   already says it. Restated shortcut metadata is news to whatever is reading the page —
   the mutation stream a screen reader rebuilds its buffer from.

   Rejected: a control's chips and attribute naming every key any row binds to
   it wherever the user stands, and a close control Escape too: the Inspect button inside a
   suggestion then says `x y` while the user is on the suggestion, where only its digit
   works, and keeps `x` after a nearer declaration takes `x`. A close control says
   Escape where a row says Escape presses it, as the image viewer's does. */
import {
  advertisesKeys,
  ariaBindings,
  bindings,
  commandElement,
  declaredCommandAvailable,
  labelOf,
  live,
  parsed,
  spell,
  spokenBinding,
  titleOf,
  word,
} from "./bindings.js";
import {
  activeCommandBinding,
  availableCommandRoutes,
  escapeOutcome,
  pressRuns,
} from "./dispatch.js";
import { ELEMENTS, pageScopes } from "./register.js";
import {
  projectControlShortcuts,
  reflectElementShortcuts,
  settleKeys,
} from "./scopes.js";
import { nativeActivationAt } from "./text-entry.js";
import { readingBinding, readingRoutes, readingRuns } from "./unported-keys.js";
import { focused } from "../focus.js";
import { repaint, repaintPass } from "../repaint.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { Atom, Option } from "/vendor/effect-ui.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import type { Command, Scope } from "./bindings.js";

/** The page's commands that open a scope (`opens`, bindings.js), each with that scope:
 * `g` with Go-to's, `g V` with Versions'. Each is listed once by its id, though a Go-to
 * destination stands in two scopes, keyless among the page's commands. */
function doors() {
  const found: Map<string, { door: Command; opened: Scope }> = new Map();
  for (const scope of pageScopes())
    if (scope !== ELEMENTS)
      for (const door of scope.rows) {
        const opened = door.opens?.();
        if (opened && !found.has(door.id)) found.set(door.id, { door, opened });
      }
  return [...found.values()];
}
/** The presses that open a scope, each spelled as a key chip spells it: the steps of
 * the command whose press enters it (`opens`), or null where no command opens it. */
function doorSteps(scope: Scope): string[] | null {
  const entry = doors().find(({ opened }) => opened === scope);
  return entry ? commandSteps(entry.door.id) : null;
}
const stepsBefore = (scope: Scope | null | undefined): readonly string[] =>
  (scope && doorSteps(scope)) ?? word(readAtom, scope?.sequence) ?? [];
// The presses that reach a row, each spelled as a key chip spells it: a step is one
// press, so a label's own words never split into steps.
const stepsIn = (scope: Scope, row: Command): string[] =>
  [...stepsBefore(scope), labelOf(readAtom, row)].filter(Boolean);

/** The complete shortcut one command advertises, each press a step as a key chip
 * spells it, for a presentation that draws a command as words with its keys
 * (base/page-controls.js, a row's `shortcut`). Empty for a command no key reaches. Resolved by
 * command id rather than by row identity: a scope may carry another owner's command as a
 * row of its own — a `g` destination wraps the declaration it stands for — and the
 * shortcut the user presses is the one that scope prefixes. */
export function commandSteps(id: string): string[] {
  for (const scope of pageScopes().filter((scope) => scope !== ELEMENTS))
    for (const row of scope.rows)
      if (row.id === id && bindings(readAtom, row).length) return stepsIn(scope, row);
  return [];
}

/** The bindings that would make a command's press now, as the dispatcher reads them, or
 * null. They are the command's own binding where a key reaches it here, else the
 * bindings of a command that would open the scope holding it (`opens`), found the same
 * way, then its own binding: `g i` makes Resume writing's through Go-to, and `g V l`
 * Open latest's through Go-to and then Versions. A row in a scope that already stands
 * is reached by its own binding or not at all, so its door is passed over. A row behind
 * a door is available by what it declares, since its control is drawn only once the
 * door opens. Null where no key would make it, as with the caret in a box, where each
 * is a letter typed. */
function pressNow(get: AtomRead, id: string): string[] | null {
  const read = readingBinding(get, [id]);
  const own = read === undefined ? activeCommandBinding(get, [id]) : read;
  return own !== null ? [own] : pressThroughDoors(get, id);
}
/** The bindings that make a command's press through a door (`pressNow`), or null: what
 * the command reference shows for a command no key of its own reaches, wherever keys
 * show or not. */
export function pressThroughDoors(get: AtomRead, id: string): string[] | null {
  for (const { door, opened } of doors()) {
    if (opened.at?.(get)) continue;
    const row = opened.rows.find(
      (row) => row.id === id && declaredCommandAvailable(get, row),
    );
    const [binding] = row ? bindings(get, row) : [];
    if (binding === undefined) continue;
    const opening = pressNow(get, door.id);
    if (opening) return [...opening, binding];
  }
  return null;
}
// Those bindings for a command, or none, as on a page that shows no keys, a
// touchscreen's.
const bindingsNow = (get: AtomRead, id: string): readonly string[] =>
  (advertisesKeys(get) && pressNow(get, id)) || [];
/** The bindings that would make a command's press now (`pressNow`), for a surface that
 * hands them on to be spelled, as a preview's `keys` (annotations/preview.js). */
export function commandBindingsNow(id: string) {
  settleKeys();
  return bindingsNow(readAtom, id);
}
/** Those bindings, each spelled as a key chip spells it, read through `get`: as they
 * stand for a press, a preview or a box's paint, which reads with `readAtom`, and
 * followed by a view through each atom they read and the painted reading (`painting`),
 * which the frame reads again for what no atom holds and which moves only as some key
 * does, so a frame that finds the keys it found wakes no view. */
export const commandKeysNow = (get: AtomRead, id: string) => {
  get(painting);
  return bindingsNow(get, id).map(spell);
};

/** The dispatcher's reachable bindings from where the user is now, each control they
 * press and the bindings that run each command, by its id. A surface about to take the
 * keyboard reads it first, as the command reference reads the routes before it opens
 * (dispatch.js, `availableCommandRoutes`), and as Go-to reads the keys that put it away
 * and keep their meaning (panel/page-keys/go-to-sequence.js, `pageKeys`). */
function readReaching(get: AtomRead) {
  const available = readingRoutes(get) ?? availableCommandRoutes(get);
  // On a control, its own Enter and Space are the platform's press, which every
  // control of its kind takes, and no shortcut of its own.
  const on = focused(get);
  const activation = on && nativeActivationAt(on);
  const controls = new Map<Element, string[]>();
  const commands = new Map<string, string[]>();
  // The badge each command's key is worn on, which the hints draw (`bindingBadge`).
  const badges = new Map<string, unknown[]>();
  const add = <K>(map: Map<K, string[]>, key: K, binding: string) => {
    const keys = map.get(key) ?? [];
    if (!keys.includes(binding)) keys.push(binding);
    map.set(key, keys);
  };
  for (const [row, reached] of available)
    for (const [binding, entries] of reached) {
      if (binding === undefined) continue;
      for (const { id, route } of entries) {
        add(commands, id, binding);
        const badge =
          route && route.bindingBadge !== undefined
            ? route.bindingBadge
            : row.bindingBadge;
        badges.set(id, [
          ...(badges.get(id) ?? []),
          badge === undefined ? undefined : word(get, badge),
        ]);
        const control = commandElement(get, row, route);
        if (!(control instanceof Element) || !control.isConnected) continue;
        if (control === on && activation?.(binding)) continue;
        add(controls, control, binding);
      }
    }
  return {
    available,
    controls,
    commands,
    badges,
    escapeWinner: escapeOutcome(get),
  };
}
type Reaching = ReturnType<typeof readReaching>;
/** That reading as the document now stands, as a press reads it: a surface about to take
 * the keyboard, as Go-to is, or a preview of the keys a control takes. */
export function reachingNow() {
  settleKeys();
  return readReaching(readAtom);
}
// The reading the frame paints, kept between the moves of what it read, and moving only
// as what it paints does: each control's and each command's keys, the badges they are
// worn on and the rows the hints route. A move asks for the frame that paints it, unless
// the pass running now is still to read it. The pass reads it again once, as the state
// it reads that no atom holds stands then, such as a package's own, and hands it to each
// painter of keys (application.js). A row whose predicate throws is reported, and the
// frame keeps painting what it last painted.
const sameList = (a: Iterable<unknown>, b: Iterable<unknown>) => {
  const [mine, other] = [[...a], [...b]];
  return other.length === mine.length && mine.every((each, at) => each === other[at]);
};
// Two maps compare entry by entry in order, since the painters read their order: two
// faces at one place go to the earlier route (readings/key-badges/command-hints.js,
// `reserve`).
const sameKeys = <K, V>(
  a: Map<K, V>,
  b: Map<K, V>,
  items: (value: V) => Iterable<unknown>,
) => {
  const [mine, other] = [[...a], [...b]];
  return (
    other.length === mine.length &&
    mine.every(([key, value], at) => {
      const [otherKey, otherValue] = other[at]!;
      return key === otherKey && sameList(items(value), items(otherValue));
    })
  );
};
const listed = (items: Iterable<unknown>) => items;
const NOTHING_PAINTED: Reaching = {
  available: new Map(),
  controls: new Map(),
  commands: new Map(),
  badges: new Map(),
  escapeWinner: null,
};
const painting = Atom.make((get): Reaching => {
  try {
    return readReaching(get);
  } catch (error) {
    reportError(error);
    return Option.getOrElse(get.self<Reaching>(), () => NOTHING_PAINTED);
  }
}).pipe(
  Atom.withEquality(
    (a: Reaching, b: Reaching) =>
      a.escapeWinner === b.escapeWinner &&
      sameKeys(a.controls, b.controls, listed) &&
      sameKeys(a.commands, b.commands, listed) &&
      sameKeys(a.badges, b.badges, listed) &&
      sameKeys(a.available, b.available, (reached) => reached.keys()),
  ),
);
// The subscription that asks for a frame as the reading moves between passes. A move in
// a pass is the pass's to paint: nothing after its key-paint step moves what the reading
// reads (application.js).
let follow: (() => void) | null = null;
/** The reading the frame paints (`painting`), read again as the document now stands.
 * The first frame reads it again too, since a read made before any frame followed it,
 * as a press makes through `commandKeysNow`, built a value that following it keeps. */
export function paintedReaching() {
  settleKeys();
  follow ??= documentRuntime.registry.subscribe(painting, () => {
    if (!repaintPass()) repaint();
  });
  documentRuntime.registry.refresh(painting);
  return documentRuntime.registry.get(painting);
}
/** The keys that press `control` in `reaching`, each as its chip spells it. */
export const controlKeys = (reaching: Reaching, control: Element): string[][] =>
  (reaching.controls.get(control) ?? []).map((binding) => [spell(binding)]);
// Each control's keys as `aria-keyshortcuts` spells them, as of the frame's reading:
// a control's reflection reads them here rather than asking the dispatcher, which may
// be reading the register as it reflects. The Escape winner is matched by its row's
// `id`: a scope stated again, as a held card's grip is on each draw that changes its
// face, brings new rows for the same commands, and the frame's first reflection of it
// reads this before the frame's reading names the new row.
let shortcuts = new Map<Element, string>();
let escapeFocused: Element | null = null;
let escapeWinner: Command | "pending" | null = null;
projectControlShortcuts(
  (control) => shortcuts.get(control) ?? "",
  (element, row) =>
    element !== escapeFocused ||
    escapeWinner === null ||
    (escapeWinner !== "pending" && escapeWinner.id === row.id),
);

export function paintCoreControls(reading: Reaching) {
  const was = shortcuts;
  const prevFocused = escapeFocused;
  const prevWinner = escapeWinner;
  escapeFocused = focused(readAtom);
  escapeWinner = reading.escapeWinner;
  shortcuts = new Map(
    [...reading.controls].map(([control, keys]) => [
      control,
      [...new Set(keys.flatMap(ariaBindings))].join(" "),
    ]),
  );
  const changed = new Set<Element>();
  for (const control of new Set([...was.keys(), ...shortcuts.keys()]))
    if (was.get(control) !== shortcuts.get(control)) changed.add(control);
  if (prevWinner !== escapeWinner || prevFocused !== escapeFocused) {
    if (prevFocused?.isConnected) changed.add(prevFocused);
    if (escapeFocused?.isConnected) changed.add(escapeFocused);
  }
  for (const control of changed) reflectElementShortcuts(control);
}

/** What a listener hears of the keys that would run `rows` if pressed now, each resolved
 * as its press would be (dispatch.js, `pressRuns`), read out as key names, since a screen
 * reader renders a chip's "esc" literally. Every announcement that names a key names it
 * here, after words that name none, so it names no key a nearer scope, a focused field or
 * an earlier step of Escape takes, as a drawing's composer takes `z` and a grabbed card
 * Escape. Each key costs what its press would. Rows doing one thing under one title, as a
 * mode's own key and the Escape that leaves it, are said once ("w or Escape exit Draw
 * mode"). A touchscreen hears no keys, as it is shown none (`advertisesKeys`); a finger
 * uses the controls on screen. */
export const saying = (rows: readonly Command[]) => {
  if (!advertisesKeys(readAtom)) return "";
  settleKeys();
  const said = new Map<string, string[]>();
  for (const row of rows) {
    if (!live(readAtom, row)) continue;
    const reached = bindings(readAtom, row).filter(
      (binding) =>
        readingRuns(readAtom, binding, row) ?? pressRuns(readAtom, binding, row),
    );
    if (!reached.length) continue;
    const title = titleOf(readAtom, row);
    said.set(title, [...(said.get(title) ?? []), spoken(row, reached)]);
  }
  return [...said].map(([title, keys]) => `${keys.join(" or ")} ${title}`).join(", ");
};
// A row's own label where it has one, read the way every other surface reads a cell, and
// the bindings where it has none — which is what keeps a listener hearing "Escape" rather
// than the keycap's "esc". Asking whether the label was written as a string made the same fact
// announce two ways by accident: an option group's digits are spelled "1–3" because its label
// happens to be a string, while the sequence's were read out as "1 or 2 or 3" because its label
// counts what the page holds and so has to be a function.
const spoken = (row: Command, reached: string[]) => {
  if (reached.some((binding) => parsed(binding).mods.length))
    return reached.map(spokenBinding).join(" or ");
  return word(readAtom, row.label) ?? reached.map(spokenBinding).join(" or ");
};
