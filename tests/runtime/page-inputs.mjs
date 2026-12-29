/* The root's readers of the user's inputs (document-root.js), heard once
   for a test's document, as they are from when a page shows. Named one by one, since the
   root's own module loads the whole app. */
import { Layer } from "/vendor/effect-ui.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { searchFieldsLayer } from "/runtime/dom/keyboard/keyboard.js";
import { currentLocationLayer } from "/runtime/dom/focus.js";
import { fieldCaretsLayer } from "/runtime/dom/focus-targets.js";
import { pressLayer } from "/runtime/dom/press.js";
import { userInputsLayer } from "/runtime/dom/user-inputs.js";
import { scrollAimLayer } from "/runtime/readings/scroll-containers.js";
import { placeInputLayer } from "/runtime/readings/user-place.js";

provideDocumentLayer(
  document,
  Layer.mergeAll(
    pressLayer,
    currentLocationLayer,
    placeInputLayer,
    userInputsLayer,
    scrollAimLayer,
    fieldCaretsLayer,
    searchFieldsLayer,
  ),
);
