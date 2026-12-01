/* An intentionally invalid renderer: complete state increments its current
 * count and appends its caption. Replaying it exposes both relative-state faults. */
import { keeps } from "/runtime/lib/keeps.js";

customElements.define(
  "lf-tally",
  class extends HTMLElement {
    #state;

    get state() {
      return this.#state;
    }
    set state(state) {
      this.#state = state;
      if (!state) return;
      keeps(
        this,
        "count",
        Number(this.getAttribute("count")) + Number(state.step.value),
      );
      this.querySelector("pre").append(state.caption.value);
    }
  },
);
