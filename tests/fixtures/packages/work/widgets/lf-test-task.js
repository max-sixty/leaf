/* A local consumer exercises declaration-driven reports without shipping a task UI. */
import { effect, signal } from "/vendor/signals-core.js";
import { readWork, threadSurface, whileConnected } from "/runtime/widget-api.js";
import { offer, offerAction } from "/runtime/lib/controls.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";
import { once } from "/runtime/lib/once.js";
import { CONNECT } from "/runtime/lib/widget-events.js";

customElements.define(
  "lf-test-task",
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
        keeps(this, "role", "group");
        this.ariaLabelledByElements = [this.querySelector(":scope > strong")].filter(
          Boolean,
        );
        this.statusLine =
          this.querySelector(":scope > .work-state[data-lf-gen]") ??
          document.createElement("span");
        keeps(this.statusLine, "class", "work-state");
        keeps(this.statusLine, "data-lf-gen", "1");
        this.statusLine.toggleAttribute("data-lf-said", true);
        if (this.statusLine.parentNode !== this) this.append(this.statusLine);
        this.progress = document.createElement("output");
        this.progress.className = "work-progress";
        keeps(this.progress, "data-lf-gen", "1");
        this.append(this.progress);
        if (this.hasAttribute("talk")) {
          // A task marked `talk` seats the threads about it, and the comment box that
          // starts one, whose second send holds the task.
          this.threads = offer("div", "lf-test-threads");
          this.threads.lfHold = "Send & pause";
          this.comment = offerAction("symbol", "lf-test-comment", undefined, {
            action: "comment",
          });
          this.comment.addEventListener("click", () =>
            threadSurface(this).open?.(this),
          );
          this.append(this.threads, this.comment);
        }
        whileConnected(this, () => effect(() => this.#draw()));
      }
      this.dispatchEvent(
        new Event(CONNECT, { bubbles: true, composed: true, cancelable: true }),
      );
    }

    threadOutlets(targets, { onCommit }) {
      if (!this.threads) return targets.map(() => null);
      const writing = targets.some(({ thread }) => !thread);
      onCommit(() => {
        this.#writing.value = writing;
      });
      return targets.map(() => this.threads);
    }

    #draw() {
      const state = this.#state.value?.value;
      if (!state) return;
      keeps(this, "status", state.status.value);
      keepsText(this.statusLine, state.status.value ?? "");
      const row = readWork(this).goals.find((row) => row.element === this);
      keepsText(this.progress, `${row.finished}/${row.leaves.length} done`);
      this.comment?.toggleAttribute(
        "hidden",
        this.#writing.value || !threadSurface(this).open,
      );
    }
  },
);
