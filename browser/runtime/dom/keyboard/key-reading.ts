/* What each key does where the user is: one pure reading of the key scopes their owners
   report and of where the user is (key-location.ts).

   A key scope is what an owner's commands say now, as data: the command's id and words,
   its keys, and whether it would run. `readKeys` folds them into `KeyReading`, which the
   key listener, the platform's close request, `?`, tooltips, badges and
   `aria-keyshortcuts` all read (shown-keys.ts), so no two of them can disagree.

   Scopes are read innermost first, in one order for every key:
   1. `over`: a layer standing over whatever the user is in, such as a tooltip, in the
      order of `PLACES`. Inside a modal, only a surface standing within the modal stands
      over the user (key-location.ts); any other is inert beneath it, and is read past
      the modal, as the page's own scopes are. A preview (annotations/previews.ts)
      answers no key while the user is in a field that takes typing: it opens by itself
      on the words they may have started a comment on, and would take the Escape that
      leaves the field.
   2. The scope whose own element the user is on, then the keys the focused control keeps
      for itself (`KeyControl`): a text box's letters, a button's Enter and Space. A text
      box keeps what it types from its own scope too.
   3. `around` and `open`: the scopes around the user, as the document holds them, with a
      boundary where a native layer ends: past a modal only a row that is `everywhere`
      answers, and past either kind of layer Escape is the browser's.
   4. `page`: what the page answers wherever the user is, in the order of `PLACES`.

   A nearer scope keeps a key it declares even while the command behind it is
   unavailable, so a letter never changes its meaning to an outer command's as a control
   disables; the browser keeps its own answer to that press. A `pending` command is Leaf's
   to answer once what it waits for lands, so its key meanwhile does nothing, the
   browser's answer included. Scopes side by side at the page's level keep only the keys
   they would answer.

   Escape closes one step rather than naming a command, so it passes a step that is
   unavailable. After the user's own scopes it takes the surfaces standing `open` beside
   them and the page's, in the order of `PLACES`. A step the browser answers, as a
   dialog of the page's closes itself, takes Escape from Leaf, and `?` lists it there.

   A mode standing at a place may say it is one (`mode`), with the words the panel names
   it by and the row its ✕ runs. The reading names the innermost, in the same order.

   A character the user types is read through all of this first, and the position of its
   key only after (`spokenFor`), so a letter of another script stays with the list that
   takes letters or the scope that binds it.

   A scope is read as it is reported (`readScope`), so a row that takes a key another has,
   or misspells one, loses that key and leaves everything else standing. */
import { HtmlKeyboard, Schema, type Html } from "/vendor/effect-ui.js";
import {
  COMMAND_ID,
  bindingEnabledFor,
  bindingProblem,
  latinPress,
  parsed,
  pressesOf,
} from "./bindings.js";
import { CARET_KEYS } from "../control-selectors.js";

