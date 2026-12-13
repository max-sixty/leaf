/* Compiled from code-copy.ts by build/typescript.mjs; edit that file. */ /* Blocks of source text own a copy control at their top right: every document code
   block, and every block a widget declares, such as a code listing or a draft's
   Markdown.
   Document controls stand in chrome so authored sibling selectors keep their meaning.
   Runtime prose keeps its control beside the source, inside its surface's interaction
   boundary, so pressing Copy neither dismisses the surface nor falls behind it.
   A declared block carries `data-lf-copy`, naming what it holds, and its `lfCopy()`
   returns its text, the source the widget drew line numbers, annotations or other words
   over; its control stands right after it, in the widget's tree, or last in the
   toolbar the widget draws over the block (`lfBar`), as a draft's editing marks
   and a code listing's notes mark share Copy's corner. A block the widget draws
   needs no import from Leaf; declaring the widget's own host, as a draft does, takes
   `keeps` for the attribute and `declare` for `lfCopy` and `lfBar`. Sources read their current text on activation. CSS
   anchors keep the control at the block's right edge (block-controls.js). Widgets
   connect their final styled block before requesting the control.
   Enter on a block the user is on copies it. Its scope stands with the document around
   the user, after any scope the block's owner names on it, and only while the user is
   on a block with Copy, as where they are says (`copyKeys`), so the hints, the command
   reference and `aria-keyshortcuts` name it there. A link or button inside the block
   keeps its own Enter, and a document block's control stays out of the Tab sequence. A document code block is a Tab stop whether or not the browser
   has drawn it, and Tab onto one the browser skipped prepares Copy as focus lands.
   Focus need not be on the control, so every copy's result also takes the status
   line.
   A document block's control stands in chrome and passes under the page's sticky
   headers as block-controls.js says.
   The control follows the common pattern for code copy: hidden at rest, and shown while
   a pointer is over the block or the user is on it. A finger has no hover, so a tap on
   the block stands the user on it and shows the control, the touch form of the same
   reveal. Shown, it is a toolbar of one mark (integration.css, `.lf-mark-bar`) just
   inside the block's top-right corner, so whatever shows the block shows it whole, and
   it covers the first line's last words only while it shows. The control takes no
   room, since room made for it would move the page's content (`../../AGENTS.md`,
   "Nothing Leaf draws moves the page's content"). */
import { capitalized } from "../lib/words.js";
import { copyControl } from "../transport/copy-control.js";
import { watchArrivals } from "../dom/arrivals.js";
import { LAYOUT } from "../lib/widget-events.js";
import {
  aimControl,
  anchorControl,
  pressedElsewhere,
  readStand,
  releaseControl,
  revealControl,
  standInChrome,
  tabFromBlock,
} from "./block-controls.js";
import { leafSurface } from "../readings/passages.js";
import { authorWrote } from "../base/ui-marks.js";
import { skipped, upFrom } from "../lib/shadow-tree.js";
import { nextRender, sizeObserver } from "../lib/frame-pass.js";
import { focusDestination, onCurrentLocation } from "../dom/focus.js";
import { move } from "../dom/dom-move.js";
import { claimReachStop, focused, releaseReachStop } from "../dom/focus.js";
import { Atom } from "/vendor/effect-ui.js";
import { createStateAtom } from "../base/state-atom.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { randomId } from "../base/ids.js";
import { DOCUMENT } from "../dom/keyboard/key-location.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";
import { sayRan } from "../dom/keyboard/key-scopes.js";
import { keyReading } from "../dom/keyboard/shown-keys.js";
import { ariaKeys } from "../dom/keyboard/bindings.js";
import { keeps } from "../lib/keeps.js";
import { DATA_BODY } from "../readings/syntax.js";

