/* Compiled from repaint.ts by build/typescript.mjs; edit that file. */ /* One frame for repainting the user's current location, contextual entry hints, and
   keyboard bindings. Boot supplies the ordered painters once every module has evaluated;
   callers only invalidate the frame via `repaint()`. A document supplies the painters it
   has: a live page paints current location, contextual hints and keys; an interactive
   export paints only its widgets' entry hints, close requests and keys. Keys run at both
   ends of the list, since a new declaration is read at the frame's head and the page-wide
   pass at its tail. No painter imports a feature's commands or schedules the full
   presenter while drawing its own geometry.

   Pending work is cleared before the painters run. An invalidation raised by a painter
   therefore queues another repaint, which the rendering loop runs before this frame
   paints, instead of being lost in the repaint being flushed.

   A focus move is the one change in where the user is that no state writer sees, so this
   owner asks for the frame itself, in every document that mounts it, on every change
   where they are publishes (focus.js, `onCurrentLocation`), a move inside a widget's
   shadow tree included: the ring, the line, and a box's focus hint all answer it. A
   chrome placement that puts the user back where they were publishes nothing: the margin
   moves a row between lanes when its target's scroller changes, and answering that as a
   move would paint the fixed chrome, whose layout pass asks for the next placement. */

import { onCurrentLocation, onFocusVisibility } from "./focus.js";
import { onDocumentKeyboardFocus } from "./focus-targets.js";
import { cancelRender, nextRender } from "../lib/frame-pass.js";



let painters                     = [];
let frame = 0;
let listening = false;

export function mountRepaint(list                    ) {
  painters = list;
  if (!list.length && frame) {
    cancelRender(frame);
    frame = 0;
  }
  if (!listening) {
    listening = true;
    onCurrentLocation(requestFrame);
    onFocusVisibility(requestFrame);
    onDocumentKeyboardFocus(requestFrame);
  }
  requestFrame();
}

function requestFrame() {
  // A capability can invalidate while its importing application is still being
  // constructed. Mount owns the first frame; the initial full paint reads the latest
  // current location when it can run.
  if (!painters.length || frame) return;
  frame = nextRender(() => {
    frame = 0;
    pass = ++passes;
    try {
      for (const paint of painters) paint();
    } finally {
      pass = 0;
    }
  });
}
// The pass running now, numbered, or 0 between passes, so a reading the painters of one
// pass has yet to read asks for no frame of its own (keyboard/control-keys.js,
// `paintedReaching`).
let passes = 0;
let pass = 0;
export const repaintPass = () => pass;

export function repaint() {
  requestFrame();
}
