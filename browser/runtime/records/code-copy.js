/* Compiled from code-copy.ts by build/typescript.mjs; edit that file. */ /* Every document code block owns a copy control at its top right. A block a widget
   draws, such as a code listing or a draft's Markdown, draws its own Copy with it
   (`actionPress` with `PresentCopy`), in the toolbar the widget draws over the block.
   Document controls stand in chrome so authored sibling selectors keep their meaning.
   Runtime prose keeps its control beside the source, inside its surface's interaction
   boundary, so pressing Copy neither dismisses the surface nor falls behind it.
   Sources read their current text on activation. CSS anchors keep the control at the
   block's right edge (block-controls.js).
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
import { copyControl } from "../transport/copy-control.js";
import { watchArrivals } from "../dom/arrivals.js";
import {
  aimControl,
  anchorControl,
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
// Each block whose Copy takes Enter, with the name its press is addressed by.
const copyable = createStateAtom                              (new Map());

// Focus can reveal and scroll a source before the observer's next task. Its keyboard
// route must see the control in that same gesture. A document block's control stands
// in chrome, outside its block, so it shows for the block's focus by following this
// reading. A copy through the selection command leaves the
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

function prepareCodeBlock(pre         , source              ) {
  let copy = controls.get(pre);
  if (!copy) {
    const control = copyControl("lf-code-copy", {
      role: "mark",
      label: "Copy code",
      success: "Code copied",
      error: "Unable to copy code",
    });
    // Alone, the mark is a toolbar of its own (controls.css), whose presses
    // block-controls.js guards as every toolbar's.
    control.toggleAttribute("data-lf-bar", true);
    control.addEventListener("click", () => keeps(control, "value", source()), {
      capture: true,
    });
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

// Declared as the block is first prepared, until it leaves (`withdrawCopy`).
function declareCopy(pre         ) {
  if (copyable.peek().has(pre)) return;
  copyable.set(new Map(copyable.peek()).set(pre, randomId()));
}
function withdrawCopy(pre         ) {
  const left = new Map(copyable.peek());
  if (left.delete(pre)) copyable.set(left);
}
// Enter copies the block the user is on.
const copyKeys = Atom.make((get) => {
  const on = focused(get);
  const of = on && get(copyable.atom).get(on);
  return of
    ? [
        {
          scope: DOCUMENT,
          of,
          title: "On a code block",
          stands: "around"         ,
          rows: [
            {
              command: "code.copy",
              title: "copy code",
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
  const of = on && get(copyable.atom).get(on);
  if (!of) return null;
  const keys = (keyReading(get)?.reading.bindings ?? [])
    .filter(({ to }) => to.scope === DOCUMENT && to.of === of)
    .map(({ binding }) => binding);
  return { pre: on, keys: ariaKeys(keys) };
});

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
    const block = [...copyable.peek()].find(([, id]) => id === of)?.[0];
    const copy = block && controls.get(block);
    if (!copy) return;
    sayRan(row, binding);
    copy.click();
  });
  // A block a widget draws is its renderer's notation, not one of the author's code
  // blocks, and the widget draws its Copy with it.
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
        pending: prepareCodeBlock(pre, () => {
          const code = pre.querySelector(":scope > code");
          if (!code) throw new Error("The code block no longer holds its source");
          return code.textContent;
        }),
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
        declareCopy(pre);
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
  // A widget's data body is no document block: its module draws it.
  watchArrivals(`pre:has(> code):not(${DATA_BODY})`, ["style"], {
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
