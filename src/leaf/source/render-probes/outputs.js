/* Check-only observation across page and sample realms. Every widget publishing a
 * declared output reports it through `WidgetOutput` (`state/widget-output.js`), so this
 * subscribes to `observePublishedOutputs` before upgrade and reports each value before a
 * later publication replaces or withdraws it. The Playwright binding keeps each value
 * outside the frame, so reset/disposal cannot erase a violation. A value is copied
 * before it is counted, so one that can't be copied throws here, as the page's error,
 * and leaves the count as it was. */
import { observePublishedOutputs, registry } from "/runtime/check-api.js";

let reporting = 0;
export function observeOutputValues() {
  observePublishedOutputs(({ tag, widget: id, outputs: published }) => {
    const declared = registry[tag]?.outputs ?? {};
    for (const [output, { contract }] of Object.entries(declared)) {
      const held = published[output];
      if (held === null || held === undefined) continue;
      const value = structuredClone(held);
      reporting += 1;
      globalThis
        .__leafOutputValue({
          tag,
          id,
          output,
          contract,
          value,
        })
        .finally(() => {
          reporting -= 1;
        });
    }
  });
}

export const outputsReported = () => reporting === 0;
