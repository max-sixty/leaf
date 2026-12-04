// <lf-chosen>: the choice another widget holds, as words.
//
// Nothing here is written for Leaf, which sets `value` from the output of the widget
// its `for` names (extending-leaf.md, "Coordination and server commands").
customElements.define(
  "lf-chosen",
  class extends HTMLElement {
    set value(next) {
      this.textContent = next ?? "";
    }
  },
);