/** One command as its scope offers it now. */
export const KeyRow = Schema.Struct({
  command: Schema.String,
  title: Schema.String,
  description: Schema.optional(Schema.String),
  keys: Schema.Array(Schema.String),
  // What `?` writes for the keys where their own spelling says less, as `1–3` does.
  label: Schema.optional(Schema.String),
  // `browser` names a press the browser answers itself, such as Back.
  does: Schema.Literals(["runs", "unavailable", "pending", "browser"]),
  // A held key runs it again.
  repeat: Schema.optional(Schema.Boolean),
  // Escape's last step, which is Leaf's only where nothing else took the key: letting go
  // of a control of the page's, whose popup may hear Escape on the window (keyboard.ts).
  last: Schema.optional(Schema.Boolean),
  // Escape takes this step by key alone, leaving a platform close request (Android's
  // back gesture) to the browser so Back traverses history instead of closing the view.
  keyOnly: Schema.optional(Schema.Boolean),
  // The browser answers the same press too, as Tab goes on from a list the command closes.
  native: Schema.optional(Schema.Boolean),
  // It takes the user somewhere (key-scopes.ts, `sayRan`).
  travels: Schema.optional(Schema.Boolean),
  // Only where the user is on the scope's own element, not on something within it.
  itself: Schema.optional(Schema.Boolean),
  // It answers through a modal and a scope that claims every key, as `?` does.
  everywhere: Schema.optional(Schema.Boolean),
  // `?` lists it for its keys alone, and doesn't run it, or leaves it out.
  listed: Schema.optional(Schema.Literals(["keys", "never"])),
  // In a scope that claims every key, it runs for any key no row of the scope binds,
  // other than a modifier alone or a key the focused control answers itself (keyboard.ts,
  // `KeyListener`). A printed key runs nothing else, and its press names the key, as Go-to
  // says that no target answers the letter. Enter runs nothing else either, and any other
  // key keeps the browser's answer, as ⌘C copies; the press of neither names a binding.
  misses: Schema.optional(Schema.Boolean),
  // The words of its row among the page's controls, which the menu lists for a finger
  // that no key reaches (panel/page-keys/touch-controls.ts).
  touch: Schema.optional(
    Schema.Struct({
      words: Schema.String,
      // It acts from where the reader stands, so the menu hands them back to it before
      // the press.
      retains: Schema.optional(Schema.Boolean),
      // It changes a setting its words show, so the menu stays open over it.
      stays: Schema.optional(Schema.Boolean),
    }),
  ),
  // A door: the command whose press opens the scope where `binding` runs this one, as `g`
  // opens Go-to's for `g T`. On a row with no key of its own, it says how the command is
  // reached, which `?` writes before the command (`g T`). On a row with a key, it marks
  // the copy the door's scope offers of such a row, as Go-to offers `T`: the copy's owner
  // passes its press on to the row it copies, which says it ran (key-scopes.ts,
  // `askKey`), so the copy says nothing and `?` lists it by its own key.
  through: Schema.optional(
    Schema.Struct({ command: Schema.String, binding: Schema.String }),
  ),
});
export type KeyRow = typeof KeyRow.Type;

/** `"runs"` while a command is available now, else `"unavailable"`. */
export const runsIf = (live: boolean): "runs" | "unavailable" =>
  live ? "runs" : "unavailable";

/** Go-to's way in, which a destination the page reaches through it names as its door
 *  (`through`), so `?` writes `g T` for Threads. */
export const GO_TO_OPEN = "navigation.go-to.open";

/** The places beside the user a thread's messages' copy keys stand at, each with one
 *  owner, nearer first: the message the user is in, then the latest message's Copy and
 *  the opening one's Copy link (records/thread/thread-keys.ts, `MessageKeys`). */
export const MESSAGE_PLACES = ["card.messages", "card.latest", "card.opening"] as const;

/** The scopes no element around the user decides the order of, innermost first: the modes
 *  that stand over whatever the user is in, then what stands beside them, ending with the
 *  page's own. This is the one order of what closes next and of which mode answers a key:
 *  a surface the user is in closes before any of these, and the page's step comes after
 *  every surface has had its turn. */
export const PLACES = [
  // Over the user, page search only while they are in its field.
  "preview",
  "hint",
  "go-to",
  "response-options",
  "reactions",
  "page-search",
  "select-mode",
  "capture-area",
  // Beside them. A thread drawn beside the user answers in its own scope (`card`), and its
  // messages' copy keys each in one of their own.
  "card",
  ...MESSAGE_PLACES,
  "comment-box",
  "selection",
  "change-card",
  "margin-options",
  "panel",
  "draw-mode",
  "design-mode",
  "changes",
  "page",
] as const;
/** `Name`, or `never` if it holds a space. An element lists its scopes separated by
 *  spaces (key-location.ts, `KEY_SCOPE`), so a scope named with a space would read as two
 *  names. Checking `PLACES` against this type makes the type check refuse such a place. */
