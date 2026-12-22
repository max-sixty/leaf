/* Compiled from margin-chrome.ts by build/typescript.mjs; edit that file. */ /* The margin's chrome, which the chrome root draws (document-root.js): a feature whose
   implementation the page's entry module picks once, from what presents the page's
   annotations (`data-annotations`, read once as the page loads: `annotationMode`,
   state/context.js). Where the overlay presents them, the overlay provides its margin
   once boot has loaded it (annotations/annotation-overlay/margin-projection.js,
   `chrome`); a page that presents its own annotations draws no margin
   (`noMarginChrome`) and loads none of the overlay's code
   (`.config/dependency-cruiser.mjs`, `core-independent-of-overlay`).

   The maintainer chose to keep the margin on every screen, as rail entries where the
   page has a strip for them and as pins where it doesn't. A widget that draws a Thread
   button carries its own threads there. The margin marks what has no such button: a
   thread on words, a paragraph, a row or an option, and a suggestion with its Accept and
   Reject. Drawing the rail alone would save the pins' seating
   (annotations/annotation-overlay/pin-seating.js), and would leave a thread on a block
   and a suggestion with no mark on a phone, in a narrow pane or on a workspace page. The
   margin is no package either: its modules read owners private to the runtime, so a
   package would need those made public, and would take no code away. */
import { Feature, Html, Schema } from "/vendor/effect-ui.js";
import { contents } from "../lib/effect-helpers.js";

export class MarginChrome extends Feature.Service              ()("leaf/MarginChrome", {
  props: Schema.Struct({}),
}) {}

const NoMargin = Html.component({
  name: "leaf/NoMargin",
  props: MarginChrome.props,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => contents(h, []),
});

/** The margin of a page that presents its own annotations: none. */
export const noMarginChrome = MarginChrome.toLayer(NoMargin);
