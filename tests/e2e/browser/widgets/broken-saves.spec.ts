/** What the user has as an agent saves a version of a page's own widget that can't load. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { expectPanelSays, openPage, sending, told } from "../../harness/waits.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";

test(
  "a widget the user is using stays until the agent saves one that loads",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const working = widgetFixture("offline-choice");
    const served = await serve(
      leafPage(
        "Choices",
        '<h1>Choices</h1><lf-offline-test id="pick"></lf-offline-test>',
      ),
      {
        files: pageWidgets(
          {
            "lf-offline-test": {
              description: "A choice.",
              attributes: {
                properties: { id: { type: "string" }, choice: { type: "string" } },
                required: ["id"],
              },
              content: "empty",
              verbs: {
                choose: { unit: "widget", record: { kind: "value", attr: "choice" } },
              },
            },
          },
          { "lf-offline-test.js": working },
        ),
      },
    );
    const module = path.join(served.pageDir, "page", "widgets", "lf-offline-test.js");
    const count = page.locator("#local-value");
    await openPage(page, served.baseUrl);
    await page.locator("#local").click();

    for (const broken of [
      `${working}\nconst = 1;`,
      working.replace("renderHost,", "renderHost, drawHost,"),
    ]) {
      fs.writeFileSync(module, broken);
      await told(page);
      await expectPanelSays(page, "Latest edit not shown", true);
      await expect(count).toHaveText("1");
    }
    await sending(page, "the choice", () => page.locator("#choose").click());
    await expect(page.locator("#choice")).toHaveText("chosen");

    fs.writeFileSync(module, working.replace("Increment locally", "Count"));
    await expect(page.locator("#local")).toHaveText("Count");
    await expect(page.locator("#choice")).toHaveText("chosen");
    await expectPanelSays(page, "Latest edit not shown", false);
  },
);
