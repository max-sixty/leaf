// <lf-select>: the Leaf element round a third-party-style select (`<demo-select>`).
// The page writes the select inside it under its own tag, which its options find it by.
// Nothing in `<demo-select>` is written for Leaf: the declaration's `record` names
// `value`, this element keeps that property on the select it holds, and the select's
// `change` reaches it by bubbling (extending-leaf.md, "Widget components and lifecycle").
if (!customElements.get("demo-select")) {
  customElements.define(
    "demo-select",
    class extends HTMLElement {
      #value = "";
      #open = false;
      #active = 0;
      #input = null;
      #listbox = null;
      #observer = null;

      connectedCallback() {
        if (!this.shadowRoot) {
          const root = this.attachShadow({ mode: "open" });
          const input = document.createElement("input");
          input.readOnly = true;
          input.setAttribute("role", "combobox");
          input.setAttribute("aria-expanded", "false");
          input.placeholder = this.getAttribute("placeholder") ?? "";
          const listbox = document.createElement("div");
          listbox.setAttribute("role", "listbox");
          listbox.hidden = true;
          listbox.append(document.createElement("slot"));
          root.append(input, listbox);
          this.#input = input;
          this.#listbox = listbox;

          input.addEventListener("click", () => {
            this.open = !this.#open;
          });
          input.addEventListener("keydown", (event) => {
            const options = this.#options();
            if (event.key === "Enter") {
              event.preventDefault();
              if (!this.#open) {
                this.open = true;
              } else if (options[this.#active]) {
                this.#choose(options[this.#active].getAttribute("value") ?? "");
              }
            } else if (event.key === "ArrowDown" && this.#open && options.length) {
              event.preventDefault();
              this.#active = Math.min(this.#active + 1, options.length - 1);
            } else if (event.key === "ArrowUp" && this.#open && options.length) {
              event.preventDefault();
              this.#active = Math.max(this.#active - 1, 0);
            } else if (event.key === "Escape" && this.#open) {
              event.preventDefault();
              this.open = false;
            }
          });
          listbox.addEventListener("click", (event) => {
            const option =
              event.target instanceof Element
                ? event.target.closest("demo-option")
                : null;
            if (option) this.#choose(option.getAttribute("value") ?? "");
          });
        }
        if (!this.#observer) {
          this.#observer = new MutationObserver(() => this.#syncLabel());
          this.#observer.observe(this, {
            subtree: true,
            childList: true,
            characterData: true,
          });
        }
        this.#syncLabel();
      }

      disconnectedCallback() {
        this.#observer?.disconnect();
        this.#observer = null;
      }

      #options() {
        return [...this.querySelectorAll("demo-option")];
      }

      #syncLabel() {
        if (!this.#input) return;
        const match = this.#options().find(
          (option) => (option.getAttribute("value") ?? "") === this.#value,
        );
        this.#input.value = match ? (match.textContent ?? "").trim() : "";
      }

      #choose(next) {
        this.#value = next;
        this.open = false;
        this.#syncLabel();
        this.dispatchEvent(new Event("change", { bubbles: true }));
      }

      get open() {
        return this.#open;
      }

      set open(next) {
        this.#open = Boolean(next);
        if (this.#listbox) this.#listbox.hidden = !this.#open;
        if (this.#input) this.#input.setAttribute("aria-expanded", String(this.#open));
        if (this.#open) {
          const index = this.#options().findIndex(
            (option) => (option.getAttribute("value") ?? "") === this.#value,
          );
          this.#active = index >= 0 ? index : 0;
        }
      }

      get value() {
        return this.#value;
      }

      set value(next) {
        this.#value = next == null ? "" : String(next);
        this.#syncLabel();
      }
    },
  );
}

customElements.define(
  "lf-select",
  class extends HTMLElement {
    get value() {
      return this.querySelector("demo-select").value;
    }
    set value(next) {
      this.querySelector("demo-select").value = next;
    }
  },
);