const controls = new WeakMap                                         ();
const wired = new WeakMap                          ();
// Observe only deferred document blocks. Opening a disclosure or a hidden panel gives
// its blocks boxes again; prepare that batch without polling hidden DOM.
const deferred = new WeakSet();
let prepareDocumentBlocks                             ;
const revealed = sizeObserver((entries) => {
  // Preparing controls changes scroll reach and can resize other observed boxes.
  // Leave the observer's delivery loop before writing those changes.
  nextRender(() =>
    prepareDocumentBlocks(
      entries.map(({ target }) => target).filter((target) => deferred.has(target)),
    ),
  );
});
// Each block whose Copy takes Enter, with what it holds and the name its press is
// addressed by.
const copyable = createStateAtom                                                    (
  new Map(),
);

// Focus can reveal and scroll a source before the observer's next task. Its keyboard
// route must see the control in that same gesture, widgets included. A document
// block's control stands in chrome, outside its block, so it shows for the block's
// focus by following this reading. A copy through the selection command leaves the
// block for its own field and comes back in one task, so the class follows where that
// task leaves the user rather than each reading in it.
let focusedCopy                     = null;
let wantedCopy                     = null;
let showing = false;
onCurrentLocation((node) => {
  wantedCopy = node && wired.has(node) ? (controls.get(node) ?? null) : null;
  if (!showing) {
    showing = true;
    queueMicrotask(() => {
      showing = false;
      if (wantedCopy === focusedCopy) return;
      focusedCopy?.classList.remove("lf-code-copy-focused");
      wantedCopy?.classList.add("lf-code-copy-focused");
      focusedCopy = wantedCopy;
    });
  }
  for (let at = node; at; at = upFrom(at)) {
    if (deferred.has(at) && !skipped(at)) prepareDocumentBlocks([at]);
    const copy = controls.get(at);
    if (copy) return revealControl(copy, at);
  }
});

// `noun` names what the block holds, in the control's label and its result.
function prepareCodeBlock(pre         , source              , noun        ) {
  let copy = controls.get(pre);
  if (!copy) {
    const control = copyControl("lf-code-copy", {
      role: "mark",
      label: `Copy ${noun}`,
      success: `${capitalized(noun)} copied`,
      error: `Unable to copy ${noun}`,
    });
    // Alone, the mark is a toolbar of its own (controls.css); a seat that holds it
    // among other marks, as a draft's toolbar does, takes this away.
    control.toggleAttribute("data-lf-bar", true);
    control.addEventListener(
      "click",
      (event) => {
        // A tap on a hidden control's corner reveals it; only a later press copies.
        if (pressedElsewhere(event, control)) {
          event.preventDefault();
          event.stopImmediatePropagation();
        } else keeps(control, "value", source());
      },
      { capture: true },
    );
    pre.addEventListener("pointerdown", (event) => {
      if (
        event instanceof PointerEvent &&
        event.pointerType === "touch" &&
        control.isConnected
      )
        focusDestination(pre, "move");
    });
    pre.addEventListener("pointerenter", () => revealControl(control, pre));
    controls.set(pre, control);
    copy = control;
  }
  return anchorControl(copy, pre);
}

// Declared on each arrival, since leaving withdraws it (`withdrawCopy`). A widget
// renders a new block each time.
function declareCopy(pre         , noun        ) {
  const standing = copyable.peek().get(pre);
  if (standing?.noun === noun) return;
  const of = standing?.of ?? randomId();
  copyable.set(new Map(copyable.peek()).set(pre, { noun, of }));
}
function withdrawCopy(pre         ) {
  const left = new Map(copyable.peek());
  if (left.delete(pre)) copyable.set(left);
}
// Enter copies the block the user is on.
const copyKeys = Atom.make((get) => {
  const on = focused(get);
  const block = on && get(copyable.atom).get(on);
  return block
    ? [
        {
          scope: DOCUMENT,
          of: block.of,
          title: "On a code block",
          stands: "around"         ,
          rows: [
            {
              command: "code.copy",
              title: `copy ${block.noun}`,
              keys: ["Enter"],
              does: "runs"         ,
            },
          ],
        },
      ]
    : [];
});

