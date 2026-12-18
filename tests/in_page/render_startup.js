/* Compiled from render_startup.ts by build/typescript.mjs; edit that file. */ /* What tests/journeys/test_render_startup.py draws inside the page. */
import { onClockTick, textNodesUnder } from "/runtime/check-api.js";
import { failSoft } from "/runtime/lib/failure.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";

let version = 0;
let healthy                = null;

// An element that draws as the page's clock ticks, where what it shows has moved.
const clockPaint = (paint                                ) =>
  class extends HTMLElement {
    #drawn                = null;
    #stop                      = null;
    #paint = () => {
      if (this.#drawn === version) return;
      this.#drawn = version;
      paint(this);
    };
    connectedCallback() {
      this.#paint();
      const stop = onClockTick(this.#paint);
      this.#stop = () => void stop();
    }
    disconnectedCallback() {
      this.#stop?.();
      this.#stop = null;
    }
  };

/** Put on the page four elements that draw as the page's clock ticks, each once what
 *  it shows has moved: three whose draws break once it has, by a read that throws to the
 *  page's error handler, a paint that breaks the element's render boundary, and work
 *  that breaks later under way (`PendingTaskEvent`), and one whose draw keeps on. What
 *  they show then moves. */
export function drawClockPaints()       {
  customElements.define(
    "lf-clock-read",
    clockPaint(() => {
      if (version) throw new Error("read broke");
    }),
  );
  customElements.define(
    "lf-clock-paint",
    clockPaint((element) => {
      if (version) failSoft(element, new Error("paint broke"));
    }),
  );
  customElements.define(
    "lf-clock-async",
    clockPaint((element) => {
      if (!version) return;
      const work = Promise.resolve().then(() => {
        throw new Error("async broke");
      });
      element.dispatchEvent(
        new PendingTaskEvent(
          work.then(
            () => undefined,
            (error         ) => failSoft(element, error),
          ),
        ),
      );
    }),
  );
  customElements.define(
    "lf-clock-healthy",
    clockPaint(() => {
      healthy = version;
    }),
  );
  for (const stage of ["read", "paint", "async", "healthy"])
    document.body.append(document.createElement(`lf-clock-${stage}`));
  version = 1;
}

/** Move what the clock's elements show on to `next`. */
export function moveClockShows(next        )       {
  version = next;
}

/** What the healthy element last drew. */
export function healthyDrew()                {
  return healthy;
}

/** Put bare words straight into `stage`'s shadow tree, as no widget may, and read the
 *  page's words under the body in the same task (`textNodesUnder`), which meets them. */
export function readBareStagedWords(stage         )       {
  if (!stage.shadowRoot) throw new Error("the stage has no shadow tree");
  stage.shadowRoot.append(document.createTextNode("Broken author words"));
  textNodesUnder(document.body);
}