type OneWord<Name> = Name extends `${string} ${string}` ? never : Name;
const Place = Schema.Literals(
  PLACES satisfies readonly OneWord<(typeof PLACES)[number]>[],
);

const scopeFields = {
  // What the commands act on, such as a thread's id, so a command chosen for one thread
  // is never run on the next one the same element shows.
  of: Schema.optional(Schema.String),
  // The heading `?` lists the commands under, or null for the page's own.
  title: Schema.NullOr(Schema.String),
  // It answers for every key while it is the user's, as a modal does.
  claims: Schema.optional(Schema.Literal("all")),
  rows: Schema.Array(KeyRow),
};
/** An owner's commands in one scope. An `around` scope is named by the element carrying it
 *  (`data-lf-key-scope`); an `open` one is too, and its Escape closes it wherever the user
 *  is. */
export const KeyScope = Schema.Union([
  Schema.Struct({
    ...scopeFields,
    stands: Schema.Literal("around"),
    scope: Schema.String,
  }),
  Schema.Struct({
    ...scopeFields,
    stands: Schema.Literals(["over", "open", "page"]),
    scope: Place,
    // A mode the user stands in, such as Draw mode: the words the panel names it by
    // beside its ✕, and the row the ✕ runs, which leaves the mode from any step inside
    // it where Escape would close that step first.
    mode: Schema.optional(Schema.Struct({ says: Schema.String, exit: Schema.String })),
  }),
]);
export type KeyScope = typeof KeyScope.Type;

/** `scope` as the keyboard takes it, and what its owner must mend. A command named twice
 *  stands once, and a key Leaf can't read, or one an earlier row has, is left off its
 *  row, so each key that works runs one thing. */
export function readScope(scope: KeyScope): {
  readonly scope: KeyScope;
  readonly faults: readonly string[];
} {
  const where = scope.title ?? scope.scope;
  const faults: string[] = [];
  const commands = new Set<string>();
  const takes = new Map<string, KeyRow>();
  const exit = scope.stands === "around" ? undefined : scope.mode?.exit;
  if (exit !== undefined && !scope.rows.some((row) => row.command === exit))
    faults.push(`leaf: ${where} names ${exit} its way out, which it has no row for`);
  const rows = scope.rows.flatMap((row) => {
    if (commands.has(row.command)) {
      faults.push(`leaf: ${where} declares ${row.command} twice`);
      return [];
    }
    commands.add(row.command);
    if (!COMMAND_ID.test(row.command))
      faults.push(
        `leaf: ${where} names ${row.command}, which is not a command id, such as panel.close`,
      );
    if (row.last && row.keys.some((key) => key !== "Escape"))
      faults.push(`leaf: ${row.command} is last for a key other than Escape`);
    if (row.misses && scope.claims !== "all")
      faults.push(`leaf: ${row.command} takes misses in a scope that claims no key`);
    const keys = row.keys.filter((key) => {
      const problem = bindingProblem(key, row.command);
      if (problem) {
        faults.push(problem);
        return false;
      }
      if (row.does !== "runs" && row.does !== "pending") return true;
      const prior = takes.get(key);
      if (prior) {
        faults.push(
          `leaf: ${where} has two live meanings for ${key}: ${prior.title}; ${row.title}`,
        );
        return false;
      }
      takes.set(key, row);
      return true;
    });
    return [keys.length === row.keys.length ? row : { ...row, keys }];
  });
  return { scope: faults.length ? { ...scope, rows } : scope, faults };
}

/** The keys the focused control answers itself: its typing, the letters that choose an
 *  item by name, the keys that step its value, and the presses that activate it. */
type KeyControl = {
  readonly types: boolean;
  readonly names: boolean;
  readonly steps: readonly string[];
  readonly presses: readonly string[];
  // Whether it is a disclosure that stands open, or null where it is none.
  readonly expanded: boolean | null;
  // Whether its words run right to left, which swaps the arrows' back and ahead.
  readonly rtl: boolean;
};