// The block the user is on names the keys that copy it, as the keyboard reads them there.
const copyNamed = Atom.make((get) => {
  const on = focused(get);
  const block = on && get(copyable.atom).get(on);
  if (!block) return null;
  const keys = (keyReading(get)?.reading.bindings ?? [])
    .filter(({ to }) => to.scope === DOCUMENT && to.of === block.of)
    .map(({ binding }) => binding);
  return { pre: on, keys: ariaKeys(keys) };
});

// A declared block's control stands after it, in the widget's tree, as a toolbar of its
// own (`data-lf-bar`), until the block leaves or stops declaring. Standing it there is a
// sibling arriving beside the block, which asks again, so a block whose control already
// stands is passed by. A block whose widget draws a toolbar of its own marks over it
// (`lfBar`, a `.lf-mark-bar` the widget places and shows) takes Copy as that toolbar's
// last mark instead, in the toolbar's frame. Where Copy stands and the frame it wears
// are settled together, on each arrival and each `lf-layout`: the widget's renderer
// may add a mark after Copy, or empty the toolbar, which takes Copy out with it.
const DECLARED = "[data-lf-copy]";
// The toolbar Copy joins, where the block names one still in the page: a toolbar the
// widget's renderer has taken out is none.
const barOf = (block         ) =>
  block instanceof HTMLElement && block.lfBar?.isConnected ? block.lfBar : undefined;
const standing = (block         , copy                     ) => {
  const bar = barOf(block);
  return bar
    ? copy?.parentNode === bar &&
        !copy.nextElementSibling &&
        !copy.hasAttribute("data-lf-bar")
    : copy?.previousSibling === block && copy.hasAttribute("data-lf-bar");
};
// A tap that stands the user on the block shows its toolbar under the finger; only a
// press that began on the toolbar presses one of its marks, as with a lone Copy. The
// guard hears the click on the document, ahead of every handler of a mark: a mark a
// widget's view draws hears its own press, and Effect UI hears clicks on the root
// element.
const guardedBars = new WeakSet             ();
document.addEventListener(
  "click",
  (event) => {
    const bar = event.composedPath().find((node) => guardedBars.has(node));
    if (bar instanceof Element && pressedElsewhere(event, bar)) {
      event.preventDefault();
      event.stopPropagation();
    }
  },
  { capture: true },
);
const guardBar = (bar             ) => guardedBars.add(bar);
function prepareDeclaredBlocks(blocks           ) {
  const prepared = blocks
    .filter((block) => !standing(block, controls.get(block)))
    .map((block) => {
      const noun = block.getAttribute("data-lf-copy");
      if (noun === null) throw new Error("A declared copy block needs data-lf-copy");
      return {
        block,
        noun,
        pending: prepareCodeBlock(
          block,
          () => {
            if (!block.lfCopy) throw new Error("A declared copy block needs lfCopy()");
            return block.lfCopy();
          },
          noun,
        ),
      };
    });
  for (const { block, noun, pending } of prepared) {
    const copy = aimControl(pending);
    const bar = barOf(block);
    copy.toggleAttribute("data-lf-bar", !bar);
    if (bar) {
      guardBar(bar);
      move(bar, copy, null);
    } else {
      const parent = block.parentNode;
      if (!parent) continue;
      move(parent, copy, block.nextSibling);
    }
    declareCopy(block, noun);
  }
}

