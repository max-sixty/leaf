/* A seated obligation whose press paints optimistically before dispatching settlement. */
import { effect, signal } from "/vendor/signals-core.js";
import { threadSurface, whileConnected } from "/runtime/widget-api.js";
import { offer, offerAction } from "/runtime/lib/controls.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";
import { once } from "/runtime/lib/once.js";
import { CONNECT, sendGesture } from "/runtime/lib/widget-events.js";

export function defineSeatedObligation() {
  customElements.define(
    "lf-verdict",
    class extends HTMLElement {
      #state = signal(null);
      #writing = signal(false);

      get state() {
        return this.#state.value?.value;
      }
      set state(value) {
        this.#state.value = { value };
      }

      connectedCallback() {
        if (once(this)) {
          this.press = offer("button", "lf-settle", "Accept");
          this.press.onclick = () => {
            this.settled();
            sendGesture(this, "lf-action", {
              verb: "settle",
              detail: { answer: "yes" },
            });
          };
          // The threads about the verdict, and the comment box that starts one, stand
          // under its press.
          this.threads = offer("div", "lf-test-threads");
          this.comment = offerAction("symbol", "lf-test-comment", undefined, {
            action: "comment",
          });
          this.comment.addEventListener("click", () =>
            threadSurface(this).open?.(this),
          );
          this.append(this.press, this.threads, this.comment);
          whileConnected(this, () => effect(() => this.#draw()));
        }
        this.dispatchEvent(
          new Event(CONNECT, { bubbles: true, composed: true, cancelable: true }),
        );
      }

      threadOutlets(targets, { onCommit }) {
        const writing = targets.some(({ thread }) => !thread);
        onCommit(() => {
          this.#writing.value = writing;
        });
        return targets.map(() => this.threads);
      }

      settled() {
        keepsText(this.press, "Accepted");
        keeps(this.press, "aria-pressed", true);
      }

      #draw() {
        const state = this.#state.value?.value;
        if (!state) return;
        if (state.settle.value) this.settled();
        else {
          keepsText(this.press, "Accept");
          keeps(this.press, "aria-pressed", false);
        }
        this.comment.toggleAttribute(
          "hidden",
          this.#writing.value || !threadSurface(this).open,
        );
      }
    },
  );
}
