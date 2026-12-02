import { keeps } from "/runtime/lib/keeps.js";
customElements.define(
  "lf-test-tasks",
  class extends HTMLElement {
    connectedCallback() {
      if (this._init) return;
      this._init = true;
      keeps(this, "role", "group");
      keeps(this, "aria-label", this.getAttribute("label") ?? "Tasks");
    }
  },
);
