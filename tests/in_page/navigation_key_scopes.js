/* Compiled from navigation_key_scopes.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/navigation/test_key_scopes.py does inside the page: the keys it
   gives elements of its own (keyboard.ts, `giveKeys`) and what their presses ran, the
   native layers it opens, where it hears the user go, the keys the page's own listeners
   answer, and the browser's own back. A run of most commands here counts in its
   element's `data-runs`, which the test reads with `expect`. */
import { nativeLayers, onCurrentLocation } from "/runtime/check-api.js";
import { shadowStage } from "/runtime/widget-api.js";
import { ids } from "./commands_ran.js";
import { giveKeys } from "./keyboard.js";

const counted = (element             ) => () => {
  element.dataset.runs = String(Number(element.dataset.runs ?? 0) + 1);
};

/** Give `element` one command that each of `keys` runs. */
export function countRuns(element             , keys                   )       {
  giveKeys(element, {
    title: "Counted",
    rows: [
      { command: "test.counted", keys, title: "Count a run", run: counted(element) },
    ],
  });
}

/** Give `element` a command of its own for each of `keys`, titled `Run outer <key>`. */
export function giveOuterKeys(element             , keys                   )       {
  giveKeys(element, {
    title: "Outer scope",
    rows: keys.map((key) => ({
      command: `test.outer-${key.toLowerCase()}`,
      keys: [key],
      title: `Run outer ${key}`,
      run: counted(element),
    })),
  });
}

/** Give `element` a command `key` would run, which can't run now. */
export function giveDeadKey(element             , key        )       {
  giveKeys(element, {
    title: "Inner scope",
    rows: [
      {
        command: `test.inner-${key.toLowerCase()}`,
        keys: [key],
        title: `Run inner ${key}`,
        does: "unavailable",
        run: counted(element),
      },
    ],
  });
}

/** Give `slider` a command of its own on ArrowDown, which sets it to 75. */
export function setByArrowDown(slider                  )       {
  giveKeys(slider, {
    title: "Exact control",
    rows: [
      {
        command: "test.control",
        keys: ["ArrowDown"],
        title: "Work this control",
        run: () => {
          slider.value = "75";
        },
      },
    ],
  });
}

/** Give `button` one of the repeated controls: F3 for `Work <label>`, and on the
 *  control labelled `Second`, F6 for a command no other control has. */
export function giveRepeatedControl(button             , label        )       {
  giveKeys(button, {
    title: "Repeated controls",
    rows: [
      {
        command: "test.repeated",
        keys: ["F3"],
        title: `Work ${label}`,
        run: counted(button),
      },
      ...(label === "Second"
        ? [
            {
              command: "test.second-only",
              keys: ["F6"],
              title: "Work only the second",
              run: counted(button),
            },
          ]
        : []),
    ],
  });
}

/** Give `button` an Escape step that runs once: as it runs, its owner declares it
 *  unavailable. */
