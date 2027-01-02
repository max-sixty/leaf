/* A button as a widget builds one by role outside a view. */
import { buttonAttributes } from "/runtime/lib/controls.js";

/** A button wearing `role`'s face (`buttonAttributes`) and saying `words`. */
export function leafButton(role: "word" | "commit", words: string): HTMLButtonElement {
  const button = document.createElement("button");
  for (const [name, value] of Object.entries(buttonAttributes(role)))
    button.setAttribute(name, value);
  button.textContent = words;
  return button;
}
