/* Compiled from startup_freshness.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/startup/test_freshness.py reads and draws inside the page. */
import { onClockTick, readApplication, readWidget } from "/runtime/check-api.js";
import { prepare } from "./widget_preparation.js";

/** Whether the page's authoritative reading says its agent is listening. */
export function listening()          {
  return readApplication().authoritative?.listening === true;
}

/** Whether the page's authoritative reading says its agent has stopped listening. */
export function stoppedListening()          {
  return readApplication().authoritative?.listening === false;
}

/** The verbs the page's reading of the widget `owner` holds a state for, in order, and
 *  the values its `choose` state holds. */
export function choiceState(owner         )                                       {
  const { state } = readWidget(owner);
  return { verbs: Object.keys(state).sort(), chosen: state["choose"]?.value };
}

let version = 0;
let paints = 0;

/** Put on the page a drawing that follows the page's clock as far as what it shows and
 *  never finishes: each time what it shows has moved, it paints and says the paint is
 *  under way (`prepare`), work nothing ever settles. It paints as it joins the page and
 *  again at the clock's next tick, which shows what has moved since. */
export function drawUnfinishedPaint()       {
  customElements.define(
    "lf-pending-paint",
    class extends HTMLElement {
      #drawn                = null;
      #stop                      = null;
      #paint = () => {
        if (this.#drawn === version) return;
        this.#drawn = version;
        paints += 1;
        prepare(this, `paint ${paints}`);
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
    },
  );
  document.body.append(document.createElement("lf-pending-paint"));
  version = 1;
}

/** Whether the drawing has painted at least `count` times. */
export function paintedTimes(count        )          {
  return paints >= count;
}
