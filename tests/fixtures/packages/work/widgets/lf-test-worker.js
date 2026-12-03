/* A plain-element worker draws its reported state and the report's note from its own
 * `state`, independent of the Atlas example's composition. */
import { effect, signal } from "/vendor/signals-core.js";
import { setChildLists, whileConnected } from "/runtime/widget-api.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";
import { CONNECT } from "/runtime/lib/widget-events.js";

customElements.define(
  "lf-test-worker",
  class extends HTMLElement {
    #state = signal(null);
    #stateSpan = null;
    #doingSpan = null;
    #gap = null;

    get state() {
      return this.#state.value?.value;
    }
    set state(value) {
      this.#state.value = { value };
    }

    connectedCallback() {
      if (!this._init) {
        this._init = true;
        this.line = document.createElement("div");
        keeps(this.line, "data-lf-gen", "1");
        this.#stateSpan = document.createElement("span");
        this.#stateSpan.className = "lf-state";
        this.#doingSpan = document.createElement("span");
        this.#doingSpan.className = "lf-doing";
        this.#gap = document.createTextNode(" ");
        this.append(this.line);
        whileConnected(this, () => effect(() => this.#draw()));
      }
      this.dispatchEvent(
        new Event(CONNECT, { bubbles: true, composed: true, cancelable: true }),
      );
    }

    #draw() {
      if (!this.isConnected) return;
      const reading = this.#state.value?.value;
      if (!reading) return;
      const { value: state, detail } = reading.state;
      keeps(this, "state", state);
      keepsText(this.#stateSpan, state ?? "");
      const children = [this.#stateSpan];
      if (detail?.text) {
        keepsText(this.#doingSpan, detail.text);
        children.push(this.#gap, this.#doingSpan);
      }
      setChildLists([[this.line, children]]);
    }
  },
);
