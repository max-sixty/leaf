/* How a key is spelled and matched, one reading for every surface that names one: the
   canonical form of a binding, its glyphs on a key chip (`spell`), its words for a
   listener (`spokenBinding`) and for assistive technology (`ariaKeys`), the presses
   Effect UI matches for it (`pressesOf`) and whether one press does (`answers`), the
   quick keyboard shortcuts preference that turns the printed keys off, and the step
   through a ring of controls (`stepFocus`).

   Binding spelling is canonical: modifiers are ordered `Mod`, `Alt`, `Shift`, and
   single-letter keys are lowercase. A produced punctuation glyph carries no Shift prefix
   because the keyboard layout owns that modifier. A scope is checked in that form as its
   owner reports it (key-reading.ts, `readScope`), and `parsed` and `pressesOf` share
   the supported modifiers `Mod`, `Alt`, and `Shift`. Unknown modifier names are faults
   rather than bindings that accidentally fire on a bare key. `spell` is the one
   platform-aware display of a binding. A command id is dotted and lowercase (`COMMAND_ID`), so the
   current sentence is never used as an identifier. */
import {
  HtmlKeyboard,
  ListNavigation,
  Schema,
  UiAtom,
  type Html,
} from "/vendor/effect-ui.js";
import { preference } from "../../state/storage.js";
import { coarsePointer } from "../../base/pointer.js";
import { eventInvalidation, readAtom, type AtomRead } from "../../base/state-atom.js";
import { MAC } from "../../lib/keys.js";
import { rowArrows } from "../../shared/keys.js";
import { latinKey } from "../../shared/latin-key.js";
import { documentHoldsKeysAtom, focusDestination, focused } from "../focus.js";

// How a key is spelled, in one column. The line said "esc" where the overlay said "Esc"
// for the same binding, and lf-options declared one pair of arrows twice, as "↑ / ↓" and
// "↑ ↓" — which is what a spelling kept per surface costs.
const GLYPH: Readonly<Record<string, string>> = {
  Enter: "⏎",
  " ": "space",
  Escape: "esc",
  Backspace: "⌫",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Home: "home",
  End: "end",
  Tab: "⇥",
  // Mod is the platform's own modifier, and the matcher takes either it or Ctrl
  // (`pressesOf`): a chip says ⌘⏎ on a Mac and Ctrl+⏎ answers there too. A key that works
  // beyond what a surface promises is not a surface promising what does not work, which
  // is the rule this layer keeps.
  Mod: MAC ? "⌘" : "Ctrl",
  Shift: MAC ? "⇧" : "Shift",
  Alt: MAC ? "⌥" : "Alt",
};
// The modifiers the matcher implements, which is the whole of what a binding may carry.
// Read off `pressesOf` rather than chosen here, so the list cannot claim more than the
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
// the user armed from a keyboard (Go-to, Select mode) is an answer, not an advert,
// and draws whenever this document holds keyboard focus. A reading follows the pointer
// as it turns between a finger and a mouse (`pointerTurned`).
const pointerTurned = eventInvalidation(coarsePointer, "change");
export const underFinger = (get: AtomRead) => {
  get(pointerTurned);
  return coarsePointer.matches;
};
export const advertisesKeys = (get: AtomRead) =>
  !underFinger(get) && get(documentHoldsKeysAtom);