/** Where the user is, as the keyboard reads it: the scopes on the focused element, its
 *  control's own keys, and the scopes and native layers around it, innermost first. */
export type KeyLocation = {
  readonly on: readonly string[];
  readonly control: KeyControl;
  readonly around: readonly (
    | { readonly scope: string }
    | {
        readonly layer: "modal" | "popover";
        // For a modal, the places whose surfaces stand within it, which alone stand over
        // a user inside it.
        readonly within?: readonly string[] | undefined;
      }
  )[];
};

export type KeyInput = {
  readonly location: KeyLocation;
  readonly scopes: readonly KeyScope[];
};

const scopeAddress = { scope: Schema.String, of: Schema.optional(Schema.String) };
/** Which scope, and what its commands act on. */
export const KeyScopeAddress = Schema.Struct(scopeAddress);
export type KeyScopeAddress = typeof KeyScopeAddress.Type;
/** Which command of which scope: what a press or a pick sends its owner. */
export const KeyAddress = Schema.Struct({ ...scopeAddress, command: Schema.String });
export type KeyAddress = typeof KeyAddress.Type;
export const sameAddress = (a: KeyAddress, b: KeyAddress) =>
  a.scope === b.scope && a.of === b.of && a.command === b.command;

export const KeyBinding = Schema.Struct({
  binding: Schema.String,
  repeat: Schema.Boolean,
  native: Schema.Boolean,
  last: Schema.Boolean,
  to: KeyAddress,
});
export type KeyBinding = typeof KeyBinding.Type;

export const KeyCommand = Schema.Struct({
  at: KeyAddress,
  section: Schema.NullOr(Schema.String),
  title: Schema.String,
  description: Schema.String,
  // The keys a press of which runs it here.
  keys: Schema.Array(Schema.String),
  // Where no key of its own does, the presses one after another that reach it.
  through: Schema.Array(Schema.String),
  label: Schema.NullOr(Schema.String),
  // `?` can run it; a press the browser answers is listed for its keys alone.
  runs: Schema.Boolean,
});
export type KeyCommand = typeof KeyCommand.Type;

/** What keeps a character as it was typed: the bindings a scope keeps, whether or not one
 *  runs, and whether the focused control chooses an item by the letter typed. */
export const KeyTyped = Schema.Struct({
  kept: Schema.Array(Schema.String),
  names: Schema.Boolean,
});
export type KeyTyped = typeof KeyTyped.Type;

export type KeyReading = {
  readonly typed: KeyTyped;
  // Each key that runs a command here, and the command.
  readonly bindings: readonly KeyBinding[];
  // The keys of commands still waiting, which do nothing and the browser never answers.
  readonly waits: readonly string[];
  // What `?` lists, innermost scope first.
  readonly commands: readonly KeyCommand[];
  // What a close request does next, or null where it is the browser's (including an
  // Escape step marked `keyOnly`).
  readonly closes: KeyAddress | null;
  // What a key no binding runs asks for, where a scope claims every key (`KeyRow`).
  readonly misses: KeyAddress | null;
  // The innermost mode standing, in the order of `PLACES`: its words, its way out with
  // that row's title, and whether that runs now.
  readonly mode: {
    readonly says: string;
    readonly exit: KeyAddress;
    readonly title: string;
    readonly runs: boolean;
  } | null;
  // The rows a finger reaches from the page's controls, innermost first, each command once.
  readonly touch: readonly {
    readonly at: KeyAddress;
    readonly words: string;
    readonly retains: boolean;
    readonly stays: boolean;
    readonly runs: boolean;
  }[];
};

