/** Reader code views copy only their source across plain HTTP, sample sandboxes,
 *  and thread surfaces without losing keyboard place. */
import os from "node:os";
import type { Browser, BrowserContext } from "playwright/test";
import { openPanelThread, postUserEvent } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { PANEL_PAGE } from "../harness/pages.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { allowClipboard, copiedText, openPage, refuse } from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

async function overPlainHttp(
  browser: Browser,
  localUrl: string,
): Promise<{ readonly context: BrowserContext; readonly remoteUrl: string }> {
  const host = os.hostname().toLowerCase();
  const context = await browser.newContext();
  await allowClipboard(context);
  await context.route(`http://${host}:**/*`, async (route) => {
    try {
      const response = await route.fetch({
        url: route.request().url().replace(host, "127.0.0.1"),
      });
      await route.fulfill({ response });
    } catch {
      await refuse(route);
    }
  });
  return { context, remoteUrl: localUrl.replace("127.0.0.1", host) };
}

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
    const localUrl = served.baseUrl;
    const { context, remoteUrl } = await overPlainHttp(browser, localUrl);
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

    await page.goto(localUrl);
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