export function giveOneStep(button             )       {
  const declare = (does                        ) =>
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

const recorded           = [];

/** Give `button` two commands by F2: First meaning, which runs, and Second meaning,
 *  which does what `second` says. A run records the button's id and its meaning. */
export function giveTwoMeanings(
  button             ,
  second                        ,
)       {
  const record = (what        ) => () => void recorded.push(`${button.id} ${what}`);
  giveKeys(button, {
    title: button.id,
    rows: [
      {
        command: "test.first",
        keys: ["F2"],
        title: "First meaning",
        run: record("first"),
      },
      {
        command: "test.second",
        keys: ["F2"],
        title: "Second meaning",
        does: second,
        run: record("second"),
      },
    ],
  });
}

/** What the commands `giveTwoMeanings` gave have run, in order. */
export function ran()           {
  return recorded;
}

/** Move `host`'s children into a widget's shadow stage on it (`shadowStage`), which
 *  hears the native layers that open in it. */
export function stageChildren(host         )       {
  shadowStage(host, [...host.childNodes]);
}

const topLayer = () => nativeLayers().at(-1)?.root ?? null;
let ordered                      = [];

/** Open a modal whose autofocused control opens a second modal as the browser's
 *  focusing steps focus it, then open the first again: whether the second stands on
 *  top after the nested opening (`nested`) and after the repeat (`idempotent`). The
 *  modals stay open, for `closeOrderedModals` in a later task. */
export function openModalFromFocus()                                           {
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
export function closeOrderedModals()       {
  for (const modal of ordered) modal.close();
  ordered = [];
}

let nested                                                                = null;

/** Open a modal and a second one over it, in one task. */
export function openNestedModals()       {
  const outer = document.createElement("dialog");
  const inner = document.createElement("dialog");
  document.body.append(outer, inner);
  outer.showModal();
  inner.showModal();
  nested = { outer, inner };
}

/** Close the inner of the modals `openNestedModals` opened, in a later task than it
 *  opened in, as a user closes it: whether the outer then stands on top. Both go. */
export function closeInnerModal()          {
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
export function reopenStagedPopover()



  {
  const host = document.createElement("div");
  const popover = document.createElement("div");
  popover.popover = "auto";
  popover.textContent = "Reopened popover";
  shadowStage(host, [popover]);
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

let arrivals                                   = null;

/** Start recording each change of where the user is (`onCurrentLocation`), as whether
 *  it put them on a datum's line and what moved them there, for `arrivalsHeard`. */
export function hearArrivals()       {
  const heard                            = (arrivals = []);
  onCurrentLocation((node, cause) =>
    heard.push([node?.matches("[data-lf-datum]") ? "line" : null, cause]),
  );
}

/** Each change `hearArrivals` has recorded, in order. */
export function arrivalsHeard()                            {
  if (!arrivals) throw new Error("hearArrivals before reading what it heard");
  return arrivals;
}

let answered = 0;

const answering = (element             , keys                   , then = () => {}) => {
  answered = 0;
  element.addEventListener("keydown", (event) => {
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    answered += 1;
    then();
  });
};

/** Have `element` answer each press of `keys` with a keydown listener of its own, as a
 *  page widget or a chrome control does, declaring nothing to Leaf: it prevents the
 *  press and counts it, from zero, for `answeredAndRan`. */
export function answerKeys(element             , keys                   )       {
  answering(element, keys);
}

/** Have `element` answer `key` as `answerKeys` does and draw itself anew as it
 *  answers: a copy saying `words` takes its place and the focus. */
export function answerKeyRedrawn(
  element             ,
  key        ,
  words        ,
)       {
  answering(element, [key], () => {
    const redrawn = element.cloneNode();
    redrawn.textContent = words;
    element.replaceWith(redrawn);
    redrawn.focus();
  });
}

/** How many presses the listeners `answerKeys` gave have answered, and the id of each
 *  command the page said it ran since the last reading (`commands_ran.record`). */
export function answeredAndRan()                     {
  return [answered, ids()];
}

const INVOKED = "lf-command-invoked"                                 ;
let back                           = null;

/** Stand a close watcher for the browser's own back before any the page makes from here
 *  on, counting each close request in which Leaf took no step. Chromium puts a watcher
 *  made with no user interaction since the last close request into the group before
 *  it, as Leaf's can be after a back gesture, and closes a whole group at once, so this
 *  one can close in the same request as Leaf's, which goes nowhere in the browser. */
export function watchBrowserBack()       {
  const watched = (back = { taken: 0 });
  let stepped = false;
  document.addEventListener(INVOKED, () => {
    stepped = true;
    setTimeout(() => (stepped = false));
  });
  new CloseWatcher().addEventListener("close", () => {
    if (!stepped) watched.taken += 1;
  });
}

/** How many close requests the browser's own back, which `watchBrowserBack` stood,
 *  has taken. */
export function browserBacks()         {
  if (!back) throw new Error("nothing stands for the browser's own back");
  return back.taken;
}

/** Whether the page's selection is gone, or the browser's own back took the close
 *  request that would have let go of it. */
export function selectionGoneOrBack()          {
  return !getSelection()?.toString() || browserBacks() > 0;
}
