/* `c` pressed in a frame of the page's own, such as a mock-up under `page/`, comments on
   the frame. The browser gives a key pressed in a frame to the frame's document alone, so
   the words typed after that `c` would otherwise go nowhere.

   Leaf takes this one key there and leaves the frame every other, since the user may be
   playing or scrolling what it shows (the maintainer's choice). So it shows no key hints
   while the user is in a frame (focus.js, `documentHoldsKeys`). The keyboard weighs the
   `c` as it does one on the page: a field or a list focused inside the frame keeps it
   (focus.js, `keyControl`), and so does a listener of the frame's that prevents it before
   it reaches the frame's window, or there ahead of Leaf's.

   Leaf listens in each frame as it loads, before the user is in it, since moving from one
   frame to another tells this document nothing. A frame's `load` stays in its tree, so
   whatever opens a shadow root for the page or a widget calls `hearFrames` on it, as it
   does `hearLayers`. In a root a page's script attached, and inside a frame, Leaf hears no
   frame. */
import { Layer } from "/vendor/effect-ui.js";
import { handKey, pressOf } from "../../base/field-keys.js";
import { registered } from "../../lib/effect-helpers.js";
import { frameDocument, inputInFrame } from "../focus.js";
import { answers } from "./bindings.js";

// One listener each for every frame, which finds its frame from the window it was called
// on, so a window that loads twice is heard once.
const tell = ({ currentTarget, type }: Event) => {
  const { frameElement } = currentTarget as Window;
  if (frameElement) inputInFrame(frameElement as HTMLIFrameElement, type);
};
const comments = (event: KeyboardEvent) =>
  !event.defaultPrevented && answers("c", pressOf(event));
// The browser runs the draw that `tell` queues before the next listener hears the key, so
// the keyboard reads where the user is now.
const arrive = (event: KeyboardEvent) => void (comments(event) && tell(event));
// A `c` Leaf ran stops here, as it does everywhere else (base/field-keys.ts).
const run = (event: KeyboardEvent) => {
  if (comments(event) && handKey(event)) event.stopImmediatePropagation();
};

const loaded = ({ target }: Event) => {
  const view = frameDocument(target as Element)?.defaultView;
  if (!view) return;
  for (const type of ["focus", "pointerdown"])
    view.addEventListener(type, tell, { capture: true });
  view.addEventListener("keydown", arrive);
  view.addEventListener("keydown", run);
};
/** Hears `c` in each frame that loads in `root` from now on, until the returned stop. */
export function hearFrames(root: Document | ShadowRoot) {
  root.addEventListener("load", loaded, { capture: true });
  return () => root.removeEventListener("load", loaded, { capture: true });
}
/** Hears the document's frames, for as long as its root stands. */
export const documentFramesLayer = Layer.effectDiscard(
  registered(() => hearFrames(document)),
);
