/* The clicks that end a press for words. One that lands on a control is stopped, so a drag
   over a label's words works nothing. One that is a double-click's second also takes back
   what the first did.

   A browser selects the word at the second press, after the first click has worked the
   control the word names. Waiting on every press for a second would slow them all, so the
   first click acts at once, and the one that selects words leaves the page as it stood
   before the first. What a widget around the words recorded is undone, which puts back
   even an answer not yet given. Where nothing was recorded, a toggle is pressed again,
   and a group of radios or folds that holds one choice gets back the one it had. Neither is done by letting the
   second click through, which drops the selection in WebKit.

   Only recorded acts, ticks, radios and folds go back. A button's work, a tab, and a radio
   with nothing chosen before it whose choice only its widget holds stay as the first
   click left them. */
import { Effect } from "/vendor/effect-ui.js";
import { pressIsKeyboardActivation } from "../../base/pointer.js";
import { TOGGLES } from "../../dom/control-selectors.js";
import { groupOf, hearInputs } from "../../dom/user-inputs.js";
import {
  drawnByWidget,
  pressedControl,
  selectedWords,
} from "../../dom/widget-elements.js";

// It stands until the next click, which may be long after the page has dropped what it
// worked, so it holds no node in memory.
type FirstClick = Readonly<{
  /** What the click worked: the control it landed on, or the one its label names. */
  on: WeakRef<Element> | null;
  label: boolean;
  /** What was chosen in its group, where the group holds one choice (`chosenWith`). */
  chosen: WeakRef<HTMLElement> | null;
  /** The ids around the click, of which a widget's says that what it records is its own. */
  around: ReadonlySet<string>;
  acts: (() => void)[];
}>;

const isRadio = (el: Element | null): el is HTMLInputElement =>
  el instanceof HTMLInputElement && el.type === "radio";
// The press of what was chosen in the group of one choice that `on` chooses in: its
// checked radio, or its open disclosure's summary.
function chosenWith(on: Element | null) {
  const member = on?.matches("summary") ? on.parentElement : on;
  if (!(isRadio(member) || member instanceof HTMLDetailsElement)) return null;
  const group = groupOf(member);
  const chosen = [
    ...(member.getRootNode() as Document | ShadowRoot).querySelectorAll<HTMLElement>(
      "input[type=radio]:checked, details[name][open]",
    ),
  ].find((each) => {
    if (each === member) return true;
    const [scope, name] = groupOf(each) ?? [];
    return group !== null && scope === group[0] && name === group[1];
  });
  return chosen instanceof HTMLDetailsElement
    ? chosen.querySelector<HTMLElement>(":scope > summary")
    : (chosen ?? null);
}

// Wherever the second click landed: its press can drag on past the control, whose click
// then lands on what holds both ends, or meet other words that the first click moved there.
function takeBack({ acts, ...first }: FirstClick) {
  for (const undo of acts.reverse()) undo();
  // One the log refused, or that was undone since, is back already.
  if (acts.length) return;
  const [on, chosen] = [first.on?.deref() ?? null, first.chosen?.deref()];
  if (chosen && chosen !== on) chosen.click();
  else if (on instanceof HTMLElement && on.matches(TOGGLES)) on.click();
  else if (isRadio(on) && !first.chosen && !drawnByWidget(on)) {
    on.checked = false;
    for (const type of ["input", "change"])
      on.dispatchEvent(new Event(type, { bubbles: true }));
  }
}

/** Hears the page's clicks while its scope stands. `recorded` notes what a press had a
 *  widget record, and how to undo it. */
export const makeFirstClick = Effect.gen(function* () {
  const signal = yield* Effect.abortSignal;
  let first: FirstClick | null = null;
  document.addEventListener(
    "click",
    (click) => {
      // A drag is a pointer's; the keyboard's own activation of the control is not one and
      // is read the one way every press claim reads it (base/pointer.js).
      if (pressIsKeyboardActivation(click)) return;
      const before = first;
      const control = pressedControl(click);
      const words = selectedWords(click, control);
      if (words && control) {
        click.stopPropagation();
        click.preventDefault();
      }
      // A label's click clicks its control too.
      if (control && before?.label && control === before.on?.deref()) return;
      if (click.detail > 1) {
        if (!words) return;
        first = null;
        if (before) takeBack(before);
        return;
      }
      const label = control instanceof HTMLLabelElement;
      const on = label ? control.control : control;
      const chosen = chosenWith(on);
      const around = new Set(
        click.composedPath().map((node) => (node instanceof Element ? node.id : "")),
      );
      first = words
        ? null
        : {
            on: on && new WeakRef(on),
            label,
            chosen: chosen && new WeakRef(chosen),
            around,
            acts: [],
          };
    },
    { capture: true, signal },
  );
  hearInputs(() => (first = null), signal, ["keydown"]);
  return {
    recorded: (widget: string, undo: () => void) => {
      if (first?.around.has(widget)) first.acts.push(undo);
    },
  };
});