// Speech keeps every declared modifier explicit. A compact keycap may show Shift+t as T,
// which is the keyboard's face, while a listener needs the physical press because many
// speech configurations do not distinguish letter case. The maintainer chose to keep that
// face rather than draw Shift on the keycap (⇧T), which would let the keycap's own text
// be its spoken name and remove this function.
export const spokenBinding = (binding: string) => {
  const { key, mods } = parsed(binding);
  const spokenModifier = (mod: string) => {
    if (mod === "Mod") return MAC ? "Command" : "Control";
    if (mod === "Alt" && MAC) return "Option";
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
// Prose is allowed to change; a command's identity is not. A press, a pick from the
// command reference and a menu row name a command by this id within its scope's address.
// Dotted, lowercase names keep the namespace visible and rule out accidentally using the
// current sentence as an identifier.
export const COMMAND_ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;

// The names `KeyboardEvent.key` gives keys a command can be bound to, as UI Events lists
// them (https://www.w3.org/TR/uievents-key/): the keys that move, edit, act and lock, then
// the function keys and those of media, documents and applications.
const NAMED_KEY =
  /^(?:Enter|Tab|Arrow(?:Down|Left|Right|Up)|End|Home|Page(?:Down|Up)|Backspace|Clear|Copy|CrSel|Cut|Delete|EraseEof|ExSel|Insert|Paste|Redo|Undo|Accept|Again|Attn|Cancel|ContextMenu|Escape|Execute|Find|Help|Pause|Play|Props|Select|ZoomIn|ZoomOut|PrintScreen|(?:Caps|Num|Scroll)Lock|(?:Non)?Convert|KanaMode|F[1-9]\d?|Soft\d|New|Open|Close|Save|Print|SpellCheck|Info|Go(?:Back|Home)|(?:Media|Audio|Browser|Launch|Mail|Channel|Color)[A-Z]\w+)$/;

// One canonical spelling for one press. Modifier order and the case of an alphabetic key
// do not change what `pressesOf` matches, so allowing either to vary would let one scope
// offer the same press twice under two spellings. A scope is required to use this form
// (key-reading.ts, `readScope`).
/** Why `command` can't bind `binding` as it is written, or null where it can. */
export const bindingProblem = (binding: string, command: string) => {
  const { key, mods } = parsed(binding);
  if ([...key].length !== 1 && !NAMED_KEY.test(key))
    return `leaf: ${command} binds ${binding}, which Leaf knows no key by; write what KeyboardEvent.key says, such as "ArrowLeft", or " " for the space bar`;
  const letter = key.length === 1 && key.toLowerCase() !== key.toUpperCase();
  const named = key === " " || key.length > 1;
  const canonicalKey = letter ? key.toLowerCase() : key;
  // Punctuation already names the produced glyph (`?`, not the physical `/` key), and
  // `pressesOf` deliberately leaves its Shift state to the keyboard layout. A Shift prefix
  // on such a glyph is therefore neither portable nor a distinct command.
  const canonicalMods = MODIFIERS.filter(
    (mod) => mods.includes(mod) && (mod !== "Shift" || letter || named),
  );
  const canonical = [...canonicalMods, canonicalKey].join("+");
  return binding === canonical
    ? null
    : `leaf: ${command} binds ${binding}; write the canonical ${canonical}`;
};

// A binding's machine-readable spelling for assistive technology. `Mod` is the one
// visual key the platform chooses, while a press of either Control or Meta answers it
// (`pressesOf`); aria-keyshortcuts therefore states both working sequences. Native Space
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
// The presses that make a binding, as Effect UI matches one (`HtmlKeyboard.shortcuts`).
// Modifiers are matched exactly, so ⌘D is the browser's bookmark rather than a page
// command, and ⌥ stays the aim sequence's alone. `mod` is Control or Meta, not both.
//
// A letter matches either case with Shift asked for separately, because caps lock
// writes an uppercase key out of an unshifted press and reads an unshifted one out of a
// shifted press. Read off the glyph, `Q` would match the shifted Questions walk from a
// bare letter under caps lock, and could no longer be reached with the Shift the chip
// names. Asking for the modifier is what makes the chip true in both directions.
//
// A punctuation key is reached with Shift on some layouts and without it on others
// ("?" is Shift+/ here and a key of its own there), so its Shift is the layout's
// business rather than the binding's. A named key carries no such ambiguity — no layout
// hides ArrowLeft behind Shift — so there the modifier is asked for exactly, the way it
// is on a letter. Shift+→ is how a user extends a selection through the words of a
// <summary> they are on.
export const pressesOf = (binding: string) => {
  const { key, mods } = parsed(binding);
  const shift = mods.includes("Shift");
  const modifiers = {
    ...(mods.includes("Mod") && { mod: true }),
    ...(mods.includes("Alt") && { alt: true }),
  };
  const [lower, upper] = [key.toLowerCase(), key.toUpperCase()];
  if (key.length === 1 && lower !== upper)
    return [lower, upper].map((letter) => ({ key: letter, shift, ...modifiers }));
  return key.length > 1 || key === " "
    ? [{ key, shift, ...modifiers }]
    : [{ key, ...modifiers }];
};
/** `press` as a keyboard that types Latin letters would make it (shared/latin-key.js). */
export const latinPress = <P extends Html.KeyPayload>(press: P): P => ({
  ...press,
  key: latinKey(press, press.shift),
});
/** Reads a press against `rows`, by the character it typed and then, where no row binds
 *  that, by its key (`latinPress`), so a page may still bind a letter of its own script.
 *  A press whose character `spokenFor` says something else keeps is read by that alone.
 *  Every binding, a widget's included, is matched here. */
export const matching = <Msg>(
  rows: readonly HtmlKeyboard.Shortcut<Msg>[],
  spokenFor: (press: Html.KeyPayload) => boolean = () => false,
) => {
  const table = HtmlKeyboard.shortcuts(rows);
  return (press: Html.KeyPayload) =>
    table(press) ?? (spokenFor(press) ? undefined : table(latinPress(press)));
};
/** Whether `press` makes `binding`, wherever it was typed and however often it repeats. */
export const answers = (binding: string, press: Html.KeyPayload) =>
  matching(
    pressesOf(binding).map((row) => ({
      ...row,
      message: true,
      whileTyping: true,
      repeat: true,
    })),
  )(press) === true;

export type Step = -1 | 1;

/** Moves focus from the focused control to the next in a row of choices, such as a
 *  list of reactions, coming round at the ends (`ListNavigation.step`). The arrow
 *  against the row's reading direction, ArrowUp and Shift+Tab step back, and other keys
 *  step on. */
export function stepFocus(controls: readonly Element[], binding: string) {
  const [first] = controls;
  if (!first) return;
  const backward = [rowArrows(first).previous, "ArrowUp", "Shift+Tab"].includes(
    binding,
  );
  const now = focused(readAtom);
  const at = controls.findIndex((control) => control === now);
  const to = ListNavigation.step(at, controls.length - 1, backward ? -1 : 1);
  focusDestination(controls[to]!, "move");
}

/** Native activation belongs to an HTML control; explicit command actions can name any Element. */
export function nativePress(control: Element | null | undefined) {
  if (!(control instanceof HTMLElement && control.isConnected)) return null;
  return () => control.click();
}