const EDITING = new Set(["Enter", "Backspace", "Delete", ...CARET_KEYS]);
// A character that starts an item's name.
const NAMING = /^[\p{L}\p{N}]$/u;
const controlKeeps = (
  control: KeyLocation["control"],
  binding: string,
  own = false,
) => {
  const { key, mods } = parsed(binding);
  // From its own scope a field keeps only what would type a character, such as the 1 that
  // begins "15 minutes". Option on a Mac and AltGr on Windows type characters too.
  if (own)
    return (
      control.types &&
      [...key].length === 1 &&
      (!mods.includes("Mod") || mods.includes("Alt"))
    );
  if (control.types && ([...key].length === 1 || EDITING.has(key))) return true;
  if (control.steps.includes(key)) return true;
  return (
    control.names && NAMING.test(key) && mods.every((modifier) => modifier === "Shift")
  );
};

/** Whether a press's character is kept as it was typed (`KeyTyped`), so its key's position
 *  names no binding (bindings.ts, `matching`). In a list, a letter whose key has a letter
 *  on a Latin keyboard may still name a binding, since any bound there is nearer than the
 *  list's own letters, as it is for that Latin letter. */
export const spokenFor = ({ kept, names }: KeyTyped) => {
  const keeps = HtmlKeyboard.shortcuts(
    kept.flatMap(pressesOf).map((press) => ({
      ...press,
      whileTyping: true,
      whileModal: true,
      repeat: true,
      message: true,
    })),
  );
  return (press: Html.KeyPayload) =>
    keeps(press) === true ||
    (names &&
      !press.ctrl &&
      !press.meta &&
      !press.alt &&
      NAMING.test(press.key) &&
      !NAMING.test(latinPress(press).key));
};

type Offer = { readonly from: KeyScope; readonly row: KeyRow };
type PlacedScope = Extract<KeyScope, { readonly scope: (typeof PLACES)[number] }>;
const placed = (
  scopes: readonly KeyScope[],
  ...standing: readonly PlacedScope["stands"][]
) =>
  scopes
    .filter(
      (scope): scope is PlacedScope =>
        scope.stands !== "around" && standing.includes(scope.stands),
    )
    .toSorted((a, b) => PLACES.indexOf(a.scope) - PLACES.indexOf(b.scope));
type Step =
  | {
      readonly offers: readonly Offer[];
      readonly claims: boolean;
      // The scope of the element the user is on.
      readonly own: boolean;
      // Side by side with others at the page's own place, so it keeps only the keys it
      // would answer.
      readonly side: boolean;
      // Standing at a place, where Escape reads it in the order of `PLACES`.
      readonly placed: boolean;
    }
  | { readonly control: KeyLocation["control"] }
  | { readonly layer: "modal" | "popover" };

// The steps a key is read through, innermost first.
function stepsOf({ location, scopes }: KeyInput): Step[] {
  const offering = (from: KeyScope, itself: boolean, placed = false): Step => ({
    offers: from.rows
      .filter((row) => itself || !row.itself)
      .map((row) => ({ from, row })),
    claims: from.claims === "all",
    own: itself,
    side: placed && from.scope === "page",
    placed,
  });
  const named = (id: string, itself: boolean) =>
    scopes
      .filter(
        ({ scope, stands }) =>
          (stands === "around" || stands === "open") && scope === id,
      )
      .map((scope) => offering(scope, itself));
  // What stands over the user: inside a modal, only what stands within the nearest.
  const modal = location.around.find((at) => "layer" in at && at.layer === "modal");
  const within = modal && "layer" in modal ? (modal.within ?? []) : null;
  const over = (scope: PlacedScope) => within === null || within.includes(scope.scope);
  const standing = placed(scopes, "over").filter(
    ({ scope }) => !(location.control.types && scope === "preview"),
  );
  return [
    ...standing.filter(over).map((scope) => offering(scope, false)),
    ...location.on.flatMap((id) => named(id, true)),
    { control: location.control },
    ...location.around.flatMap((at): Step[] =>
      "layer" in at ? [{ layer: at.layer }] : named(at.scope, false),
    ),
    ...standing.filter((scope) => !over(scope)).map((scope) => offering(scope, false)),
    ...placed(scopes, "page").map((scope) => offering(scope, false, true)),
  ];
}

