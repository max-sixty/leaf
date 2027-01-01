/* What the keys do now: the one reading (`Keyboard`), folded from the scopes their
   owners file (key-scopes.ts) and where the user is (key-location.ts), for the listener
   (keyboard.ts) and for whatever shows the keys: `?`, a tooltip, a badge, the
   `aria-keyshortcuts` of a control, and the words an announcement says (`sayKeys`).

   Each shows the reading the listener runs, so a control names only a key that would
   run it, and names it by the command's address: where two commands on a page
   declare one key, the one it runs shows it and the other doesn't. The reading
   follows the user, so a control shows its keys while the user is where they work. */
import { Atom, Component, Equal, Html, Schema, UiAtom } from "/vendor/effect-ui.js";
import type { AtomRead } from "../../base/state-atom.js";
import { objectIds } from "../../base/ids.js";
import { runtimeAtoms } from "../../state/context.js";
import {
  advertisesKeys,
  ariaKeys,
  parsed,
  quickShortcutsAtom,
  spell,
  spokenBinding,
  underFinger,
} from "./bindings.js";
import { KEY_SCOPE, keyLocation, scopesAround } from "./key-location.js";
import {
  KeyScopeAddress,
  PLACES,
  readKeys,
  sameAddress,
  type KeyAddress,
  type KeyBinding,
  type KeyInput,
} from "./key-reading.js";
import { scopesNamed } from "./key-scopes.js";

// The scopes that say what a key does where the user is: those of the elements around
// them, and those standing at a place (key-reading.ts, `PLACES`). An exported page
// keeps the keys of what it shows, a widget's or an element's, and none of the page's
// or the chrome's, whose commands need the live page.
const keyInput = Atom.make((get): KeyInput => {
  const location = get(keyLocation);
  const scopes = scopesNamed(get, [
    ...PLACES,
    ...location.on,
    ...location.around.flatMap((at) => ("scope" in at ? [at.scope] : [])),
  ]);
  return {
    location,
    scopes: get(runtimeAtoms.hostAvailable)
      ? scopes
      : scopes.filter(({ stands }) => stands === "around"),
  };
}).pipe(Atom.withEquality(Equal.equals));
const keyboard = Atom.make((get) => {
  const input = get(keyInput);
  return { input, reading: readKeys(input, get(quickShortcutsAtom)) };
});
/** What each key does now, with what it was read from. */
export const Keyboard = UiAtom.share(keyboard, { name: "Keyboard" });
// A script can end a mode and move the user twice, and Effect UI draws what is pending
// before a view hears each move, so what shows the keys follows the reading a script
// leaves and none of the ones between.
const shown = Atom.make((get) => {
  get.subscribe(keyboard, () => queueMicrotask(() => get.setSelf(get.once(keyboard))));
  return get.once(keyboard);
});
/** The keyboard's reading as the last script left it, for what shows the keys. */
export const keyReading = (get: AtomRead) => get(shown);

/** Whether a binding of `current` reaches an element: one an `around` scope takes reaches
 *  only what stands in that scope. */
export function reachOf({ input }: ReturnType<typeof keyReading>) {
  const around = new Set(
    input.scopes.flatMap(({ scope, stands }) => (stands === "around" ? [scope] : [])),
  );
  return (element: Element) => {
    let names: ReadonlySet<string> | null = null;
    return ({ to }: KeyBinding) =>
      !around.has(to.scope) || (names ??= scopesAround(element)).has(to.scope);
  };
}
/** The words of the mode the user is in ("Draw"), the innermost the reading names in
 *  the one order of its places (key-reading.ts, `mode`), or null where none stands: the
 *  panel's field takes no words while one stands, and its row names the mode beside the
 *  mode's ✕. */
export const modeSays = (get: AtomRead) => keyReading(get).reading.mode?.says ?? null;

