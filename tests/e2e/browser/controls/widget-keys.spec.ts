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

const hostKeys = (dir: string) => {
  const pkg = path.join(dir, "host-keys");
  addTestWidgetPackage(pkg, "lf-host-keys", {
    moduleFixture: "host-keys-probe.js",
    declaration: {
      content: "empty",
      example: '<lf-host-keys id="probe"></lf-host-keys>',
    },
  });
  return pkg;
};

for (const [place, held] of Object.entries(AROUND))
  test(
    `a widget's keys work after a press in it, in ${place}, until the user leaves it`,
    { tag: place === "a focusable section" ? [] : ["@firefox", "@webkit"] },
    async ({ isolatedSession, page, serve }) => {
      const served = await serve(
        leafPage("Counter", `<h1>Counter</h1>${held}<div class="tall"></div>`, {
          head: "<style>.tall { height: 300vh }</style>",
        }),
        { packages: ["ui", hostKeys(isolatedSession.dir)] },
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

// A person marking a page of items by keyboard types a letter and then its reason, so a
// letter lost after an Escape loses the words typed after it.
test(
  "a widget the page opens on keeps its keys as Escape leaves the user at nothing",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    const served = await serve(
      leafPage(
        "Counter",
        '<h1>Counter</h1><lf-host-keys id="probe" autofocus tabindex="-1"></lf-host-keys>' +
          '<p id="words">Other words.</p><div class="tall"></div>',
        { head: "<style>.tall { height: 300vh }</style>" },
      ),
      { packages: ["ui", hostKeys(isolatedSession.dir)] },
    );
    await openPage(page, served.url);
    const probe = page.locator("#probe");
    const count = probe.locator("output");
    let counted = 0;
    const counts = async (by: 0 | 1) => {
      await page.keyboard.press("y");
      await rendered(page);
      await expect(count).toHaveText(`${(counted += by)}`);
    };
    await expect(probe).toBeFocused();
    await counts(1);

    await test.step("closing a comment, then letting go", async () => {
      await page.keyboard.press("c");
      await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(probe).toBeFocused();
      await counts(1);
      await page.keyboard.press("Escape");
      await expect(page.locator("body")).toBeFocused();
      await counts(1);
    });
    await test.step("closing the panel", async () => {
      await page.keyboard.press("g");
      await page.keyboard.press("Shift+T");
      await expect(page.locator(".lf-fp-view")).toBeVisible();
      await counts(0);
      await page.keyboard.press("Escape");
      await expect(page.locator("body")).toBeFocused();
      await counts(1);
    });
    await test.step("after a press elsewhere, or out of sight", async () => {
      await page.locator("#words").click();
      await counts(0);
      await count.click();
      await counts(1);
      await page.keyboard.press("Escape");
      await page.mouse.wheel(0, 2000);
      await scrollSettled(page);
      await counts(0);
    });
  },
);
