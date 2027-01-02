/** A widget's keys after a press in it, with Firefox as on a Mac, where a click focuses no
 *  button. */
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import { addTestWidgetPackage, leafPage } from "../../harness/serve.ts";
import { openPage, rendered, scrollSettled } from "../../harness/waits.ts";

test.use({
  watchShifts: false,
  launchOptions: [
    async ({ browserName, launchOptions }, use) => {
      await use(
        browserName === "firefox"
          ? {
              ...launchOptions,
              firefoxUserPrefs: {
                ...launchOptions.firefoxUserPrefs,
                "accessibility.mouse_focuses_formcontrol": 0,
              },
            }
          : launchOptions,
      );
    },
    { scope: "worker" },
  ],
});

const PROBE =
  '<lf-host-keys id="probe"></lf-host-keys><p id="words">Words beside it.</p>';
const AROUND = {
  "a widget that takes focus": PROBE.replace('id="probe"', 'id="probe" tabindex="-1"'),
  "the page": PROBE,
  "a focusable section": `<section tabindex="-1">${PROBE}</section>`,
  "a tab panel":
    `<lf-tabs id="tabs"><lf-tab id="one" label="One">${PROBE}</lf-tab>` +
    '<lf-tab id="two" label="Two"><p>Other words.</p></lf-tab></lf-tabs>',
};

for (const [place, held] of Object.entries(AROUND))
  test(
    `a widget's keys work after a press in it, in ${place}, until the user leaves it`,
    { tag: place === "a focusable section" ? [] : ["@firefox", "@webkit"] },
    async ({ isolatedSession, page, serve }) => {
      const pkg = path.join(isolatedSession.dir, "host-keys");
      addTestWidgetPackage(pkg, "lf-host-keys", {
        moduleFixture: "host-keys-probe.js",
        declaration: {
          content: "empty",
          example: '<lf-host-keys id="probe"></lf-host-keys>',
        },
      });
      const served = await serve(
        leafPage("Counter", `<h1>Counter</h1>${held}<div class="tall"></div>`, {
          head: "<style>.tall { height: 300vh }</style>",
        }),
        { packages: ["ui", pkg] },
      );
      await openPage(page, served.url);
      const count = page.locator("#probe output");
      const pressed = async (says: string) => {
        await page.keyboard.press("y");
        await rendered(page);
        await expect(count).toHaveText(says);
      };
      await pressed("0");
      // The widget draws its button anew at each count.
      await page.getByRole("button", { name: "Count", exact: true }).click();
      await expect(count).toHaveText("1");
      await pressed("2");
      await pressed("3");
      await page.locator("#words").click();
      await pressed("3");
      // Its words take focus only where the widget does.
      await count.click();
      const focusable = place === "a widget that takes focus";
      await pressed(focusable ? "4" : "3");
      await page.getByRole("button", { name: "Count", exact: true }).click();
      await pressed(focusable ? "6" : "5");
      await page.mouse.wheel(0, 2000);
      await scrollSettled(page);
      await pressed(focusable ? "6" : "5");
    },
  );
