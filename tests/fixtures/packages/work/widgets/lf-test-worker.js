/* An anonymous report consumer keeps clock and report identity tests independent
 * of the Atlas example's composition. */
import { effect, signal } from "/vendor/signals-core.js";
import {
  readReports,
  readWork,
  setChildren,
  whileConnected,
} from "/runtime/widget-api.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";
import { once } from "/runtime/lib/once.js";
import { CONNECT, DeferEvent } from "/runtime/lib/widget-events.js";

customElements.define(
  "lf-test-worker",
  class extends HTMLElement {
    #state = signal(null);
    #held = signal(false);
    #hold = null;
    #stateSpan = null;
    #doingSpan = null;
    #coldSpan = null;
    #heardSpan = null;
    #age = null;
    #gaps = [];

    get state() {
      return this.#state.value?.value;
    }
    set state(value) {
      this.#state.value = { value };
    }

    connectedCallback() {
      if (once(this)) {
        this.line = document.createElement("div");
        keeps(this.line, "data-lf-gen", "1");
        this.#stateSpan = document.createElement("span");
        this.#stateSpan.className = "lf-state";
        this.#doingSpan = document.createElement("span");
        this.#doingSpan.className = "lf-doing";
        this.#coldSpan = document.createElement("span");
        this.#coldSpan.className = "lf-cold";
        this.#coldSpan.textContent = "quiet";
        this.#heardSpan = document.createElement("span");
        this.#heardSpan.className = "lf-heard";
        this.#age = document.createElement("lf-age");
        this.#heardSpan.append("last heard ", this.#age);
        this.#gaps = [
          document.createTextNode(" "),
          document.createTextNode(" "),
          document.createTextNode(" "),
        ];
        this.append(this.line);
        whileConnected(this, () => effect(() => this.#draw()));
      }
      this.dispatchEvent(
        new Event(CONNECT, { bubbles: true, composed: true, cancelable: true }),
      );
    }

    defer() {
      if (this.#hold) throw new Error("Widget presentation is already deferred");
      const hold = (this.#hold = Promise.withResolvers());
      this.#held.value = true;
      this.dispatchEvent(new DeferEvent(hold.promise));
      return () => {
        if (this.#hold !== hold) return;
        this.#hold = null;
        hold.resolve();
        this.#held.value = false;
      };
    }

    #draw() {
      if (!this.isConnected || this.#held.value) return;
      const reading = this.#state.value?.value;
      if (!reading) return;
      const state = reading.state.value;
      keeps(this, "state", state);
      const { phase, reports } = readReports(this);
      if (phase !== "ready") return;
      const current = reports.findLast(
        (row) =>
          row.source === "report" &&
          row.action === "state" &&
          row.disposition === "effective",
      );
      const { heard, quiet } = readWork(this).workers.find(
        (row) => row.element === this,
      );
      keepsText(this.#stateSpan, state ?? "");
      const [gapDoing, gapCold, gapHeard] = this.#gaps;
      const children = [this.#stateSpan];
      if (current?.text) {
        keepsText(this.#doingSpan, current.text);
        children.push(gapDoing, this.#doingSpan);
      }
      if (quiet) children.push(gapCold, this.#coldSpan);
      keeps(this.#age, "datetime", heard);
      children.push(gapHeard, this.#heardSpan);
      setChildren(this.line, children);
    }
  },
);
