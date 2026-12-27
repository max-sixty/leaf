/** Reader code views copy only their source across plain HTTP, sample sandboxes,
 *  and thread surfaces without losing keyboard place. */
import {
  dispatchTouch,
  openDevtools,
  openPanelThread,
  overPlainHttp,
  postUserEvent,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { PANEL_PAGE } from "../harness/pages.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { allowClipboard, copiedText, openPage, rendered } from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

for (const gesture of ["click", "Enter"] as const) {
  test(`code copy works over plain HTTP machine name (${gesture})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Code copy over HTTP",
        "<h1>Code copy over HTTP</h1><pre><code>echo hello</code></pre>",
      ),
    );
    const { context, url: remoteUrl } = await overPlainHttp(browser, served.baseUrl);
    await allowClipboard(context);
    const page = await context.newPage();
    await openPage(page, remoteUrl);

    expect(
      await page.evaluate(
        () => !window.isSecureContext && navigator.clipboard === undefined,
      ),
    ).toBe(true);
    if (gesture === "click") {
      await page.locator("pre").hover();
      await page.getByRole("button", { name: "Copy code", exact: true }).click();
    } else {
      await page.locator("pre").focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("pre")).toBeFocused();
    }
    await expect(page.locator(".lf-code-copy")).toHaveAttribute(
      "data-lf-copy-status",
      "success",
    );

    await page.goto(served.baseUrl);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "echo hello",
    );
  });
}

test(
  "a line of code reads left to right whatever its words are written in",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const code = "שלום = greet()";
    await openPage(
      page,
      (
        await serve(
          leafPage(
            "Greeting",
            `<h1>Greeting</h1><lf-code id="greeting"><pre><code>${code}</code></pre></lf-code>`,
          ),
        )
      ).baseUrl,
    );
    const line = page.locator("#greeting .lf-code-line");
    await expect(line).toHaveText(code);
    const [name, call] = await line.evaluate((node) => {
      const words = document
        .createTreeWalker(node, NodeFilter.SHOW_TEXT)
        .nextNode() as Text;
      return ["ש", "("].map((letter) => {
        const range = new Range();
        range.setStart(words, words.data.indexOf(letter));
        range.setEnd(words, words.data.indexOf(letter) + 1);
        return range.getBoundingClientRect().left;
      });
    });
    expect(name).toBeLessThan(call!);
  },
);

test("sample code copy keeps its clipboard boundary", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "Chromium enforces Permissions-Policy clipboard denials in sample iframes",
  );
  const served = await serve(
    leafPage(
      "Sample copy boundary",
      '<h1>Sample copy boundary</h1><lf-sample id="sample" label="Sample">' +
        '<template id="sample-page" data-sample>' +
        "<pre><code>private sample</code></pre></template></lf-sample>",
    ),
  );
  await allowClipboard(page.context());
  await openPage(page, served.baseUrl);
  await page.evaluate(() => navigator.clipboard.writeText("kept"));

  const sample = page.frameLocator("#sample iframe");
  await sample.locator("pre").hover();
  await sample.getByRole("button", { name: "Copy code", exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("kept");
  await consumeBrowserErrors(page, "Permissions policy violation: The Clipboard API");
});

for (const surface of ["panel", "margin"] as const) {
  test(`thread code block copies just its source and returns Tab focus (${surface})`, async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 1,
      text: "Which command?",
      anchor: { element: "lede" },
    });
    await runLeaf(
      [
        "thread",
        "reply",
        served.pageDir,
        root.id,
        "--text",
        "Run this:\n\n```sh\necho hello\n```\n\nThen continue.",
      ],
      isolatedSession.env,
    );

    const context = await browser.newContext({ hasTouch: true });
    await allowClipboard(context);
    const page = await context.newPage();
    await openPage(page, served.url);

    const thread =
      surface === "panel"
        ? await openPanelThread(page, root.id)
        : (await page.locator(".lf-margin-marker").first().click(),
          page.locator(".lf-margin-preview .lf-page-thread"));

    const block = thread.locator("pre");
    await expect(block).toHaveText("echo hello\n");
    await block.hover();
    const copy = thread.locator(".lf-code-copy");
    await expect(copy).toHaveCount(1);
    expect(await copy.evaluate((el) => getComputedStyle(el).positionAnchor)).toBe(
      await block.evaluate((el) => getComputedStyle(el).anchorName),
    );
    expect(
      await copy.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return el.contains(
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
        );
      }),
    ).toBe(true);
    await expect(copy).toHaveAccessibleName("Copy code");
    expect(await copiedText(copy)).toBe("echo hello\n");
    await expect(thread).toBeVisible();

    if (surface === "panel") {
      // Tab and Shift+Tab from a pressed Copy return focus to the code block it copies.
      for (const key of ["Tab", "Shift+Tab"] as const) {
        await block.hover();
        await copy.click();
        await expect(copy).toBeFocused();
        await page.keyboard.press(key);
        await expect(block).toBeFocused();
      }
    }

    await page.evaluate(() => navigator.clipboard.writeText("reset"));
    await block.tap();
    expect(await copiedText(copy, () => copy.tap())).toBe("echo hello\n");

    await block.click();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(block).toBeFocused();
    await page.evaluate(() => navigator.clipboard.writeText("reset"));
    expect(await copiedText(copy, () => page.keyboard.press("Enter"))).toBe(
      "echo hello\n",
    );
    await expect(thread).toBeVisible();
  });
}

test("a finger's first tap on a block shows its Copy without pressing it", async ({
  browser,
  serve,
}) => {
  const source = `dense_source_${"dense_source_".repeat(30)}`;
  const served = await serve(
    leafPage(
      "Code copy by touch",
      `<h1 id="title">Code copy by touch</h1><pre id="plain" style="white-space: pre"><code>${source}</code></pre>`,
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await allowClipboard(context);
  const page = await openPage(await context.newPage(), served.url);
  const block = page.locator("#plain");
  const control = page.locator(".lf-chrome .lf-code-copy");
  await rendered(page);
  await expect(control).toHaveCount(0);

  await test.step("the tap lands where Copy then shows, and copies nothing", async () => {
    await page.evaluate(() => navigator.clipboard.writeText("cleared"));
    const frame = (await block.boundingBox())!;
    const [inset, size] = await page.evaluate(() =>
      ["--lf-block-control-inset", "--lf-code-copy-box"].map((name) =>
        parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)),
      ),
    );
    await page.touchscreen.tap(
      frame.x + frame.width - inset! - size! / 2,
      frame.y + inset! + size! / 2,
    );
    await expect(control).toHaveCSS("opacity", "1");
    await rendered(page);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("cleared");
    expect(await copiedText(control, () => control.tap())).toBe(source);
  });

  await test.step("a sideways swipe scrolls the block", async () => {
    // Off the block, whose Copy would otherwise stand where the finger lands.
    await page.locator("#title").tap();
    await expect(control).toHaveCount(0);
    const frame = (await block.boundingBox())!;
    const cdp = await openDevtools(page);
    const [x, y] = [frame.x + frame.width - 60, frame.y + 20];
    await dispatchTouch(cdp, "touchStart", [[x, y]]);
    for (let step = 1; step < 15; step += 1)
      await dispatchTouch(cdp, "touchMove", [[x - (240 * step) / 14, y]]);
    await dispatchTouch(cdp, "touchEnd", []);
    await expect.poll(() => block.evaluate((pre) => pre.scrollLeft)).toBeGreaterThan(0);
  });
  await context.close();
});
