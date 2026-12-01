/* Compiled from wa-controls.ts by build/typescript.mjs; edit that file. */ /* Typed Effect UI custom-element bindings for Web Awesome controls.
 *
 * Defining each control once in the library avoids repeating `Html.customElement`
 * declarations across widgets while keeping each element's property types aligned
 * with Web Awesome's custom elements. Callers still import the Web Awesome bundle
 * that registers the element tag when needed. */
import { Html, Mount, Schema } from "/vendor/effect-ui.js";
import { listenEvents } from "./effect-helpers.js";

const WaSize = Schema.Literals(["xs", "s", "m", "l", "xl"]);

/** Effect UI binding for `<wa-radio-group>`. */
export const WaRadioGroup = Html.customElement({
  tag: "wa-radio-group",
  properties: {
    label: Schema.String,
    name: Schema.String,
    size: WaSize,
    orientation: Schema.Literals(["horizontal", "vertical"]),
    value: Schema.String,
    disabled: Schema.Boolean,
  },
});

/** Effect UI binding for `<wa-radio>`. */
export const WaRadio = Html.customElement({
  tag: "wa-radio",
  properties: {
    value: Schema.String,
    appearance: Schema.Literals(["default", "button"]),
    disabled: Schema.Boolean,
  },
});

/** Effect UI binding for `<wa-input>`. */
export const WaInput = Html.customElement({
  tag: "wa-input",
  properties: {
    value: Schema.String,
    label: Schema.String,
    placeholder: Schema.String,
    size: WaSize,
    disabled: Schema.Boolean,
  },
});

/** Stream Mount for `<wa-radio-group>`'s `change` event (whose native event carries no
 *  value). Reads the group's string `value` so pointer and keyboard selection send the
 *  same message. */
export const watchWaRadioGroup =      (
  name        ,
  onChange                                    ,
) =>
  Mount.makeStream(name, {}, (node                                         ) =>
    listenEvents     ((send, signal) => {
      node.addEventListener(
        "change",
        () => {
          const value = node.value;
          if (typeof value !== "string") return;
          const message = onChange(value);
          if (message !== undefined) send(message);
        },
        { signal },
      );
    }),
  );
