/* The platform's own keys at the focused control, as where the user is reads them
   (key-location.ts, `KeyLocation`'s `control`): a widget's typeahead, a disclosure
   standing open, and native activation. And which keys a control leaves the browser to
   scroll with. */
import type { Html } from "/vendor/effect-ui.js";
import { ROLE_BUTTON_OFFER } from "../../shared/controls.js";
import { isHTML } from "../../shared/shadow-tree.js";
import { MAC, PRESS } from "../../lib/keys.js";
import { SCROLL_KEYS } from "../control-selectors.js";
import { controlNavigationKeys, typesText } from "../focus-targets.js";

// A widget whose ARIA pattern types ahead moves to the item whose name starts with the
// letter or digit typed: a menu, a tree, a listbox or a select-only combobox, whether
// focus is on the widget or its item, and anything inside an application, which takes
// the keyboard whole. Focus there claims those characters, alone or shifted, so Leaf's
// page letters wait until focus leaves, as they do in a select (`takesLetters`, which
// also covers an editable combobox's text box). An item keeps no other key as typing,
// so a list declares in its own scope the arrows pressed on its items, and Enter on one
// that has no activation of its own (`nativeActivationKeys`). Leaf reads a key after the
// page's elements have heard it (dom/keyboard/keyboard.js, `KeyListener`), so a widget that
// prevents each letter it handles keeps it without a claim. A typeahead widget needs
// one all the same, since it prevents only a letter some name starts with, as Web
// Awesome's dropdown does, or none, and Leaf would otherwise offer page letters the
// widget answers. Leaf's own file tree types into its search this way.
const TYPES_AHEAD = [
  ...["listbox", "option", "menu", "menubar", "menuitem", "menuitemcheckbox"],
  ...["menuitemradio", "tree", "treeitem", "combobox", "application"],
]
  .map((role) => `[role="${role}"]`)
  .concat('[role="application"] *')
  .join(", ");

export const typesAhead = (control: Element | null) =>
  Boolean(control?.matches(TYPES_AHEAD));

// Native activation: Enter follows a link, Enter or Space presses a button or works a
// <summary>, and Space checks a checkbox or radio button or opens a select. The press
// belongs to the focused control, so no scope above it runs a different Leaf command on
// it: a container answering Enter, such as a code block's Copy, leaves a link or button
// inside it its own press. A row that only names the press, with nothing of its own to
// run (a link's Follow, a list naming what its buttons open), still names it, since the
// browser does what it says. A scope on the control itself stands nearer and may take
// the press (key-reading.ts), while a question's digits around it yield, as they yield
// to native editing. Modified presses stay with the scopes: they are the browser's or
// Leaf's shortcuts, not activation. A span Leaf offers as a button presses as a button
// does, by the default action shared/controls.js gives it, so it is native activation
// here too.
const LINK = "a[href], area[href]";
const ACTIVATION: readonly (readonly [string, readonly string[]])[] = [
  [LINK, ["Enter"]],
  [
    `button, ${ROLE_BUTTON_OFFER}, details > summary, input:is([type="button"], [type="submit"], [type="reset"], [type="image"], [type="file"], [type="color"])`,
    PRESS,
  ],
  ['input:is([type="checkbox"], [type="radio"]), select', [" "]],
];
// A disclosure, in either spelling a page has for one: the platform's <details>, which
// keeps its state on itself, and ARIA's disclosure pattern, a button wearing
// `aria-expanded`. The attribute alone would be too wide: a combobox wears it over a box
// words are typed into, and a treeitem in a walk of its own.
export const DISCLOSURE =
  'details > summary, :is(button, [role="button"])[aria-expanded]';
/** Whether the disclosure `control` is stands open, or null where it is none. */
export const disclosureOpen = (control: Element | null): boolean | null =>
  !control?.matches(DISCLOSURE)
    ? null
    : control.matches("summary")
      ? control.matches("details[open] > summary")
      : control.getAttribute("aria-expanded") === "true";
/** Whether a control whose activation is `presses` is a link: Enter alone follows one. */
export const followsLink = ({ presses }: { readonly presses: readonly string[] }) =>
  presses.length === 1 && presses[0] === "Enter";
export const nativeActivationKeys = (control: Element | null): readonly string[] =>
  ACTIVATION.find(([selector]) => control?.matches(selector))?.[1] ?? [];

type Press = Pick<Html.KeyPayload, "key" | "shift" | "ctrl" | "meta" | "alt">;
// With a modifier but Shift, a Mac scrolls for ⌘ or ⌥ with an up or down arrow, and
// other platforms for Ctrl with Home or End.
const MODIFIED_SCROLLS = MAC ? ["ArrowUp", "ArrowDown"] : ["Home", "End"];
/** Whether `control` leaves `press` to the browser, which scrolls for it unless a script
 *  takes it. A field keeps the keys that move its caret: on a Mac, Home, End, PageUp and
 *  PageDown move it only with Shift, and a one-line field keeps PageUp and PageDown
 *  nowhere. */
export function leavesScroll(
  control: Element | null,
  { key, shift, ctrl, meta, alt }: Press,
) {
  const modified = ctrl || meta || alt;
  if (modified) {
    const scrolls = MAC ? !ctrl && meta !== alt : ctrl && !meta && !alt;
    if (!scrolls || shift || !MODIFIED_SCROLLS.includes(key)) return false;
  } else if (!SCROLL_KEYS.has(key)) return false;
  if (typesText(control)) {
    const line = isHTML(control, "input");
    const pages = key === "PageUp" || key === "PageDown";
    return (
      !modified &&
      ((line && pages) ||
        (MAC &&
          !shift &&
          (line || isHTML(control, "textarea")) &&
          (pages || key === "Home" || key === "End")))
    );
  }
  return ![
    ...controlNavigationKeys(control),
    ...nativeActivationKeys(control),
  ].includes(key);
}
