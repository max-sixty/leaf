/* The clicks that end a press for words. One that lands on a control is stopped, so a drag
   over a label's words works nothing. One that is a double-click's second also takes back
   what the first did.

   A browser selects the word at the second press, after the first click has worked the
   control the word names. Waiting on every press for a second would slow them all, so the
   first click acts at once, and the one that selects words leaves the page as it stood
   before the first. What a widget around the words recorded is undone, which puts back
   even an answer not yet given. Where nothing was recorded, a toggle is pressed again,
   and a radio gives its group back the choice it had. Neither is done by letting the
   second click through, which drops the selection in WebKit.

   Only recorded acts, ticks, radios and folds go back. A button's work, a tab, and a radio
   with nothing chosen before it whose choice only its widget holds stay as the first
   click left them. */
import { Effect } from "/vendor/effect-ui.js";
import { pressIsKeyboardActivation } from "../../base/pointer.js";
import { TOGGLES } from "../../dom/control-selectors.js";
import { hearInputs } from "../../dom/user-inputs.js";
import {
  drawnByWidget,
  pressedControl,
  selectedWords,
} from "../../dom/widget-elements.js";

type FirstClick = Readonly<{
  control: Element | null;
  /** What the control works: a label's own control, or itself. */
  on: Element | null;
  /** The radio of its group that was chosen, where it is one. */
  chosen: HTMLInputElement | null;
  acts: { widget: string; takeBack: () => boolean }[];
}>;

const isRadio = (el: Element | null): el is HTMLInputElement =>
  el instanceof HTMLInputElement && el.type === "radio";
const chosenBeside = (radio: HTMLInputElement) =>
  [
    ...(
      radio.getRootNode() as Document | ShadowRoot
    ).querySelectorAll<HTMLInputElement>(
      `input[type=radio][name="${CSS.escape(radio.name)}"]:checked`,
    ),
  ].find(({ form }) => form === radio.form) ?? null;

function takeBack({ control, on, chosen, acts }: FirstClick, click: MouseEvent) {
  const around = new Set(
    click.composedPath().map((node) => (node instanceof Element ? node.id : "")),
  );
  const undone = acts
    .filter(({ widget }) => around.has(widget))
    .reverse()
    .filter((act) => act.takeBack());
  if (undone.length || control !== pressedControl(click)) return;
  if (on instanceof HTMLElement && on.matches(TOGGLES)) on.click();
  else if (!isRadio(on) || chosen === on) return;
  else if (chosen) chosen.click();
  else if (!drawnByWidget(on)) {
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
      if (control && control !== before?.control && control === before?.on) return;
      if (click.detail > 1) {
        if (!words) return;
        first = null;
        if (before) takeBack(before, click);
        return;
      }
      const on = control instanceof HTMLLabelElement ? control.control : control;
      const chosen = isRadio(on) ? chosenBeside(on) : null;
      first = words ? null : { control, on, chosen, acts: [] };
    },
    { capture: true, signal },
  );
  hearInputs(() => (first = null), signal, ["keydown"]);
  return {
    recorded: (widget: string, undo: () => boolean) => {
      first?.acts.push({ widget, takeBack: undo });
    },
  };
});
