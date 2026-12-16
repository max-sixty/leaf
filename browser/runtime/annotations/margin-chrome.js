/* Compiled from margin-chrome.ts by build/typescript.mjs; edit that file. */ /* The margin's chrome, which the chrome root draws (document-root.js) on a page whose
   annotations the overlay presents (`data-annotations="overlay"`): a feature whose
   implementation the overlay provides once boot has loaded it
   (annotations/annotation-overlay/margin-projection.js, `chrome`), so a page that
   presents its own annotations loads none of the overlay's code
   (`.config/dependency-cruiser.mjs`, `core-independent-of-overlay`). */
import { Feature, Schema } from "/vendor/effect-ui.js";

export class MarginChrome extends Feature.Service              ()("leaf/MarginChrome", {
  props: Schema.Struct({}),
}) {}