export function watchCodeBlocks() {
  // Written in the frame's pass, from where the user stands once the task that moved
  // them has ended: a copy without the clipboard API takes focus away and back within
  // one task, which would take the name off the block and put it back.
  let named                 = null;
  let latest                              = null;
  let queued = false;
  const name = () => {
    queued = false;
    if (named !== latest?.pre) keeps(named, "aria-keyshortcuts", null);
    named = latest?.pre ?? null;
    keeps(named, "aria-keyshortcuts", latest?.keys);
  };
  documentRuntime.registry.subscribe(
    copyNamed,
    (now) => {
      latest = now;
      if (!queued) nextRender(name);
      queued = true;
    },
    { immediate: true },
  );
  declareKeys(copyKeys, (row, { of }, binding) => {
    const block = [...copyable.peek()].find(([, copy]) => copy.of === of)?.[0];
    const copy = block && controls.get(block);
    if (!copy) return;
    sayRan(row, binding);
    copy.click();
  });
  watchArrivals(DECLARED, ["data-lf-copy"], {
    arriveBatch: prepareDeclaredBlocks,
    leave(block) {
      controls.get(block)?.remove();
      withdrawCopy(block);
    },
  });
  // A widget that declares, changes or withdraws its toolbar after its block arrived
  // says `lf-layout` (effect-widget.js, `declare`), and Copy stands again.
  document.addEventListener(LAYOUT, (event) => {
    const [block] = event.composedPath();
    if (block instanceof Element && block.matches(DECLARED))
      prepareDeclaredBlocks([block]);
  });
  // A block a widget draws is its renderer's notation, not one of the author's code
  // blocks. Its module declares the block that holds its source (`data-lf-copy`).
  prepareDocumentBlocks = (blocks) => {
    // Read every source before anchor names and connected controls change layout.
    const prepared = blocks
      .filter((pre) => {
        if (!authorWrote(pre)) return false;
        claimReachStop(pre);
        if (skipped(pre)) {
          if (!wired.has(pre) && !deferred.has(pre)) {
            deferred.add(pre);
            revealed.observe(pre);
          }
          return false;
        }
        if (deferred.delete(pre)) revealed.unobserve(pre);
        return true;
      })
      .map((pre) => ({
        pre,
        pending: prepareCodeBlock(
          pre,
          () => {
            const code = pre.querySelector(":scope > code");
            if (!code) throw new Error("The code block no longer holds its source");
            return code.textContent;
          },
          "code",
        ),
        stand: readStand(pre),
      }));
    for (const { pre, pending, stand } of prepared) {
      const copy = aimControl(pending);
      // Runtime surfaces keep their controls inside their own interaction boundary;
      // a press on a control in document chrome would dismiss an open panel.
      const parent = pre.parentNode;
      if (!parent) continue;
      if (leafSurface(pre)) move(parent, copy, pre.nextSibling);
      else standInChrome(copy, pre, stand);
      keeps(copy, "tabindex", -1);
      if (!wired.has(pre)) {
        const events = new AbortController();
        wired.set(pre, events);
        declareCopy(pre, "code");
        const options = { signal: events.signal };
        tabFromBlock(copy, pre, events.signal);
        pre.addEventListener(
          "pointerenter",
          () => copy.classList.toggle("lf-code-copy-hover", true),
          options,
        );
        pre.addEventListener(
          "pointerleave",
          () => copy.classList.toggle("lf-code-copy-hover", false),
          options,
        );
      }
    }
  };
  // A widget's data body is no document block: its module draws it, and declares the
  // block it draws.
  watchArrivals(`pre:has(> code):not(${DECLARED}, ${DATA_BODY})`, ["style"], {
    arriveBatch: prepareDocumentBlocks,
    leave(pre) {
      if (deferred.delete(pre)) revealed.unobserve(pre);
      wired.get(pre)?.abort();
      wired.delete(pre);
      const copy = controls.get(pre);
      if (copy === focusedCopy) focusedCopy = null;
      if (copy === wantedCopy) wantedCopy = null;
      if (copy?.matches(".lf-code-copy-hover, .lf-code-copy-focused"))
        copy.classList.remove("lf-code-copy-hover", "lf-code-copy-focused");
      if (copy) releaseControl(copy);
      releaseReachStop(pre);
      withdrawCopy(pre);
    },
  });
}
