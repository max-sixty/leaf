/* Compiled from pointer.ts by build/typescript.mjs; edit that file. */ /* The user's pointer: the one unrounded position shared by hit-test consumers, and
   whether it is a finger. */
import { isNode } from "../lib/shadow-tree.js";
const nowhere = { x: -1, y: -1 };
let last = {
  ...nowhere,
  // The pointer that gave the position, by its `pointerId`.
  source: null                 ,
  // Whether that pointer still stands there, which a finger does only while it is down.
  rests: false,
};

// Read pointer events rather than legacy mouse events, whose client coordinates are
// rounded away from the point the browser hit-tested. A snapshot keeps consumers from
// becoming another writer of the position they read.
const remember = (ev              ) => {
  // As layout moves what stands under a finger's last tap, WebKit sends a mouse's move
  // to that same point, where nothing rests.
  const { x, y } = last;
  if (ev.type === "pointermove" && ev.clientX === x && ev.clientY === y) return;
  last = { x: ev.clientX, y: ev.clientY, source: ev.pointerId, rests: true };
};
if (typeof document !== "undefined") {
  document.addEventListener("pointermove", remember, { capture: true });
  // A finger can arrive already down, with no preceding pointermove. The press is its
  // position too, and for a tap it is the only statement of it.
  document.addEventListener("pointerdown", remember, { capture: true });
  // A mouse that left the window stands over nothing in it, as `:hover` says once it
  // goes: the browser sends `pointerout` with nothing to relate it to. A finger's out,
  // after every lift, keeps its tap's position. A pointer the browser takes over, as it
  // does to scroll with a finger or a pen, ends in `pointercancel` rather than a press,
  // and what stood under the point it set off from has moved away, so where that
  // pointer gave the position, the user stands over nothing here, as with a mouse that
  // left. Another pointer's cancel, such as a finger's while a mouse moves, leaves the
  // position its own pointer gave.
  document.addEventListener(
    "pointerout",
    (ev) => {
      if (ev.relatedTarget) return;
      const { source, rests, ...at } = last;
      const gone = ev.pointerType === "mouse" ? nowhere : at;
      last = { ...gone, source, rests: rests && ev.pointerId !== source };
    },
    { capture: true },
  );
  document.addEventListener(
    "pointercancel",
    (ev) => {
      if (ev.pointerId === last.source) last = { ...last, ...nowhere };
    },
    { capture: true },
  );
}

// Where the pointer stands, or -1 on each axis where it stands over nothing here.
export const pointerAt = () => ({ x: last.x, y: last.y });
// The same, or nowhere once a finger has lifted: what stands where it last tapped may
// have come there since, as when the keyboard closes.
export const pointerRestsAt = () => (last.rests ? pointerAt() : nowhere);

// Whether the user's primary pointer is a finger, as the theme's `(pointer: coarse)`
// rules ask it: the query itself, so a surface that follows a change can listen on it.
export const coarsePointer                                              =
  typeof matchMedia === "function"
    ? matchMedia("(pointer: coarse)")
    : {
        matches: false,
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent: () => false,
      };

// Whether a press event was made by the keyboard rather than by the pointer, asked of
// the event itself. A `click` with no click count is Enter or Space on the control, or
// the page's own `element.click()` standing for one — a keyboard route — while every
// mousedown, mouseup, dblclick and counted click follows a physical press. A mode that
// captures presses across the whole document has to let the keyboard one through: it
// belongs to the control it is on, whatever the pointer did a moment ago, and a mode
// that eats it makes the control unreachable from the keyboard for as long as the claim
// stands.
export const pressIsKeyboardActivation = (event         ) =>
  event.type === "click" && !event.detail;

/** The DOM origin across shadow roots; a window-only event has no DOM source. */
export const eventSource = (event       )              =>
  event.composedPath().find((node) => isNode(node)) ?? null;
