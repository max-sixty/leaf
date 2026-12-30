/* Compiled from shadow-ring-select.ts by build/typescript.mjs; edit that file. */ /* A widget whose controls stand in its shadow tree: a button of its own, built by role
 * as a widget builds one, and `ring-select`, a select of the kind a component library
 * ships, whose combobox draws its ring around the field and whose options are slotted
 * beside it in a listbox it opens. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { offerActionElement } from "/runtime/lib/controls.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

class RingSelect extends HTMLElement {
  value                = "first";
  #open = false;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      [part~="combobox"] { display: inline-flex; gap: 4px; padding: 4px; border: 1px solid var(--lf-border); }
      [part~="combobox"] :is(input, button) { outline: none; }
      [part~="combobox"]:has(:focus-visible) {
        outline: var(--lf-focus-ring);
        outline-offset: var(--lf-focus-ring-inset);
      }
      [part~="listbox"] { display: flex; flex-direction: column; margin-top: 4px; }
      [part~="listbox"][hidden] { display: none; }
    `;
    const comboboxWrap = document.createElement("div");
    comboboxWrap.setAttribute("part", "combobox");
    const input = document.createElement("input");
    input.setAttribute("role", "combobox");
    input.value = "First route";
    input.addEventListener("beforeinput", (event) => event.preventDefault());
    const clear = document.createElement("button");
    clear.type = "button";
    clear.setAttribute("part", "clear-button");
    clear.textContent = "Clear";
    comboboxWrap.append(input, clear);
    const listbox = document.createElement("div");
    listbox.setAttribute("part", "listbox");
    listbox.setAttribute("role", "listbox");
    listbox.hidden = true;
    listbox.append(document.createElement("slot"));
    root.append(style, comboboxWrap, listbox);
    const options = () => [...this.querySelectorAll             ('[role="option"]')];
    const show = () => {
      this.#open = true;
      listbox.hidden = false;
      const current =
        options().find((el) => el.dataset["value"] === this.value) ?? options()[0];
      current?.focus({ focusVisible: true });
    };
    const hide = () => {
      this.#open = false;
      listbox.hidden = true;
      input.focus({ focusVisible: true });
    };
    input.addEventListener("click", () => (this.#open ? hide() : show()));
    clear.addEventListener("click", () => {
      this.value = null;
      input.value = "";
      input.focus({ focusVisible: true });
    });
    this.addEventListener("keydown", (event) => {
      if (!this.#open) return;
      const list = options();
      const index =
        event.target instanceof HTMLElement ? list.indexOf(event.target) : -1;
      const at = list[index];
      if (event.key === "ArrowDown" && at) {
        event.preventDefault();
        list[Math.min(index + 1, list.length - 1)]?.focus();
      } else if (event.key === "Enter" && at) {
        event.preventDefault();
        this.value = at.dataset["value"] ?? null;
        input.value = at.textContent ?? "";
        hide();
      } else if (event.key === "Escape") {
        event.preventDefault();
        hide();
      }
    });
  }
}
if (!customElements.get("ring-select"))
  customElements.define("ring-select", RingSelect);

const StageShadow = Mount.make("StageShadow", {}, (node             ) =>
  Effect.sync(() => {
    const style = document.createElement("style");
    style.textContent = `
      ring-select [role="option"] {
        padding: 4px 8px;
        --lf-ring-at: var(--lf-focus-ring-inset);
      }
    `;
    const select = document.createElement("ring-select");
    for (const [value, label] of [
      ["first", "First route"],
      ["second", "Second route"],
    ]         ) {
      const option = document.createElement("div");
      option.tabIndex = -1;
      option.setAttribute("role", "option");
      option.dataset["value"] = value;
      option.textContent = label;
      select.append(option);
    }
    // A widget's own control in its shadow tree, built by role as a widget builds one.
    const button = offerActionElement(document.createElement("button"), "word");
    button.textContent = "Shadow button";
    mountShadowRoot(node, [style, button, select]);
    return Component.noop;
  }),
);

const ShadowFocus = Html.component({
  name: "lf-shadow-focus",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.div.onMount(StageShadow()))),
});

export default defineWidget("lf-shadow-focus", ShadowFocus);
