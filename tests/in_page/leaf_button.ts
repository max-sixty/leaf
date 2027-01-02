/* A button as a widget builds one by role outside a view. */
import { setButtonAttributes } from "/runtime/check-api.js";

/** A button wearing `role`'s face (`buttonAttributes`) and saying `words`. */
export function leafButton(role: "word" | "commit", words: string): HTMLButtonElement {
  const button = setButtonAttributes(document.createElement("button"), role);
  button.textContent = words;
  return button;
}
