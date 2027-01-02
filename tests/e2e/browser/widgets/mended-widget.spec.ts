/** A reader looking at what a page widget draws is back there once the agent mends the
 *  widget, though it failed in between and the page showed what stands below it. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, rendered, waitUntilReady } from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { pageWidgets } from "../../harness/widget-fixture.ts";

const widget = (plan: string, view = "") => `
import { Html, Schema } from "/vendor/effect-ui.js";
import { renderHost, widgetProps } from "/runtime/leaf.js";
export default Html.component({
  name: "lf-plan",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    ${view}
    return renderHost(h, (root) => root.children(${plan}));
  },
});
`;
const PLANS = {
  "a drawing": `h.svg.attrs({ viewBox: "0 0 600 1400", width: "600", height: "1400" })
    .children(h.rect.attrs({ width: "600", height: "1400", fill: "green" }))`,
  words: `h.ul.children(Array.from({ length: 60 }, (_, bed) =>
    h.li.key(String(bed)).children("What grows in bed " + bed)))`,
};
const SOURCE = leafPage(
  "Garden",
  `<h1>Garden</h1>${"<p>How the beds were chosen.</p>".repeat(8)}
<lf-plan id="plan"></lf-plan>
${Array.from({ length: 60 }, (_, note) => `<p>Note ${note} on planting.</p>`).join("")}`,
  { head: "<style>lf-plan { display: block }</style>" },
);

for (const [draws, plan] of Object.entries(PLANS))
  test(
    `a widget that draws ${draws} keeps the reader's place while it fails`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(SOURCE, {
        files: pageWidgets(
          {
            "lf-plan": {
              description: "A plan.",
              attributes: { properties: {}, required: ["id"] },
              content: "empty",
            },
          },
          { "lf-plan.js": widget(plan) },
        ),
      });
      const module = path.join(served.pageDir, "page/widgets/lf-plan.js");
      const host = page.locator("lf-plan");
      const drawn = host.locator("svg, ul");
      const top = () => host.evaluate((at) => at.getBoundingClientRect().top);
      await openPage(page, served.baseUrl);
      await expect(drawn).toBeVisible();
      await host.evaluate((at) => scrollBy(0, at.getBoundingClientRect().top + 300));
      await rendered(page);
      const before = await top();

      fs.writeFileSync(module, widget(plan, 'throw new Error("No beds");'));
      await expect(host).toContainText("No beds");
      await waitUntilReady(page);
      await consumeBrowserErrors(page, "<lf-plan", "No beds");
      fs.writeFileSync(module, widget(plan, "// Mended."));
      await expect(drawn).toBeVisible();
      await waitUntilReady(page);
      await rendered(page);
      expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(2);
    },
  );
