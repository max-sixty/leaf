/* Every output a widget publishes, as a check judges it by its contract. An init script,
 * so it stands before any page code runs in the page and in each sample: the runtime
 * hands `lfOutputPublished` each set of outputs a widget publishes
 * (`runtime/state/widget-output.js`). The Playwright binding keeps each value outside
 * the frame, so a later publication, a reset or a sample's end cannot erase a violation.
 * A value is copied before it is counted, so one that can't be copied throws here, as
 * the page's error, and leaves the count as it was. */
(() => {
  let reporting = 0;
  window.lfOutputPublished = ({ tag, widget: id, outputs: published }, declared) => {
    for (const [output, { contract }] of Object.entries(declared)) {
      const held = published[output];
      if (held === null || held === undefined) continue;
      const value = structuredClone(held);
      reporting += 1;
      globalThis.__leafOutputValue({ tag, id, output, contract, value }).finally(() => {
        reporting -= 1;
      });
    }
  };
  globalThis.__leafOutputsReported = () => reporting === 0;
})();
