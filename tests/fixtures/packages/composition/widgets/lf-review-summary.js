import { el } from "/runtime/lib/elements.js";
import { offer } from "/runtime/lib/controls.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";
import { COMMANDS, CONNECT, sendGesture } from "/runtime/lib/widget-events.js";

// Only the generated controls repaint; authored evidence keeps its nodes and state.
customElements.define(
  "lf-review-summary",
  class extends HTMLElement {
    passButton = offer("button", "lf-btn", "Pass review");
    failButton = offer("button", "lf-btn", "Fail review");
    #state;
    #result = null;

    get state() {
      return this.#state;
    }
    set state(value) {
      this.#state = value;
      this.#draw();
    }

    connectedCallback() {
      if (!this._init) {
        this._init = true;
        const root = el("div", "review-controls");
        this.#result = el("p", "review-result");
        keeps(this.#result, "data-lf-gen", "1");
        this.#result.toggleAttribute("data-lf-said", true);
        root.append(this.#result);
        if (!this.matches("[data-lf-exhibit] *")) {
          // Each button owns its click; the rows name it so their keys press it.
          this.passButton.addEventListener("click", () => this.review("pass"));
          this.failButton.addEventListener("click", () => this.review("fail"));
          const buttons = el("div", "review-buttons");
          buttons.append(this.passButton, this.failButton);
          root.append(buttons);
          this.lfCommands = {
            title: "Review result",
            rows: [
              {
                id: "review.pass",
                title: "Pass review",
                keys: ["p"],
                control: this.passButton,
                bindingBadge: null,
                when: () => this.state?.review.available ?? false,
              },
              {
                id: "review.fail",
                title: "Fail review",
                keys: ["f"],
                control: this.failButton,
                bindingBadge: null,
                when: () => this.state?.review.available ?? false,
              },
            ],
          };
        }
        this.append(root);
        if (this.lfCommands)
          this.dispatchEvent(
            new CustomEvent(COMMANDS, { bubbles: true, composed: true }),
          );
      }
      this.dispatchEvent(
        new Event(CONNECT, { bubbles: true, composed: true, cancelable: true }),
      );
      if (this.#state) this.#draw();
    }

    review(outcome) {
      if (!this.state?.review.available) return;
      return sendGesture(this, "lf-action", {
        verb: "review",
        detail: { outcome },
        says: outcome === "pass" ? "Passed review" : "Failed review",
      });
    }

    #draw() {
      if (!this.#result || !this.#state) return;
      const outcome = this.#state.review.detail?.outcome;
      const result =
        outcome === "pass"
          ? "Passed review"
          : outcome === "fail"
            ? "Failed review"
            : "Not reviewed";
      keeps(this.#result, "data-outcome", outcome ?? "");
      keepsText(this.#result, result);
      for (const button of [this.passButton, this.failButton])
        keeps(button, "aria-disabled", this.#state.review.available ? null : "true");
      if (this.isConnected)
        this.dispatchEvent(
          new CustomEvent(COMMANDS, { bubbles: true, composed: true }),
        );
    }
  },
);
