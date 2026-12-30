/* What tests/e2e/browser/navigation/key-scopes.spec.ts does inside the page: the keys it
   gives elements of its own (keyboard.ts, `giveKeys`) and what their presses ran, the
   native layers it opens, where it hears the user go and their focus show, the keys the
   page's own listeners answer, and the browser's own back. A run of most commands here
   counts in its element's `data-runs`, which the test reads with `expect`. */
import { documentRuntime, nativeLayers, onLocationChange } from "/runtime/check-api.js";
import { mountShadowRoot, shownFocus } from "/runtime/widget-api.js";
import { Atom } from "/vendor/effect-ui.js";
import { ids } from "./commands_ran.js";
import { giveKeys } from "./keyboard.js";

const counted = (element: HTMLElement) => () => {
  element.dataset.runs = String(Number(element.dataset.runs ?? 0) + 1);
};

/** Give `element` one command that each of `keys` runs. */
export function countRuns(element: HTMLElement, keys: readonly string[]): void {
  giveKeys(element, {
    title: "Counted",
    rows: [
      { command: "test.counted", keys, title: "Count a run", run: counted(element) },
    ],
  });
}

/** Give `button` an Escape step that runs once: as it runs, its owner declares it
 *  unavailable. */
export function giveOneStep(button: HTMLElement): void {
  const declare = (does: "runs" | "unavailable") =>
    giveKeys(button, {
      title: "Inside the dialog",
      rows: [
        {
          command: "test.inner",
          keys: ["Escape"],
          title: "Take the inner step",
          does,
          run: () => {
            counted(button)();
            declare("unavailable");
          },
        },
      ],
    });
  declare("runs");
}

/** Move `host`'s children into a widget's shadow stage on it (`mountShadowRoot`), which
 *  hears the native layers that open in it. */
export function stageChildren(host: Element): void {
  mountShadowRoot(host, [...host.childNodes]);
}

const topLayer = () => nativeLayers().at(-1)?.root ?? null;
let ordered: HTMLDialogElement[] = [];

/** Open a modal whose autofocused control opens a second modal as the browser's
 *  focusing steps focus it, then open the first again: whether the second stands on
 *  top after the nested opening (`nested`) and after the repeat (`idempotent`). The
 *  modals stay open, for `closeOrderedModals` in a later task. */
export function openModalFromFocus(): { nested: boolean; idempotent: boolean } {
  const first = document.createElement("dialog");
  const second = document.createElement("dialog");
  const focus = document.createElement("button");
  focus.autofocus = true;
  focus.textContent = "Focus opens the second modal";
  first.append(focus);
  document.body.append(first, second);
  focus.addEventListener("focus", () => second.showModal(), { once: true });
  first.showModal();
  const nested = topLayer() === second;
  first.showModal();
  const idempotent = topLayer() === second;
  ordered = [second, first];
  return { nested, idempotent };
}

/** Close the modals `openModalFromFocus` opened, newest first. */
export function closeOrderedModals(): void {
  for (const modal of ordered) modal.close();
  ordered = [];
}

let nested: { outer: HTMLDialogElement; inner: HTMLDialogElement } | null = null;

/** Open a modal and a second one over it, in one task. */
export function openNestedModals(): void {
  const outer = document.createElement("dialog");
  const inner = document.createElement("dialog");
  document.body.append(outer, inner);
  outer.showModal();
  inner.showModal();
  nested = { outer, inner };
}

/** Close the inner of the modals `openNestedModals` opened, in a later task than it
 *  opened in, as a user closes it: whether the outer then stands on top. Both go. */
export function closeInnerModal(): boolean {
  if (!nested) throw new Error("no nested modals are open");
  const { outer, inner } = nested;
  inner.close();
  const restored = topLayer() === outer;
  outer.close();
  outer.remove();
  inner.remove();
  nested = null;
  return restored;
}

/** Show a popover in a widget's stage, then hide and show it again in one task, with
 *  no read in between: whether it stood on top once shown (`declared`), left the stack
 *  once hidden (`retired`), and stood on top again as an entry of its own (`fresh`). */
export function reopenStagedPopover(): {
  declared: boolean;
  retired: boolean;
  fresh: boolean;
} {
  const host = document.createElement("div");
  const popover = document.createElement("div");
  popover.popover = "auto";
  popover.textContent = "Reopened popover";
  mountShadowRoot(host, [popover]);
  document.body.append(host);
  popover.showPopover();
  const declared = topLayer() === popover;
  popover.hidePopover();
  const retired = nativeLayers().every((layer) => layer.root !== popover);
  popover.showPopover();
  const fresh = topLayer() === popover;
  popover.hidePopover();
  host.remove();
  return { declared, retired, fresh };
}

let arrivals: [string | null, string][] | null = null;

/** Start recording each change of where the user is (`onLocationChange`), as whether
 *  it put them on a datum's line and what moved them there, for `arrivalsHeard`. */
export function hearArrivals(): void {
  const heard: [string | null, string][] = (arrivals = []);
  onLocationChange((node, cause) =>
    heard.push([node?.matches("[data-lf-item]") ? "line" : null, cause]),
  );
}

/** Each change `hearArrivals` has recorded, in order. */
export function arrivalsHeard(): [string | null, string][] {
  if (!arrivals) throw new Error("hearArrivals before reading what it heard");
  return arrivals;
}

/** Follow where the page shows the user's keyboard focus (`shownFocus`) through `get`
 *  for the rest of the page's life, as a widget that rings by it does. */
export function followShownFocus(): void {
  documentRuntime.registry.mount(Atom.make(shownFocus));
}

let answered = 0;

/** Have `element` answer each press of `keys` with a keydown listener of its own, as a
 *  page widget or a chrome control does, declaring nothing to Leaf: it prevents the
 *  press and counts it, from zero, for `answeredAndRan`. */
export function answerKeys(element: HTMLElement, keys: readonly string[]): void {
  answered = 0;
  element.addEventListener("keydown", (event) => {
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    answered += 1;
  });
}

/** How many presses the listeners `answerKeys` gave have answered, and the id of each
 *  command the page said it ran since the last reading (`commands_ran.record`). */
export function answeredAndRan(): [number, string[]] {
  return [answered, ids()];
}

/** How many close requests the browser's own back has taken, which the test's init
 *  script `browser_back` stands for and counts. */
export function browserBacks(): number {
  const back: unknown = Reflect.get(window, "lfBrowserBack");
  const taken: unknown =
    back instanceof Object ? Reflect.get(back, "taken") : undefined;
  if (typeof taken !== "number")
    throw new Error("nothing stands for the browser's own back");
  return taken;
}

/** Whether the page's selection is gone, or the browser's own back took the close
 *  request that would have let go of it. */
export function selectionGoneOrBack(): boolean {
  return !getSelection()?.toString() || browserBacks() > 0;
}
