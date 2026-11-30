/* Compiled from lf-playground-output.ts by build/typescript.mjs; edit that file. */ /* The instruction's upgrade boundary keeps authored passage capture from joining
 * prose across live value slots. The enclosing playground's view owns
 * those slots and any instruction a script sets. A script's words
 * are generated, and are not read as authored prose. */
import { once } from "/runtime/lib/once.js";

customElements.define(
  "lf-playground-output",
  class extends HTMLElement {
    connectedCallback() {
      once(this);
    }
  },
);
