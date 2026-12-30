// Plot under its own name, the `Plot` an author's chart reads, with the module's
// other exports taken out of it: the channels a mark's tip says and the lines it says
// them in, which Plot works out only inside its tip's drawing (`getSourceChannels`,
// `formatChannels`), and where its pointer reads a datum: a mark's frame anchor, and a
// datum's place along x and y (`applyFrameAnchor`, `anchorX`, `anchorY`). lf-chart reads
// Plot's answers through them rather than keeping a copy of Plot's rules. Plot's module
// keeps them all private, so none has a declaration; the plot row's adaptation in
// vendor.mjs exports them as the bundle loads the module.
import * as everything from "@observablehq/plot";

const {
  // @ts-expect-error: private to Plot's module, exported by the adaptation.
  getSourceChannels: tipSources,
  // @ts-expect-error
  formatChannels: tipRows,
  // @ts-expect-error
  applyFrameAnchor: frameAnchor,
  // @ts-expect-error
  anchorX$1: placeX,
  // @ts-expect-error
  anchorY$1: placeY,
  ...Plot
} = everything;

export { Plot, tipSources, tipRows, frameAnchor, placeX, placeY };