/** What a listener hears of the keys that run the commands `said` names, where the user is
 *  now, read through `get`, which an announcement is given as it is said
 *  (transport/notifications.ts, `announce`): "w or Escape exit Draw mode". A key a nearer scope, a focused field or an earlier
 *  step of Escape takes is no key of the command's, so none is said. Keys are said by
 *  name, as a screen reader would otherwise read a chip's "esc" literally, or by the
 *  command's label where the keys carry no modifier ("1–3"). Commands under one title,
 *  as a mode's own key and the Escape that leaves it, are said once. A touchscreen hears
 *  no keys, as it is shown none (`advertisesKeys`). */
export function sayKeys(
  get: AtomRead,
  said: readonly KeyAddress[] | ((to: KeyAddress) => boolean),
) {
  if (!advertisesKeys(get)) return "";
  const current = get(keyboard);
  const wanted = Array.isArray(said)
    ? (to: KeyAddress) => said.some((at) => sameAddress(at, to))
    : (said as (to: KeyAddress) => boolean);
  // Owners side by side at one place each report a scope of that name, so the row is
  // found among all of them.
  const rowOf = (to: KeyAddress) =>
    current.input.scopes
      .filter(({ scope, of }) => scope === to.scope && of === to.of)
      .flatMap(({ rows }) => rows)
      .find(({ command }) => command === to.command);
  const keys = new Map<string, { to: KeyAddress; keys: string[] }>();
  for (const { binding, to } of current.reading.bindings) {
    if (!wanted(to)) continue;
    const id = `${to.scope}\u0000${to.of ?? ""}\u0000${to.command}`;
    keys.set(id, { to, keys: [...(keys.get(id)?.keys ?? []), binding] });
  }
  const spoken = new Map<string, string[]>();
  for (const { to, keys: reached } of keys.values()) {
    const row = rowOf(to);
    if (!row) continue;
    const words =
      row.label && reached.every((binding) => !parsed(binding).mods.length)
        ? row.label
        : reached.map(spokenBinding).join(" or ");
    spoken.set(row.title, [...(spoken.get(row.title) ?? []), words]);
  }
  return [...spoken]
    .map(([title, words]) => `${words.join(" or ")} ${title}`)
    .join(", ");
}

/** The keys that run each command of a scope where the user is now, by the command, and
 *  of the question its owner asks (`answers`): those Leaf runs and those the browser or
 *  the focused control answers, as `?` lists them. */
type ScopeBindings = Readonly<Record<string, readonly string[]>>;
type ScopeAt = KeyScopeAddress & { readonly question?: string | undefined };
// The keys that run something where the user is, apart from the rest of the reading, so a
// reading that changes only what `?` says of a command, as its title, moves no member
// below: each key Leaf runs, with its command, and the keys of each command `?` lists for
// its keys alone, as one the browser or the focused control answers. They stand by the
// scope they run in, so each member below reads only its own.
const keyBindings = Atom.map(shown, ({ reading }) => [
  ...reading.bindings.map(({ binding, to }) => ({ at: to, keys: [binding] })),
  ...reading.commands.flatMap(({ at, keys, runs }) => (runs ? [] : [{ at, keys }])),
]).pipe(Atom.withEquality(Equal.equals));
const addressKey = ({ scope, of }: KeyScopeAddress) =>
  of === undefined ? scope : `${scope}\u0000${of}`;
