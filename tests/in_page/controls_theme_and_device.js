/* Compiled from controls_theme_and_device.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/controls/test_theme_and_device.py and its journeys namesake do
   inside the page. */
import { offerAction, offerAttributes } from "/runtime/lib/controls.js";

/** Add a word press and a field Leaf builds by role, as a widget builds them
 *  (`offerAction`, `offerAttributes`), to the page's `#controls`: Leaf's own controls,
 *  which wear their faces with a theme or without one. */
export function addLeafControls()       {
  const holder = document.getElementById("controls");
  if (!holder) throw new Error("no #controls on the page");
  const press = offerAction("word", "", "Recompute");
  press.id = "press";
  const field = document.createElement("input");
  field.type = "text";
  for (const [name, value] of Object.entries(
    offerAttributes("input", "", { type: "text" }),
  ))
    field.setAttribute(name, value);
  field.id = "field";
  field.setAttribute("aria-label", "Volume");
  holder.append(press, " ", field);
}
