/* Compiled from render_controls.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/render-controls.spec.ts and
   tests/e2e/journeys/sample-practice.spec.ts do inside the page. */
import { stand } from "../../dev/leaf_dev/in_page/contributions.js";
import { newStop, seenStop } from "../../dev/leaf_dev/in_page/focus_rings.js";
import { closeNativeLayer, showNativeLayer } from "/runtime/check-api.js";
import { focusDestination, scrollIntoView } from "/runtime/widget-api.js";

/** Both readings of a Tab's landing in one round trip: whether the stop is new, and for
 *  a new one, what it shows of where the keyboard is. */
export function walkedStop()


  {
  const stop = newStop();
  return [stop, stop === "new" ? seenStop() : null];
}

/** Stand a control with a count of two on `#custom`, keyed `counted-custom`: a batch
 *  of work a contributor counts in the margin. */
export function contributeCountedBatch()       {
  stand("counted-custom", "custom", {
    entries: [{ key: "batch", glyph: "B", label: "Batch", count: 2 }],
  });
}

/** Bring `sample`'s foot clear of the chrome at the window's foot, as a landing of
 *  Leaf's does (`scrollIntoView`). */
export function landFoot(sample         )       {
  scrollIntoView(sample, { block: "end" });
}

// What a sample's own script does with Leaf's moves, run in the sample's page. The page's script logs each focus it sees as
// `iconFocusEvents`.
const byId = (id        ) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`no #${id} in the sample's page`);
  return element;
};
const inputOf = (layer         ) => {
  const input = layer.querySelector("input");
  if (!input) throw new Error(`#${layer.id} holds no field`);
  return input;
};
const focusLog = ()           => {
  const log          = Reflect.get(window, "iconFocusEvents");
  if (!Array.isArray(log)) throw new Error("the sample's page logs no focus");
  return log;
};

/** Move the user onto `element`, as a page's own script may with no input from the
 *  user (`focusDestination`). */
export function moveOnto(element         )       {
  focusDestination(element, "move");
}

/** In the sample's page, move to and reveal its controls, then open and close its
 *  dialog and its popover, as its own script may with no input from the user. */
export function moveWithoutInput()       {
  focusDestination(byId("child-control"), "move");
  scrollIntoView(byId("deep-control"));
  focusDestination(byId("deep-control"), "move");
  focusDestination(byId("svg-control"), "move");
  const dialog = byId("practice-modal");
  showNativeLayer(dialog);
  closeNativeLayer(dialog);
  const popover = byId("practice-popover");
  showNativeLayer(popover);
  closeNativeLayer(popover);
}

/** In the sample's page, answer the page around it: `attempt-child-focus` makes the
 *  moves `moveWithoutInput` makes, after a press of the page's own and opening the
 *  dialog both modal and not, and answers whether
 *  the sample's page then holds input, has been activated, and what focus it saw;
 *  `close-child-modal` closes both modals and answers whether it holds input. */
export function answerFocusAttempts()       {
  window.addEventListener("message", (event) => {
    if (event.data === "close-child-modal") {
      closeNativeLayer(byId("practice-inner-modal"));
      closeNativeLayer(byId("practice-modal"));
      parent.postMessage(
        { type: "closed-child-modal", focused: document.hasFocus() },
        "*",
      );
      return;
    }
    if (event.data !== "attempt-child-focus") return;
    focusLog().length = 0;
    document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    scrollIntoView(byId("deep-control"));
    focusDestination(byId("deep-control"), "move");
    focusDestination(byId("svg-control"), "move");
    const dialog = byId("practice-modal");
    for (const modal of [true, false]) {
      showNativeLayer(dialog, { modal });
      closeNativeLayer(dialog);
    }
    const popover = byId("practice-popover");
    showNativeLayer(popover);
    closeNativeLayer(popover);
    parent.postMessage(
      {
        type: "attempted-child-focus",
        focused: document.hasFocus(),
        activated: navigator.userActivation.hasBeenActive,
        focusEvents: focusLog(),
      },
      "*",
    );
  });
}

/** In the sample's page, open both modals, one inside the other, putting the user in
 *  each one's field. */
export function openNestedModals()       {
  for (const id of ["practice-modal", "practice-inner-modal"]) {
    const dialog = byId(id);
    showNativeLayer(dialog);
    focusDestination(inputOf(dialog), "move");
  }
}

/** In the sample's page, open the popover, put the user in its field and close it;
 *  with `fromNowhere`, first put the user nowhere. */
export function closeOwnPopover(fromNowhere         )       {
  if (fromNowhere) {
    focusDestination(document.body, "move");
    document.body.blur();
  }
  const popover = byId("practice-popover");
  showNativeLayer(popover);
  focusDestination(inputOf(popover), "move");
  closeNativeLayer(popover);
}