const addressOf = ({ from, row }: Offer): KeyAddress => ({
  scope: from.scope,
  ...(from.of !== undefined && { of: from.of }),
  command: row.command,
});

// The step Escape takes: the innermost that would run or that the browser answers, up to
// one still waiting for its input or a layer the browser closes itself.
function closing({ location, scopes }: KeyInput, steps: readonly Step[]): Offer | null {
  const here = new Set([
    ...location.on,
    ...location.around.flatMap((at) => ("scope" in at ? [at.scope] : [])),
  ]);
  const order = [
    ...steps.filter((step) => !("offers" in step && step.placed)),
    ...placed(scopes, "open", "page")
      .filter(({ scope, stands }) => stands === "page" || !here.has(scope))
      .map((from) => ({
        offers: from.rows.map((row) => ({ from, row })),
        claims: false,
      })),
  ];
  for (const step of order) {
    if ("layer" in step) return null;
    if ("control" in step) continue;
    const next = step.offers.find(
      ({ row }) => row.keys.includes("Escape") && row.does !== "unavailable",
    );
    if (next) return next.row.does === "pending" ? null : next;
    if (step.claims) return null;
  }
  return null;
}

// The rows the page's controls list for a finger, from every scope the user is in or the
// page answers, the nearer first, each command once: no key decides whether a finger
// reaches it, so no scope keeps one from another.
const touchRows = (steps: readonly Step[]) => {
  const seen = new Set<string>();
  return steps.flatMap((step) =>
    "offers" in step
      ? step.offers.flatMap(({ from, row }) => {
          if (
            row.touch === undefined ||
            row.does === "browser" ||
            seen.has(row.command)
          )
            return [];
          seen.add(row.command);
          return [
            {
              at: addressOf({ from, row }),
              words: row.touch.words,
              retains: row.touch.retains ?? false,
              stays: row.touch.stays ?? false,
              runs: row.does === "runs",
            },
          ];
        })
      : [],
  );
};

// Where a command lists in `?` (`commands`): what isn't at the page's own place keeps its
// place ahead; at the page's place, a scope about what the user is on before the page's
// untitled one, and in each a row Leaf runs before one the browser answers.
const listingRank = ({
  offer: { from, row },
  side,
}: {
  readonly offer: Offer;
  readonly side: boolean;
}) => (side ? 1 + (from.title === null ? 2 : 0) + (row.does === "browser" ? 1 : 0) : 0);

/** What each key does, read from where the user is and the scopes reported, with the
 *  printed keys on or off (`quick`, bindings.ts, `QuickShortcuts`). */
