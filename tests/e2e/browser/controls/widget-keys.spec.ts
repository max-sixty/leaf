/** A widget's keys after a press in it, with Firefox as on a Mac, where a click focuses no
 *  button. */
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import { appendComment } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { addTestWidgetPackage, leafPage } from "../../harness/serve.ts";
import {
  openPage,
  rendered,
  resized,
  scrollSettled,
  sending,
} from "../../harness/waits.ts";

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

const COUNTER =
  '<h1>Counter</h1><lf-host-keys id="probe" autofocus tabindex="-1"></lf-host-keys>';
/** Presses the counters' key, and expects what `counter` says after it. */
const pressing = (page: Page, counter: Locator) => async (says: string) => {
  await page.keyboard.press("y");
  await rendered(page);
  await expect(counter.locator("output")).toHaveText(says);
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
      const pressed = pressing(page, page.locator("#probe"));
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
// letter the widget misses loses the words typed after it.
test(
  "a widget's keys go on as Escape closes each thing opened from it",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    const served = await serve(leafPage("Counter", COUNTER), {
      packages: ["ui", hostKeys(isolatedSession.dir)],
    });
    await openPage(page, served.url);
    const probe = page.locator("#probe");
    const pressed = pressing(page, probe);
    await expect(probe).toBeFocused();
    await pressed("1");
    let count = 1;
    const comesBack = (keys: string[], escapes = 1) =>
      test.step(keys.join(" "), async () => {
        for (const key of keys) await page.keyboard.press(key);
        await expect(probe).not.toBeFocused();
        for (let n = 0; n < escapes; n++) await page.keyboard.press("Escape");
        await expect(probe).toBeFocused();
        await pressed(`${++count}`);
      });
    await comesBack(["c"]);
    await comesBack(["?"]);
    await comesBack(["/"]);
    await comesBack(["g", "Shift+T"]);

    await test.step("Threads, from a button the widget has drawn anew", async () => {
      await page.getByRole("button", { name: "Count", exact: true }).click();
      await expect(probe.locator("output")).toHaveText(`${++count}`);
      await pressed(`${++count}`);
      await page.keyboard.press("g");
      await page.keyboard.press("Shift+T");
      await expect(page.locator(".lf-fp-view")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator(".lf-fp-view")).toBeHidden();
      await pressed(`${++count}`);
    });

    await test.step("the page's comment field, from a press on the widget's button", async () => {
      const button = page.getByRole("button", { name: "Count", exact: true });
      const body = page.locator("body");
      await button.click();
      await expect(probe.locator("output")).toHaveText(`${++count}`);
      await page.keyboard.press("c");
      await page.keyboard.press("Escape");
      await pressed(`${++count}`);
      // A press on the page's words since leaves the widget for good.
      await page.getByRole("heading", { name: "Counter" }).click();
      await expect(body).toBeFocused();
      await page.keyboard.press("c");
      await expect(body).not.toBeFocused();
      await page.keyboard.press("Escape");
      await expect(body).toBeFocused();
      await pressed(`${count}`);
    });

    // With a thread about the widget, `c` opens that thread's reply box, which steps back
    // to the thread first.
    await probe.focus();
    await appendComment(served, "About the counter.", {
      anchor: { element: "probe" },
    });
    await expect(page.getByRole("button", { name: /^Thread, / })).toBeVisible();
    await comesBack(["t"]);
    await comesBack(["c"], 2);
  },
);

// Nothing on the page shows which of them a key would reach.
test(
  "a page's widgets hear no key once Escape leaves the user at nothing",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    const served = await serve(
      leafPage(
        "Counters",
        '<lf-group id="asks"><h1>Ship it?</h1><lf-options id="pick" autofocus>' +
          '<lf-option id="yes" label="Yes">Ship it.</lf-option>' +
          '<lf-option id="no" label="No">Wait.</lf-option></lf-options></lf-group>' +
          '<lf-host-keys id="first" tabindex="-1"></lf-host-keys>' +
          '<lf-host-keys id="second" tabindex="-1"></lf-host-keys>',
      ),
      { packages: ["ui", hostKeys(isolatedSession.dir)] },
    );
    await openPage(page, served.url);
    const body = page.locator("body");
    await expect(page.locator("#pick")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(body).toBeFocused();
    await page.keyboard.press("1");
    await rendered(page);
    await expect(page.getByRole("checkbox", { name: "Yes" })).not.toBeChecked();

    const first = pressing(page, page.locator("#first"));
    const second = pressing(page, page.locator("#second"));
    await page.locator("#second output").click();
    await second("1");
    await page.keyboard.press("Escape");
    await expect(body).toBeFocused();
    await second("1");
    await first("0");
  },
);

