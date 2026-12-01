/* A moving widget for readiness and covered-word checks.
 * Its offset is authoritative; deep stages animated words in a shadow root, and
 * bare deliberately omits their element so the page must refuse presentation. */
import { motion, shadowStage } from "/runtime/widget-api.js";
import { once } from "/runtime/lib/once.js";
import { CONNECT } from "/runtime/lib/widget-events.js";

customElements.define(
  "lf-drift",
  class extends HTMLElement {
    #state;

    get state() {
      return this.#state;
    }
    set state(value) {
      this.#state = value;
      if (this.isConnected) this.#draw();
    }

    connectedCallback() {
      if (once(this)) {
        // `deep` renders the same words from inside the widget's own root, and moves
        // them there: an animation a document-level reading cannot see.
        if (this.hasAttribute("deep")) {
          // `bare` stages the words with no element over them — the page refuses that,
          // and the refusal is what one of the tests below reads.
          if (this.hasAttribute("bare")) {
            shadowStage(this, [...this.childNodes]);
          } else {
            const held = document.createElement("div");
            held.append(...this.childNodes);
            shadowStage(this, [held]);
            held.animate([{ transform: "translateY(120px)" }, { transform: "none" }], {
              duration: 30000,
            });
            this.#place();
          }
        } else {
          this.#place();
        }
      }
      this.dispatchEvent(
        new Event(CONNECT, { bubbles: true, composed: true, cancelable: true }),
      );
      if (this.#state) this.#draw();
    }

    // Absolute, as every render is: the offset is stated, never stepped.
    #draw() {
      if (!this.#state) return;
      const from = this.getAttribute("offset");
      const to = String(this.#state.settle.value);
      if (from === to) return;
      this.setAttribute("offset", to);
      this.#place();
      // Held at the old offset for nine tenths of the run, so the words are over
      // their neighbour's for as long as the motion lasts. A move that eased the
      // whole way would leave a last fifth of a second in which a reading taken
      // then happened to be clean, and the test would be measuring when the gate
      // looked rather than whether it waited.
      motion(
        this,
        [
          { transform: `translateY(${from}px)` },
          { transform: `translateY(${from}px)`, offset: 0.9 },
          { transform: "none" },
        ],
        1200,
      );
    }

    #place() {
      this.style.transform = `translateY(${this.getAttribute("offset")}px)`;
    }
  },
);
