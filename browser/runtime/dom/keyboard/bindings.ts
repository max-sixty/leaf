/* How a key is spelled and matched, one reading for every surface that names one: the
   canonical form of a binding, its glyphs on a key chip (`spell`), its words for a
   listener (`spokenBinding`) and for assistive technology (`ariaKeys`), whether a
   press answers it (`answers`), the quick keyboard shortcuts preference that turns the
   printed keys off, and the list steps a walk takes (`clampedRow`, `cycledRow`).

   Binding spelling is canonical: modifiers are ordered `Mod`, `Alt`, `Shift`, and
   single-letter keys are lowercase. A produced punctuation glyph carries no Shift prefix
   because the keyboard layout owns that modifier. A scope is checked in that form as its
   owner reports it (key-reading.ts, `checkedScope`), and `parsed` and `answers` share the
   supported modifiers `Mod`, `Alt`, and `Shift`. Unknown modifier names are errors rather
   than bindings that accidentally fire on a bare key. `spell` is the one platform-aware
   display of a binding. A command id is dotted and lowercase (`COMMAND_ID`), so the
   current sentence is never used as an identifier. */
import { Schema, UiAtom } from "/vendor/effect-ui.js";
import { preference } from "../../state/storage.js";
import { coarsePointer } from "../../base/pointer.js";
import { documentHoldsKeysAtom } from "../focus-targets.js";
import { runtimeAtoms } from "../../state/context.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import { MAC, rowArrows } from "../../lib/keys.js";
import { focusDestination, focused } from "../focus.js";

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
// matcher does — a fourth name would have to be taught to both.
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
// how the command reference always has: the binding says Shift+a because that is what a
// press must carry, and the chip says A because that is what the user presses.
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
// A preference removes character-only routes, including Shift variants, without
// withdrawing their commands or native activation. Declaration checks stay unfiltered.
export const quickShortcutsAtom = preference({
  key: "lf-quick-keyboard-shortcuts",
  schema: Schema.Boolean,
  defaultValue: () => true,
});
/** The preference as a component reads and sets it, as the command reference's box does. */
export const QuickShortcuts = UiAtom.share(quickShortcutsAtom, {
  name: "QuickShortcuts",
});
const isCharacterBinding = (binding: string) => {
  const { key, mods } = parsed(binding);
  return key.length === 1 && key !== " " && mods.every((mod) => mod === "Shift");
};
export const bindingEnabledFor = (binding: string, quick: boolean) =>
  quick || !isCharacterBinding(binding);
export const bindingEnabled = (binding: string) =>
  bindingEnabledFor(binding, readAtom(quickShortcutsAtom));
// Terminal absence is known input too. Availability still comes from the owner's
// `when` (widget actions require a complete reading); only unfinished input queues.
export const savedReadingSettled = (get: AtomRead) =>
  get(runtimeAtoms.phase) !== "waiting";
// Prose is allowed to change; a command's identity is not. A press, a pick from the
// command reference and a menu row name a command by this id within its scope's address.
// Dotted, lowercase names keep the namespace visible and rule out accidentally using the
// current sentence as an identifier.
export const COMMAND_ID = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9-]*)+$/;

// One canonical spelling for one press. Modifier order and the case of an alphabetic key
// do not change what `answers` accepts, so allowing either to vary would let one scope
// offer the same press twice under two spellings. A scope is required to use this form
// (key-reading.ts, `checkedScope`).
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

// A binding's machine-readable spelling for assistive technology. `Mod` is the one
// visual key the platform chooses, while a press of either Control or Meta answers it
// (`answers`); aria-keyshortcuts therefore states both working sequences. Native Space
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
/** Bindings as one `aria-keyshortcuts` value, or none where there are none. */
export const ariaKeys = (bindings: readonly string[]) =>
  bindings.flatMap(ariaBindings).join(" ") || undefined;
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

/** Moves focus one control on through a row of choices that stands whole around its
 *  ring, as a list of reactions does, from the one focus is on (`cycledRow`): back for
 *  the arrow against the row's reading direction, ArrowUp and Shift+Tab, else on. */
export function stepFocus(controls: readonly Element[], binding: string) {
  if (!hasRows(controls)) return;
  const backward = [rowArrows(controls[0])[0], "ArrowUp", "Shift+Tab"].includes(
    binding,
  );
  focusDestination(cycledRow(controls, focused(readAtom), backward ? -1 : 1), "move");
}

/** Native activation belongs to an HTML control; explicit command actions can name any Element. */
export function nativePress(control: Element | null | undefined) {
  if (!(control instanceof HTMLElement && control.isConnected)) return null;
  return () => control.click();
}