const scopeKeyBindings = Atom.map(keyBindings, (entries) => {
  const byScope = new Map<string, (typeof entries)[number][]>();
  for (const entry of entries) {
    const key = addressKey(entry.at);
    const here = byScope.get(key);
    if (here) here.push(entry);
    else byScope.set(key, [entry]);
  }
  return byScope;
});
const scopeBindings = Atom.family(({ scope, of, question }: ScopeAt) =>
  Atom.make((get): ScopeBindings => {
    const keys: Record<string, string[]> = {};
    const byScope = get(scopeKeyBindings);
    // An answer's digit first, which its badge shows ahead of keys of its own.
    const answers = question === undefined ? [] : [{ scope: question, of: scope }];
    for (const from of [...answers, { scope, of }])
      for (const { at, keys: works } of byScope.get(addressKey(from)) ?? []) {
        const shown = (keys[at.command] ??= []);
        for (const key of works) if (!shown.includes(key)) shown.push(key);
      }
    return keys;
  }).pipe(Atom.withEquality(Equal.equals)),
);
/** One member for each scope, so a move redraws only what shows a key it changed. */
export const ScopeBindings = UiAtom.family(scopeBindings, { name: "ScopeBindings" });

/** Whether a key face shows its key now (`advertisesKeys`), so a face empties as keyboard
 *  focus leaves the document and fills again as it comes back. */
export const AdvertisesKeys = UiAtom.share(
  Atom.make((get) => advertisesKeys(get)),
  { name: "AdvertisesKeys" },
);
/** Whether the user points with a finger. */
export const UnderFinger = UiAtom.share(
  Atom.make((get) => underFinger(get)),
  { name: "UnderFinger" },
);

const drawn = objectIds();
/** The keys a scope's elements show. One given no `scope` names its own, `name`, so the
 *  same keys drawn on each of several rows work on the row they are pressed in. `scope`
 *  names the scope on the element its commands work in; `control` says on an element which keys run `commands` there, or any of the
 *  scope's where it names none, and which command it is where it names one; `keys` gives
 *  a command's keys for a tooltip or a control's `aria-keyshortcuts`; `badge` draws the
 *  key that runs a command now in Leaf's key face, naming the command
 *  (`data-lf-key-for`), and sets `hidden` where none does or the page advertises no
 *  keys, as on a touch screen. CSS draws the key from `data-lf-key-face`, so an element
 *  holding a badge has only its own words as its text.
 *  `question` is the scope of the question its owner asks, whose answers' keys these give
 *  too (state/work/source.ts, `questionScope`). */
export const ScopeKeys = Html.component({
  name: "ScopeKeys",
  props: Schema.Struct({
    scope: Schema.optional(Schema.String),
    of: KeyScopeAddress.fields.of,
    question: Schema.optional(Schema.String),
  }),
  // The name it gives its scope where it is given none.
  model: Schema.String,
  message: Schema.Never,
  reads: {
    bindings: {
      provider: ScopeBindings,
      select: (own, { scope = own, of, question }) => ({ scope, of, question }),
    },
    advertises: AdvertisesKeys,
  },
}).make({
  init: () => `drawn:${drawn({})}`,
  update: {},
  parts: (p, own) => {
    const name = p.props.scope ?? own;
    const keys = (command: string) => p.reads.bindings[command] ?? [];
    return {
      name,
      keys,
      scope: p.part((element) => element.attr(KEY_SCOPE, name)),
      // A control one command presses names it (`data-lf-command`), so Go-to's chip on
      // the control wears that command's key (go-to-targets.ts, `namedKey`).
      control: p.part((element, ...commands: string[]) => {
        const shown = commands.length ? commands : Object.keys(p.reads.bindings);
        return element
          .attr("aria-keyshortcuts", ariaKeys(shown.flatMap(keys)))
          .attr("data-lf-command", commands.length === 1 ? commands[0] : undefined);
      }),
      badge: p.part(["span", "kbd"], (element, command: string) => {
        const [binding] = p.reads.advertises ? keys(command) : [];
        return element
          .class("lf-key-badge", "lf-binding-slot")
          .attr("aria-hidden", "true")
          .attr("hidden", binding === undefined ? "" : undefined)
          .attr("data-lf-key-for", command)
          .attr("data-lf-key-face", binding === undefined ? undefined : spell(binding));
      }),
    };
  },
});
export type ScopeKeysParts = Omit<Component.Headless.Parts<typeof ScopeKeys>, "name">;