export function readKeys(input: KeyInput, quick: boolean): KeyReading {
  const steps = stepsOf(input);
  // The command each key runs, and each key a nearer scope keeps from outer ones.
  const runs = new Map<string, Offer>();
  const kept = new Set<string>();
  const waits: string[] = [];
  // Each command a key of it reaches, innermost first, and whether the page offers it at
  // its own place (`side`).
  const offered: { offer: Offer; keys: readonly string[]; side: boolean }[] = [];
  // The focused control, once the steps have passed it: the scopes outside it read past
  // the keys it keeps.
  let control: KeyLocation["control"] | null = null;
  let claimed = false;
  let names = false;
  let misses: Offer | null = null;
  for (const step of steps) {
    if ("control" in step) {
      control = step.control;
      // A scope over the user that claims every key has the letters before the control.
      names = control.names && !claimed;
      continue;
    }
    if ("layer" in step) {
      if (step.layer === "modal") claimed = true;
      continue;
    }
    const keeps: string[] = [];
    for (const offer of step.offers) {
      const { row } = offer;
      if (claimed && !row.everywhere) continue;
      const reaches = row.keys.filter(
        (binding) =>
          binding !== "Escape" &&
          bindingEnabledFor(binding, quick) &&
          !kept.has(binding) &&
          !runs.has(binding) &&
          !(
            (control || step.own) &&
            controlKeeps(input.location.control, binding, step.own)
          ) &&
          !(control?.presses.includes(binding) && row.does !== "browser"),
      );
      for (const binding of reaches) {
        if (row.does === "runs") runs.set(binding, offer);
        if (row.does === "pending") waits.push(binding);
        if (
          row.does === "runs" ||
          row.does === "pending" ||
          (!step.side && row.does !== "browser")
        )
          keeps.push(binding);
      }
      if (row.does === "runs" || row.does === "browser")
        offered.push({ offer, keys: reaches, side: step.side });
    }
    for (const binding of keeps) kept.add(binding);
    if (step.claims && !claimed) {
      claimed = true;
      misses = step.offers.find(({ row }) => row.misses && row.does === "runs") ?? null;
    }
  }
  const escape = closing(input, steps);
  // Leaf's own step; one the browser answers leaves Escape to it.
  const closes = escape?.row.does === "runs" ? escape : null;
  const held = placed(input.scopes, "over", "open", "page").find((scope) => scope.mode);
  const exit =
    held?.mode && held.rows.find(({ command }) => command === held.mode?.exit);
  const keyOf = (command: string) =>
    [...runs].find(([, { row }]) => row.command === command)?.[0];
  const through = (row: KeyRow): string[] => {
    const door = row.through;
    if (!door) return [];
    const key = keyOf(door.command);
    const opener = offered.find(({ offer }) => offer.row.command === door.command);
    const before = key !== undefined ? [key] : opener ? through(opener.offer.row) : [];
    return before.length ? [...before, door.binding] : [];
  };
  const bound = (binding: string, offer: Offer): KeyBinding => {
    const { repeat = false, native = false, last = false } = offer.row;
    return { binding, repeat, native, last, to: addressOf(offer) };
  };
  return {
    typed: { kept: [...kept], names },
    bindings: [
      ...[...runs].map(([binding, offer]) => bound(binding, offer)),
      ...(closes ? [bound("Escape", closes)] : []),
    ],
    waits,
    // A command is listed where a key of it works, where the printed keys are off or it
    // has none, and only for the innermost scope that offers it. At the page's own place,
    // a scope about what the user is on lists before the page's untitled one, and a row the
    // browser answers after one Leaf runs (`listingRank`); rows Leaf runs there list in the
    // order their owners report them.
    commands: offered
      .map((entry, at) => ({ ...entry, at }))
      .toSorted((a, b) => listingRank(a) - listingRank(b))
      .flatMap(({ offer, keys, at }) => {
        const { row, from } = offer;
        if (row.listed === "never") return [];
        const works = [...keys, ...(escape?.row === row ? ["Escape"] : [])];
        const unkeyed = row.keys.every((key) => !bindingEnabledFor(key, quick));
        if (!works.length && !unkeyed) return [];
        const prior = offered
          .slice(0, at)
          .some(({ offer }) => offer.row.command === row.command);
        if (prior) return [];
        return [
          {
            at: addressOf(offer),
            section: from.title,
            title: row.title,
            description: row.description ?? "",
            keys: works,
            through: row.keys.length ? [] : through(row),
            label: works.length === row.keys.length ? (row.label ?? null) : null,
            runs: row.does === "runs" && row.listed !== "keys",
          },
        ];
      }),
    closes: closes && !closes.row.keyOnly ? addressOf(closes) : null,
    misses: misses && addressOf(misses),
    mode:
      held?.mode && exit
        ? {
            says: held.mode.says,
            exit: addressOf({ from: held, row: exit }),
            title: exit.title,
            runs: exit.does === "runs",
          }
        : null,
    touch: touchRows(steps),
  };
}