test(
  "a widget that takes no focus gets its keys back after each comment, its button drawn anew",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    const served = await serve(leafPage("Counter", `<h1>Counter</h1>${PROBE}`), {
      packages: ["ui", hostKeys(isolatedSession.dir)],
    });
    await openPage(page, served.url);
    const thread = page
      .locator(".lf-margin-preview, .lf-fp-view")
      .filter({ visible: true });
    const pressed = pressing(page, page.locator("#probe"));
    await page.getByRole("button", { name: "Count", exact: true }).click();
    for (const says of ["2", "3"]) {
      await page.keyboard.press("c");
      await page.keyboard.type("too dark");
      await sending(page, "the comment", () => page.keyboard.press("Enter"));
      await expect(thread).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(thread).toHaveCount(0);
      await pressed(says);
    }
  },
);

// The widgets' parts share one Tab stop, so a user put on the question, the card or nothing
// finds the arrows dead.
test(
  "a comment about what holds a control goes back to the control, however it closes",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Back to the control",
        '<lf-group id="ask"><h1>Which?</h1><p>Intro.</p><lf-options id="opts">' +
          '<lf-option id="o0" label="One"><p>First.</p></lf-option>' +
          '<lf-option id="o1" label="Two"><p>Second.</p></lf-option></lf-options></lf-group>' +
          '<lf-tabs id="v"><lf-tab id="t0" label="Left"><p>Left words.</p></lf-tab>' +
          '<lf-tab id="t1" label="Right"><p>Right words.</p></lf-tab></lf-tabs>',
      ),
    );
    await openPage(page, served.baseUrl);
    const card = page.locator(".lf-margin-preview");
    for (const [name, control, other] of [
      ["an option", page.locator("#o1 .lf-pick"), page.locator("#o0 .lf-pick")],
      [
        "a tab",
        page.getByRole("tab", { name: "Left" }),
        page.getByRole("tab", { name: "Right" }),
      ],
    ] as const)
      for (const close of ["Escape", "Send", "✕"] as const)
        await test.step(`${name}, by ${close}`, async () => {
          await other.focus();
          await page.keyboard.press(name === "a tab" ? "ArrowLeft" : "ArrowDown");
          await expect(control).toBeFocused();
          await page.keyboard.press("c");
          await expect(control).not.toBeFocused();
          if (close !== "Escape") {
            await page.keyboard.type("why this");
            await sending(page, "the comment", () => page.keyboard.press("Enter"));
            await expect(card).toBeVisible();
          }
          if (close === "✕") await card.locator(".lf-margin-preview-close").click();
          else await page.keyboard.press("Escape");
          await expect(card).toBeHidden();
          await expect(control).toBeFocused();
        });

    await test.step("about another part of the widget, which takes no focus", async () => {
      const control = page.locator("#o1 .lf-pick");
      await control.focus();
      await page.getByText("First.").click({ modifiers: ["Alt"] });
      await page.keyboard.type("why this");
      await sending(page, "the comment", () => page.keyboard.press("Enter"));
      await expect(card).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(card).toBeHidden();
      await expect(control).toBeFocused();
    });
  },
);

// A question `q` reached holds its answer keys only for as long as the user stays on it.
test(
  "a digit answers nothing once Escape has left the thread of a question q reached",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Question",
        '<lf-group id="ask"><h1>Which?</h1><p>Intro.</p><lf-options id="opts">' +
          '<lf-option id="o0" label="One"><p>First.</p></lf-option>' +
          '<lf-option id="o1" label="Two"><p>Second.</p></lf-option></lf-options></lf-group>',
      ),
    );
    await openPage(page, served.baseUrl);
    await resized(page, 600, 800);
    await page.keyboard.press("q");
    await expect(page.locator("#ask")).toBeFocused();
    await page.keyboard.press("c");
    await page.keyboard.type("why these");
    await sending(page, "the comment", () => page.keyboard.press("Enter"));
    await expect(page.locator(".lf-fp-view")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-fp-view")).toBeHidden();
    await expect(page.locator("body")).toBeFocused();
    await page.keyboard.press("1");
    await rendered(page);
    expect((await served.readEvents()).map(({ kind }) => kind)).not.toContain("action");
  },
);
