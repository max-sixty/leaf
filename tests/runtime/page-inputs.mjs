/* The root's readers of the user's inputs (document-root.js), exposed as an explicit
   Layer and scoped fixture helper for runtime tests. Named one by one, since the root's
   own module loads the whole app. */
import { after } from "node:test";
import { Layer } from "/vendor/effect-ui.js";
import { openLayer } from "./open-layer.mjs";
import { searchFieldsLayer } from "/runtime/dom/keyboard/keyboard.js";
import { currentLocationLayer } from "/runtime/dom/focus.js";
import { fieldCaretsLayer } from "/runtime/dom/focus-targets.js";
import { pressLayer } from "/runtime/dom/press.js";
import { userInputsLayer } from "/runtime/dom/user-inputs.js";
import { scrollAimLayer } from "/runtime/readings/scroll-containers.js";
import { placeInputLayer } from "/runtime/readings/user-place.js";

export const pageInputsLayer = Layer.mergeAll(
  pressLayer,
  currentLocationLayer,
  placeInputLayer,
  userInputsLayer,
  scrollAimLayer,
  fieldCaretsLayer,
  searchFieldsLayer,
);

/** Open `pageInputsLayer` for the current test file and close it in teardown.
 * @param {any} [base] */
export function usePageInputs(base) {
  const fixture = openLayer(pageInputsLayer, base);
  after(() => fixture.close());
  return fixture;
}
